//! bt-server: Axum HTTP/WebSocket API for replay sessions.
//! Endpoints:
//!   POST   /api/v1/sessions
//!   GET    /api/v1/history?symbol=&from=&to=
//!   GET    /api/v1/runs/{id}
//!   GET    /api/v1/runs/{id}/export
//!   GET    /api/v1/health
//!   WS     /api/v1/replay

use axum::{
    extract::{Query, State, WebSocketUpgrade},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

type Sessions = Arc<Mutex<HashMap<String, SessionState>>>;
type Runs = Arc<Mutex<HashMap<String, RunState>>>;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionState {
    pub id: String,
    pub symbol: String,
    pub start_ts: i64,
    pub end_ts: i64,
    pub status: String, // created | running | done | error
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

async fn create_session(
    State(state): State<AppState>,
    Json(payload): Json<CreateSession>,
) -> Json<SessionCreated> {
    let id = format!("sess_{}", now_ms());
    let state_ = SessionState {
        id: id.clone(),
        symbol: payload.symbol.clone(),
        start_ts: payload.start_ts,
        end_ts: payload.end_ts,
        status: "created".into(),
    };
    state.sessions.lock().unwrap().insert(id.clone(), state_);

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
        _ => None,
    }
}

fn now_ms() -> u128 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis()
}

#[derive(Clone)]
pub struct AppState {
    pub sessions: Sessions,
    pub runs: Runs,
}

#[tokio::main]
async fn main() {
    let sessions: Sessions = Arc::new(Mutex::new(HashMap::new()));
    let runs: Runs = Arc::new(Mutex::new(HashMap::new()));
    let state = AppState { sessions, runs };

    let app = Router::new()
        .route("/api/v1/sessions", post(create_session))
        .route("/api/v1/history", get(history))
        .route("/api/v1/runs/:id", get(run_report))
        .route("/api/v1/runs/:id/export", get(run_export))
        .route("/api/v1/health", get(health))
        .route("/api/v1/replay", get(replay_ws))
        .with_state(state);

    let listener = TcpListener::bind("0.0.0.0:3030").await.unwrap();
    println!("bt-server listening on http://0.0.0.0:3030");
    axum::serve(listener, app).await.unwrap();
}
