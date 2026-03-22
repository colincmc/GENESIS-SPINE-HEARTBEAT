/* ── GENESIS-SPINE-HEARTBEAT — Heartbeat Service ─────────────────── */

import { MonitoredService, ServiceStatus, SpineMode, FallbackEvent, SpineState, HeartbeatConfig } from "../types";
import { randomUUID } from "crypto";

const DEFAULT_CONFIG: HeartbeatConfig = {
  checkIntervalMs: parseInt(process.env.CHECK_INTERVAL_MS || "10000", 10),
  timeoutMs: parseInt(process.env.TIMEOUT_MS || "5000", 10),
  failureThreshold: parseInt(process.env.FAILURE_THRESHOLD || "3", 10),
  recoveryThreshold: parseInt(process.env.RECOVERY_THRESHOLD || "2", 10),
  degradedThresholdMs: parseInt(process.env.DEGRADED_THRESHOLD_MS || "2000", 10),
};

export class HeartbeatService {
  private gpuServices: Map<string, MonitoredService> = new Map();
  private fallbackServices: Map<string, MonitoredService> = new Map();
  private mode: SpineMode = "GPU";
  private events: FallbackEvent[] = [];
  private lastModeChangeAt: string | null = null;
  private config: HeartbeatConfig;
  private interval: ReturnType<typeof setInterval> | null = null;
  private startedAt: number = Date.now();
  private maxEvents = parseInt(process.env.MAX_EVENTS || "500", 10);

  constructor(config?: Partial<HeartbeatConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /* ── Service Registration ──────────────────────────────────────── */

  registerGpu(name: string, url: string): MonitoredService {
    const svc = this.createService(name, url, "GPU");
    this.gpuServices.set(name, svc);
    console.log(`[SPINE] Registered GPU service: ${name} → ${url}`);
    return svc;
  }

  registerFallback(name: string, url: string): MonitoredService {
    const svc = this.createService(name, url, "CPU_FALLBACK");
    this.fallbackServices.set(name, svc);
    console.log(`[SPINE] Registered CPU fallback: ${name} → ${url}`);
    return svc;
  }

  deregister(name: string): boolean {
    const removed = this.gpuServices.delete(name) || this.fallbackServices.delete(name);
    if (removed) console.log(`[SPINE] Deregistered service: ${name}`);
    return removed;
  }

  /* ── Heartbeat Loop ────────────────────────────────────────────── */

  start(): void {
    if (this.interval) return;
    console.log(`[SPINE] Heartbeat loop started (interval=${this.config.checkIntervalMs}ms)`);
    this.interval = setInterval(() => this.checkAll(), this.config.checkIntervalMs);
    // Run first check immediately
    this.checkAll();
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
      console.log("[SPINE] Heartbeat loop stopped");
    }
  }

  private async checkAll(): Promise<void> {
    const checks: Promise<void>[] = [];
    for (const [, svc] of this.gpuServices) checks.push(this.checkService(svc));
    for (const [, svc] of this.fallbackServices) checks.push(this.checkService(svc));
    await Promise.allSettled(checks);
    this.evaluateMode();
  }

  private async checkService(svc: MonitoredService): Promise<void> {
    const start = Date.now();
    svc.lastCheckAt = new Date().toISOString();
    svc.totalChecks++;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);

      const res = await fetch(svc.url, { signal: controller.signal });
      clearTimeout(timeout);

      const elapsed = Date.now() - start;
      svc.responseTimeMs = elapsed;

