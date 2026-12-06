import { Alert, AlertObserver, AlertRiskLevel } from './Alert';
import { ActivityContext, Reading } from './Reading';

export interface LeakThresholds {
  spikePercentThreshold: number;
  highRiskPercentThreshold: number;
  nightFlowThresholdLph: number;
  consecutiveAbnormalDays: number;
  historicalZThreshold: number;
}

export const DEFAULT_LEAK_THRESHOLDS: LeakThresholds = {
  spikePercentThreshold: 30,
  highRiskPercentThreshold: 60,
  nightFlowThresholdLph: 12,
  consecutiveAbnormalDays: 2,
  historicalZThreshold: 2.0,
};

export const ACTIVITY_ALLOWANCE_LITERS: Record<ActivityContext, number> = {
  '': 0,
  none: 0,
  washing_machine: 90,
  cleaning: 75,
  gardening: 130,
  other: 80,
};

export const ACTIVITY_LABELS: Record<ActivityContext, string> = {
  '': 'Not provided',
  none: 'No additional activity',
  washing_machine: 'Washing machine',
  cleaning: 'Cleaning',
  gardening: 'Gardening',
  other: 'Other activity',
};

export interface PendingContextReading {
  readingId: number;
  date: string;
  actualLiters: number;
  expectedLiters: number;
  expectedMinLiters: number;
  expectedMaxLiters: number;
  differenceLiters: number;
  deviationPercent: number;
  nightFlowLph: number;
  peopleAtHome: number | null;
  promptMessage: string;
}

export interface LeakAnalysisOptions {
  householdSize?: number;
}

export interface LeakAnalysisResult {
  overallRiskLevel: AlertRiskLevel;
  activeAlertsCount: number;
  generatedAlerts: Alert[];
  pendingContextReadings: PendingContextReading[];
  lastAnalyzedDate: string | null;
}

export class AlertCollectorObserver implements AlertObserver {
  public readonly collected: Alert[] = [];

  public update(alert: Alert): void {
    this.collected.push(alert);
  }
}

/**
 * Computes a realistic non-linear household occupancy multiplier.
 * Shared domestic baseline (standby losses, kitchen cleaning, garden/maintenance)
 * does not drop linearly to 0 as occupancy decreases.
 */
export function computeOccupancyFactor(
  peopleAtHome: number | null | undefined,
  householdSize: number | undefined
): number {
  if (
    peopleAtHome === null ||
    peopleAtHome === undefined ||
    !householdSize ||
    householdSize <= 0
  ) {
    return 1.0;
  }
  const ratio = peopleAtHome / householdSize;
  const raw = 0.35 + 0.65 * ratio;
  return Number(Math.min(Math.max(raw, 0.45), 1.35).toFixed(3));
}

function learnBaselineForReading(
  reading: Reading,
  priorReadings: Reading[],
  predictedByDate: Map<string, number>,
  householdSize?: number
): {
  baseExpected: number;
  learnedExpected: number;
  expectedMin: number;
  expectedMax: number;
  baselineStd: number;
} {
  const forecastVal = predictedByDate.get(reading.date);
  let baseExpected: number;
  let baselineStd = 25;

  if (priorReadings.length >= 3) {
    const priorVols = priorReadings.map((p) => p.getDailyVolumeLiters()).sort((a, b) => a - b);
    const trimCount = Math.max(2, Math.floor(priorVols.length * 0.85));
    const trimmed = priorVols.slice(0, trimCount);
    const trimmedMean = trimmed.reduce((s, v) => s + v, 0) / trimmed.length;
    const cutoff = trimmed[trimmed.length - 1] * 1.15;

    const sameCadence = priorReadings
      .filter((p) => p.isWeekend() === reading.isWeekend() && p.getDailyVolumeLiters() <= cutoff)
      .map((p) => p.getDailyVolumeLiters());

    const cadenceAvg =
      sameCadence.length >= 2
        ? sameCadence.reduce((s, v) => s + v, 0) / sameCadence.length
        : trimmedMean;

    baseExpected =
      forecastVal !== undefined ? cadenceAvg * 0.6 + forecastVal * 0.4 : cadenceAvg;

    const variance =
      trimmed.reduce((s, v) => s + Math.pow(v - trimmedMean, 2), 0) / trimmed.length;
    baselineStd = Math.max(Math.sqrt(variance), baseExpected * 0.08, 18);
  } else {
    baseExpected = forecastVal ?? reading.getDailyVolumeLiters();
    baselineStd = Math.max(baseExpected * 0.1, 20);
  }

  const occupancyFactor = computeOccupancyFactor(reading.peopleAtHome, householdSize);
  const learnedExpected = Number((baseExpected * occupancyFactor).toFixed(1));
  const expectedMin = Number(Math.max(20, learnedExpected - 1.25 * baselineStd).toFixed(1));
  const expectedMax = Number(
    Math.max(learnedExpected * 1.2, learnedExpected + 1.5 * baselineStd).toFixed(1)
  );

  return {
    baseExpected: Number(baseExpected.toFixed(1)),
    learnedExpected,
    expectedMin,
    expectedMax,
    baselineStd,
  };
}

