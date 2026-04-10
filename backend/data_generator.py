"""
data_generator.py — Replay Buffer Reader

Instead of generating synthetic data, this module replays rows from
replay_buffer.csv — the 20% test split that the RF model was never
trained on. This means every prediction is genuinely unseen data.

Behaviour:
  - Loads replay_buffer.csv once at import time
  - Maintains a per-server cursor (pointer to current row)
  - Each call to get_next_reading(server_id) advances the cursor by 1
  - When a server's rows are exhausted, it loops back to the start
  - generate_all_servers() returns one reading per server

The timestamp in the returned reading is replaced with NOW so the
dashboard always shows a live-looking timestamp.
"""

import os
import pandas as pd
from datetime import datetime

_BUFFER_PATH = os.path.join(os.path.dirname(__file__), "replay_buffer.csv")

# Load once and split per server
_df = pd.read_csv(_BUFFER_PATH)
_SERVER_DATA: dict[str, pd.DataFrame] = {
    sid: _df[_df["server_id"] == sid].reset_index(drop=True)
    for sid in ["S1", "S2", "S3"]
}
_CURSORS: dict[str, int] = {"S1": 0, "S2": 0, "S3": 0}

print(f"[REPLAY] Buffer loaded: {len(_df)} rows total")
for sid, sdf in _SERVER_DATA.items():
    print(f"  {sid}: {len(sdf)} rows ({sdf['status'].value_counts().to_dict()})")


def get_next_reading(server_id: str) -> dict:
    """
    Return the next row for this server from the replay buffer.
    Advances internal cursor. Loops when exhausted.
    Timestamp is replaced with current time so dashboard looks live.
    """
    data   = _SERVER_DATA[server_id]
    idx    = _CURSORS[server_id]
    row    = data.iloc[idx]

    # Advance cursor (loop back at end)
    _CURSORS[server_id] = (idx + 1) % len(data)

    reading = row.to_dict()

    # Replace stored timestamp with NOW (live feel)
    reading["timestamp"] = datetime.now().isoformat()

    # Ensure correct types
    reading["is_busy_hour"]           = int(reading.get("is_busy_hour", 0))
    reading["active_requests"]        = int(reading.get("active_requests", 0))
    reading["cpu_utilization_pct"]    = float(reading.get("cpu_utilization_pct", 0))
    reading["memory_utilization_pct"] = float(reading.get("memory_utilization_pct", 0))
    reading["cpu_temp_celsius"]       = float(reading.get("cpu_temp_celsius", 0))
    reading["disk_io_mbps"]           = float(reading.get("disk_io_mbps", 0))
    reading["network_io_mbps"]        = float(reading.get("network_io_mbps", 0))
    reading["cpu_power_w"]            = float(reading.get("cpu_power_w", 0))
    reading["memory_power_w"]         = float(reading.get("memory_power_w", 0))
    reading["storage_power_w"]        = float(reading.get("storage_power_w", 0))
    reading["cooling_power_w"]        = float(reading.get("cooling_power_w", 0))
    reading["total_power_w"]          = float(reading.get("total_power_w", 0))

    # Add cursor info for transparency
    reading["replay_index"] = idx
    reading["replay_total"] = len(data)

    return reading


def generate_all_servers() -> list[dict]:
    """Return one next reading for each of S1, S2, S3."""
    return [get_next_reading(s) for s in ["S1", "S2", "S3"]]


def get_buffer_status() -> dict:
    """Return how far through the buffer each server is."""
    return {
        sid: {
            "current_index": _CURSORS[sid],
            "total_rows":    len(_SERVER_DATA[sid]),
            "progress_pct":  round(_CURSORS[sid] / len(_SERVER_DATA[sid]) * 100, 1),
        }
        for sid in ["S1", "S2", "S3"]
    }
