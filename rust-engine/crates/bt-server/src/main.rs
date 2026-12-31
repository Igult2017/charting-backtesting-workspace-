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
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tower_http::cors::{CorsLayer, Any};
use tower_http::trace::TraceLayer;
use uuid::Uuid;
use tokio::net::TcpListener;

type Sessions = Arc<Mutex<HashMap<String, SessionState>>>;
type Runs = Arc<Mutex<HashMap<String, RunState>>>;
type Users = Arc<Mutex<HashMap<String, User>>>;
type UsersMap = Arc<Mutex<HashMap<String, User>>>;

const JWT_SECRET: &[u8] = b"bt-backtest-secret-change-in-production";
const JWT_EXPIRATION_HOURS: i64 = 24;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub password_hash: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub exp: i64,
    pub iat: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionState {
    pub id: String,
    pub user_id: String,
    pub symbol: String,
    pub start_ts: i64,
    pub end_ts: i64,
    pub status: String, // created | running | done | error
    pub initial_balance: f64,
    pub fast_period: Option<usize>,
    pub slow_period: Option<usize>,
    pub lots: Option<f64>,
    pub stop_loss_pips: Option<f64>,
    pub take_profit_pips: Option<f64>,
    pub slippage: Option<f64>,
    pub commission_per_lot: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RunState {
    pub id: String,
    pub session_id: String,
    pub symbol: String,
    pub status: String, // created | running | done | error
    pub equity: f64,
    pub balance: f64,
    pub max_dd_pct: f64,
    pub trade_count: usize,
    pub current_bar_idx: usize,
    pub total_bars: usize,
    pub total_pnl: f64,
    pub win_rate: f64,
    pub profit_factor: f64,
    pub expectancy_r: f64,
    pub sweep_results: Vec<SweepResult>,
}

#[derive(Deserialize)]
struct CreateSession {
    symbol: String,
    start_ts: i64,
    end_ts: i64,
    initial_balance: f64,
    fast_period: Option<usize>,
    slow_period: Option<usize>,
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
    user_id: String,
}

#[derive(Serialize)]
struct SessionCreated {
    id: String,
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
    pub sessions: Sessions,
    pub runs: Runs,
    pub users: UsersMap,
}

impl AppState {
    fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            runs: Arc::new(Mutex::new(HashMap::new())),
            users: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

// JWT functions
fn create_token(user_id: &str) -> Result<String, jsonwebtoken::errors::Error> {
    let now = Utc::now();
    let exp = now + Duration::hours(JWT_EXPIRATION_HOURS);
    let claims = Claims {
        sub: user_id.to_string(),
        exp: exp.timestamp(),
        iat: now.timestamp(),
    };
    encode(&Header::default(), &claims, &EncodingKey::from_secret(JWT_SECRET))
}

fn verify_token(token: &str) -> Result<TokenData<Claims>, jsonwebtoken::errors::Error> {
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(JWT_SECRET),
        &Validation::default(),
    )
}

// Auth extractor
struct AuthenticatedUser(String);

#[axum::async_trait]
impl FromRequestParts<AppState> for AuthenticatedUser {
    type Rejection = (StatusCode, String);

    async fn from_request_parts(parts: &mut Parts, _state: &AppState) -> Result<Self, Self::Rejection> {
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
    State(state): State<AppState>,
    Json(payload): Json<RegisterRequest>,
) -> Result<Json<AuthResponse>, (StatusCode, String)> {
    if payload.username.is_empty() || payload.password.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Username and password required".to_string()));
    }

    let mut users = state.users.lock().unwrap();
    if users.values().any(|u| u.username == payload.username) {
        return Err((StatusCode::CONFLICT, "Username already exists".to_string()));
    }

    let password_hash = bcrypt::hash(&payload.password, bcrypt::DEFAULT_COST)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Failed to hash password".to_string()))?;

    let user_id = Uuid::new_v4().to_string();
    let user = User {
        id: user_id.clone(),
        username: payload.username.clone(),
        password_hash,
        created_at: Utc::now(),
    };
    users.insert(user_id.clone(), user);

    let token = create_token(&user_id).map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Token creation failed".to_string()))?;

    Ok(Json(AuthResponse { token, user_id }))
}

async fn login(
    State(state): State<AppState>,
    Json(payload): Json<LoginRequest>,
) -> Result<Json<AuthResponse>, (StatusCode, String)> {
    let users = state.users.lock().unwrap();
    let user = users.values()
        .find(|u| u.username == payload.username)
        .ok_or((StatusCode::UNAUTHORIZED, "Invalid credentials".to_string()))?;

    bcrypt::verify(&payload.password, &user.password_hash)
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Verification failed".to_string()))?
        .then_some(())
        .ok_or((StatusCode::UNAUTHORIZED, "Invalid credentials".to_string()))?;

    let token = create_token(&user.id).map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Token creation failed".to_string()))?;

    Ok(Json(AuthResponse { token, user_id: user.id.clone() }))
}

async fn create_session(
    State(state): State<AppState>,
    AuthenticatedUser(user_id): AuthenticatedUser,
    Json(payload): Json<CreateSession>,
) -> Json<SessionCreated> {
    let id = format!("sess_{}", now_ms());
    let session = SessionState {
        id: id.clone(),
        user_id,
        symbol: payload.symbol.clone(),
        start_ts: payload.start_ts,
        end_ts: payload.end_ts,
        status: "created".into(),
        initial_balance: payload.initial_balance,
        fast_period: payload.fast_period,
        slow_period: payload.slow_period,
        lots: payload.lots,
        stop_loss_pips: payload.stop_loss_pips,
        take_profit_pips: payload.take_profit_pips,
        slippage: payload.slippage,
        commission_per_lot: payload.commission_per_lot,
    };
    state.sessions.lock().unwrap().insert(id.clone(), session);

    let run = RunState {
        id: id.clone(),
        session_id: id.clone(),
        symbol: payload.symbol.clone(),
        status: "created".into(),
        equity: payload.initial_balance,
        balance: payload.initial_balance,
        max_dd_pct: 0.0,
        trade_count: 0,
        current_bar_idx: 0,
        total_bars: 0,
        total_pnl: 0.0,
        win_rate: 0.0,
        profit_factor: 0.0,
        expectancy_r: 0.0,
        sweep_results: Vec::new(),
    };
    state.runs.lock().unwrap().insert(id.clone(), run);

    Json(SessionCreated { id, status: "created".into() })
}

async fn history(
    State(_state): State<AppState>,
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
    State(state): State<AppState>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> Json<serde_json::Value> {
    let runs = state.runs.lock().unwrap();
    match runs.get(&id) {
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
        })),
        None => Json(json!({"error": "run not found"})),
    }
}

