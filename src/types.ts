/* ── GENESIS-SPINE-HEARTBEAT — Types ──────────────────────────────── */

/** A GPU/NVIDIA service being monitored */
export interface MonitoredService {
  name: string;
  url: string;
  type: "GPU" | "CPU_FALLBACK";
  status: ServiceStatus;
  lastCheckAt: string | null;
  lastAliveAt: string | null;
  lastDownAt: string | null;
  responseTimeMs: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  totalChecks: number;
  totalFailures: number;
  uptimePercent: number;
}

export type ServiceStatus = "UNKNOWN" | "ALIVE" | "DEGRADED" | "DOWN" | "RECOVERING";

/** Spine operating mode */
export type SpineMode = "GPU" | "FALLBACK" | "MIXED";

/** Fallback event — when GPU goes down or recovers */
export interface FallbackEvent {
  eventId: string;
  timestamp: string;
  type: "GPU_DOWN" | "GPU_RECOVERED" | "FALLBACK_ACTIVATED" | "GPU_RESTORED";
  service: string;
  detail: string;
  mode: SpineMode;
}

/** Overall spine state */
export interface SpineState {
  mode: SpineMode;
  gpuServices: MonitoredService[];
  fallbackServices: MonitoredService[];
  gpuAliveCount: number;
  gpuDownCount: number;
  fallbackAliveCount: number;
  lastModeChangeAt: string | null;
  recentEvents: FallbackEvent[];
  uptime: number;
}

/** Heartbeat monitor config */
export interface HeartbeatConfig {
  checkIntervalMs: number;
  timeoutMs: number;
  failureThreshold: number;    // consecutive failures before DOWN
  recoveryThreshold: number;   // consecutive successes before RECOVERED
  degradedThresholdMs: number; // response time above this = DEGRADED
}
