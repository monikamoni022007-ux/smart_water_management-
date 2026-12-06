import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from database.db import WaterDatabase
from models.domain import Alert, AlertObserver, FlowSensor, Reading, WaterMeter
from services.conservation_service import ConservationManager
from services.demo_data import generate_deterministic_demo_dataset
from services.leak_service import LeakDetector, compute_occupancy_factor
from services.prediction_service import (
    LinearRegressionForecaster,
    MovingAverageForecaster,
    UsagePredictor,
)


class SpyObserver(AlertObserver):
    def __init__(self) -> None:
        self.received: list[Alert] = []

    def update(self, alert: Alert) -> None:
        self.received.append(alert)


class TestWaterManagementOOAD(unittest.TestCase):
    def test_reading_validation_and_meter_aggregation(self):
        valid, _ = Reading.validate_input("2026-11-18", 320.0, 2.5, "Normal")
        self.assertTrue(valid)

        invalid, errs = Reading.validate_input("bad-date", -5.0, -1.0, "")
        self.assertFalse(invalid)
        self.assertGreaterEqual(len(errs), 3)

        sensor = FlowSensor("FS-TEST", "Main Pipe")
        meter = WaterMeter("WM-0001", 1, sensor)
        meter.record_usage(
            1,
            "2026-11-10",
            0.0,
            2.0,
            "manual",
            reading_mode="cumulative",
            meter_reading_liters=10310.0,
            previous_meter_reading_liters=10000.0,
        )
        meter.record_usage(
            2,
            "2026-11-14",
            0.0,
            2.5,
            "manual",
            reading_mode="cumulative",
            meter_reading_liters=11510.0,
            interval_days=4,
        )
        metrics = meter.get_summary_metrics()
        self.assertEqual(metrics["total_readings"], 2)
        self.assertEqual(metrics["today_liters"], 300.0)
        self.assertEqual(metrics["latest_meter_reading_liters"], 11510.0)

    def test_strategy_pattern_forecasting(self):
        raw = generate_deterministic_demo_dataset("2026-11-18")
        self.assertEqual(len(raw), 92)
        readings = [
            Reading(i + 1, 1, "WM-0001", r["date"], r["volume_liters"], r["night_flow_lph"], "demo", r["notes"])
            for i, r in enumerate(raw)
        ]

        predictor = UsagePredictor(LinearRegressionForecaster())
        lr = predictor.predict(readings, 14)
        self.assertEqual(lr["method_key"], "linear_regression")
        self.assertEqual(len(lr["future"]), 14)

        predictor.set_strategy(MovingAverageForecaster(7))
        ma = predictor.predict(readings, 7)
        self.assertEqual(ma["method_key"], "moving_average")
        self.assertEqual(len(ma["future"]), 7)
        self.assertNotEqual(lr["next_day_predicted_liters"], ma["next_day_predicted_liters"])

    def test_observer_pattern_leak_detection(self):
        raw = generate_deterministic_demo_dataset("2026-11-18")
        readings = [
            Reading(i + 1, 1, "WM-0001", r["date"], r["volume_liters"], r["night_flow_lph"], "demo", r["notes"])
            for i, r in enumerate(raw)
        ]
        lr = UsagePredictor(LinearRegressionForecaster()).predict(readings, 7)
        pred_map = {h["date"]: h["predicted_liters"] for h in lr["historical"]}

        spy = SpyObserver()
        detector = LeakDetector()
        detector.attach(spy)
        res = detector.analyze_readings(1, readings, pred_map)

        self.assertGreaterEqual(len(spy.received), 4)
        self.assertTrue(any(a.risk_level == "High Risk" for a in spy.received))
        self.assertTrue(all("Possible Leak" in a.reason or "Suspected Leak" in a.reason for a in spy.received))
        self.assertNotEqual(res["overall_risk_level"], "Normal")

    def test_seven_leak_intelligence_scenarios(self):
        detector = LeakDetector()
        history = [
            Reading(i + 1, 1, "WM-0001", f"2026-11-{i + 1:02d}", 310.0 + ((i % 3) - 1) * 10, 2.4, "manual")
            for i in range(14)
        ]

        # 1. Normal usage -> no alert, no pending prompt
        res_normal = detector.analyze_readings(1, history + [Reading(15, 1, "WM-0001", "2026-11-15", 315.0, 2.5, "manual")], {}, household_size=3)
        self.assertEqual(len(res_normal["generated_alerts"]), 0)
        self.assertEqual(len(res_normal["pending_context_readings"]), 0)

        # 2. Isolated moderate daytime spike -> pending prompt, then alert when activity_context='none'
        res_prompt = detector.analyze_readings(1, history + [Reading(15, 1, "WM-0001", "2026-11-15", 435.0, 2.5, "manual")], {}, household_size=3)
        self.assertEqual(len(res_prompt["generated_alerts"]), 0)
        self.assertEqual(len(res_prompt["pending_context_readings"]), 1)

        res_none = detector.analyze_readings(1, history + [Reading(15, 1, "WM-0001", "2026-11-15", 435.0, 2.5, "manual", activity_context="none")], {}, household_size=3)
        self.assertEqual(len(res_none["generated_alerts"]), 1)

        # 3. Unusual overnight flow -> immediate alert
        res_night = detector.analyze_readings(1, history + [Reading(15, 1, "WM-0001", "2026-11-15", 390.0, 16.5, "manual")], {}, household_size=3)
        self.assertEqual(len(res_night["generated_alerts"]), 1)

        # 4. Washing machine prevents false day alert, but does not suppress overnight flow
        res_wash_ok = detector.analyze_readings(1, history + [Reading(15, 1, "WM-0001", "2026-11-15", 420.0, 2.5, "manual", activity_context="washing_machine")], {}, household_size=3)
        self.assertEqual(len(res_wash_ok["generated_alerts"]), 0)

        res_wash_night = detector.analyze_readings(1, history + [Reading(15, 1, "WM-0001", "2026-11-15", 430.0, 16.0, "manual", activity_context="washing_machine")], {}, household_size=3)
        self.assertEqual(len(res_wash_night["generated_alerts"]), 1)

        # 5. Non-linear reduced occupancy factor + reduced occupancy behavior
        factor = compute_occupancy_factor(1, 4)
        self.assertGreater(factor, 0.45)
        self.assertLess(factor, 0.65)
        history4 = [
            Reading(i + 1, 1, "WM-0001", f"2026-11-{i + 1:02d}", 400.0 + ((i % 3) - 1) * 10, 2.4, "manual")
            for i in range(14)
        ]
        res_red_ok = detector.analyze_readings(1, history4 + [Reading(15, 1, "WM-0001", "2026-11-15", 210.0, 2.0, "manual", people_at_home=1)], {}, household_size=4)
        self.assertEqual(len(res_red_ok["generated_alerts"]), 0)
        res_red_high = detector.analyze_readings(1, history4 + [Reading(15, 1, "WM-0001", "2026-11-15", 390.0, 2.4, "manual", people_at_home=1)], {}, household_size=4)
        self.assertEqual(len(res_red_high["generated_alerts"]), 1)

    def test_conservation_and_sqlite_isolation(self):
        with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tf:
            db_path = tf.name
        try:
            db = WaterDatabase(db_path)
            users = db.list_users()
            self.assertEqual(len(users), 2)
            alex, priya = users[0], users[1]

            created = db.add_reading(priya.id, "2026-11-19", 490.0, 18.0, "Leak check", "manual")
            self.assertEqual(len(db.get_readings(alex.id)), 92)
            self.assertEqual(len(db.get_readings(priya.id)), 15)
            self.assertFalse(db.delete_reading(alex.id, created.id))

            ws = db.get_workspace_payload(alex.id)
            self.assertGreater(ws["conservation"]["estimated_daily_savings_liters"], 0)

            empty_cons = ConservationManager().evaluate_progress([], ws["conservation"]["goal"])
            self.assertEqual(empty_cons["estimated_daily_savings_liters"], 0.0)
            self.assertEqual(empty_cons["before_avg_liters"], 0.0)

            # Cumulative meter reading + context persistence check
            m1 = db.add_reading(
                priya.id,
                "2026-11-20",
                0.0,
                2.5,
                "Meter entry 1",
                "manual",
                reading_mode="cumulative",
                meter_reading_liters=10220.0,
                previous_meter_reading_liters=10000.0,
            )
            self.assertEqual(m1.volume_liters, 220.0)

            db.add_reading(priya.id, "2026-11-21", 520.0, 17.5, "Restart check", "manual")
            db.update_user_settings(priya.id, {"forecast_strategy": "moving_average", "forecast_horizon_days": 7})
            reopened = WaterDatabase(db_path)
            ws_reopened = reopened.get_workspace_payload(priya.id)
            self.assertEqual(len(ws_reopened["readings"]), 17)
            self.assertEqual(ws_reopened["settings"]["forecast_strategy"], "moving_average")
            self.assertTrue(any(a["date"] == "2026-11-21" for a in ws_reopened["alerts"]))
        finally:
            if os.path.exists(db_path):
                os.unlink(db_path)


if __name__ == "__main__":
    unittest.main()
