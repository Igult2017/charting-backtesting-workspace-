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
use bt_core::Bar;
use bt_engine::{Engine, SweepResult, run_strategy};
use bt_strategy::EMACrossover;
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
    let session = SessionState {
        id: id.clone(),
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
            // Clone session data before spawning to avoid holding MutexGuard across await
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
    // Load bars from data directory
    let bars = load_bars_for_session(&session).await;

    if bars.is_empty() {
        update_run_status(&state, &session_id, "error", "No bars loaded");
        return Ok(());
    }

    // Create strategy from session params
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

    // Run the backtest using bt-engine
    let mut engine = Engine::new(session.initial_balance)
        .with_slippage(slippage)
        .with_commission(commission);

    run_strategy(&mut engine, &session.symbol, &strategy, &bars, bid, ask);

    // Finalize open positions
    let final_close = bars.last().map(|b| b.close).unwrap_or(0.0);
    for pos in engine.positions.values().flatten().cloned().collect::<Vec<_>>() {
        let pnl = bt_core::realized_pnl(pos.entry, final_close, pos.side, pos.lots, pos.contract_size);
        let commission_fee = pos.lots * engine.commission_per_lot;
        let net_pnl = pnl - commission_fee;
        let cur_balance = engine.equity_tracker.points.last().map_or(0.0, |p| p.balance);
        engine.equity_tracker.record(bars.last().map_or(0, |b| b.time_ms), cur_balance + net_pnl, 0.0);
    }

    // Collect results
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

    // Update run state with results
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