import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getTodayISO, WaterDatabase } from './database';

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test('WaterDatabase enforces per-user isolation and persists CRUD + alert statuses', () => {
  const tmpFile = path.join(os.tmpdir(), `aqualedger-test-${Date.now()}.db`);
  const today = getTodayISO();
  const nextDay = addDays(today, 1);
  const dayAfter = addDays(today, 2);
  try {
    const db = new WaterDatabase(tmpFile);
    const users = db.listUsers();
    assert.equal(users.length, 2);

    const alex = users[0];
    const priya = users[1];

    const alexInitial = db.getWorkspacePayload(alex.id);
    const priyaInitial = db.getWorkspacePayload(priya.id);
    assert.equal(alexInitial.readings.length, 92);
    assert.equal(priyaInitial.readings.length, 14);

    // Priya creates a reading; Alex's readings count must remain 92
    const created = db.addReading(priya.id, {
      date: nextDay,
      volumeLiters: 495,
      nightFlowLph: 19.5,
      notes: 'Manual anomaly check',
      source: 'manual',
    });

    assert.equal(db.getReadingsForUser(alex.id).length, 92);
    assert.equal(db.getReadingsForUser(priya.id).length, 15);

    // Alex cannot delete Priya's reading
    assert.equal(db.deleteReading(alex.id, created.id), false);
    assert.equal(db.getReadingsForUser(priya.id).length, 15);

    // Priya's anomaly reading triggers an alert, which can be acknowledged
    const priyaPayload = db.getWorkspacePayload(priya.id);
    assert.ok(priyaPayload.alerts.length >= 1);
    const alertId = priyaPayload.alerts[0].id;
    const acked = db.updateAlertStatus(priya.id, alertId, 'Acknowledged');
    assert.equal(acked?.status, 'Acknowledged');

    // Priya can delete her reading
    assert.equal(db.deleteReading(priya.id, created.id), true);
    assert.equal(db.getReadingsForUser(priya.id).length, 14);

    // Add persistent manual reading, update goal & strategy, and reopen WaterDatabase to verify persistence across restarts
    const saved = db.addReading(priya.id, {
      date: dayAfter,
      volumeLiters: 510,
      nightFlowLph: 16.5,
      notes: 'Persisted check',
      source: 'manual',
    });
    db.updateUserSettings(priya.id, { forecastStrategy: 'moving_average', forecastHorizonDays: 7 });
    db.updateUserSettings(priya.id, {
      forecastStrategy: undefined,
      spikePercentThreshold: 35,
      highRiskPercentThreshold: 70,
    });
    db.updateConservationGoal(priya.id, {
      userId: priya.id,
      dailyTargetLiters: 205,
      monthlyLimitLiters: 6150,
      baselineDailyLiters: 230,
      actionStartDate: '2026-11-01',
      actionLabel: 'Replaced leaking tap washer',
    });

    const reopened = new WaterDatabase(tmpFile);
    const wsAfterRestart = reopened.getWorkspacePayload(priya.id);
    assert.equal(wsAfterRestart.readings.length, 15);
    assert.equal(wsAfterRestart.readings[wsAfterRestart.readings.length - 1].id, saved.id);
    assert.equal(wsAfterRestart.settings.forecastStrategy, 'moving_average');
    assert.equal(wsAfterRestart.settings.forecastHorizonDays, 7);
    assert.equal(wsAfterRestart.settings.spikePercentThreshold, 35);
    assert.equal(wsAfterRestart.conservation.goal.dailyTargetLiters, 205);
    assert.ok(wsAfterRestart.alerts.some((a) => a.date === dayAfter));
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
});

test('WaterDatabase resolves cumulative meter sequences and contextual follow-up updates', () => {
  const tmpFile = path.join(os.tmpdir(), `aqualedger-cum-${Date.now()}.db`);
  const today = getTodayISO();
  const d1 = addDays(today, 1);
  const d2 = addDays(today, 2);
  const d3 = addDays(today, 3);
  try {
    const db = new WaterDatabase(tmpFile);
    const priya = db.listUsers()[1]; // 14-day apartment baseline ~210 L/day

    // Add cumulative meter reading 1: 10000 -> 10215 (+215 L)
    const m1 = db.addReading(priya.id, {
      date: d1,
      readingMode: 'cumulative',
      meterReadingLiters: 10215,
      previousMeterReadingLiters: 10000,
      nightFlowLph: 2.0,
      source: 'manual',
    });
    assert.equal(m1.volumeLiters, 215);
    assert.equal(m1.meterReadingLiters, 10215);

    // Add cumulative meter reading 2 without previousMeterReadingLiters -> auto-subtracts 10215 (10425 - 10215 = 210)
    const m2 = db.addReading(priya.id, {
      date: d2,
      readingMode: 'cumulative',
      meterReadingLiters: 10425,
      nightFlowLph: 2.1,
      source: 'manual',
    });
    assert.equal(m2.previousMeterReadingLiters, 10215);
    assert.equal(m2.volumeLiters, 210);

    // Add an isolated daytime spike via cumulative meter (10425 -> 10725 = +300 L, normal night flow)
    const spike = db.addReading(priya.id, {
      date: d3,
      readingMode: 'cumulative',
      meterReadingLiters: 10725,
      nightFlowLph: 2.2,
      source: 'manual',
    });
    assert.equal(spike.volumeLiters, 300);

    // Should be queued in pendingContextReadings, NOT an immediate false leak alert
    const pendingBefore = db.getPendingContextForReading(priya.id, spike.id);
    assert.ok(pendingBefore);
    const wsPending = db.getWorkspacePayload(priya.id);
    assert.ok(!wsPending.alerts.some((a) => a.date === d3));

    // User reports washing_machine -> explains spike, no false alert
    db.updateReadingContext(priya.id, spike.id, { activityContext: 'washing_machine' });
    assert.equal(db.getPendingContextForReading(priya.id, spike.id), null);
    assert.ok(!db.getWorkspacePayload(priya.id).alerts.some((a) => a.date === d3));

    // User changes context to 'none' (no extra activity) -> Possible Leak alert appears with explainability fields
    db.updateReadingContext(priya.id, spike.id, { activityContext: 'none' });
    const wsConfirmed = db.getWorkspacePayload(priya.id);
    const alert = wsConfirmed.alerts.find((a) => a.date === d3);
    if (!alert) {
      assert.fail('Expected confirmed alert for isolated spike with no extra activity');
    }
    assert.ok((alert.expectedMaxLiters ?? 0) > (alert.expectedMinLiters ?? 0));
    assert.ok((alert.differenceLiters ?? 0) > 0);
    assert.equal(wsConfirmed.summary.latestMeterReadingLiters, 10725);
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
});
