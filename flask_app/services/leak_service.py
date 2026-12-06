from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Dict, List, Optional

from models.domain import Alert, AlertObserver, Reading

ACTIVITY_ALLOWANCE_LITERS: Dict[str, float] = {
    "": 0.0,
    "none": 0.0,
    "washing_machine": 90.0,
    "cleaning": 75.0,
    "gardening": 130.0,
    "other": 80.0,
}

ACTIVITY_LABELS: Dict[str, str] = {
    "": "Not provided",
    "none": "No additional activity",
    "washing_machine": "Washing machine",
    "cleaning": "Cleaning",
    "gardening": "Gardening",
    "other": "Other activity",
}


@dataclass
class LeakThresholds:
    spike_percent_threshold: float = 30.0
    high_risk_percent_threshold: float = 60.0
    night_flow_threshold_lph: float = 12.0
    consecutive_abnormal_days: int = 2
    historical_z_threshold: float = 2.0


class AlertCollectorObserver(AlertObserver):
    def __init__(self) -> None:
        self.collected: List[Alert] = []

    def update(self, alert: Alert) -> None:
        self.collected.append(alert)


def compute_occupancy_factor(
    people_at_home: Optional[int], household_size: Optional[int]
) -> float:
    if people_at_home is None or not household_size or household_size <= 0:
        return 1.0
    ratio = float(people_at_home) / float(household_size)
    raw = 0.35 + 0.65 * ratio
    return round(min(max(raw, 0.45), 1.35), 3)


def _learn_baseline(
    reading: Reading,
    prior_readings: List[Reading],
    predicted_by_date: Dict[str, float],
    household_size: Optional[int],
) -> Dict[str, float]:
    forecast_val = predicted_by_date.get(reading.date)
    if len(prior_readings) >= 3:
        prior_vols = sorted(p.get_daily_volume_liters() for p in prior_readings)
        trim_count = max(2, int(len(prior_vols) * 0.85))
        trimmed = prior_vols[:trim_count]
        trimmed_mean = sum(trimmed) / len(trimmed)
        cutoff = trimmed[-1] * 1.15

        same_cadence = [
            p.get_daily_volume_liters()
            for p in prior_readings
            if p.is_weekend() == reading.is_weekend() and p.get_daily_volume_liters() <= cutoff
        ]
        cadence_avg = sum(same_cadence) / len(same_cadence) if len(same_cadence) >= 2 else trimmed_mean
        base_expected = (cadence_avg * 0.6 + forecast_val * 0.4) if forecast_val is not None else cadence_avg
        var = sum((v - trimmed_mean) ** 2 for v in trimmed) / len(trimmed)
        baseline_std = max(math.sqrt(var), base_expected * 0.08, 18.0)
    else:
        base_expected = forecast_val if forecast_val is not None else reading.get_daily_volume_liters()
        baseline_std = max(base_expected * 0.1, 20.0)

    occ_factor = compute_occupancy_factor(reading.people_at_home, household_size)
    learned_expected = round(base_expected * occ_factor, 1)
    expected_min = round(max(20.0, learned_expected - 1.25 * baseline_std), 1)
    expected_max = round(max(learned_expected * 1.2, learned_expected + 1.5 * baseline_std), 1)
    return {
        "base_expected": round(base_expected, 1),
        "learned_expected": learned_expected,
        "expected_min": expected_min,
        "expected_max": expected_max,
        "baseline_std": baseline_std,
    }