async fn run_export(
    State(state): State<AppState>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> Json<serde_json::Value> {
    let runs = state.runs.lock().unwrap();
    match runs.get(&id) {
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
    State(state): State<AppState>,
    ws: WebSocketUpgrade,
) -> impl axum::response::IntoResponse {
    ws.on_upgrade(|socket| handle_socket(socket, state))
}

async fn handle_socket(mut socket: axum::extract::ws::WebSocket, state: AppState) {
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
                let reply = handle_ws_message(&msg, &state);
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

fn handle_ws_message(msg: &serde_json::Value, state: &AppState) -> Option<String> {
    let msg_type = msg.get("type")?.as_str()?;

    match msg_type {
        "play" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let mut runs = state.runs.lock().unwrap();
            if let Some(run) = runs.get_mut(&session_id) {
                run.status = "playing".into();
            }
            Some(json!({"type":"play_ack","session_id":session_id}).to_string())
        }
        "pause" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let mut runs = state.runs.lock().unwrap();
            if let Some(run) = runs.get_mut(&session_id) {
                run.status = "paused".into();
            }
            Some(json!({"type":"pause_ack","session_id":session_id}).to_string())
        }
        "step" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            Some(json!({"type":"step_ack","session_id":session_id}).to_string())
        }
        "seek" => {
            let session_id = msg.get("session_id")?.as_str()?.to_string();
            let ts = msg.get("ts_utc_ms")?.as_i64()?;
            let mut runs = state.runs.lock().unwrap();
            if let Some(run) = runs.get_mut(&session_id) {
                run.current_bar_idx = 0;
            }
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
            let state_clone = state.clone();
            let session_id_clone = session_id.clone();
            let session_data = {
                let sessions = state.sessions.lock().unwrap();
                sessions.get(&session_id).cloned()
            };
            if session_data.is_none() {
                return Some(json!({"type":"error","session_id":session_id,"message":"session not found"}).to_string());
            }
            tokio::spawn(async move {
                if let Err(e) = run_backtest_on_server(state_clone, session_id_clone, session_data.unwrap()).await {
                    let _ = e;
                }
            });
            Some(json!({"type":"backtest_started","session_id":session_id}).to_string())
        }
        _ => None,
    }
}

async fn run_backtest_on_server(state: AppState, session_id: String, session: SessionState) -> Result<(), String> {
    let bars = load_bars_for_session(&session).await;

    if bars.is_empty() {
        update_run_status(&state, &session_id, "error", "No bars loaded");
        return Ok(());
    }

    let strategy = EMACrossover::new(
        session.fast_period.unwrap_or(20),
        session.slow_period.unwrap_or(50),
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

    update_run_status(&state, &session_id, "running", "");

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

    let mut runs = state.runs.lock().unwrap();
    if let Some(run) = runs.get_mut(&session_id) {
        run.status = "done".into();
        run.equity = engine.equity();
        run.balance = engine.balance();
        run.max_dd_pct = engine.max_drawdown_pct();
        run.trade_count = total_trades;
        run.total_pnl = total_pnl;
        run.win_rate = win_rate;
        run.profit_factor = profit_factor;
        run.expectancy_r = expectancy_r;
        run.total_bars = bars.len();
        run.current_bar_idx = bars.len();
    }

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

fn update_run_status(state: &AppState, session_id: &str, status: &str, _error: &str) {
    let mut runs = state.runs.lock().unwrap();
    if let Some(run) = runs.get_mut(session_id) {
        run.status = status.into();
    }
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
    let state = AppState::new();

    // Add CORS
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
        .layer(cors)
        .with_state(AppState::new());

    let listener = TcpListener::bind("0.0.0.0:3030").await.unwrap();
    println!("bt-server listening on http://0.0.0.0:3030");
    axum::serve(listener, app).await.unwrap();
}