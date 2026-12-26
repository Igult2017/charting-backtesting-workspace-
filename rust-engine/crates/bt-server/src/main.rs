//! bt-server: Axum HTTP/WebSocket API for replay sessions.
//! Endpoints (plan section 5):
//!   POST   /api/v1/sessions
//!   GET    /api/v1/history
//!   GET    /api/v1/runs/{id}
//!   GET    /api/v1/runs/{id}/export
//!   WS     /api/v1/replay
//!
//! PostgreSQL persistence via sqlx (optional: falls back to in-memory when
//! DATABASE_URL is unset).

use axum::{
    extract::{State, WebSocketUpgrade},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

type Sessions = Arc<Mutex<HashMap<String, SessionState>>>;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionState {
    pub id: String,
    pub symbol: String,
    pub start_ts: i64,
    pub end_ts: i64,
    pub status: String,
}

#[derive(Deserialize)]
struct CreateSession {
    symbol: String,
    start_ts: i64,
    end_ts: i64,
    initial_balance: f64,
}

#[derive(Serialize)]
struct SessionCreated {
    id: String,
    status: String,
}

async fn create_session(
    State(state): State<AppState>,
    Json(payload): Json<CreateSession>,
) -> Json<SessionCreated> {
    let id = format!("sess_{}", now_ms());
    let symbol = payload.symbol.clone();
    let state_ = SessionState {
        id: id.clone(),
        symbol: symbol.clone(),
        start_ts: payload.start_ts,
        end_ts: payload.end_ts,
        status: "created".into(),
    };
    // In-memory mirror
    state.sessions.lock().unwrap().insert(id.clone(), state_);

    // Persist to PostgreSQL if configured
    if let Some(pool) = &state.db_pool {
        let _ = sqlx::query(
            "INSERT INTO sessions (id, symbol, start_ts, end_ts, status) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(&id)
        .bind(&symbol)
        .bind(payload.start_ts)
        .bind(payload.end_ts)
        .bind("created")
        .execute(pool)
        .await;
    }

    Json(SessionCreated { id, status: "created".into() })
}

async fn history(State(_state): State<AppState>) -> Json<Vec<serde_json::Value>> {
    Json(vec![])
}

async fn run_report(
    State(_state): State<AppState>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> Json<serde_json::Value> {
    Json(serde_json::json!({"id": id, "status": "not_implemented"}))
}

async fn run_export(
    axum::extract::Path(id): axum::extract::Path<String>,
) -> Json<serde_json::Value> {
    Json(serde_json::json!({"id": id, "note": "CSV/Parquet export not yet wired"}))
}

async fn replay_ws(ws: WebSocketUpgrade) -> impl axum::response::IntoResponse {
    ws.on_upgrade(|socket| handle_socket(socket))
}

async fn handle_socket(mut socket: axum::extract::ws::WebSocket) {
    let _ = socket
        .send(axum::extract::ws::Message::Text(
            r#"{"type":"hello","kind":"replay"}"#.to_string(),
        ))
        .await;
    while let Some(Ok(msg)) = socket.recv().await {
        match msg {
            axum::extract::ws::Message::Text(text) => {
                let reply = format!("{{\"type\":\"ack\",\"echo\":{}}}", text);
                if socket.send(axum::extract::ws::Message::Text(reply).into()).await.is_err() {
                    break;
                }
            }
            axum::extract::ws::Message::Close(..) => break,
            _ => {}
        }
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
    pub db_pool: Option<sqlx::Pool<sqlx::Postgres>>,
}

#[tokio::main]
async fn main() {
    let sessions: Sessions = Arc::new(Mutex::new(HashMap::new()));
    let db_pool = init_db().await.ok();
    let state = AppState { sessions, db_pool };

    let app = Router::new()
        .route("/api/v1/sessions", post(create_session))
        .route("/api/v1/history", get(history))
        .route("/api/v1/runs/:id", get(run_report))
        .route("/api/v1/runs/:id/export", get(run_export))
        .route("/api/v1/replay", get(replay_ws))
        .with_state(state);

    let listener = TcpListener::bind("0.0.0.0:3030").await.unwrap();
    println!("bt-server listening on http://0.0.0.0:3030");
    axum::serve(listener, app).await.unwrap();
}

async fn init_db() -> Result<sqlx::Pool<sqlx::Postgres>, sqlx::Error> {
    let database_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| "postgres://bt:bt@localhost:5432/backtest".into());
    let pool = sqlx::PgPool::connect(&database_url).await?;
    // Migration: sessions table
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, symbol TEXT NOT NULL, start_ts BIGINT NOT NULL, end_ts BIGINT NOT NULL, status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    )
    .execute(&pool)
    .await?;
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, status TEXT NOT NULL, total_pnl DOUBLE PRECISION NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    )
    .execute(&pool)
    .await?;
    Ok(pool)
}
