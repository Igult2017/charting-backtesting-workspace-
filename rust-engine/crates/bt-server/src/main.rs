//! bt-server: Axum HTTP/WebSocket API for replay sessions.
//! Endpoints:
//!   POST   /api/v1/auth/login
//!   POST   /api/v1/auth/register
//!   POST   /api/v1/sessions
//!   GET    /api/v1/history?symbol=&from=&to=
//!   GET    /api/v1/runs/{id}
//!   GET    /api/v1/runs/{id}/export
//!   GET    /api/v1/health
//!   WS     /api/v1/replay

use axum::{
    extract::{Query, State, WebSocketUpgrade, FromRequestParts},
    routing::{get, post},
    middleware,
    Json, Router,
    http::{StatusCode, request::Parts},
    RequestPartsExt,
};
use axum_extra::TypedHeader;
use axum_extra::headers::Authorization;
use axum_extra::headers::authorization::Bearer;
use bt_core::Bar;
use bt_engine::{Engine, SweepResult, run_strategy};
use bt_strategy::EMACrossover;
use chrono::{DateTime, Utc, Duration};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation, TokenData};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, FromRow};
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;
use tower_http::cors::{CorsLayer, Any};
use tower_http::trace::TraceLayer;
use uuid::Uuid;
use tokio::net::TcpListener;

fn jwt_secret() -> Vec<u8> {
    std::env::var("JWT_SECRET").unwrap_or_else(|_| "bt-backtest-secret-change-in-production".to_string()).into_bytes()
}

fn jwt_secret_ref() -> Vec<u8> {
    jwt_secret()
}
const JWT_EXPIRATION_HOURS: i64 = 24;

#[derive(Clone, Debug, Serialize, Deserialize, FromRow)]
pub struct User {
    pub id: Uuid,
    pub username: String,
    pub password_hash: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: Uuid,
    pub exp: i64,
    pub iat: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, FromRow)]
pub struct SessionState {
    pub id: Uuid,
    pub user_id: Uuid,
    pub symbol: String,
    pub start_ts: i64,
    pub end_ts: i64,
    pub status: String,
    pub initial_balance: f64,
    pub fast_period: Option<i32>,
    pub slow_period: Option<i32>,
    pub lots: Option<f64>,
    pub stop_loss_pips: Option<f64>,
    pub take_profit_pips: Option<f64>,
    pub slippage: Option<f64>,
    pub commission_per_lot: Option<f64>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, Deserialize, FromRow)]
pub struct RunState {
    pub id: Uuid,
    pub session_id: Uuid,
    pub user_id: Uuid,
    pub symbol: String,
    pub status: String,
    pub equity: f64,
    pub balance: f64,
    pub max_dd_pct: f64,
    pub trade_count: i32,
    pub current_bar_idx: i32,
    pub total_bars: i32,
    pub total_pnl: f64,
    pub win_rate: f64,
    pub profit_factor: f64,
    pub expectancy_r: f64,
    pub sweep_results: serde_json::Value,
    pub equity_curve: serde_json::Value,
    pub trades: serde_json::Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
struct CreateSession {
    symbol: String,
    start_ts: i64,
    end_ts: i64,
    initial_balance: f64,
    fast_period: Option<i32>,
    slow_period: Option<i32>,
    lots: Option<f64>,
    stop_loss_pips: Option<f64>,
    take_profit_pips: Option<f64>,
    slippage: Option<f64>,
    commission_per_lot: Option<f64>,
}

#[derive(Deserialize)]
struct LoginRequest {
    username: String,
    password: String,
}

#[derive(Deserialize)]
struct RegisterRequest {
    username: String,
    password: String,
}

#[derive(Serialize)]
struct AuthResponse {
    token: String,
    user_id: Uuid,
}

#[derive(Serialize)]
struct SessionCreated {
    id: Uuid,
    status: String,
}

#[derive(Deserialize)]
struct HistoryQuery {
    symbol: Option<String>,
    from: Option<i64>,
    to: Option<i64>,
    limit: Option<usize>,
}

#[derive(Clone)]
pub struct AppState {
    pub pool: sqlx::PgPool,
}

impl AppState {
    fn new(pool: sqlx::PgPool) -> Self {
        Self { pool }
    }
}

// JWT functions
fn create_token(user_id: Uuid) -> Result<String, jsonwebtoken::errors::Error> {
    let now = Utc::now();
    let exp = now + Duration::hours(24);
    let claims = Claims {
        sub: user_id,
        exp: exp.timestamp(),
        iat: now.timestamp(),
    };
    let secret = jwt_secret();
    encode(&Header::default(), &claims, &EncodingKey::from_secret(&secret))
}

fn verify_token(token: &str) -> Result<TokenData<Claims>, jsonwebtoken::errors::Error> {
    let secret = jwt_secret();
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(&secret),
        &Validation::default(),
    )
}

