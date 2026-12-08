# token-gated-realtime-messaging

Production-oriented token-gated messaging backend built with Node.js, TypeScript, Express 5, Socket.IO, PostgreSQL, Prisma 7, and Redis 7.

## Architecture

```mermaid
flowchart LR
  RN[React Native clients] --> LB[NGINX load balancer]
  WEB[Web clients] --> LB
  LB --> API1[Node.js API instance 1]
  LB --> API2[Node.js API instance 2]
  API1 --> PG[(PostgreSQL 18)]
  API2 --> PG
  API1 <-->|Pub/Sub + sliding windows| REDIS[(Redis 7)]
  API2 <-->|Pub/Sub + sliding windows| REDIS
```

## Features

- JWT authentication for REST and Socket.IO handshakes
- Private creator-owned channels
- Active ownership and subscription `AccessPass` records
- Redis sliding-window rate limiting for REST and WebSocket messages
- Cross-instance Socket.IO broadcasts using `@socket.io/redis-adapter`
- Cursor pagination ordered by `(createdAt, id)`
- Compact `id/c/ts/s` message projections for mobile clients
- Pino structured logs and event-loop lag monitoring

## Local setup

Requirements: Node.js 26, npm, Docker Desktop.

```bash
npm install
docker compose up -d postgres redis
npx prisma generate
npx prisma migrate deploy
npm run dev
```

The host-safe local ports are PostgreSQL `5434` and Redis `6380`. Copy or edit the provided `.env` when needed:

```bash
cp .env.example .env
```

Run the complete two-API stack:

```bash
docker compose up --build
curl http://localhost:8080/health
```

API instance ports are `3001` and `3002`; NGINX load-balancing is on `8080`.

## Tests

Start PostgreSQL and Redis, then:

```bash
npx prisma migrate deploy
npm test
npm run typecheck
```

The integration suite covers access denial/approval, cursor pagination and payload shape, Redis sliding-window limiting, and cross-instance Socket.IO broadcasts.

## k6 WebSocket load test

With the Docker stack running and a valid JWT/channel ID:

```bash
k6 run -e JWT_TOKEN="$JWT" -e CHANNEL_ID="$CHANNEL_ID" tests/load/ws-broadcast.js
```

The script opens 500 virtual users and records broadcast latency. Target: p95 under 50 ms in a local or staging environment with Redis and PostgreSQL healthy.

## Observability metrics

| Metric | Target | Tool |
|---|---:|---|
| HTTP p95 latency | < 100 ms | Pino / APM |
| WebSocket broadcast p95 | < 50 ms | k6 `broadcast_latency_ms` |
| Event-loop lag | < 50 ms | Pino periodic monitor |
| Redis error rate | < 0.1% | Pino Redis error logs |
| REST 429 rate | Baseline-dependent | `X-RateLimit-Remaining` / logs |
| WebSocket message delivery success | > 99.9% | Redis adapter + Socket.IO events |
| PostgreSQL availability | > 99.95% | Health checks / monitoring |
