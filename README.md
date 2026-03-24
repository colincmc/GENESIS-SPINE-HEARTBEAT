# GENESIS-SPINE-HEARTBEAT

**GPU/CPU auto-fallback heartbeat monitor — tracks service health across the NVIDIA Spine**

**Port:** `8785`

> **NVIDIA Phase 2A** — This service is a GPU-readiness pipe. It defines schemas, formats, and CPU-side logic that will activate when NVIDIA RAPIDS / NeMo / Warp hardware arrives. Phase 0 runs pure TypeScript on CPU.

---

## What It Does

1. Monitors health of GPU services and their CPU fallback counterparts via periodic HTTP probes
2. Tracks service status transitions: UNKNOWN, ALIVE, DEGRADED (slow response), DOWN (consecutive failures), RECOVERING
3. Evaluates overall Spine mode: GPU (all GPU services alive), FALLBACK (CPU services only), MIXED (partial GPU availability)
4. Supports Commander manual overrides to force GPU or FALLBACK mode regardless of probe results
5. Configurable failure/recovery thresholds — N consecutive failures for DOWN, M consecutive successes for RECOVERING to ALIVE
6. Forwards mode change events and status transitions to GTC for telemetry tracking
7. Provides per-service lookup with full health history and latency metrics

---

## Architecture

| File | Purpose | Lines |
|------|---------|-------|
| `src/index.ts` | Express server — 10 endpoints for health, state, registration, events, manual overrides | 120 |
| `src/types.ts` | MonitoredService (15 fields), ServiceStatus (5 states), SpineMode, FallbackEvent, SpineState, HeartbeatConfig | 56 |
| `src/services/heartbeat.service.ts` | Core engine — periodic health checking, status transitions, mode evaluation, GTC forwarding, Commander overrides | 299 |
| `package.json` | Express dependency | 18 |
| `Dockerfile` | node:20.20.0-slim, EXPOSE 8785 | 10 |

---

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Service health + current Spine mode |
| GET | `/state` | Full Spine state (mode, services, config, event count) |
| GET | `/mode` | Current Spine mode (GPU / FALLBACK / MIXED) |
| GET | `/config` | Heartbeat configuration (intervals, thresholds) |
| POST | `/register/gpu` | Register a GPU service for monitoring (name + URL) |
| POST | `/register/fallback` | Register a CPU fallback service for monitoring |
| GET | `/services` | List all monitored services with status |
| GET | `/services/:name` | Get a specific service's health details |
| GET | `/events` | List recent fallback/mode-change events |
| POST | `/override/fallback` | Commander override — force FALLBACK mode |
| POST | `/override/gpu` | Commander override — force GPU mode |

---

## Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | `8785` | HTTP listen port |
| `CHECK_INTERVAL_MS` | `10000` | Health check interval (ms) |
| `TIMEOUT_MS` | `5000` | HTTP probe timeout (ms) |
| `FAILURE_THRESHOLD` | `3` | Consecutive failures before DOWN |
| `RECOVERY_THRESHOLD` | `2` | Consecutive successes before RECOVERING to ALIVE |
| `DEGRADED_THRESHOLD_MS` | `2000` | Response time above which service is DEGRADED |
| `GPU_SERVICES` | `""` | Pipe-separated GPU service registrations (name\|url) |
| `FALLBACK_SERVICES` | `""` | Pipe-separated fallback service registrations (name\|url) |
| `GTC_URL` | `null` | GTC URL for event forwarding |
| `MAX_EVENTS` | `500` | Maximum stored fallback events |

---

## Integration

- **Reads from:** GPU services (/health), CPU fallback services (/health) — periodic HTTP probes
- **Writes to:** GTC (mode changes, status transitions), console (probe results)
- **Consumed by:** All Phase 2A services (register on startup), GPU Docker Template (worker registration), Toolkit (readiness assessment)
- **Registered by:** GPU Docker Template workers (rapids:8790, nemo:8791, full:8792) on startup

---

## Current State

- **Phase 0 BUILT** — CPU-side TypeScript, fully operational
- 5 service status states with configurable transition thresholds
- 3 Spine modes (GPU/FALLBACK/MIXED) with automatic evaluation
- Commander manual overrides for forced mode
- GTC event forwarding for mode changes
- ENV-based service registration (GPU_SERVICES, FALLBACK_SERVICES)

---

## Future Editions

1. **NVIDIA DCGM integration** — probe GPU health via Data Center GPU Manager (temperature, ECC errors, utilisation)
2. **Predictive degradation** — use latency trend analysis to predict GPU service failures before they occur
3. **Auto-scaling triggers** — emit scaling events when GPU services are consistently DEGRADED (spin up additional workers)
4. **Multi-tier mode** — support per-task-type mode selection (RAPIDS for data, NeMo for inference, Warp for simulation)
5. **Spine dashboard** — real-time GPU cluster status via WebSocket for GOD (Genesis Online Dashboard)

---

## Rail Deployment

| Rail | Status | Notes |
|------|--------|-------|
| Rail 1 | BUILT | CPU health probing, 5 status states, 3 Spine modes, Commander overrides |
| Rail 3 | GPU activation | DCGM integration, predictive degradation, auto-scaling triggers |
| Rail 5+ | Full NVIDIA stack | Multi-tier mode, Spine dashboard, distributed GPU cluster monitoring |