// Auth extractor
struct AuthenticatedUser(Uuid);

#[axum::async_trait]
impl FromRequestParts<sqlx::PgPool> for AuthenticatedUser {
    type Rejection = (StatusCode, String);

    async fn from_request_parts(parts: &mut Parts, _state: &sqlx::PgPool) -> Result<Self, Self::Rejection> {
        let TypedHeader(Authorization(bearer)) = parts
            .extract::<TypedHeader<Authorization<Bearer>>>()
            .await
            .map_err(|_| (StatusCode::UNAUTHORIZED, "Missing authorization header".to_string()))?;

        let token_data = verify_token(bearer.token())
            .map_err(|_| (StatusCode::UNAUTHORIZED, "Invalid token".to_string()))?;

        Ok(AuthenticatedUser(token_data.claims.sub))
    }
}

async fn register(
    State(pool): State<sqlx::PgPool>,
    Json(payload): Json<RegisterRequest>,
) -> Result<Json<AuthResponse>, (StatusCode, String)> {
    if payload.username.is_empty() || payload.password.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Username and password required".to_string()));
    }

    let password_hash = bcrypt::hash(&payload.password, bcrypt::DEFAULT_COST)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Failed to hash password".to_string()))?;

    let user_id = Uuid::new_v4();
    let user = sqlx::query(
        r#"
        INSERT INTO users (id, username, password_hash, created_at)
        VALUES ($1, $2, $3, NOW())
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(&payload.username)
    .bind(&password_hash)
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        if e.as_database_error().map(|e| e.constraint()).unwrap_or(None) == Some("users_username_key") {
            (StatusCode::CONFLICT, "Username already exists".to_string())
        } else {
            (StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to create user: {}", e))
        }
    })?;

    let token = create_token(user_id).map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Token creation failed".to_string()))?;

    Ok(Json(AuthResponse { token, user_id }))
}

async fn login(
    State(pool): State<sqlx::PgPool>,
    Json(payload): Json<LoginRequest>,
) -> Result<Json<AuthResponse>, (StatusCode, String)> {
    let user: Option<User> = sqlx::query_as(
        "SELECT id, username, password_hash, created_at FROM users WHERE username = $1"
    )
    .bind(&payload.username)
    .fetch_optional(&pool)
    .await
    .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Database error".to_string()))?;

    let user = user.ok_or((StatusCode::UNAUTHORIZED, "Invalid credentials".to_string()))?;

    bcrypt::verify(&payload.password, &user.password_hash)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Verification failed".to_string()))?
        .then_some(())
        .ok_or((StatusCode::UNAUTHORIZED, "Invalid credentials".to_string()))?;

    let token = create_token(user.id).map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Token creation failed".to_string()))?;

    Ok(Json(AuthResponse { token, user_id: user.id }))
}

