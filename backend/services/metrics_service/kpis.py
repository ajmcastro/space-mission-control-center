"""Operations KPIs (V5) — pure calculations over data the mission already records.

- Science return rate: samples collected per full charge (`max_battery` units) consumed.
- Plan adherence: share of executed commands that were steps of a ground-approved plan
  (the rest are onboard deviations: detours, hazard reroutes, FPS replans and recovery moves).
- Uptime: share of each rover's operating span (first to last telemetry, or until now
  while it is still disabled) not spent stuck, comm-lost or in safe mode.
- Terrain coverage: share of grid cells a rover has visited at least once.
"""
from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class Interval:
    start: datetime
    end: datetime


def battery_consumed(start: float, readings: list[float]) -> float:
    """Sum of every drop in a battery series; recharges are not negative consumption."""
    total, prev = 0.0, start
    for b in readings:
        if b < prev:
            total += prev - b
        prev = b
    return round(total, 1)


def rate_per(count: float, consumed: float, per: float) -> float | None:
    return round(count * per / consumed, 2) if consumed > 0 else None


def pct(part: float, whole: float) -> float | None:
    return round(part * 100.0 / whole, 1) if whole > 0 else None


def covered_seconds(intervals: list[Interval], window: Interval) -> float:
    """Total time inside `window` covered by the (possibly overlapping) intervals."""
    clipped = sorted(
        (max(i.start, window.start), min(i.end, window.end))
        for i in intervals
        if i.end > window.start and i.start < window.end
    )
    total = 0.0
    cur_s: datetime | None = None
    cur_e: datetime | None = None
    for s, e in clipped:
        if e <= s:
            continue
        if cur_e is None or s > cur_e:
            if cur_s is not None and cur_e is not None:
                total += (cur_e - cur_s).total_seconds()
            cur_s, cur_e = s, e
        elif e > cur_e:
            cur_e = e
    if cur_s is not None and cur_e is not None:
        total += (cur_e - cur_s).total_seconds()
    return total


def downtime_intervals(
    disabling_anomalies: list[tuple[datetime, datetime | None]],
    safe_mode_entries: list[datetime],
    recoveries: list[datetime],
    now: datetime,
    still_down: bool,
) -> list[Interval]:
    """Intervals a rover was out of service.

    A disabling anomaly (wheel stuck, geyser halt, comm loss) runs until it is resolved.
    Safe mode runs from entry to the next ground recovery; an open one runs until `now`
    if the rover is still disabled, otherwise it is closed by the next recovery we know of.
    """
    out: list[Interval] = []
    for start, end in disabling_anomalies:
        out.append(Interval(start, end or (now if still_down else start)))
    for entry in safe_mode_entries:
        exit_at = next((r for r in sorted(recoveries) if r >= entry), None)
        out.append(Interval(entry, exit_at or (now if still_down else entry)))
    return out


def paired_intervals(starts: list[datetime], ends: list[datetime], now: datetime) -> list[Interval]:
    """Intervals from start events closed by the next end event (for example contact lost →
    restored). A start with no later end is still open and runs until `now`."""
    out: list[Interval] = []
    ends = sorted(ends)
    for start in sorted(starts):
        end = next((e for e in ends if e >= start), None)
        out.append(Interval(start, end or now))
    return out
