"""
anomaly_detector.py
Random Forest classifier + component-level explanations + fix suggestions.

Outputs:
  - overall_status: NORMAL / WARNING / CRITICAL
  - rf_label: normal / warning / critical
  - confidence: 0-100%
  - component_analysis: per-component power vs baseline with % deviation
  - suggestions: actionable fix per over-consuming component
  - trend_prediction: projected status in next 5 min
  - sustained_alert: True if same server has been alerting for 15+ min non-busy
"""

import pickle
import os
import pandas as pd
from dataclasses import dataclass, field
from datetime import datetime

_MODEL_PATH = os.path.join(os.path.dirname(__file__), "rf_model.pkl")
with open(_MODEL_PATH, "rb") as _f:
    _bundle   = pickle.load(_f)
_rf       = _bundle["model"]
_encoder  = _bundle["encoder"]
_features = _bundle["features"]
_baselines= _bundle["baselines"]

RF_TO_STATUS = {"normal":"NORMAL","warning":"WARNING","critical":"CRITICAL"}
STATUS_RANK  = {"NORMAL":0,"WARNING":1,"CRITICAL":2}

# ── Component fix suggestions ─────────────────────────────────────────────────
COMPONENT_FIXES = {
    "cpu_power_w": [
        "Throttle or migrate high-CPU processes to reduce processor load",
        "Enable CPU frequency scaling (governor: powersave) during off-peak hours",
        "Check for runaway processes consuming excess CPU cycles",
        "Consider load balancing — distribute workload to less-loaded servers",
        "Review scheduled jobs or batch tasks that may be stacking up",
    ],
    "memory_power_w": [
        "Identify memory-hungry processes and restart or limit them",
        "Enable memory compression or swap to reduce active RAM pressure",
        "Check for memory leaks in long-running applications",
        "Review cache size limits — reduce if memory is being over-allocated",
        "Consider upgrading to lower-power DDR5 RAM modules",
    ],
    "storage_power_w": [
        "Identify high disk I/O processes and schedule them off-peak",
        "Enable disk write caching to reduce physical I/O operations",
        "Move frequently accessed data to SSD to reduce mechanical disk spin-up",
        "Check for excessive logging or database full-table scans",
        "Archive or compress old data to reduce active disk usage",
    ],
    "cooling_power_w": [
        "Check airflow and clean dust filters — blocked airflow forces fans to work harder",
        "Reduce CPU/GPU load to bring temperatures down and ease cooling demand",
        "Verify ambient room temperature — data center cooling may need adjustment",
        "Check thermal paste on CPU heatsink — degraded paste causes excess heat",
        "Implement hot/cold aisle containment if not already in place",
    ],
}

ANOMALY_TYPE_FIXES = {
    "cpu_spike":          "Investigate spike cause: scheduled job, traffic surge, or runaway process. Consider auto-scaling.",
    "power_surge":        "Multiple components spiking simultaneously — possible hardware fault or unplanned workload. Inspect immediately.",
    "memory_leak":        "Memory growing without release — restart suspect service or apply patch. Monitor heap usage.",
    "nonbusy_sustained":  "Sustained high load during off-hours — this is unexpected. Check for unauthorized processes or scheduled tasks running too long.",
}


@dataclass
class ComponentInfo:
    name:       str
    value_w:    float
    baseline_w: float
    deviation_pct: float
    status:     str     # NORMAL / HIGH / CRITICAL
    suggestions: list[str]


@dataclass
class AnalysisResult:
    server_id:        str
    overall_status:   str
    rf_label:         str
    confidence:       float
    anomaly_type:     str
    explanation:      str
    components:       list[ComponentInfo] = field(default_factory=list)
    suggestions:      list[str]          = field(default_factory=list)
    trend_prediction: dict               = field(default_factory=dict)
    sustained_alert:  bool               = False

    @property
    def is_alert(self) -> bool:
        return self.overall_status in ("WARNING","CRITICAL")


def _component_status(deviation_pct: float) -> str:
    if deviation_pct > 40:   return "CRITICAL"
    if deviation_pct > 20:   return "HIGH"
    return "NORMAL"


