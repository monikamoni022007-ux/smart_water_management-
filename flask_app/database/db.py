from __future__ import annotations

from datetime import date, datetime, timedelta
import hashlib
import os
import sqlite3
from typing import Dict, List, Optional

from models.domain import (
    ALLOWED_ACTIVITY_CONTEXTS,
    Alert,
    AlertObserver,
    FlowSensor,
    Reading,
    User,
    WaterMeter,
)
from services.conservation_service import ConservationManager
from services.demo_data import (
    generate_deterministic_demo_dataset,
    generate_secondary_apartment_dataset,
)
from services.leak_service import LeakDetector, LeakThresholds
from services.prediction_service import UsagePredictor


def _hash_password(password: str) -> str:
    return hashlib.scrypt(
        password.encode("utf-8"),
        salt=b"aqualedger-capstone-salt",
        n=16384,
        r=8,
        p=1,
    ).hex()


class SqliteAlertCollector(AlertObserver):
    def __init__(self) -> None:
        self.alerts: List[Alert] = []

    def update(self, alert: Alert) -> None:
        self.alerts.append(alert)


class WaterDatabase:
    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = db_path or os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "water_management.db",
        )
        self._init_schema()
        self._seed_initial_users()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _ensure_column(self, conn: sqlite3.Connection, table: str, column: str, alter_sql: str) -> None:
        cols = [r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]
        if column not in cols:
            conn.execute(alter_sql)

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    household_name TEXT NOT NULL,
                    household_size INTEGER NOT NULL DEFAULT 3,
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                );

                CREATE TABLE IF NOT EXISTS water_readings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    meter_id TEXT NOT NULL,
                    date TEXT NOT NULL,
                    volume_liters REAL NOT NULL,
                    night_flow_lph REAL NOT NULL DEFAULT 2.0,
                    source TEXT NOT NULL DEFAULT 'manual',
                    notes TEXT NOT NULL DEFAULT '',
                    reading_mode TEXT NOT NULL DEFAULT 'daily',
                    meter_reading_liters REAL,
                    previous_meter_reading_liters REAL,
                    interval_days INTEGER NOT NULL DEFAULT 1,
                    activity_context TEXT NOT NULL DEFAULT '',
                    people_at_home INTEGER,
                    created_at TEXT NOT NULL DEFAULT (datetime('now')),
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_readings_user_date
                    ON water_readings (user_id, date);

                CREATE TABLE IF NOT EXISTS alerts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    date TEXT NOT NULL,
                    risk_level TEXT NOT NULL,
                    rule_triggered TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    expected_liters REAL NOT NULL,
                    expected_min_liters REAL NOT NULL DEFAULT 0,
                    expected_max_liters REAL NOT NULL DEFAULT 0,
                    difference_liters REAL NOT NULL DEFAULT 0,
                    actual_liters REAL NOT NULL,
                    night_flow_lph REAL NOT NULL DEFAULT 0,
                    abnormal_pattern TEXT NOT NULL DEFAULT '',
                    activity_context TEXT NOT NULL DEFAULT '',
                    recommended_action TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'Active',
                    created_at TEXT NOT NULL DEFAULT (datetime('now')),
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS conservation_goals (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL UNIQUE,
                    daily_target_liters REAL NOT NULL,
                    monthly_limit_liters REAL NOT NULL,
                    baseline_daily_liters REAL NOT NULL,
                    action_start_date TEXT NOT NULL,
                    action_label TEXT NOT NULL,
                    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS user_settings (
                    user_id INTEGER PRIMARY KEY,
                    forecast_strategy TEXT NOT NULL DEFAULT 'linear_regression',
                    forecast_horizon_days INTEGER NOT NULL DEFAULT 14,
                    spike_percent_threshold REAL NOT NULL DEFAULT 30,
                    high_risk_percent_threshold REAL NOT NULL DEFAULT 60,
                    night_flow_threshold_lph REAL NOT NULL DEFAULT 12,
                    consecutive_abnormal_days INTEGER NOT NULL DEFAULT 2,
                    historical_z_threshold REAL NOT NULL DEFAULT 2.0,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
                """
            )
            self._ensure_column(
                conn, "water_readings", "reading_mode",
                "ALTER TABLE water_readings ADD COLUMN reading_mode TEXT NOT NULL DEFAULT 'daily'"
            )
            self._ensure_column(
                conn, "water_readings", "meter_reading_liters",
                "ALTER TABLE water_readings ADD COLUMN meter_reading_liters REAL"
            )
            self._ensure_column(
                conn, "water_readings", "previous_meter_reading_liters",
                "ALTER TABLE water_readings ADD COLUMN previous_meter_reading_liters REAL"
            )
            self._ensure_column(
                conn, "water_readings", "interval_days",
                "ALTER TABLE water_readings ADD COLUMN interval_days INTEGER NOT NULL DEFAULT 1"
            )
            self._ensure_column(
                conn, "water_readings", "activity_context",
                "ALTER TABLE water_readings ADD COLUMN activity_context TEXT NOT NULL DEFAULT ''"
            )
            self._ensure_column(
                conn, "water_readings", "people_at_home",
                "ALTER TABLE water_readings ADD COLUMN people_at_home INTEGER"
            )
            self._ensure_column(
                conn, "alerts", "expected_min_liters",
                "ALTER TABLE alerts ADD COLUMN expected_min_liters REAL NOT NULL DEFAULT 0"
            )
            self._ensure_column(
                conn, "alerts", "expected_max_liters",
                "ALTER TABLE alerts ADD COLUMN expected_max_liters REAL NOT NULL DEFAULT 0"
            )
            self._ensure_column(
                conn, "alerts", "difference_liters",
                "ALTER TABLE alerts ADD COLUMN difference_liters REAL NOT NULL DEFAULT 0"
            )
            self._ensure_column(
                conn, "alerts", "abnormal_pattern",
                "ALTER TABLE alerts ADD COLUMN abnormal_pattern TEXT NOT NULL DEFAULT ''"
            )
            self._ensure_column(
                conn, "alerts", "activity_context",
                "ALTER TABLE alerts ADD COLUMN activity_context TEXT NOT NULL DEFAULT ''"
            )
            legacy_users = conn.execute(
                "SELECT DISTINCT user_id FROM alerts WHERE expected_max_liters = 0"
            ).fetchall()
        for row in legacy_users:
            self.recompute_alerts_for_user(int(row["user_id"]))

    def _seed_initial_users(self) -> None:
        with self._connect() as conn:
            cnt = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            if cnt > 0:
                return

        today = date.today().isoformat()
        u1 = self.create_user(
            "Alex Mercer", "alex@aqualedger.edu", "demo123", "Mercer Residence", 3
        )
        self.update_conservation_goal(
            u1.id,
            {
                "daily_target_liters": 310,
                "monthly_limit_liters": 9400,
                "baseline_daily_liters": 342,
                "action_start_date": (date.today() - timedelta(days=22)).isoformat(),
                "action_label": "Installed low-flow faucet aerators and replaced toilet cistern seal",
            },
        )
        self.load_sample_dataset(u1.id, "full90", today)

        u2 = self.create_user(
            "Priya Nair", "priya@aqualedger.edu", "demo123", "Nair Apartment", 2
        )
        self.update_conservation_goal(
            u2.id,
            {
                "daily_target_liters": 210,
                "monthly_limit_liters": 6300,
                "baseline_daily_liters": 225,
                "action_start_date": (date.today() - timedelta(days=10)).isoformat(),
                "action_label": "Switched to eco-cycle washing program",
            },
        )
        self.load_sample_dataset(u2.id, "apartment14", today)

    def list_users(self) -> List[User]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT id, name, email, household_name, household_size, created_at FROM users ORDER BY id ASC"
            ).fetchall()
        return [
            User(
                id=r["id"],
                name=r["name"],
                email=r["email"],
                household_name=r["household_name"],
                household_size=r["household_size"],
                created_at=r["created_at"],
            )
            for r in rows
        ]

    def get_user_by_id(self, user_id: int) -> Optional[User]:
        with self._connect() as conn:
            r = conn.execute(
                "SELECT id, name, email, household_name, household_size, created_at FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
        if not r:
            return None
        return User(
            id=r["id"],
            name=r["name"],
            email=r["email"],
            household_name=r["household_name"],
            household_size=r["household_size"],
            created_at=r["created_at"],
        )

    def authenticate_user(self, email: str, password: str) -> Optional[User]:
        with self._connect() as conn:
            r = conn.execute(
                "SELECT id, name, email, password_hash, household_name, household_size, created_at FROM users WHERE lower(email) = ?",
                (email.strip().lower(),),
            ).fetchone()
        if not r or r["password_hash"] != _hash_password(password):
            return None
        return User(
            id=r["id"],
            name=r["name"],
            email=r["email"],
            household_name=r["household_name"],
            household_size=r["household_size"],
            created_at=r["created_at"],
        )

    def create_user(
        self,
        name: str,
        email: str,
        password: str,
        household_name: str,
        household_size: int = 3,
    ) -> User:
        pw_hash = _hash_password(password)
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO users (name, email, password_hash, household_name, household_size) VALUES (?, ?, ?, ?, ?)",
                (name.strip(), email.strip().lower(), pw_hash, household_name.strip(), max(1, int(household_size))),
            )
            uid = int(cur.lastrowid)
            conn.execute("INSERT INTO user_settings (user_id) VALUES (?)", (uid,))
            target = max(1, int(household_size)) * 105
            conn.execute(
                """INSERT INTO conservation_goals
                   (user_id, daily_target_liters, monthly_limit_liters, baseline_daily_liters, action_start_date, action_label)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    uid,
                    target,
                    target * 30,
                    round(target * 1.15),
                    (date.today() - timedelta(days=14)).isoformat(),
                    "Baseline conservation monitoring plan",
                ),
            )
        return self.get_user_by_id(uid)  # type: ignore

    def get_user_settings(self, user_id: int) -> Dict:
        with self._connect() as conn:
            r = conn.execute("SELECT * FROM user_settings WHERE user_id = ?", (user_id,)).fetchone()
        return dict(r) if r else {"user_id": user_id, "forecast_strategy": "linear_regression", "forecast_horizon_days": 14}

    def update_user_settings(self, user_id: int, patch: Dict) -> Dict:
        current = self.get_user_settings(user_id)
        current.update({k: v for k, v in patch.items() if v is not None})
        with self._connect() as conn:
            conn.execute(
                """UPDATE user_settings
                   SET forecast_strategy = ?, forecast_horizon_days = ?,
                       spike_percent_threshold = ?, high_risk_percent_threshold = ?,
                       night_flow_threshold_lph = ?, consecutive_abnormal_days = ?,
                       historical_z_threshold = ?
                   WHERE user_id = ?""",
                (
                    current["forecast_strategy"],
                    int(current["forecast_horizon_days"]),
                    float(current["spike_percent_threshold"]),
                    float(current["high_risk_percent_threshold"]),
                    float(current["night_flow_threshold_lph"]),
                    int(current["consecutive_abnormal_days"]),
                    float(current["historical_z_threshold"]),
                    user_id,
                ),
            )
        self.recompute_alerts(user_id)
        return self.get_user_settings(user_id)

    def _row_to_reading(self, r: sqlite3.Row) -> Reading:
        return Reading(
            id=r["id"],
            user_id=r["user_id"],
            meter_id=r["meter_id"],
            date=r["date"],
            volume_liters=r["volume_liters"],
            night_flow_lph=r["night_flow_lph"],
            source=r["source"],
            notes=r["notes"],
            reading_mode=r["reading_mode"] or "daily",
            meter_reading_liters=r["meter_reading_liters"],
            previous_meter_reading_liters=r["previous_meter_reading_liters"],
            interval_days=r["interval_days"] or 1,
            activity_context=r["activity_context"] or "",
            people_at_home=r["people_at_home"],
            created_at=r["created_at"],
        )

    def get_readings(self, user_id: int) -> List[Reading]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM water_readings WHERE user_id = ? ORDER BY date ASC, id ASC",
                (user_id,),
            ).fetchall()
        return [self._row_to_reading(r) for r in rows]

    def _resolve_cumulative_reading(
        self,
        user_id: int,
        date_str: str,
        meter_reading_liters: Optional[float],
        previous_meter_reading_liters: Optional[float] = None,
        interval_days: Optional[int] = None,
        exclude_reading_id: Optional[int] = None,
    ) -> tuple[float, float, float, int]:
        if meter_reading_liters is None or meter_reading_liters <= 0:
            raise ValueError("Current cumulative meter reading must be a positive number.")
        curr = float(meter_reading_liters)
        prev = float(previous_meter_reading_liters) if previous_meter_reading_liters is not None else None
        cov_days = max(1, int(interval_days or 1))

        with self._connect() as conn:
            if exclude_reading_id:
                prior_row = conn.execute(
                    """SELECT id, date, meter_reading_liters FROM water_readings
                       WHERE user_id = ? AND meter_reading_liters IS NOT NULL AND date <= ? AND id != ?
                       ORDER BY date DESC, id DESC LIMIT 1""",
                    (user_id, date_str, exclude_reading_id),
                ).fetchone()
            else:
                prior_row = conn.execute(
                    """SELECT id, date, meter_reading_liters FROM water_readings
                       WHERE user_id = ? AND meter_reading_liters IS NOT NULL AND date <= ?
                       ORDER BY date DESC, id DESC LIMIT 1""",
                    (user_id, date_str),
                ).fetchone()

        if prev is None:
            if not prior_row:
                raise ValueError("Please provide a starting previous meter reading for your first cumulative entry.")
            prev = float(prior_row["meter_reading_liters"])

        if prior_row and prior_row["date"] < date_str and interval_days is None:
            d1 = datetime.strptime(prior_row["date"], "%Y-%m-%d").date()
            d2 = datetime.strptime(date_str, "%Y-%m-%d").date()
            diff_days = (d2 - d1).days
            if 1 <= diff_days <= 60:
                cov_days = diff_days

        vol = Reading.compute_consumption_from_meter(curr, prev)
        return vol, round(curr, 1), round(prev, 1), cov_days

    def add_reading(
        self,
        user_id: int,
        date_str: str,
        volume_liters: Optional[float],
        night_flow_lph: float,
        notes: str = "",
        source: str = "manual",
        reading_mode: str = "daily",
        meter_reading_liters: Optional[float] = None,
        previous_meter_reading_liters: Optional[float] = None,
        interval_days: Optional[int] = None,
        activity_context: str = "",
        people_at_home: Optional[int] = None,
    ) -> Reading:
        user = self.get_user_by_id(user_id)
        if not user:
            raise ValueError("User not found.")

        mode = "cumulative" if reading_mode == "cumulative" else "daily"
        resolved_vol = float(volume_liters or 0.0)
        curr_meter = None
        prev_meter = None
        cov_days = max(1, int(interval_days or 1))

        if mode == "cumulative":
            resolved_vol, curr_meter, prev_meter, cov_days = self._resolve_cumulative_reading(
                user_id, date_str, meter_reading_liters, previous_meter_reading_liters, interval_days
            )

        sensor = FlowSensor(sensor_id=f"FS-{user.get_meter_id()}")
        validated = sensor.capture_reading(
            0,
            user_id,
            user.get_meter_id(),
            date_str,
            resolved_vol,
            night_flow_lph,
            source,
            notes,
            mode,
            curr_meter,
            prev_meter,
            cov_days,
            activity_context,
            people_at_home,
        )
        with self._connect() as conn:
            cur = conn.execute(
                """INSERT INTO water_readings (
                       user_id, meter_id, date, volume_liters, night_flow_lph, source, notes,
                       reading_mode, meter_reading_liters, previous_meter_reading_liters,
                       interval_days, activity_context, people_at_home
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    user_id,
                    validated.meter_id,
                    validated.date,
                    validated.volume_liters,
                    validated.night_flow_lph,
                    validated.source,
                    validated.notes,
                    validated.reading_mode,
                    validated.meter_reading_liters,
                    validated.previous_meter_reading_liters,
                    validated.interval_days,
                    validated.activity_context,
                    validated.people_at_home,
                ),
            )
            new_id = int(cur.lastrowid)
        self.recompute_alerts(user_id)
        validated.id = new_id
        return validated

    def update_reading(
        self,
        user_id: int,
        reading_id: int,
        date_str: str,
        volume_liters: Optional[float],
        night_flow_lph: float,
        notes: str = "",
        reading_mode: str = "daily",
        meter_reading_liters: Optional[float] = None,
        previous_meter_reading_liters: Optional[float] = None,
        interval_days: Optional[int] = None,
        activity_context: Optional[str] = None,
        people_at_home: Optional[int] = None,
    ) -> bool:
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM water_readings WHERE id = ? AND user_id = ?",
                (reading_id, user_id),
            ).fetchone()
        if not existing:
            return False

        mode = "cumulative" if reading_mode == "cumulative" else "daily"
        resolved_vol = float(volume_liters or 0.0)
        curr_meter = None
        prev_meter = None
        cov_days = max(1, int(interval_days or existing["interval_days"] or 1))

        if mode == "cumulative":
            fallback_prev = (
                previous_meter_reading_liters
                if previous_meter_reading_liters is not None
                else existing["previous_meter_reading_liters"]
            )
            resolved_vol, curr_meter, prev_meter, cov_days = self._resolve_cumulative_reading(
                user_id, date_str, meter_reading_liters, fallback_prev, interval_days, reading_id
            )

        next_ctx = activity_context if activity_context is not None else (existing["activity_context"] or "")
        next_people = people_at_home if people_at_home is not None else existing["people_at_home"]

        valid, errs = Reading.validate_input(
            date_str, resolved_vol, night_flow_lph, notes,
            mode, curr_meter, prev_meter, cov_days, next_ctx, next_people
        )
        if not valid:
            raise ValueError(" ".join(errs))

        with self._connect() as conn:
            cur = conn.execute(
                """UPDATE water_readings
                   SET date = ?, volume_liters = ?, night_flow_lph = ?, notes = ?,
                       reading_mode = ?, meter_reading_liters = ?, previous_meter_reading_liters = ?,
                       interval_days = ?, activity_context = ?, people_at_home = ?
                   WHERE id = ? AND user_id = ?""",
                (
                    date_str, round(resolved_vol, 1), round(float(night_flow_lph), 1), notes,
                    mode, curr_meter, prev_meter, cov_days, next_ctx, next_people,
                    reading_id, user_id,
                ),
            )
            changed = cur.rowcount > 0
        if changed:
            self.recompute_alerts(user_id)
        return changed

    def update_reading_context(
        self,
        user_id: int,
        reading_id: int,
        activity_context: str,
        people_at_home: Optional[int] = None,
    ) -> Optional[Reading]:
        if activity_context not in ALLOWED_ACTIVITY_CONTEXTS:
            raise ValueError("Invalid activity context option.")
        if people_at_home is not None and (not isinstance(people_at_home, int) or people_at_home < 1 or people_at_home > 20):
            raise ValueError("People at home must be a whole number between 1 and 20.")

        with self._connect() as conn:
            existing = conn.execute(
                "SELECT id, people_at_home FROM water_readings WHERE id = ? AND user_id = ?",
                (reading_id, user_id),
            ).fetchone()
            if not existing:
                return None
            next_people = people_at_home if people_at_home is not None else existing["people_at_home"]
            conn.execute(
                "UPDATE water_readings SET activity_context = ?, people_at_home = ? WHERE id = ? AND user_id = ?",
                (activity_context, next_people, reading_id, user_id),
            )
        self.recompute_alerts(user_id)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM water_readings WHERE id = ? AND user_id = ?",
                (reading_id, user_id),
            ).fetchone()
        return self._row_to_reading(row) if row else None

    def delete_reading(self, user_id: int, reading_id: int) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM water_readings WHERE id = ? AND user_id = ?",
                (reading_id, user_id),
            )
            changed = cur.rowcount > 0
        if changed:
            self.recompute_alerts(user_id)
        return changed

    def load_sample_dataset(
        self, user_id: int, variant: str = "full90", anchor_date: Optional[str] = None
    ) -> int:
        user = self.get_user_by_id(user_id)
        if not user:
            raise ValueError("User not found.")
        anchor = anchor_date or date.today().isoformat()
        data = (
            generate_secondary_apartment_dataset(anchor)
            if variant == "apartment14"
            else generate_deterministic_demo_dataset(anchor)
        )
        meter_id = user.get_meter_id()
        with self._connect() as conn:
            conn.execute("DELETE FROM water_readings WHERE user_id = ? AND source = 'demo'", (user_id,))
            conn.executemany(
                """INSERT INTO water_readings
                   (user_id, meter_id, date, volume_liters, night_flow_lph, source, notes, reading_mode, interval_days, activity_context)
                   VALUES (?, ?, ?, ?, ?, 'demo', ?, 'daily', 1, '')""",
                [
                    (user_id, meter_id, item["date"], item["volume_liters"], item["night_flow_lph"], item["notes"])
                    for item in data
                ],
            )
        self.recompute_alerts(user_id)
        return len(data)

    def clear_demo_dataset(self, user_id: int) -> int:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM water_readings WHERE user_id = ? AND source = 'demo'", (user_id,))
            count = cur.rowcount
        self.recompute_alerts(user_id)
        return count

    def _run_leak_analysis(self, user_id: int, readings: List[Reading], settings: Dict) -> Dict:
        user = self.get_user_by_id(user_id)
        predictor = UsagePredictor(UsagePredictor.create_strategy(settings["forecast_strategy"]))
        forecast = predictor.predict(readings, int(settings["forecast_horizon_days"]))
        pred_map = {h["date"]: h["predicted_liters"] for h in forecast["historical"]}

        detector = LeakDetector(
            LeakThresholds(
                spike_percent_threshold=float(settings["spike_percent_threshold"]),
                high_risk_percent_threshold=float(settings["high_risk_percent_threshold"]),
                night_flow_threshold_lph=float(settings["night_flow_threshold_lph"]),
                consecutive_abnormal_days=int(settings["consecutive_abnormal_days"]),
                historical_z_threshold=float(settings["historical_z_threshold"]),
            )
        )
        return detector.analyze_readings(user_id, readings, pred_map, user.household_size if user else None)

    def recompute_alerts(self, user_id: int) -> Dict:
        readings = self.get_readings(user_id)
        settings = self.get_user_settings(user_id)
        analysis = self._run_leak_analysis(user_id, readings, settings)

        with self._connect() as conn:
            existing = conn.execute(
                "SELECT date, rule_triggered, status FROM alerts WHERE user_id = ?", (user_id,)
            ).fetchall()
            status_map = {f"{r['date']}::{r['rule_triggered']}": r["status"] for r in existing}
            conn.execute("DELETE FROM alerts WHERE user_id = ?", (user_id,))
            for alert in analysis["generated_alerts"]:
                status = status_map.get(f"{alert.date}::{alert.rule_triggered}", "Active")
                conn.execute(
                    """INSERT INTO alerts
                       (user_id, date, risk_level, rule_triggered, reason, expected_liters,
                        expected_min_liters, expected_max_liters, difference_liters,
                        actual_liters, night_flow_lph, abnormal_pattern, activity_context,
                        recommended_action, status)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        user_id,
                        alert.date,
                        alert.risk_level,
                        alert.rule_triggered,
                        alert.reason,
                        alert.expected_liters,
                        alert.expected_min_liters,
                        alert.expected_max_liters,
                        alert.difference_liters,
                        alert.actual_liters,
                        alert.night_flow_lph,
                        alert.abnormal_pattern,
                        alert.activity_context,
                        alert.recommended_action,
                        status,
                    ),
                )
        return analysis

    def get_pending_context_for_reading(self, user_id: int, reading_id: int) -> Optional[Dict]:
        readings = self.get_readings(user_id)
        settings = self.get_user_settings(user_id)
        analysis = self._run_leak_analysis(user_id, readings, settings)
        for p in analysis["pending_context_readings"]:
            if p["reading_id"] == reading_id:
                return p
        return None

    def get_alerts(self, user_id: int) -> List[Dict]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM alerts WHERE user_id = ? ORDER BY date DESC, id DESC",
                (user_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def update_alert_status(self, user_id: int, alert_id: int, status: str) -> bool:
        if status not in ("Active", "Acknowledged", "Resolved"):
            raise ValueError("Invalid alert status.")
        with self._connect() as conn:
            cur = conn.execute(
                "UPDATE alerts SET status = ? WHERE id = ? AND user_id = ?",
                (status, alert_id, user_id),
            )
            return cur.rowcount > 0

    def get_conservation_goal(self, user_id: int) -> Dict:
        with self._connect() as conn:
            r = conn.execute("SELECT * FROM conservation_goals WHERE user_id = ?", (user_id,)).fetchone()
        return dict(r) if r else {
            "user_id": user_id,
            "daily_target_liters": 300.0,
            "monthly_limit_liters": 9000.0,
            "baseline_daily_liters": 340.0,
            "action_start_date": (date.today() - timedelta(days=14)).isoformat(),
            "action_label": "Daily conservation goal",
        }

    def update_conservation_goal(self, user_id: int, goal: Dict) -> Dict:
        valid, errs = ConservationManager.validate_goal(goal)
        if not valid:
            raise ValueError(" ".join(errs))
        with self._connect() as conn:
            conn.execute(
                """INSERT INTO conservation_goals
                   (user_id, daily_target_liters, monthly_limit_liters, baseline_daily_liters, action_start_date, action_label)
                   VALUES (?, ?, ?, ?, ?, ?)
                   ON CONFLICT(user_id) DO UPDATE SET
                     daily_target_liters = excluded.daily_target_liters,
                     monthly_limit_liters = excluded.monthly_limit_liters,
                     baseline_daily_liters = excluded.baseline_daily_liters,
                     action_start_date = excluded.action_start_date,
                     action_label = excluded.action_label,
                     updated_at = datetime('now')""",
                (
                    user_id,
                    float(goal["daily_target_liters"]),
                    float(goal["monthly_limit_liters"]),
                    float(goal["baseline_daily_liters"]),
                    str(goal["action_start_date"]).strip(),
                    str(goal["action_label"]).strip(),
                ),
            )
        return self.get_conservation_goal(user_id)

    def get_workspace_payload(
        self,
        user_id: int,
        override_strategy: Optional[str] = None,
        override_horizon: Optional[int] = None,
    ) -> Dict:
        user = self.get_user_by_id(user_id)
        if not user:
            raise ValueError("User not found.")
        readings = self.get_readings(user_id)
        settings = self.get_user_settings(user_id)
        strategy = override_strategy or settings["forecast_strategy"]
        horizon = override_horizon or int(settings["forecast_horizon_days"])

        sensor = FlowSensor(sensor_id=f"FS-{user.get_meter_id()}")
        meter = WaterMeter(user.get_meter_id(), user.id, sensor, readings)
        predictor = UsagePredictor(UsagePredictor.create_strategy(strategy))
        forecast = predictor.predict(readings, horizon)
        pred_map = {h["date"]: h["predicted_liters"] for h in forecast["historical"]}

        detector = LeakDetector(
            LeakThresholds(
                spike_percent_threshold=float(settings["spike_percent_threshold"]),
                high_risk_percent_threshold=float(settings["high_risk_percent_threshold"]),
                night_flow_threshold_lph=float(settings["night_flow_threshold_lph"]),
                consecutive_abnormal_days=int(settings["consecutive_abnormal_days"]),
                historical_z_threshold=float(settings["historical_z_threshold"]),
            )
        )
        analysis = detector.analyze_readings(user_id, readings, pred_map, user.household_size)

        alerts = self.get_alerts(user_id)
        active_alerts = [a for a in alerts if a["status"] == "Active"]
        cutoff = readings[max(0, len(readings) - 14)].date if readings else ""
        recent_active = [a for a in active_alerts if a["date"] >= cutoff]

        overall_risk = "Normal"
        if any(a["risk_level"] == "High Risk" for a in recent_active):
            overall_risk = "High Risk"
        elif any(a["risk_level"] == "Medium Risk" for a in recent_active):
            overall_risk = "Medium Risk"
        elif any(a["risk_level"] == "Low Risk" for a in recent_active):
            overall_risk = "Low Risk"

        goal = self.get_conservation_goal(user_id)
        conservation = ConservationManager().evaluate_progress(readings, goal)

        return {
            "user": user,
            "meter_id": user.get_meter_id(),
            "settings": settings,
            "summary": meter.get_summary_metrics(),
            "readings": [r.to_dict() for r in readings],
            "weekly": meter.get_weekly_aggregation(),
            "monthly": meter.get_monthly_aggregation(),
            "forecast": forecast,
            "leak_analysis": {
                "overall_risk_level": overall_risk,
                "active_alerts_count": len(active_alerts),
                "pending_context_readings": analysis["pending_context_readings"],
            },
            "alerts": alerts,
            "conservation": conservation,
        }
