/* ── GENESIS-SPINE-HEARTBEAT — Express Server ────────────────────── */
/* GPU health monitor — auto-fallback to Phase 0 TypeScript if GPU goes dark */

import express from "express";
import { HeartbeatService } from "./services/heartbeat.service";

const app = express();
app.use(express.json());

const PORT = parseInt(process.env.PORT || "8785", 10);
const heartbeat = new HeartbeatService();

/* ── Register services from env ──────────────────────────────────── */

function registerFromEnv(): void {
  // GPU_SERVICES=name1|url1,name2|url2,...
  const gpuRaw = process.env.GPU_SERVICES || "";
  if (gpuRaw) {
    for (const entry of gpuRaw.split(",")) {
      const [name, url] = entry.trim().split("|");
      if (name && url) heartbeat.registerGpu(name.trim(), url.trim());
    }
  }

  // FALLBACK_SERVICES=name1|url1,name2|url2,...
  const fbRaw = process.env.FALLBACK_SERVICES || "";
  if (fbRaw) {
    for (const entry of fbRaw.split(",")) {
      const [name, url] = entry.trim().split("|");
      if (name && url) heartbeat.registerFallback(name.trim(), url.trim());
    }
  }
}

/* ── Routes ──────────────────────────────────────────────────────── */

app.get("/health", (_req, res) => {
  const state = heartbeat.getState();
  res.json({
    service: "genesis-spine-heartbeat",
    status: "UP",
    mode: state.mode,
    gpuAlive: state.gpuAliveCount,
    gpuDown: state.gpuDownCount,
    fallbackAlive: state.fallbackAliveCount,
    uptime: state.uptime,
  });
});

app.get("/state", (_req, res) => {
  res.json(heartbeat.getState());
});

app.get("/mode", (_req, res) => {
  res.json({ mode: heartbeat.getMode() });
});

app.get("/config", (_req, res) => {
  res.json(heartbeat.getConfig());
});

/* ── Service Registration ────────────────────────────────────────── */

app.post("/services/gpu", (req, res) => {
  const { name, url } = req.body;
  if (!name || !url) return res.status(400).json({ error: "name and url required" });
  const svc = heartbeat.registerGpu(name, url);
  res.status(201).json(svc);
});

app.post("/services/fallback", (req, res) => {
  const { name, url } = req.body;
  if (!name || !url) return res.status(400).json({ error: "name and url required" });
  const svc = heartbeat.registerFallback(name, url);
  res.status(201).json(svc);
});

app.delete("/services/:name", (req, res) => {
  const removed = heartbeat.deregister(req.params.name);
  if (!removed) return res.status(404).json({ error: "Service not found" });
  res.json({ removed: req.params.name });
});

app.get("/services/:name", (req, res) => {
  const svc = heartbeat.getService(req.params.name);
  if (!svc) return res.status(404).json({ error: "Service not found" });
  res.json(svc);
});

/* ── Events ──────────────────────────────────────────────────────── */

app.get("/events", (req, res) => {
  const limit = parseInt(req.query.limit as string || "50", 10);
  res.json(heartbeat.getEvents(limit));
});

/* ── Manual Overrides ────────────────────────────────────────────── */

app.post("/override/fallback", (_req, res) => {
  heartbeat.forceFallback();
  res.json({ mode: heartbeat.getMode(), message: "Manual fallback activated" });
});

app.post("/override/gpu", (_req, res) => {
  heartbeat.forceGpu();
  res.json({ mode: heartbeat.getMode(), message: "Manual GPU restore activated" });
});

/* ── Start ───────────────────────────────────────────────────────── */

registerFromEnv();
heartbeat.start();

app.listen(PORT, () => {
  console.log(`[SPINE-HEARTBEAT] Listening on port ${PORT}`);
  console.log(`[SPINE-HEARTBEAT] Mode: ${heartbeat.getMode()}`);
  const state = heartbeat.getState();
  console.log(`[SPINE-HEARTBEAT] GPU services: ${state.gpuServices.length} | Fallback services: ${state.fallbackServices.length}`);
});