class LeakDetector:
    """Subject (Observable) in the Observer Pattern for Possible Leak analysis."""

    def __init__(self, thresholds: Optional[LeakThresholds] = None) -> None:
        self._observers: List[AlertObserver] = []
        self.thresholds = thresholds or LeakThresholds()

    def attach(self, observer: AlertObserver) -> None:
        if observer not in self._observers:
            self._observers.append(observer)

    def detach(self, observer: AlertObserver) -> None:
        self._observers = [o for o in self._observers if o is not observer]

    def notify(self, alert: Alert) -> None:
        for observer in self._observers:
            observer.update(alert)

    def analyze_readings(
        self,
        user_id: int,
        readings: List[Reading],
        predicted_by_date: Dict[str, float],
        household_size: Optional[int] = None,
    ) -> Dict:
        sorted_r = sorted(readings, key=lambda r: (r.date, r.id))
        if not sorted_r:
            return {
                "overall_risk_level": "Normal",
                "active_alerts_count": 0,
                "generated_alerts": [],
                "pending_context_readings": [],
                "last_analyzed_date": None,
            }

        collector = AlertCollectorObserver()
        self.attach(collector)

        pending_context: List[Dict] = []
        consecutive_elevated = 0

        for idx, r in enumerate(sorted_r):
            prior = sorted_r[:idx]
            actual_daily = r.get_daily_volume_liters()
            learned = _learn_baseline(r, prior, predicted_by_date, household_size)

            base_expected = learned["base_expected"]
            learned_expected = learned["learned_expected"]
            expected_min = learned["expected_min"]
            expected_max = learned["expected_max"]
            baseline_std = learned["baseline_std"]

            allowance = ACTIVITY_ALLOWANCE_LITERS.get(r.activity_context, 0.0)
            adjusted_expected = round(learned_expected + allowance, 1)
            adjusted_max = round(expected_max + allowance, 1)

            raw_diff = round(actual_daily - learned_expected, 1)
            raw_dev_pct = ((actual_daily - learned_expected) / learned_expected) * 100.0 if learned_expected > 0 else 0.0
            adj_dev_pct = ((actual_daily - adjusted_expected) / adjusted_expected) * 100.0 if adjusted_expected > 0 else 0.0
            adj_z = (actual_daily - adjusted_expected) / baseline_std

            night_elevated = r.night_flow_lph >= self.thresholds.night_flow_threshold_lph
            night_severe = r.night_flow_lph >= self.thresholds.night_flow_threshold_lph * 1.6
            raw_spike = raw_dev_pct >= self.thresholds.spike_percent_threshold and actual_daily > expected_max
            adj_spike = adj_dev_pct >= self.thresholds.spike_percent_threshold and actual_daily > adjusted_max
            high_spike = adj_dev_pct >= self.thresholds.high_risk_percent_threshold
            stat_outlier = len(prior) >= 6 and adj_z >= self.thresholds.historical_z_threshold

            reduced_occ = (
                r.people_at_home is not None
                and household_size is not None
                and r.people_at_home < household_size
            )
            reduced_occ_excess = (
                reduced_occ
                and actual_daily >= base_expected * 0.88
                and adj_dev_pct >= self.thresholds.spike_percent_threshold
            )

            has_context = r.activity_context != ""
            explained_by_activity = (
                has_context
                and r.activity_context != "none"
                and not adj_spike
                and not night_elevated
            )

            if (adj_spike or night_elevated or stat_outlier or reduced_occ_excess) and not explained_by_activity:
                consecutive_elevated += 1
            else:
                consecutive_elevated = 0

            consecutive_pattern = consecutive_elevated >= self.thresholds.consecutive_abnormal_days

            if explained_by_activity and not consecutive_pattern:
                continue

            if not (raw_spike or adj_spike or night_elevated or stat_outlier or consecutive_pattern or reduced_occ_excess):
                continue

            isolated_moderate_day_spike = (
                (raw_spike or reduced_occ_excess)
                and not has_context
                and not night_elevated
                and not consecutive_pattern
                and not high_spike
            )
            if isolated_moderate_day_spike:
                pending_context.append({
                    "reading_id": r.id,
                    "date": r.date,
                    "actual_liters": round(actual_daily, 1),
                    "expected_liters": learned_expected,
                    "expected_min_liters": expected_min,
                    "expected_max_liters": expected_max,
                    "difference_liters": raw_diff,
                    "deviation_percent": round(raw_dev_pct, 1),
                    "night_flow_lph": round(r.night_flow_lph, 1),
                    "people_at_home": r.people_at_home,
                    "prompt_message": "Unusual water usage detected. Was there any additional activity today?",
                })
                continue

            multi_confirmed = (
                night_elevated
                or consecutive_pattern
                or high_spike
                or (adj_spike and r.activity_context == "none")
                or (adj_spike and stat_outlier)
                or reduced_occ_excess
            )
            if not multi_confirmed:
                continue

            rules: List[str] = []
            reasons: List[str] = []
            patterns: List[str] = []

            if night_elevated:
                rules.append("Continuous Nighttime Flow")
                patterns.append("Continuous overnight flow")
                reasons.append(
                    f"Suspected Leak: continuous overnight flow reached {r.night_flow_lph:.1f} L/h "
                    f"(limit {self.thresholds.night_flow_threshold_lph:.1f} L/h) while taps should be closed."
                )

            if adj_spike:
                rules.append("Expected vs Actual Surge")
                patterns.append(
                    f"High usage despite reduced occupancy ({r.people_at_home} of {household_size} at home)"
                    if reduced_occ_excess
                    else "Consumption far above learned pattern"
                )
                if allowance > 0:
                    reasons.append(
                        f"Possible Leak: daily usage of {actual_daily:.0f} L exceeded learned baseline ({learned_expected:.0f} L, "
                        f"range {expected_min:.0f}–{expected_max:.0f} L) and remained {adj_dev_pct:.1f}% above normal even after "
                        f"accounting for {ACTIVITY_LABELS.get(r.activity_context, r.activity_context)} (+{allowance:.0f} L)."
                    )
                else:
                    reasons.append(
                        f"Possible Leak: daily usage of {actual_daily:.0f} L exceeded expected {learned_expected:.0f} L "
                        f"(range {expected_min:.0f}–{expected_max:.0f} L) by {raw_diff:.0f} L (+{raw_dev_pct:.1f}%)."
                    )

            if consecutive_pattern:
                rules.append("Multi-Period Sustained Elevation")
                patterns.append(f"Sustained elevation ({consecutive_elevated} consecutive days)")
                reasons.append(
                    f"Possible Leak: elevated usage continued across {consecutive_elevated} consecutive periods."
                )

            if r.activity_context == "none":
                patterns.append("No extra activity reported")
                reasons.append("Confirmed no additional household activity occurred.")

            if stat_outlier and not adj_spike:
                rules.append("Historical Variance Outlier")
                patterns.append("Outlier vs historical pattern")
                reasons.append(
                    f"Suspected Leak: usage sits {adj_z:.1f} sigma above learned baseline ({learned_expected:.0f} L/day)."
                )

            risk_level = "Low Risk"
            if high_spike or night_severe or (consecutive_pattern and night_elevated and adj_spike):
                risk_level = "High Risk"
            elif (adj_spike and night_elevated) or consecutive_pattern or night_elevated or adj_spike:
                risk_level = "Medium Risk"

            if night_elevated:
                action = (
                    "Check toilet cistern flapper valves and shut off taps overnight, "
                    "then compare meter readings before sleep and in the morning."
                )
            elif high_spike:
                action = (
                    "Inspect outdoor valves, pressurized pipes, and water heater relief valves "
                    "for a burst or stuck shutoff."
                )
            else:
                action = (
                    "Check under-sink plumbing joints, outdoor hoses, and toilet tanks, "
                    "and log your next meter reading within 24 hours."
                )

            alert = Alert(
                id=0,
                user_id=user_id,
                date=r.date,
                risk_level=risk_level,
                rule_triggered=" + ".join(rules),
                reason=" ".join(reasons),
                expected_liters=learned_expected,
                expected_min_liters=expected_min,
                expected_max_liters=expected_max,
                difference_liters=raw_diff,
                actual_liters=round(actual_daily, 1),
                night_flow_lph=round(r.night_flow_lph, 1),
                abnormal_pattern=" · ".join(patterns),
                activity_context=r.activity_context,
                recommended_action=action,
                status="Active",
            )
            self.notify(alert)

        self.detach(collector)

        recent_cutoff = sorted_r[max(0, len(sorted_r) - 14)].date
        recent_alerts = [a for a in collector.collected if a.date >= recent_cutoff]
        overall = "Normal"
        if any(a.risk_level == "High Risk" for a in recent_alerts):
            overall = "High Risk"
        elif any(a.risk_level == "Medium Risk" for a in recent_alerts):
            overall = "Medium Risk"
        elif any(a.risk_level == "Low Risk" for a in recent_alerts):
            overall = "Low Risk"

        return {
            "overall_risk_level": overall,
            "active_alerts_count": len(collector.collected),
            "generated_alerts": collector.collected,
            "pending_context_readings": list(reversed(pending_context)),
            "last_analyzed_date": sorted_r[-1].date,
        }
