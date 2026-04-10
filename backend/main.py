"""
main.py — FastAPI backend for Power Emergency Monitoring System
Auto-collects every 5 minutes. Detects sustained off-hours anomalies.
Provides health scores, trend predictions, component breakdowns.

Endpoints:
  GET  /health
  GET  /api/status          → latest for all servers
  GET  /api/history         → last N readings all servers
  GET  /api/history/{sid}   → last N readings one server
  GET  /api/alerts          → recent alert events log
  POST /api/trigger         → manual collection
"""

from contextlib import asynccontextmanager
from collections import deque
from datetime import datetime

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from data_generator import generate_all_servers
from anomaly_detector import analyze, AnalysisResult
from email_alerts import send_alert

MAX_HISTORY = 288   # 24h at 5-min intervals
_history: dict[str, deque] = {s: deque(maxlen=MAX_HISTORY) for s in ["S1","S2","S3"]}
_latest:  dict[str, dict]  = {}
_alerts:  deque            = deque(maxlen=200)   # global alert log

_last_alert_sent: dict[str, datetime | None] = {"S1":None,"S2":None,"S3":None}
ALERT_COOLDOWN_MINUTES = 15

# Sustained tracking: count consecutive alert readings per server
_alert_streak: dict[str, int] = {"S1":0,"S2":0,"S3":0}
SUSTAINED_THRESHOLD = 3   # 3 consecutive = 15 min sustained


def _can_email(sid: str) -> bool:
    last = _last_alert_sent.get(sid)
    return last is None or (datetime.now()-last).total_seconds()/60 >= ALERT_COOLDOWN_MINUTES


def _health_score(reading: dict, status: str) -> int:
    """0-100 health score. 100 = perfect, 0 = critical."""
    if status == "CRITICAL": base = 20
    elif status == "WARNING": base = 55
    else: base = 90

    # Deduct for high temp
    temp = reading.get("cpu_temp_celsius", 40)
    if temp > 80: base -= 15
    elif temp > 70: base -= 8

    # Deduct for high power
    power = reading.get("total_power_w", 0)
    if power > 300: base -= 15
    elif power > 250: base -= 8

    return max(0, min(100, base))


def _enrich(reading: dict, result: AnalysisResult) -> dict:
    return {
        "server_id":              reading["server_id"],
        "server_type":            reading.get("server_type",""),
        "timestamp":              reading["timestamp"],
        "is_busy_hour":           reading.get("is_busy_hour",0),
        "cpu_utilization_pct":    reading.get("cpu_utilization_pct",0),
        "memory_utilization_pct": reading.get("memory_utilization_pct",0),
        "cpu_temp_celsius":       reading.get("cpu_temp_celsius",0),
        "disk_io_mbps":           reading.get("disk_io_mbps",0),
        "network_io_mbps":        reading.get("network_io_mbps",0),
        "active_requests":        reading.get("active_requests",0),
        "cpu_power_w":            reading.get("cpu_power_w",0),
        "memory_power_w":         reading.get("memory_power_w",0),
        "storage_power_w":        reading.get("storage_power_w",0),
        "cooling_power_w":        reading.get("cooling_power_w",0),
        "total_power_w":          reading.get("total_power_w",0),
        "anomaly_type":           reading.get("anomaly_type","none"),
        "overall_status":         result.overall_status,
        "rf_label":               result.rf_label,
        "confidence":             result.confidence,
        "is_alert":               result.is_alert,
        "sustained_alert":        result.sustained_alert,
        "explanation":            result.explanation,
        "health_score":           _health_score(reading, result.overall_status),
        "suggestions":            result.suggestions,
        "components": [
            {
                "name":          c.name,
                "value_w":       c.value_w,
                "baseline_w":    c.baseline_w,
                "deviation_pct": c.deviation_pct,
                "status":        c.status,
                "suggestions":   c.suggestions,
            }
            for c in result.components
        ],
        "trend_prediction": result.trend_prediction,
    }


async def collect_and_analyze():
    now = datetime.now().strftime("%H:%M:%S")
    print(f"\n[{now}] Collecting data for all servers...")
    readings = generate_all_servers()

    for reading in readings:
        sid     = reading["server_id"]
        hist    = list(_history[sid])
        result  = analyze(reading, history=hist)
        enriched= _enrich(reading, result)

        _history[sid].append(enriched)
        _latest[sid]  = enriched

        # Update alert streak
        if result.is_alert:
            _alert_streak[sid] += 1
        else:
            _alert_streak[sid]  = 0

        icon = {"NORMAL":"✅","WARNING":"⚠️","CRITICAL":"🚨"}.get(result.overall_status,"?")
        print(f"  {icon} {sid}: CPU={reading['cpu_utilization_pct']}%  "
              f"Mem={reading['memory_utilization_pct']}%  "
              f"Power={reading['total_power_w']}W  "
              f"Temp={reading['cpu_temp_celsius']}°C  "
              f"→ {result.overall_status} ({result.confidence:.0f}%)"
              + (" [SUSTAINED]" if result.sustained_alert else ""))

        if result.is_alert:
            _alerts.append({
                "timestamp":   reading["timestamp"],
                "server_id":   sid,
                "status":      result.overall_status,
                "explanation": result.explanation,
                "sustained":   result.sustained_alert,
                "health_score":enriched["health_score"],
            })

        # Email with cooldown
        if result.is_alert and _can_email(sid):
            sent = send_alert(result, reading["timestamp"])
            if sent:
                _last_alert_sent[sid] = datetime.now()


scheduler = AsyncIOScheduler()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await collect_and_analyze()
    scheduler.add_job(collect_and_analyze, "interval", minutes=5, id="collect", replace_existing=True)
    scheduler.start()
    print("\n[SCHEDULER] Auto-collection every 5 minutes.\n")
    yield
    scheduler.shutdown()


app = FastAPI(title="Power Emergency Monitor API", version="3.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
def health():
    return {"status":"ok","time":datetime.now().isoformat(),"servers":list(_latest.keys())}


@app.get("/api/status")
def get_status():
    if not _latest:
        raise HTTPException(503, "No data yet — try again in a moment.")
    servers      = list(_latest.values())
    alert_count  = sum(1 for s in servers if s["is_alert"])
    total_power  = sum(s["total_power_w"] for s in servers)
    avg_health   = round(sum(s["health_score"] for s in servers) / len(servers))
    return {
        "collected_at": datetime.now().isoformat(),
        "summary": {
            "total_servers":  len(servers),
            "normal":         len(servers) - alert_count,
            "alerting":       alert_count,
            "total_power_w":  round(total_power,1),
            "avg_health_score": avg_health,
        },
        "servers": servers,
    }


@app.get("/api/history")
def get_history(limit: int = 50):
    return {sid: list(dq)[-limit:] for sid, dq in _history.items()}


@app.get("/api/history/{server_id}")
def get_server_history(server_id: str, limit: int = 50):
    sid = server_id.upper()
    if sid not in _history:
        raise HTTPException(404, f"Server '{sid}' not found.")
    return list(_history[sid])[-limit:]


@app.get("/api/alerts")
def get_alerts(limit: int = 50):
    alerts = list(_alerts)
    return {"count": len(alerts), "alerts": alerts[-limit:]}


@app.post("/api/trigger")
async def manual_trigger():
    await collect_and_analyze()
    return {"message":"Triggered.","servers":list(_latest.values())}


@app.get("/api/buffer-status")
def buffer_status():
    """How far through the 20% replay buffer each server is."""
    from data_generator import get_buffer_status
    return get_buffer_status()
