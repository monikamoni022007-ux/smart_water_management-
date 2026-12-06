from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

ALLOWED_ACTIVITY_CONTEXTS = (
    "",
    "washing_machine",
    "cleaning",
    "gardening",
    "other",
    "none",
)


@dataclass
class User:
    id: int
    name: str
    email: str
    household_name: str
    household_size: int
    created_at: str = ""

    def get_meter_id(self) -> str:
        return f"WM-{self.id:04d}"

    def recommended_daily_target(self) -> float:
        return float(self.household_size * 105)


@dataclass
class Reading:
    id: int
    user_id: int
    meter_id: str
    date: str
    volume_liters: float
    night_flow_lph: float
    source: str = "manual"
    notes: str = ""
    reading_mode: str = "daily"
    meter_reading_liters: Optional[float] = None
    previous_meter_reading_liters: Optional[float] = None
    interval_days: int = 1
    activity_context: str = ""
    people_at_home: Optional[int] = None
    created_at: str = ""

    def is_weekend(self) -> bool:
        dt = datetime.strptime(self.date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        return dt.weekday() >= 5

    def day_of_week(self) -> int:
        dt = datetime.strptime(self.date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        return (dt.weekday() + 1) % 7

    def get_daily_volume_liters(self) -> float:
        if self.interval_days <= 1:
            return float(self.volume_liters)
        return round(float(self.volume_liters) / float(self.interval_days), 1)

    @staticmethod
    def compute_consumption_from_meter(current_meter: float, previous_meter: float) -> float:
        if previous_meter < 0 or current_meter < 0:
            raise ValueError("Meter readings cannot be negative.")
        if current_meter <= previous_meter:
            raise ValueError("Latest meter reading must be greater than the previous meter reading.")
        return round(float(current_meter) - float(previous_meter), 1)

    @staticmethod
    def validate_input(
        date_str: str,
        volume_liters: Optional[float],
        night_flow_lph: float,
        notes: str = "",
        reading_mode: str = "daily",
        meter_reading_liters: Optional[float] = None,
        previous_meter_reading_liters: Optional[float] = None,
        interval_days: int = 1,
        activity_context: str = "",
        people_at_home: Optional[int] = None,
    ) -> Tuple[bool, List[str]]:
        errors: List[str] = []
        try:
            datetime.strptime(date_str, "%Y-%m-%d")
        except (TypeError, ValueError):
            errors.append("Date must be a valid YYYY-MM-DD value.")

        mode = "cumulative" if reading_mode == "cumulative" else "daily"
        if mode == "cumulative":
            if meter_reading_liters is None or meter_reading_liters <= 0:
                errors.append("Current cumulative meter reading must be a positive number.")
            if previous_meter_reading_liters is None or previous_meter_reading_liters < 0:
                errors.append("Previous meter reading is required for cumulative calculation.")
            if meter_reading_liters is not None and previous_meter_reading_liters is not None:
                if meter_reading_liters <= previous_meter_reading_liters:
                    errors.append("Latest meter reading must be greater than the previous meter reading.")
                else:
                    diff = meter_reading_liters - previous_meter_reading_liters
                    days = max(1, int(interval_days or 1))
                    if diff <= 0 or (diff / days) > 50000:
                        errors.append("Calculated daily water volume must be between 1 and 50,000 liters.")
        else:
            if volume_liters is None or volume_liters <= 0 or volume_liters > 50000:
                errors.append("Water volume must be between 1 and 50,000 liters.")

        if night_flow_lph is None or night_flow_lph < 0 or night_flow_lph > 2000:
            errors.append("Nighttime flow must be between 0 and 2,000 L/h.")

        if activity_context not in ALLOWED_ACTIVITY_CONTEXTS:
            errors.append("Activity context value is not recognized.")

        if people_at_home is not None:
            if not isinstance(people_at_home, int) or people_at_home < 1 or people_at_home > 20:
                errors.append("People at home must be a whole number between 1 and 20.")

        if notes and len(notes) > 240:
            errors.append("Notes must be 240 characters or fewer.")

        return (len(errors) == 0, errors)

    def to_dict(self) -> Dict:
        return asdict(self)


class Sensor(ABC):
    """Abstract base class for simulated water sensors."""

    def __init__(self, sensor_id: str, location: str, unit: str = "Liters") -> None:
        self.sensor_id = sensor_id
        self.location = location
        self.unit = unit

    @abstractmethod
    def validate(self) -> bool:
        pass

    @abstractmethod
    def capture_reading(
        self,
        reading_id: int,
        user_id: int,
        meter_id: str,
        date_str: str,
        volume_liters: float,
        night_flow_lph: float,
        source: str = "manual",
        notes: str = "",
        reading_mode: str = "daily",
        meter_reading_liters: Optional[float] = None,
        previous_meter_reading_liters: Optional[float] = None,
        interval_days: int = 1,
        activity_context: str = "",
        people_at_home: Optional[int] = None,
    ) -> Reading:
        pass


class FlowSensor(Sensor):
    """Software-simulated volumetric flow sensor."""

    def __init__(
        self,
        sensor_id: str = "SIM-FLOW-01",
        location: str = "Main Supply Line (Software Simulation)",
        pipe_diameter_mm: int = 25,
        max_rated_flow_lph: float = 2500.0,
    ) -> None:
        super().__init__(sensor_id, location, "Liters")
        self.pipe_diameter_mm = pipe_diameter_mm
        self.max_rated_flow_lph = max_rated_flow_lph

    def validate(self) -> bool:
        return self.pipe_diameter_mm > 0 and self.max_rated_flow_lph > 0 and bool(self.sensor_id.strip())

    def capture_reading(
        self,
        reading_id: int,
        user_id: int,
        meter_id: str,
        date_str: str,
        volume_liters: float,
        night_flow_lph: float,
        source: str = "manual",
        notes: str = "",
        reading_mode: str = "daily",
        meter_reading_liters: Optional[float] = None,
        previous_meter_reading_liters: Optional[float] = None,
        interval_days: int = 1,
        activity_context: str = "",
        people_at_home: Optional[int] = None,
    ) -> Reading:
        if not self.validate():
            raise ValueError(f"FlowSensor {self.sensor_id} configuration is invalid.")
        valid, errors = Reading.validate_input(
            date_str,
            volume_liters,
            night_flow_lph,
            notes,
            reading_mode,
            meter_reading_liters,
            previous_meter_reading_liters,
            interval_days,
            activity_context,
            people_at_home,
        )
        if not valid:
            raise ValueError(" ".join(errors))
        return Reading(
            id=reading_id,
            user_id=user_id,
            meter_id=meter_id,
            date=date_str,
            volume_liters=round(float(volume_liters), 1),
            night_flow_lph=round(float(night_flow_lph), 1),
            source=source,
            notes=notes or "",
            reading_mode="cumulative" if reading_mode == "cumulative" else "daily",
            meter_reading_liters=round(float(meter_reading_liters), 1) if meter_reading_liters is not None else None,
            previous_meter_reading_liters=(
                round(float(previous_meter_reading_liters), 1)
                if previous_meter_reading_liters is not None
                else None
            ),
            interval_days=max(1, int(interval_days or 1)),
            activity_context=activity_context or "",
            people_at_home=people_at_home,
        )


class WaterMeter:
    """Composes a Sensor and manages historical water usage readings."""

    def __init__(
        self,
        meter_id: str,
        user_id: int,
        sensor: Optional[Sensor] = None,
        readings: Optional[List[Reading]] = None,
    ) -> None:
        self.meter_id = meter_id
        self.user_id = user_id
        self.sensor = sensor or FlowSensor(sensor_id=f"FS-{meter_id}")
        self.readings: List[Reading] = sorted(readings or [], key=lambda r: r.date)

    def get_latest_cumulative_reading(self) -> Optional[Dict]:
        cum = [r for r in self.readings if r.meter_reading_liters is not None]
        if not cum:
            return None
        cum.sort(key=lambda r: (r.date, r.id))
        latest = cum[-1]
        return {"meter_reading_liters": latest.meter_reading_liters, "date": latest.date}

    def record_usage(
        self,
        reading_id: int,
        date_str: str,
        volume_liters: Optional[float] = None,
        night_flow_lph: float = 2.0,
        source: str = "manual",
        notes: str = "",
        reading_mode: str = "daily",
        meter_reading_liters: Optional[float] = None,
        previous_meter_reading_liters: Optional[float] = None,
        interval_days: int = 1,
        activity_context: str = "",
        people_at_home: Optional[int] = None,
    ) -> Reading:
        resolved_vol = volume_liters
        prev_meter = previous_meter_reading_liters
        cov_days = max(1, int(interval_days or 1))
        if reading_mode == "cumulative" and meter_reading_liters is not None:
            if prev_meter is None:
                prior_cum = [r for r in self.readings if r.meter_reading_liters is not None and r.date < date_str]
                prior_cum.sort(key=lambda r: (r.date, r.id))
                if prior_cum:
                    prev = prior_cum[-1]
                    prev_meter = prev.meter_reading_liters
                    d1 = datetime.strptime(prev.date, "%Y-%m-%d").date()
                    d2 = datetime.strptime(date_str, "%Y-%m-%d").date()
                    if (d2 - d1).days >= 1:
                        cov_days = (d2 - d1).days
            if prev_meter is None:
                raise ValueError("Previous meter reading is required for the first cumulative reading.")
            resolved_vol = Reading.compute_consumption_from_meter(meter_reading_liters, prev_meter)

        reading = self.sensor.capture_reading(
            reading_id=reading_id,
            user_id=self.user_id,
            meter_id=self.meter_id,
            date_str=date_str,
            volume_liters=float(resolved_vol or 0),
            night_flow_lph=night_flow_lph,
            source=source,
            notes=notes,
            reading_mode=reading_mode,
            meter_reading_liters=meter_reading_liters,
            previous_meter_reading_liters=prev_meter,
            interval_days=cov_days,
            activity_context=activity_context,
            people_at_home=people_at_home,
        )
        self.readings.append(reading)
        self.readings.sort(key=lambda r: r.date)
        return reading

    def get_summary_metrics(self) -> Dict:
        if not self.readings:
            return {
                "total_readings": 0,
                "latest_date": None,
                "today_liters": 0.0,
                "latest_weekly_total_liters": 0.0,
                "latest_meter_reading_liters": None,
                "latest_meter_reading_date": None,
                "average_daily_liters": 0.0,
                "seven_day_average_liters": 0.0,
                "thirty_day_average_liters": 0.0,
                "weekday_average_liters": 0.0,
                "weekend_average_liters": 0.0,
                "std_dev_liters": 0.0,
                "total_volume_liters": 0.0,
            }

        sorted_r = sorted(self.readings, key=lambda r: r.date)
        total = sum(r.volume_liters for r in sorted_r)
        covered_days = sum(r.interval_days for r in sorted_r)
        avg = total / max(1, covered_days)
        last7 = sorted_r[-7:]
        last30 = sorted_r[-30:]
        last7_days = max(1, sum(r.interval_days for r in last7))
        last30_days = max(1, sum(r.interval_days for r in last30))
        weekdays = [r for r in sorted_r if not r.is_weekend()]
        weekends = [r for r in sorted_r if r.is_weekend()]
        daily_rates = [r.get_daily_volume_liters() for r in sorted_r]
        var = sum((v - avg) ** 2 for v in daily_rates) / len(daily_rates)
        weekly = self.get_weekly_aggregation()
        latest_cum = self.get_latest_cumulative_reading()

        return {
            "total_readings": len(sorted_r),
            "latest_date": sorted_r[-1].date,
            "today_liters": round(sorted_r[-1].get_daily_volume_liters(), 1),
            "latest_weekly_total_liters": weekly[-1]["total_liters"] if weekly else 0.0,
            "latest_meter_reading_liters": latest_cum["meter_reading_liters"] if latest_cum else None,
            "latest_meter_reading_date": latest_cum["date"] if latest_cum else None,
            "average_daily_liters": round(avg, 1),
            "seven_day_average_liters": round(sum(r.volume_liters for r in last7) / last7_days, 1),
            "thirty_day_average_liters": round(sum(r.volume_liters for r in last30) / last30_days, 1),
            "weekday_average_liters": round(sum(r.get_daily_volume_liters() for r in weekdays) / len(weekdays), 1) if weekdays else 0.0,
            "weekend_average_liters": round(sum(r.get_daily_volume_liters() for r in weekends) / len(weekends), 1) if weekends else 0.0,
            "std_dev_liters": round(var ** 0.5, 1),
            "total_volume_liters": round(total, 1),
        }

    def get_weekly_aggregation(self) -> List[Dict]:
        groups: Dict[str, List[Reading]] = {}
        for r in self.readings:
            dt = datetime.strptime(r.date, "%Y-%m-%d").date()
            iso_year, iso_week, _ = dt.isocalendar()
            key = f"{iso_year}-W{iso_week:02d}"
            groups.setdefault(key, []).append(r)

        out = []
        for period in sorted(groups.keys()):
            items = groups[period]
            daily_vols = [x.get_daily_volume_liters() for x in items]
            total = sum(x.volume_liters for x in items)
            cov_days = max(1, sum(x.interval_days for x in items))
            out.append({
                "period": period,
                "label": period,
                "total_liters": round(total, 1),
                "average_daily_liters": round(total / cov_days, 1),
                "reading_count": len(items),
                "max_liters": max(daily_vols),
                "min_liters": min(daily_vols),
            })
        return out

    def get_monthly_aggregation(self) -> List[Dict]:
        groups: Dict[str, List[Reading]] = {}
        for r in self.readings:
            key = r.date[:7]
            groups.setdefault(key, []).append(r)

        out = []
        for period in sorted(groups.keys()):
            items = groups[period]
            daily_vols = [x.get_daily_volume_liters() for x in items]
            total = sum(x.volume_liters for x in items)
            cov_days = max(1, sum(x.interval_days for x in items))
            dt = datetime.strptime(f"{period}-01", "%Y-%m-%d")
            out.append({
                "period": period,
                "label": dt.strftime("%b %Y"),
                "total_liters": round(total, 1),
                "average_daily_liters": round(total / cov_days, 1),
                "reading_count": len(items),
                "max_liters": max(daily_vols),
                "min_liters": min(daily_vols),
            })
        return out


@dataclass
class Alert:
    id: int
    user_id: int
    date: str
    risk_level: str
    rule_triggered: str
    reason: str
    expected_liters: float
    actual_liters: float
    night_flow_lph: float
    recommended_action: str
    status: str = "Active"
    expected_min_liters: float = 0.0
    expected_max_liters: float = 0.0
    difference_liters: float = 0.0
    abnormal_pattern: str = ""
    activity_context: str = ""
    created_at: str = ""

    def acknowledge(self) -> None:
        if self.status == "Active":
            self.status = "Acknowledged"

    def resolve(self) -> None:
        self.status = "Resolved"

    def to_dict(self) -> Dict:
        return asdict(self)


class AlertObserver(ABC):
    """Observer Pattern interface for suspected leak alert notifications."""

    @abstractmethod
    def update(self, alert: Alert) -> None:
        pass