/**
 * Subject (Observable) in the Observer Pattern.
 * Evaluates historical/recent readings for Possible Leak patterns using learned household patterns,
 * overnight flow, multi-period sustained elevation, and optional user context.
 */
export class LeakDetector {
  private observers: AlertObserver[] = [];
  private thresholds: LeakThresholds;

  constructor(thresholds: Partial<LeakThresholds> = {}) {
    this.thresholds = { ...DEFAULT_LEAK_THRESHOLDS, ...thresholds };
  }

  public getThresholds(): LeakThresholds {
    return { ...this.thresholds };
  }

  public updateThresholds(next: Partial<LeakThresholds>): void {
    this.thresholds = { ...this.thresholds, ...next };
  }

  public attach(observer: AlertObserver): void {
    if (!this.observers.includes(observer)) {
      this.observers.push(observer);
    }
  }

  public detach(observer: AlertObserver): void {
    this.observers = this.observers.filter((o) => o !== observer);
  }

  public notify(alert: Alert): void {
    for (const observer of this.observers) {
      observer.update(alert);
    }
  }

  public analyzeReadings(
    userId: number,
    readings: Reading[],
    predictedByDate: Map<string, number>,
    options: LeakAnalysisOptions = {}
  ): LeakAnalysisResult {
    const sorted = [...readings].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    if (sorted.length === 0) {
      return {
        overallRiskLevel: 'Normal',
        activeAlertsCount: 0,
        generatedAlerts: [],
        pendingContextReadings: [],
        lastAnalyzedDate: null,
      };
    }

    const collector = new AlertCollectorObserver();
    this.attach(collector);

    const pendingContextReadings: PendingContextReading[] = [];
    let consecutiveElevated = 0;

    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i];
      const prior = sorted.slice(0, i);
      const actualDaily = r.getDailyVolumeLiters();

      const {
        baseExpected,
        learnedExpected,
        expectedMin,
        expectedMax,
        baselineStd,
      } = learnBaselineForReading(r, prior, predictedByDate, options.householdSize);

      const allowance = ACTIVITY_ALLOWANCE_LITERS[r.activityContext] ?? 0;
      const adjustedExpected = Number((learnedExpected + allowance).toFixed(1));
      const adjustedMax = Number((expectedMax + allowance).toFixed(1));

      const rawDiff = Number((actualDaily - learnedExpected).toFixed(1));
      const rawDeviationPct =
        learnedExpected > 0 ? ((actualDaily - learnedExpected) / learnedExpected) * 100 : 0;
      const adjustedDeviationPct =
        adjustedExpected > 0 ? ((actualDaily - adjustedExpected) / adjustedExpected) * 100 : 0;
      const adjustedZ = (actualDaily - adjustedExpected) / baselineStd;

      const isNightFlowElevated = r.nightFlowLph >= this.thresholds.nightFlowThresholdLph;
      const isNightFlowSevere = r.nightFlowLph >= this.thresholds.nightFlowThresholdLph * 1.6;
      const isRawSpike =
        rawDeviationPct >= this.thresholds.spikePercentThreshold && actualDaily > expectedMax;
      const isAdjustedSpike =
        adjustedDeviationPct >= this.thresholds.spikePercentThreshold && actualDaily > adjustedMax;
      const isHighSpike = adjustedDeviationPct >= this.thresholds.highRiskPercentThreshold;
      const isStatisticalOutlier =
        prior.length >= 6 && adjustedZ >= this.thresholds.historicalZThreshold;

