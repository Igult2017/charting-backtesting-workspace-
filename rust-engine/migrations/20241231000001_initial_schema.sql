-- Initial schema for bt-server

-- Users table
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Sessions table
CREATE TABLE sessions (
    id VARCHAR(255) PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    symbol VARCHAR(50) NOT NULL,
    start_ts BIGINT NOT NULL,
    end_ts BIGINT NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'created',
    initial_balance NUMERIC(18, 8) NOT NULL,
    fast_period INTEGER,
    slow_period INTEGER,
    lots NUMERIC(18, 8),
    stop_loss_pips NUMERIC(18, 8),
    take_profit_pips NUMERIC(18, 8),
    slippage NUMERIC(18, 8),
    commission_per_lot NUMERIC(18, 8),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Runs table
CREATE TABLE runs (
    id VARCHAR(255) PRIMARY KEY,
    session_id VARCHAR(255) NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    symbol VARCHAR(50) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'created',
    equity NUMERIC(18, 8) NOT NULL DEFAULT 0,
    balance NUMERIC(18, 8) NOT NULL DEFAULT 0,
    max_dd_pct NUMERIC(10, 4) NOT NULL DEFAULT 0,
    trade_count INTEGER NOT NULL DEFAULT 0,
    current_bar_idx INTEGER NOT NULL DEFAULT 0,
    total_bars INTEGER NOT NULL DEFAULT 0,
    total_pnl NUMERIC(18, 8) NOT NULL DEFAULT 0,
    win_rate NUMERIC(10, 4) NOT NULL DEFAULT 0,
    profit_factor NUMERIC(18, 8) NOT NULL DEFAULT 0,
    expectancy_r NUMERIC(18, 8) NOT NULL DEFAULT 0,
    sweep_results JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Trades table
CREATE TABLE trades (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id VARCHAR(255) NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    symbol VARCHAR(50) NOT NULL,
    side VARCHAR(10) NOT NULL,
    entry_price NUMERIC(18, 8) NOT NULL,
    exit_price NUMERIC(18, 8) NOT NULL,
    pnl NUMERIC(18, 8) NOT NULL,
    r_multiple NUMERIC(10, 4) NOT NULL,
    close_time_ms BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_symbol ON sessions(symbol);
CREATE INDEX idx_runs_session_id ON runs(session_id);
CREATE INDEX idx_runs_symbol ON runs(symbol);
CREATE INDEX idx_trades_run_id ON trades(run_id);
CREATE INDEX idx_trades_symbol ON trades(symbol);