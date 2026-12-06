import test from 'node:test';
import assert from 'node:assert/strict';
import { Reading } from './Reading';
import { FlowSensor } from './Sensor';
import { WaterMeter } from './WaterMeter';
import { LinearRegressionForecaster, MovingAverageForecaster } from './Forecaster';
import { UsagePredictor } from './UsagePredictor';
import { Alert, AlertObserver } from './Alert';
import { LeakDetector, computeOccupancyFactor } from './LeakDetector';
import { ConservationManager } from './ConservationManager';
import { generateDeterministicDemoDataset } from './DemoData';

function makeReading(
  id: number,
  date: string,
  volumeLiters: number,
  nightFlowLph = 2.5,
  extra: Partial<ConstructorParameters<typeof Reading>[0]> = {}
): Reading {
  return new Reading({
    id,
    userId: 1,
    meterId: 'WM-0001',
    date,
    volumeLiters,
    nightFlowLph,
    source: 'manual',
    notes: '',
    ...extra,
  });
}

function buildBaselineHistory(days = 14, baseVolume = 310): Reading[] {
  const readings: Reading[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date('2026-11-01T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const vol = baseVolume + ((i % 3) - 1) * 10;
    readings.push(makeReading(i + 1, iso, vol, 2.5));
  }
  return readings;
}

test('Reading validation rejects empty, negative, or out-of-range inputs and accepts missing optional info', () => {
  const bad1 = Reading.validateInput({ date: 'invalid', volumeLiters: -10, nightFlowLph: 2 });
  assert.equal(bad1.valid, false);
  assert.ok(bad1.errors.length >= 2);

  const bad2 = Reading.validateInput({ date: '2026-11-18', volumeLiters: 0, nightFlowLph: -1 });
  assert.equal(bad2.valid, false);

  // Scenario 6: Missing optional activity information works cleanly
  const good = Reading.validateInput({
    date: '2026-11-18',
    volumeLiters: 310,
    nightFlowLph: 2.5,
    activityContext: '',
    peopleAtHome: null,
    notes: '',
  });
  assert.equal(good.valid, true);

  // Cumulative validation rejects decreasing meter reading
  const badMeter = Reading.validateInput({
    date: '2026-11-18',
    readingMode: 'cumulative',
    meterReadingLiters: 10200,
    previousMeterReadingLiters: 10300,
    nightFlowLph: 2.5,
  });
  assert.equal(badMeter.valid, false);
});

test('WaterMeter and FlowSensor capture cumulative meter readings and compute daily/weekly aggregations', () => {
  const sensor = new FlowSensor('FS-TEST', 'Main Pipe', 25, 2500);
  const meter = new WaterMeter('WM-0001', 1, sensor);

  // Scenario 7: Multiple cumulative meter readings (auto subtraction + multi-day interval)
  const r1 = meter.recordUsage({
    id: 1,
    date: '2026-11-10',
    readingMode: 'cumulative',
    meterReadingLiters: 10310,
    previousMeterReadingLiters: 10000,
    nightFlowLph: 2.0,
    source: 'manual',
  });
  const r2 = meter.recordUsage({
    id: 2,
    date: '2026-11-11',
    readingMode: 'cumulative',
    meterReadingLiters: 10640,
    nightFlowLph: 3.0,
    source: 'manual',
  });
  const r3 = meter.recordUsage({
    id: 3,
    date: '2026-11-14',
    readingMode: 'cumulative',
    meterReadingLiters: 11540,
    intervalDays: 3,
    nightFlowLph: 2.5,
    source: 'manual',
  });

  assert.equal(r1.volumeLiters, 310);
  assert.equal(r2.previousMeterReadingLiters, 10310);
  assert.equal(r2.volumeLiters, 330);
  assert.equal(r3.previousMeterReadingLiters, 10640);
  assert.equal(r3.volumeLiters, 900);
  assert.equal(r3.getDailyVolumeLiters(), 300);

  const metrics = meter.getSummaryMetrics();
  assert.equal(metrics.totalReadings, 3);
  assert.equal(metrics.todayLiters, 300);
  assert.equal(metrics.totalVolumeLiters, 1540);
  assert.equal(metrics.latestWeeklyTotalLiters, 1540);
  assert.equal(metrics.latestMeterReadingLiters, 11540);
  assert.equal(metrics.latestMeterReadingDate, '2026-11-14');
  assert.equal(meter.getMonthlyAggregation().length, 1);
  assert.equal(meter.getWeeklyAggregation().length, 1);
});

test('Demo dataset is 92 days long and strictly deterministic', () => {
  const d1 = generateDeterministicDemoDataset('2026-11-18');
  const d2 = generateDeterministicDemoDataset('2026-11-18');
  assert.equal(d1.length, 92);
  assert.deepEqual(d1, d2);
  assert.equal(d1[d1.length - 1].date, '2026-11-18');
});

test('UsagePredictor switches strategies via Strategy Pattern', () => {
  const raw = generateDeterministicDemoDataset('2026-11-18');
  const readings = raw.map(
    (r, idx) =>
      new Reading({
        id: idx + 1,
        userId: 1,
        meterId: 'WM-0001',
        date: r.date,
        volumeLiters: r.volumeLiters ?? 0,
        nightFlowLph: r.nightFlowLph,
        source: 'demo',
        notes: r.notes ?? '',
      })
  );

  const predictor = new UsagePredictor(new LinearRegressionForecaster());
  const lrResult = predictor.predict(readings, 14);
  assert.equal(lrResult.methodKey, 'linear_regression');
  assert.equal(lrResult.future.length, 14);
  assert.equal(lrResult.historical.length, 92);
  assert.ok(lrResult.nextDayPredictedLiters > 150 && lrResult.nextDayPredictedLiters < 600);

  predictor.setStrategy(new MovingAverageForecaster(7));
  const maResult = predictor.predict(readings, 7);
  assert.equal(maResult.methodKey, 'moving_average');
  assert.equal(maResult.future.length, 7);
  assert.notEqual(lrResult.nextDayPredictedLiters, maResult.nextDayPredictedLiters);
});

test('LeakDetector notifies Observer and categorizes Possible Leak risk levels', () => {
  const raw = generateDeterministicDemoDataset('2026-11-18');
  const readings = raw.map(
    (r, idx) =>
      new Reading({
        id: idx + 1,
        userId: 1,
        meterId: 'WM-0001',
        date: r.date,
        volumeLiters: r.volumeLiters ?? 0,
        nightFlowLph: r.nightFlowLph,
        source: 'demo',
        notes: r.notes ?? '',
      })
  );

  const predictor = new UsagePredictor(new LinearRegressionForecaster());
  const forecast = predictor.predict(readings, 7);
  const predMap = new Map(forecast.historical.map((h) => [h.date, h.predictedLiters]));

  const observed: Alert[] = [];
  const spyObserver: AlertObserver = {
    update(alert: Alert) {
      observed.push(alert);
    },
  };

  const detector = new LeakDetector();
  detector.attach(spyObserver);
  const analysis = detector.analyzeReadings(1, readings, predMap);

  assert.ok(observed.length >= 4, 'Expected at least 4 suspected leak alerts from demo anomaly windows');
  assert.ok(observed.some((a) => a.riskLevel === 'High Risk'));
  assert.ok(observed.every((a) => a.reason.includes('Possible Leak') || a.reason.includes('Suspected Leak')));
  assert.notEqual(analysis.overallRiskLevel, 'Normal');
});

test('LeakDetector Scenarios 1-4: normal, daytime spike context prompt, overnight flow, and washing-machine non-suppression', () => {
  const detector = new LeakDetector();
  const baseHistory = buildBaselineHistory(14, 310);

  // Scenario 1: Normal water consumption -> 0 alerts, 0 pending prompts
  const normalReadings = [...baseHistory, makeReading(15, '2026-11-15', 318, 2.4)];
  const normalAnalysis = detector.analyzeReadings(1, normalReadings, new Map(), { householdSize: 3 });
  assert.equal(normalAnalysis.generatedAlerts.length, 0);
  assert.equal(normalAnalysis.pendingContextReadings.length, 0);
  assert.equal(normalAnalysis.overallRiskLevel, 'Normal');

  // Scenario 2: Single isolated moderate daytime spike without context -> prompts user instead of false alert
  const daySpikeReadings = [...baseHistory, makeReading(15, '2026-11-15', 435, 2.6)];
  const daySpikeAnalysis = detector.analyzeReadings(1, daySpikeReadings, new Map(), { householdSize: 3 });
  assert.equal(daySpikeAnalysis.generatedAlerts.length, 0);
  assert.equal(daySpikeAnalysis.pendingContextReadings.length, 1);
  assert.equal(
    daySpikeAnalysis.pendingContextReadings[0].promptMessage,
    'Unusual water usage detected. Was there any additional activity today?'
  );

  // Scenario 2b: User answers "No additional activity" ('none') -> confirmed Possible Leak alert with expected range
  const noActivityReadings = [
    ...baseHistory,
    makeReading(15, '2026-11-15', 435, 2.6, { activityContext: 'none' }),
  ];
  const noActivityAnalysis = detector.analyzeReadings(1, noActivityReadings, new Map(), { householdSize: 3 });
  assert.equal(noActivityAnalysis.generatedAlerts.length, 1);
  assert.equal(noActivityAnalysis.pendingContextReadings.length, 0);
  assert.ok(noActivityAnalysis.generatedAlerts[0].expectedMaxLiters > noActivityAnalysis.generatedAlerts[0].expectedMinLiters);
  assert.ok(noActivityAnalysis.generatedAlerts[0].differenceLiters > 0);

  // Scenario 3: Unusual overnight consumption -> immediate alert with Continuous Nighttime Flow
  const nightReadings = [...baseHistory, makeReading(15, '2026-11-15', 395, 16.4)];
  const nightAnalysis = detector.analyzeReadings(1, nightReadings, new Map(), { householdSize: 3 });
  assert.equal(nightAnalysis.generatedAlerts.length, 1);
  assert.ok(nightAnalysis.generatedAlerts[0].ruleTriggered.includes('Continuous Nighttime Flow'));
  assert.ok(nightAnalysis.generatedAlerts[0].abnormalPattern.includes('Continuous overnight flow'));

  // Scenario 4a: High daytime consumption explained by washing_machine (+90 L allowance, normal night flow) -> no false alert
  const laundryExplained = [
    ...baseHistory,
    makeReading(15, '2026-11-15', 420, 2.5, { activityContext: 'washing_machine' }),
  ];
  const laundryOk = detector.analyzeReadings(1, laundryExplained, new Map(), { householdSize: 3 });
  assert.equal(laundryOk.generatedAlerts.length, 0);
  assert.equal(laundryOk.pendingContextReadings.length, 0);

  // Scenario 4b: Washing machine reported BUT high overnight flow persists -> must NOT suppress leak warning
  const laundryPlusNight = [
    ...baseHistory,
    makeReading(15, '2026-11-15', 430, 15.8, { activityContext: 'washing_machine' }),
  ];
  const laundryNightLeak = detector.analyzeReadings(1, laundryPlusNight, new Map(), { householdSize: 3 });
  assert.equal(laundryNightLeak.generatedAlerts.length, 1);

  // Scenario 4c: Washing machine reported BUT consumption still far exceeds activity-adjusted threshold -> alert triggers
  const laundryHugeSpike = [
    ...baseHistory,
    makeReading(15, '2026-11-15', 660, 2.8, { activityContext: 'washing_machine' }),
  ];
  const laundryHugeLeak = detector.analyzeReadings(1, laundryHugeSpike, new Map(), { householdSize: 3 });
  assert.equal(laundryHugeLeak.generatedAlerts.length, 1);
});

test('LeakDetector Scenario 5: Non-linear reduced household occupancy adjustment avoids naive proportionality', () => {
  const factor1of4 = computeOccupancyFactor(1, 4);
  // Shared domestic floor keeps 1/4 household around ~0.513, never 0.25
  assert.ok(factor1of4 > 0.45 && factor1of4 < 0.65);

  const detector = new LeakDetector();
  const base4Person = buildBaselineHistory(14, 400);

  // 1 person home out of 4: 210 L is within shared household floor -> should NOT cause false alert
  const reasonableReduced = [
    ...base4Person,
    makeReading(15, '2026-11-15', 210, 2.0, { peopleAtHome: 1 }),
  ];
  const okReduced = detector.analyzeReadings(1, reasonableReduced, new Map(), { householdSize: 4 });
  assert.equal(okReduced.generatedAlerts.length, 0);
  assert.equal(okReduced.pendingContextReadings.length, 0);

  // 1 person home out of 4, moderate elevation (295 L vs ~205 L expected, +44%) -> queued for optional context
  const moderateReduced = [
    ...base4Person,
    makeReading(15, '2026-11-15', 295, 2.4, { peopleAtHome: 1 }),
  ];
  const pendingReduced = detector.analyzeReadings(1, moderateReduced, new Map(), { householdSize: 4 });
  assert.equal(pendingReduced.pendingContextReadings.length, 1);

  // 1 person home out of 4, yet usage hit 390 L (nearly full 4-person baseline) -> immediate alert
  const excessReduced = [
    ...base4Person,
    makeReading(15, '2026-11-15', 390, 2.4, { peopleAtHome: 1 }),
  ];
  const flaggedReduced = detector.analyzeReadings(1, excessReduced, new Map(), { householdSize: 4 });
  assert.equal(flaggedReduced.generatedAlerts.length, 1);
  assert.ok(flaggedReduced.generatedAlerts[0].abnormalPattern.includes('reduced occupancy'));
});

test('ConservationManager evaluates goal progress and before/after savings', () => {
  const raw = generateDeterministicDemoDataset('2026-11-18');
  const readings = raw.map(
    (r, idx) =>
      new Reading({
        id: idx + 1,
        userId: 1,
        meterId: 'WM-0001',
        date: r.date,
        volumeLiters: r.volumeLiters ?? 0,
        nightFlowLph: r.nightFlowLph,
        source: 'demo',
        notes: r.notes ?? '',
      })
  );

  const manager = new ConservationManager();
  const progress = manager.evaluateProgress(readings, {
    userId: 1,
    dailyTargetLiters: 315,
    monthlyLimitLiters: 9600,
    baselineDailyLiters: 335,
    actionStartDate: '2026-10-28',
    actionLabel: 'Installed low-flow aerators and fixed cistern seal',
  });

  assert.ok(progress.beforeAvgLiters > progress.afterAvgLiters);
  assert.ok(progress.estimatedDailySavingsLiters > 0);
  assert.ok(progress.recommendations.length >= 1);
});

test('ConservationManager returns zero savings when readings list is empty', () => {
  const manager = new ConservationManager();
  const emptyProgress = manager.evaluateProgress([], {
    userId: 1,
    dailyTargetLiters: 310,
    monthlyLimitLiters: 9400,
    baselineDailyLiters: 342,
    actionStartDate: '2026-10-28',
    actionLabel: 'Baseline check',
  });

  assert.equal(emptyProgress.beforeAvgLiters, 0);
  assert.equal(emptyProgress.afterAvgLiters, 0);
  assert.equal(emptyProgress.estimatedDailySavingsLiters, 0);
  assert.equal(emptyProgress.estimatedTotalSavedLiters, 0);
  assert.equal(emptyProgress.savingsPercent, 0);
});
