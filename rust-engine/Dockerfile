# Phase 4 - bt-server Dockerfile (multi-stage Rust slim image).
# Stage 1: build
FROM rust:1.80-slim AS builder
WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*
COPY . .
RUN cargo build --release --bin bt-server

# Stage 2: slim runtime
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libssl3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /build/target/release/bt-server /usr/local/bin/bt-server
EXPOSE 3030
ENTRYPOINT ["bt-server"]