async fn create_session(
    State(pool): State<sqlx::PgPool>,
    AuthenticatedUser(user_id): AuthenticatedUser,
    Json(payload): Json<CreateSession>,
) -> Result<Json<SessionCreated>, (StatusCode, String)> {
    let session_id = Uuid::new_v4();
    let session = sqlx::query(
        r#"
        INSERT INTO sessions (id, user_id, symbol, start_ts, end_ts, status, initial_balance, fast_period, slow_period, lots, stop_loss_pips, take_profit_pips, slippage, commission_per_lot, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW(), NOW())
        RETURNING id
        "#,
    )
    .bind(session_id)
    .bind(user_id)
    .bind(&payload.symbol)
    .bind(payload.start_ts)
    .bind(payload.end_ts)
    .bind("created")
    .bind(payload.initial_balance)
    .bind(payload.fast_period)
    .bind(payload.slow_period)
    .bind(payload.lots)
    .bind(payload.stop_loss_pips)
    .bind(payload.take_profit_pips)
    .bind(payload.slippage)
    .bind(payload.commission_per_lot)
    .fetch_one(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to create session: {}", e)))?;

    let run_id = Uuid::new_v4();
    let run = sqlx::query(
        r#"
        INSERT INTO runs (id, session_id, user_id, symbol, status, equity, balance, max_dd_pct, trade_count, current_bar_idx, total_bars, total_pnl, win_rate, profit_factor, expectancy_r, sweep_results, equity_curve, trades, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW(), NOW())
        RETURNING id
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(session_id)
    .bind(user_id)
    .bind(&payload.symbol)
    .bind("created")
    .bind(payload.initial_balance)
    .bind(payload.initial_balance)
    .bind(0.0)
    .bind(0)
    .bind(0)
    .bind(0)
    .bind(0.0)
    .bind(0.0)
    .bind(0.0)
    .bind(0.0)
    .bind(serde_json::json!([]))
    .bind(serde_json::json!([]))
    .bind(serde_json::json!([]))
    .fetch_one(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to create run: {}", e)))?;

    Ok(Json(SessionCreated { id: session_id, status: "created".into() }))
}

async fn history(
    State(pool): State<sqlx::PgPool>,
    Query(params): Query<HistoryQuery>,
) -> Json<Vec<serde_json::Value>> {
    let mut bars: Vec<serde_json::Value> = Vec::new();
    if let Some(sym) = &params.symbol {
        if !sym.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-') {
            return Json(vec![]);
        }
        let path = format!("data/fx/{}", sym);
        if let Ok(mut all) = bt_data::load_partition_tree(&path) {
            if let Some(from) = params.from {
                all = bt_data::window(&all, from, params.to.unwrap_or(i64::MAX));
            }
            let limit = params.limit.unwrap_or(all.len());
            for b in all.iter().take(limit) {
                bars.push(json!({
                    "time_ms": b.time_ms,
                    "open": b.open,
                    "high": b.high,
                    "low": b.low,
                    "close": b.close,
                    "volume": b.volume,
                }));
            }
        }
    }
    Json(bars)
}

async fn run_report(
    State(pool): State<sqlx::PgPool>,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> Json<serde_json::Value> {
    let run: Option<RunState> = sqlx::query_as("SELECT * FROM runs WHERE id = $1")
        .bind(id)
        .fetch_optional(&pool)
        .await
        .unwrap_or(None);

    match run {
        Some(r) => Json(json!({
            "id": r.id,
            "symbol": r.symbol,
            "status": r.status,
            "equity": r.equity,
            "balance": r.balance,
            "max_dd_pct": r.max_dd_pct,
            "trade_count": r.trade_count,
            "total_pnl": r.total_pnl,
            "win_rate": r.win_rate,
            "profit_factor": r.profit_factor,
            "expectancy_r": r.expectancy_r,
            "progress": if r.total_bars > 0 { r.current_bar_idx as f64 / r.total_bars as f64 } else { 0.0 },
            "sweep_results": r.sweep_results,
            "equity_curve": r.equity_curve,
            "trades": r.trades,
        })),
        None => Json(json!({"error": "run not found"})),
    }
}

async fn run_export(
    State(pool): State<sqlx::PgPool>,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> Json<serde_json::Value> {
    let run: Option<RunState> = sqlx::query_as("SELECT * FROM runs WHERE id = $1")
        .bind(id)
        .fetch_optional(&pool)
        .await
        .unwrap_or(None);

    match run {
        Some(r) => Json(json!({
            "id": r.id,
            "symbol": r.symbol,
            "equity": r.equity,
            "trades": r.trade_count,
            "note": "CSV export available - use frontend export",
        })),
        None => Json(json!({"error": "run not found"})),
    }
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({"status": "ok", "service": "bt-server"}))
}

async fn replay_ws(
    State(pool): State<sqlx::PgPool>,
    ws: WebSocketUpgrade,
) -> impl axum::response::IntoResponse {
    ws.on_upgrade(|socket| handle_socket(socket, pool))
}

async fn handle_socket(mut socket: axum::extract::ws::WebSocket, pool: sqlx::PgPool) {
    let _ = socket
        .send(axum::extract::ws::Message::Text(
            r#"{"type":"hello","kind":"replay"}"#.to_string(),
        ))
        .await;

    while let Some(Ok(msg)) = socket.recv().await {
        match msg {
            axum::extract::ws::Message::Text(text) => {
                let Ok(msg) = serde_json::from_str::<serde_json::Value>(&text) else {
                    continue;
                };
                let reply = handle_ws_message(&msg, pool.clone()).await;
                if let Some(reply) = reply {
                    if socket.send(axum::extract::ws::Message::Text(reply).into()).await.is_err() {
                        break;
                    }
                }
            }
            axum::extract::ws::Message::Close(..) => break,
            _ => {}
        }
    }
}

async fn handle_ws_message(msg: &serde_json::Value, pool: sqlx::PgPool) -> Option<String> {
    let msg_type = msg.get("type")?.as_str()?;

    match msg_type {
        "play" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let _ = sqlx::query("UPDATE runs SET status = 'playing', updated_at = NOW() WHERE id = $1")
                .bind(Uuid::parse_str(session_id.as_str()).ok()?)
                .execute(&pool)
                .await
                .ok();
            Some(json!({"type":"play_ack","session_id":session_id}).to_string())
        }
        "pause" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let _ = sqlx::query("UPDATE runs SET status = 'paused', updated_at = NOW() WHERE id = $1")
                .bind(Uuid::parse_str(session_id.as_str()).ok()?)
                .execute(&pool)
                .await
                .ok();
            Some(json!({"type":"pause_ack","session_id":session_id}).to_string())
        }
        "step" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            Some(json!({"type":"step_ack","session_id":session_id}).to_string())
        }
        "seek" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let ts = msg.get("ts_utc_ms")?.as_i64()?;
            let _ = sqlx::query("UPDATE runs SET current_bar_idx = 0, updated_at = NOW() WHERE id = $1")
                .bind(Uuid::parse_str(session_id.as_str()).ok()?)
                .execute(&pool)
                .await
                .ok();
            Some(json!({"type":"seek_ack","session_id":session_id,"ts_utc_ms":ts}).to_string())
        }
        "order" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let side = msg.get("side")?.as_str()?;
            let qty = msg.get("qty")?.as_f64()?;
            Some(json!({"type":"order_ack","session_id":session_id,"side":side,"qty":qty}).to_string())
        }
        "run_backtest" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let pool_clone = pool.clone();
            let session_id_clone = session_id.clone();
            tokio::spawn(async move {
                if let Err(e) = run_backtest_on_server(pool_clone, session_id_clone).await {
                    let _ = e;
                }
            });
            Some(json!({"type":"backtest_started","session_id":session_id}).to_string())
        }
        _ => None,
    }
}