      if (res.ok) {
        this.handleSuccess(svc, elapsed);
      } else {
        this.handleFailure(svc, `HTTP ${res.status}`);
      }
    } catch (err: any) {
      svc.responseTimeMs = Date.now() - start;
      const reason = err.name === "AbortError" ? "TIMEOUT" : (err.message || "UNREACHABLE");
      this.handleFailure(svc, reason);
    }
  }

  /* ── Status Transitions ────────────────────────────────────────── */

  private handleSuccess(svc: MonitoredService, elapsed: number): void {
    const prev = svc.status;
    svc.consecutiveSuccesses++;
    svc.consecutiveFailures = 0;
    svc.lastAliveAt = new Date().toISOString();

    if (elapsed > this.config.degradedThresholdMs) {
      svc.status = "DEGRADED";
    } else if (prev === "DOWN" || prev === "RECOVERING") {
      if (svc.consecutiveSuccesses >= this.config.recoveryThreshold) {
        svc.status = "ALIVE";
        if (svc.type === "GPU") {
          this.recordEvent("GPU_RECOVERED", svc.name, `Recovered after ${svc.totalFailures} total failures`);
        }
      } else {
        svc.status = "RECOVERING";
      }
    } else {
      svc.status = "ALIVE";
    }

    this.updateUptime(svc);
  }

  private handleFailure(svc: MonitoredService, reason: string): void {
    const prev = svc.status;
    svc.consecutiveFailures++;
    svc.consecutiveSuccesses = 0;
    svc.totalFailures++;
    svc.lastDownAt = new Date().toISOString();

    if (svc.consecutiveFailures >= this.config.failureThreshold) {
      svc.status = "DOWN";
      if (prev !== "DOWN" && svc.type === "GPU") {
        this.recordEvent("GPU_DOWN", svc.name, `Down after ${svc.consecutiveFailures} failures: ${reason}`);
      }
    } else if (svc.status === "ALIVE" || svc.status === "RECOVERING") {
      svc.status = "DEGRADED";
    }

    this.updateUptime(svc);
  }

  private updateUptime(svc: MonitoredService): void {
    if (svc.totalChecks > 0) {
      svc.uptimePercent = parseFloat(
        (((svc.totalChecks - svc.totalFailures) / svc.totalChecks) * 100).toFixed(2)
      );
    }
  }

  /* ── Mode Evaluation ───────────────────────────────────────────── */

  private evaluateMode(): void {
    const gpuAlive = this.countAlive(this.gpuServices);
    const gpuTotal = this.gpuServices.size;
    const prevMode = this.mode;

    if (gpuTotal === 0) {
      this.mode = "FALLBACK";
    } else if (gpuAlive === 0) {
      this.mode = "FALLBACK";
    } else if (gpuAlive < gpuTotal) {
      this.mode = "MIXED";
    } else {
      this.mode = "GPU";
    }

    if (this.mode !== prevMode) {
      this.lastModeChangeAt = new Date().toISOString();
      const eventType = this.mode === "FALLBACK" ? "FALLBACK_ACTIVATED" : "GPU_RESTORED";
      this.recordEvent(eventType, "SPINE", `Mode changed: ${prevMode} → ${this.mode}`);
      console.log(`[SPINE] Mode transition: ${prevMode} → ${this.mode}`);
    }
  }

  private countAlive(services: Map<string, MonitoredService>): number {
    let count = 0;
    for (const [, svc] of services) {
      if (svc.status === "ALIVE" || svc.status === "RECOVERING") count++;
    }
    return count;
  }

  /* ── Events ────────────────────────────────────────────────────── */

  private recordEvent(type: FallbackEvent["type"], service: string, detail: string): void {
    const event: FallbackEvent = {
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      type,
      service,
      detail,
      mode: this.mode,
    };
    this.events.unshift(event);
    if (this.events.length > this.maxEvents) this.events.pop();
    console.log(`[SPINE] Event: ${type} | ${service} | ${detail}`);

    // Forward to GTC if configured
    this.forwardToGtc(event);
  }

  private async forwardToGtc(event: FallbackEvent): Promise<void> {
    const gtcUrl = process.env.GTC_URL;
    if (!gtcUrl) return;

    try {
      await fetch(`${gtcUrl}/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventType: "SPINE_HEARTBEAT",
          source: "genesis-spine-heartbeat",
          timestamp: event.timestamp,
          payload: event,
        }),
      });
    } catch {
      // Fire-and-forget — never block heartbeat for telemetry
    }
  }

  /* ── Manual Controls ───────────────────────────────────────────── */

  forceFallback(): void {
    const prev = this.mode;
    this.mode = "FALLBACK";
    this.lastModeChangeAt = new Date().toISOString();
    this.recordEvent("FALLBACK_ACTIVATED", "COMMANDER", `Manual fallback override (was ${prev})`);
    console.log(`[SPINE] Manual fallback activated by Commander`);
  }

  forceGpu(): void {
    const prev = this.mode;
    this.mode = "GPU";
    this.lastModeChangeAt = new Date().toISOString();
    this.recordEvent("GPU_RESTORED", "COMMANDER", `Manual GPU restore (was ${prev})`);
    console.log(`[SPINE] Manual GPU restore by Commander`);
  }

  /* ── State Queries ─────────────────────────────────────────────── */

  getState(): SpineState {
    return {
      mode: this.mode,
      gpuServices: Array.from(this.gpuServices.values()),
      fallbackServices: Array.from(this.fallbackServices.values()),
      gpuAliveCount: this.countAlive(this.gpuServices),
      gpuDownCount: this.gpuServices.size - this.countAlive(this.gpuServices),
      fallbackAliveCount: this.countAlive(this.fallbackServices),
      lastModeChangeAt: this.lastModeChangeAt,
      recentEvents: this.events.slice(0, 50),
      uptime: Date.now() - this.startedAt,
    };
  }

  getService(name: string): MonitoredService | undefined {
    return this.gpuServices.get(name) || this.fallbackServices.get(name);
  }

  getEvents(limit = 50): FallbackEvent[] {
    return this.events.slice(0, limit);
  }

  getConfig(): HeartbeatConfig {
    return { ...this.config };
  }

  getMode(): SpineMode {
    return this.mode;
  }

  /* ── Helpers ───────────────────────────────────────────────────── */

  private createService(name: string, url: string, type: "GPU" | "CPU_FALLBACK"): MonitoredService {
    return {
      name,
      url,
      type,
      status: "UNKNOWN",
      lastCheckAt: null,
      lastAliveAt: null,
      lastDownAt: null,
      responseTimeMs: 0,
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      totalChecks: 0,
      totalFailures: 0,
      uptimePercent: 100,
    };
  }
}
