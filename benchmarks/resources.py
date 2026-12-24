"""Read host resource usage for the local UI."""

import shutil
from pathlib import Path
from threading import Lock


PROJECT_ROOT = Path(__file__).resolve().parent.parent
CPU_LOCK = Lock()
LAST_CPU_SAMPLE = None


def read_resources():
    """Return host usage; CPU needs two requests to calculate an interval."""
    global LAST_CPU_SAMPLE

    with open("/proc/stat", encoding="utf-8") as stat_file:
        fields = [int(value) for value in stat_file.readline().split()[1:9]]
    total = sum(fields)
    idle = fields[3] + fields[4]
    with CPU_LOCK:
        previous = LAST_CPU_SAMPLE
        LAST_CPU_SAMPLE = (total, idle)
    cpu_percent = None
    if previous and total > previous[0]:
        cpu_percent = round(100 * (1 - (idle - previous[1]) / (total - previous[0])), 1)

    with open("/proc/meminfo", encoding="utf-8") as memory_file:
        memory = {}
        for line in memory_file:
            parts = line.split()
            if len(parts) >= 2:
                memory[parts[0].rstrip(":")] = int(parts[1]) * 1024
    disk = shutil.disk_usage(PROJECT_ROOT)
    return {
        "scope": "host",
        "cpu_percent": cpu_percent,
        "memory_total": memory["MemTotal"],
        "memory_used": memory["MemTotal"] - memory["MemAvailable"],
        "swap_total": memory["SwapTotal"],
        "swap_used": memory["SwapTotal"] - memory["SwapFree"],
        "disk_total": disk.total,
        "disk_free": disk.free,
    }