def _build_explanation(reading: dict, rf_label: str, components: list[ComponentInfo]) -> str:
    anomaly = reading.get("anomaly_type","none")
    busy    = reading.get("is_busy_hour", 0)
    cpu     = reading.get("cpu_utilization_pct", 0)
    mem     = reading.get("memory_utilization_pct", 0)
    temp    = reading.get("cpu_temp_celsius", 0)
    total   = reading.get("total_power_w", 0)

    if rf_label == "normal":
        return f"All systems operating within normal parameters. Total draw: {total}W."

    over = [c for c in components if c.status != "NORMAL"]
    parts = []

    if cpu > 90:
        parts.append(f"CPU critically overloaded at {cpu}%")
    elif cpu > 80:
        parts.append(f"CPU under heavy load at {cpu}%")

    if mem > 85:
        parts.append(f"memory pressure critical at {mem}%")
    elif mem > 75:
        parts.append(f"memory usage elevated at {mem}%")

    if temp > 85:
        parts.append(f"CPU temperature dangerously high at {temp}°C")
    elif temp > 75:
        parts.append(f"CPU running hot at {temp}°C")

    for c in over:
        parts.append(f"{c.name.replace('_power_w','').upper()} power {c.deviation_pct:+.0f}% above baseline ({c.value_w}W vs {c.baseline_w}W normal)")

    if anomaly != "none":
        parts.append(ANOMALY_TYPE_FIXES.get(anomaly,""))

    base = f"{'[BUSY HOUR] ' if busy else '[OFF-HOURS] '}Anomaly detected — "
    return base + "; ".join(parts) + f". Total server draw: {total}W."


def analyze(reading: dict, history: list[dict] | None = None) -> AnalysisResult:
    sid = reading["server_id"]

    try:
        server_enc = int(_encoder.transform([sid])[0])
    except Exception:
        server_enc = 0

    X = pd.DataFrame([[
        server_enc,
        reading.get("is_busy_hour", 0),
        reading.get("cpu_utilization_pct", 0),
        reading.get("memory_utilization_pct", 0),
        reading.get("cpu_temp_celsius", 0),
        reading.get("disk_io_mbps", 0),
        reading.get("network_io_mbps", 0),
        reading.get("active_requests", 0),
        reading.get("cpu_power_w", 0),
        reading.get("memory_power_w", 0),
        reading.get("storage_power_w", 0),
        reading.get("cooling_power_w", 0),
        reading.get("total_power_w", 0),
    ]], columns=_features)

    rf_label   = _rf.predict(X)[0]
    confidence = float(max(_rf.predict_proba(X)[0])) * 100
    status     = RF_TO_STATUS.get(rf_label, "NORMAL")

    # ── Component analysis vs baseline ────────────────────────────────────────
    baseline  = _baselines.get(sid, {})
    comp_keys = ["cpu_power_w","memory_power_w","storage_power_w","cooling_power_w"]
    components: list[ComponentInfo] = []
    all_suggestions: list[str] = []

    for key in comp_keys:
        val  = reading.get(key, 0)
        base = baseline.get(key, {})
        b_mean = base.get("mean", val)
        dev    = ((val - b_mean) / b_mean * 100) if b_mean else 0
        cstat  = _component_status(dev)
        fixes  = COMPONENT_FIXES.get(key, [])[:2] if cstat != "NORMAL" else []

        components.append(ComponentInfo(
            name=key, value_w=val, baseline_w=b_mean,
            deviation_pct=round(dev,1), status=cstat, suggestions=fixes,
        ))
        if fixes:
            all_suggestions.extend(fixes)

    anomaly_type = reading.get("anomaly_type","none")
    if anomaly_type != "none" and anomaly_type in ANOMALY_TYPE_FIXES:
        all_suggestions.insert(0, ANOMALY_TYPE_FIXES[anomaly_type])

    explanation = _build_explanation(reading, rf_label, components)

    # ── Trend prediction (last 3 readings slope) ──────────────────────────────
    trend = {}
    if history and len(history) >= 3:
        recent = history[-3:]
        for metric in ["total_power_w","cpu_utilization_pct"]:
            vals  = [r.get(metric,0) for r in recent]
            slope = vals[-1] - vals[0]
            proj  = vals[-1] + slope
            trend[metric] = {
                "current": vals[-1], "projected": round(proj,1), "slope": round(slope,1),
                "direction": "rising" if slope > 3 else ("falling" if slope < -3 else "stable"),
            }

    # ── Sustained alert during non-busy hours ─────────────────────────────────
    sustained = False
    if history and len(history) >= 3 and not reading.get("is_busy_hour", 0):
        recent_statuses = [r.get("overall_status","NORMAL") for r in history[-3:]]
        sustained = all(s in ("WARNING","CRITICAL") for s in recent_statuses)

    return AnalysisResult(
        server_id=sid,
        overall_status=status,
        rf_label=rf_label,
        confidence=round(confidence,1),
        anomaly_type=anomaly_type,
        explanation=explanation,
        components=components,
        suggestions=list(dict.fromkeys(all_suggestions)),  # deduplicate
        trend_prediction=trend,
        sustained_alert=sustained,
    )