async fn run_backtest_on_server(pool: sqlx::PgPool, session_id: String) -> Result<(), String> {
    let session_uuid = Uuid::parse_str(&session_id).map_err(|e| e.to_string())?;
    
    let session: Option<SessionState> = sqlx::query_as("SELECT * FROM sessions WHERE id = $1")
        .bind(session_uuid)
        .fetch_optional(&pool)
        .await
        .map_err(|e| e.to_string())?;

    let session = session.ok_or("Session not found")?;

    let bars = load_bars_for_session(&session).await;

    if bars.is_empty() {
        update_run_status(&pool, session_uuid, "error", "No bars loaded").await;
        return Ok(());
    }

    let strategy = EMACrossover::new(
        session.fast_period.unwrap_or(20) as usize,
        session.slow_period.unwrap_or(50) as usize,
        session.lots.unwrap_or(1.0),
        0.0001,
    ).with_stops(
        session.stop_loss_pips.unwrap_or(0.0),
        session.take_profit_pips.unwrap_or(0.0),
    );

    let slippage = session.slippage.unwrap_or(0.0);
    let commission = session.commission_per_lot.unwrap_or(0.0);
    let bid = bars[0].close;
    let ask = bars[0].close + 0.0001;

    update_run_status(&pool, session_uuid, "running", "").await;

    let mut engine = Engine::new(session.initial_balance)
        .with_slippage(slippage)
        .with_commission(commission);

    run_strategy(&mut engine, &session.symbol, &strategy, &bars, bid, ask);

    let final_close = bars.last().map(|b| b.close).unwrap_or(0.0);
    for pos in engine.positions.values().flatten().cloned().collect::<Vec<_>>() {
        let pnl = bt_core::realized_pnl(pos.entry, final_close, pos.side, pos.lots, pos.contract_size);
        let commission_fee = pos.lots * engine.commission_per_lot;
        let net_pnl = pnl - commission_fee;
        let cur_balance = engine.equity_tracker.points.last().map_or(0.0, |p| p.balance);
        engine.equity_tracker.record(bars.last().map_or(0, |b| b.time_ms), cur_balance + net_pnl, 0.0);
    }

    let trades = &engine.trades;
    let winning = trades.iter().filter(|t| t.pnl > 0.0).count();
    let total_trades = trades.len();
    let total_pnl: f64 = trades.iter().map(|t| t.pnl).sum();
    let gross_profit: f64 = trades.iter().filter(|t| t.pnl > 0.0).map(|t| t.pnl).sum();
    let gross_loss: f64 = trades.iter().filter(|t| t.pnl < 0.0).map(|t| t.pnl.abs()).sum();
    let profit_factor = if gross_loss > 0.0 { gross_profit / gross_loss } else { 0.0 };
    let win_rate = if total_trades > 0 { winning as f64 / total_trades as f64 * 100.0 } else { 0.0 };
    let expectancy_r = if total_trades > 0 {
        trades.iter().map(|t| t.r_multiple).sum::<f64>() / total_trades as f64
    } else { 0.0 };

    let equity_curve: Vec<serde_json::Value> = engine.equity_tracker.points.iter()
        .map(|p| json!({ "time_ms": p.time_ms, "equity": p.equity, "balance": p.balance, "drawdown_pct": p.drawdown_pct }))
        .collect();

    for trade in &engine.trades {
        let side_str = match trade.side {
            bt_core::Side::Buy => "buy",
            bt_core::Side::Sell => "sell",
        };
        sqlx::query(
            r#"
            INSERT INTO trades (id, run_id, symbol, side, entry_price, exit_price, pnl, r_multiple, close_time_ms, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
            "#,
        )
        .bind(trade.id.clone())
        .bind(Uuid::parse_str(&session_id).unwrap())
        .bind(&trade.symbol)
        .bind(side_str)
        .bind(trade.entry)
        .bind(trade.exit)
        .bind(trade.pnl)
        .bind(trade.r_multiple)
        .bind(trade.close_time_ms as i64)
        .execute(&pool)
        .await
        .ok();
    }

    let session_uuid = Uuid::parse_str(&session_id).unwrap();
    sqlx::query(
        r#"
        UPDATE runs SET 
            status = 'done',
            equity = $2,
            balance = $3,
            max_dd_pct = $3,
            trade_count = $4,
            total_pnl = $5,
            win_rate = $6,
            profit_factor = $7,
            expectancy_r = $7,
            total_bars = $8,
            current_bar_idx = $8,
            equity_curve = $9,
            trades = $10,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(Uuid::parse_str(&session_id).unwrap())
    .bind(engine.equity())
    .bind(engine.balance())
    .bind(engine.max_drawdown_pct())
    .bind(total_trades as i32)
    .bind(total_pnl)
    .bind(win_rate)
    .bind(profit_factor)
    .bind(expectancy_r)
    .bind(bars.len() as i32)
    .bind(serde_json::json!({
        "time_ms": engine.equity_tracker.points.iter().map(|p| p.time_ms).collect::<Vec<_>>(),
        "equity": engine.equity_tracker.points.iter().map(|p| p.equity).collect::<Vec<_>>(),
        "balance": engine.equity_tracker.points.iter().map(|p| p.balance).collect::<Vec<_>>(),
        "drawdown_pct": engine.equity_tracker.points.iter().map(|p| p.drawdown_pct).collect::<Vec<_>>(),
    }))
    .bind(serde_json::json!(engine.trades.iter().map(|t| {
        let side_str = match t.side {
            bt_core::Side::Buy => "buy",
            bt_core::Side::Sell => "sell",
        };
        json!({
            "id": t.id.to_string(),
            "symbol": t.symbol,
            "side": side_str,
            "entry": t.entry,
            "exit": t.exit,
            "pnl": t.pnl,
            "r_multiple": t.r_multiple,
            "close_time_ms": t.close_time_ms
        })
    }).collect::<Vec<_>>()))
    .execute(&pool)
    .await
    .ok();

    Ok(())
}

async fn load_bars_for_session(session: &SessionState) -> Vec<Bar> {
    let path = format!("data/fx/{}", session.symbol);
    match bt_data::load_partition_tree(&path) {
        Ok(mut all) => {
            all = bt_data::window(&all, session.start_ts, session.end_ts);
            all
        }
        Err(_) => Vec::new(),
    }
}

async fn update_run_status(pool: &sqlx::PgPool, session_id: Uuid, status: &str, _error: &str) {
    sqlx::query("UPDATE runs SET status = $1, updated_at = NOW() WHERE id = $1")
        .bind(status)
        .bind(session_id)
        .execute(pool)
        .await
        .ok();
}

fn now_ms() -> u128 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis()
}

#[tokio::main]
async fn main() {
    let database_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://bt:CHANGE_ME_SECURE_PASSWORD@localhost:5432/backtest".to_string()
    });

    let pool = sqlx::PgPool::connect(&database_url)
        .await
        .expect("Failed to connect to database");

    sqlx::migrate!("../../migrations")
        .run(&pool)
        .await
        .expect("Failed to run migrations");

    let pool = Arc::new(pool);

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/api/v1/auth/register", post(register))
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/sessions", post(create_session))
        .route("/api/v1/history", get(history))
        .route("/api/v1/runs/:id", get(run_report))
        .route("/api/v1/runs/:id/export", get(run_export))
        .route("/api/v1/health", get(health))
        .route("/api/v1/replay", get(replay_ws))
        .layer(middleware::from_fn(|req: axum::http::Request<axum::body::Body>, next: axum::middleware::Next| async move {
            let mut response = next.run(req).await;
            response.headers_mut().insert("X-Content-Type-Options", "nosniff".parse().unwrap());
            response.headers_mut().insert("X-Frame-Options", "DENY".parse().unwrap());
            response
        }))
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any))
        .with_state(sqlx::PgPool::clone(&pool));

    let listener = TcpListener::bind("0.0.0.0:3030").await.unwrap();
    println!("bt-server listening on http://0.0.0.0:3030");
    axum::serve(listener, app).await.unwrap();
}