      const isReducedOccupancy =
        r.peopleAtHome !== null &&
        options.householdSize !== undefined &&
        r.peopleAtHome < options.householdSize;
      const isReducedOccupancyExcess =
        isReducedOccupancy &&
        actualDaily >= baseExpected * 0.88 &&
        adjustedDeviationPct >= this.thresholds.spikePercentThreshold;

      const hasContext = r.activityContext !== '';
      const isExplainedByActivity =
        hasContext &&
        r.activityContext !== 'none' &&
        !isAdjustedSpike &&
        !isNightFlowElevated;

      if (
        (isAdjustedSpike || isNightFlowElevated || isStatisticalOutlier || isReducedOccupancyExcess) &&
        !isExplainedByActivity
      ) {
        consecutiveElevated += 1;
      } else {
        consecutiveElevated = 0;
      }

      const isConsecutivePattern =
        consecutiveElevated >= this.thresholds.consecutiveAbnormalDays;

      // Normal or explained by reported household activity with normal overnight flow -> no leak alert!
      if (isExplainedByActivity && !isConsecutivePattern) {
        continue;
      }

      if (
        !isRawSpike &&
        !isAdjustedSpike &&
        !isNightFlowElevated &&
        !isStatisticalOutlier &&
        !isConsecutivePattern &&
        !isReducedOccupancyExcess
      ) {
        continue;
      }

      // Single isolated moderate daytime spike without optional context & normal overnight flow:
      // Ask the short contextual question first instead of immediately triggering a false alert.
      const isIsolatedModerateDaySpike =
        (isRawSpike || isReducedOccupancyExcess) &&
        !hasContext &&
        !isNightFlowElevated &&
        !isConsecutivePattern &&
        !isHighSpike;

      if (isIsolatedModerateDaySpike) {
        pendingContextReadings.push({
          readingId: r.id,
          date: r.date,
          actualLiters: Number(actualDaily.toFixed(1)),
          expectedLiters: learnedExpected,
          expectedMinLiters: expectedMin,
          expectedMaxLiters: expectedMax,
          differenceLiters: rawDiff,
          deviationPercent: Number(rawDeviationPct.toFixed(1)),
          nightFlowLph: Number(r.nightFlowLph.toFixed(1)),
          peopleAtHome: r.peopleAtHome,
          promptMessage: 'Unusual water usage detected. Was there any additional activity today?',
        });
        continue;
      }

      // Multi-indicator or confirmed leak gate:
      const multiIndicatorConfirmed =
        isNightFlowElevated ||
        isConsecutivePattern ||
        isHighSpike ||
        (isAdjustedSpike && r.activityContext === 'none') ||
        (isAdjustedSpike && isStatisticalOutlier) ||
        isReducedOccupancyExcess;

      if (!multiIndicatorConfirmed) {
        continue;
      }

      const triggeredRules: string[] = [];
      const reasons: string[] = [];
      const patternTags: string[] = [];

      if (isNightFlowElevated) {
        triggeredRules.push('Continuous Nighttime Flow');
        patternTags.push('Continuous overnight flow');
        reasons.push(
          `Suspected Leak: continuous overnight flow reached ${r.nightFlowLph.toFixed(
            1
          )} L/h (limit ${this.thresholds.nightFlowThresholdLph} L/h) while taps should be closed.`
        );
      }

      if (isAdjustedSpike) {
        triggeredRules.push('Expected vs Actual Surge');
        patternTags.push(
          isReducedOccupancyExcess
            ? `High usage despite reduced occupancy (${r.peopleAtHome} of ${options.householdSize} at home)`
            : 'Consumption far above learned pattern'
        );
        if (allowance > 0) {
          reasons.push(
            `Possible Leak: daily usage of ${actualDaily.toFixed(0)} L exceeded your learned baseline (${learnedExpected.toFixed(
              0
            )} L, range ${expectedMin.toFixed(0)}–${expectedMax.toFixed(
              0
            )} L) and remained ${adjustedDeviationPct.toFixed(1)}% above normal even after accounting for ${
              ACTIVITY_LABELS[r.activityContext]
            } (+${allowance} L).`
          );
        } else {
          reasons.push(
            `Possible Leak: daily usage of ${actualDaily.toFixed(0)} L exceeded expected ${learnedExpected.toFixed(
              0
            )} L (range ${expectedMin.toFixed(0)}–${expectedMax.toFixed(0)} L) by ${rawDiff.toFixed(
              0
            )} L (+${rawDeviationPct.toFixed(1)}%).`
          );
        }
      }

      if (isConsecutivePattern) {
        triggeredRules.push('Multi-Period Sustained Elevation');
        patternTags.push(`Sustained elevation (${consecutiveElevated} consecutive days)`);
        reasons.push(
          `Possible Leak: elevated usage continued across ${consecutiveElevated} consecutive periods.`
        );
      }

      if (r.activityContext === 'none') {
        patternTags.push('No extra activity reported');
        reasons.push('Confirmed no additional household activity occurred.');
      }

      if (isStatisticalOutlier && !isAdjustedSpike) {
        triggeredRules.push('Historical Variance Outlier');
        patternTags.push('Outlier vs historical pattern');
        reasons.push(
          `Suspected Leak: usage sits ${adjustedZ.toFixed(1)}σ above your learned baseline (${learnedExpected.toFixed(
            0
          )} L/day).`
        );
      }

      let riskLevel: AlertRiskLevel = 'Low Risk';
      if (
        isHighSpike ||
        isNightFlowSevere ||
        (isConsecutivePattern && isNightFlowElevated && isAdjustedSpike)
      ) {
        riskLevel = 'High Risk';
      } else if (
        (isAdjustedSpike && isNightFlowElevated) ||
        isNightFlowElevated ||
        isAdjustedSpike ||
        isConsecutivePattern
      ) {
        riskLevel = 'Medium Risk';
      }

      const recommendedAction = isNightFlowElevated
        ? 'Check toilet cistern flapper valves and shut off taps overnight, then compare meter readings before sleep and in the morning.'
        : isHighSpike
        ? 'Inspect outdoor valves, pressurized pipes, and water heater relief valves for a burst or stuck shutoff.'
        : 'Check under-sink plumbing joints, outdoor hoses, and toilet tanks, and log your next meter reading within 24 hours.';

      const alert = new Alert({
        id: 0,
        userId,
        date: r.date,
        riskLevel,
        ruleTriggered: triggeredRules.join(' + '),
        reason: reasons.join(' '),
        expectedLiters: learnedExpected,
        expectedMinLiters: expectedMin,
        expectedMaxLiters: expectedMax,
        differenceLiters: rawDiff,
        actualLiters: Number(actualDaily.toFixed(1)),
        nightFlowLph: Number(r.nightFlowLph.toFixed(1)),
        abnormalPattern: patternTags.join(' · '),
        activityContext: r.activityContext,
        recommendedAction,
        status: 'Active',
      });

      this.notify(alert);
    }

    this.detach(collector);

    const recentWindowStart = sorted[Math.max(0, sorted.length - 14)].date;
    const recentAlerts = collector.collected.filter((a) => a.date >= recentWindowStart);

    let overallRiskLevel: AlertRiskLevel = 'Normal';
    if (recentAlerts.some((a) => a.riskLevel === 'High Risk')) {
      overallRiskLevel = 'High Risk';
    } else if (recentAlerts.some((a) => a.riskLevel === 'Medium Risk')) {
      overallRiskLevel = 'Medium Risk';
    } else if (recentAlerts.some((a) => a.riskLevel === 'Low Risk')) {
      overallRiskLevel = 'Low Risk';
    }

    return {
      overallRiskLevel,
      activeAlertsCount: collector.collected.length,
      generatedAlerts: collector.collected,
      pendingContextReadings: [...pendingContextReadings].reverse(),
      lastAnalyzedDate: sorted[sorted.length - 1].date,
    };
  }
}
