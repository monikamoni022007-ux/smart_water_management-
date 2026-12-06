import { ActivityContext, DataSource, Reading, ReadingMode } from './Reading';
import { FlowSensor, Sensor } from './Sensor';

export interface AggregatedPeriod {
  period: string;
  label: string;
  totalLiters: number;
  averageDailyLiters: number;
  readingCount: number;
  maxLiters: number;
  minLiters: number;
}

export interface UsageSummaryMetrics {
  totalReadings: number;
  latestDate: string | null;
  todayLiters: number;
  latestWeeklyTotalLiters: number;
  latestMeterReadingLiters: number | null;
  latestMeterReadingDate: string | null;
  averageDailyLiters: number;
  sevenDayAverageLiters: number;
  thirtyDayAverageLiters: number;
  weekdayAverageLiters: number;
  weekendAverageLiters: number;
  stdDevLiters: number;
  totalVolumeLiters: number;
}

export class WaterMeter {
  public readonly meterId: string;
  public readonly userId: number;
  private readonly sensor: Sensor;
  private readings: Reading[];

  constructor(meterId: string, userId: number, sensor?: Sensor, initialReadings: Reading[] = []) {
    this.meterId = meterId;
    this.userId = userId;
    this.sensor = sensor ?? new FlowSensor(`FS-${meterId}`);
    this.readings = [...initialReadings].sort((a, b) => a.date.localeCompare(b.date));
  }

  public getSensor(): Sensor {
    return this.sensor;
  }

  public getReadings(): Reading[] {
    return [...this.readings];
  }

  public getLatestCumulativeReading(): { meterReadingLiters: number; date: string } | null {
    const cumulative = [...this.readings]
      .filter((r) => r.meterReadingLiters !== null)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    if (cumulative.length === 0) return null;
    const latest = cumulative[cumulative.length - 1];
    return {
      meterReadingLiters: latest.meterReadingLiters as number,
      date: latest.date,
    };
  }

  public recordUsage(params: {
    id: number;
    date: string;
    volumeLiters?: number;
    nightFlowLph: number;
    source: DataSource;
    notes?: string;
    readingMode?: ReadingMode;
    meterReadingLiters?: number | null;
    previousMeterReadingLiters?: number | null;
    intervalDays?: number;
    activityContext?: ActivityContext;
    peopleAtHome?: number | null;
  }): Reading {
    let computedVolume = params.volumeLiters;
    let previousMeter = params.previousMeterReadingLiters ?? null;
    let intervalDays = params.intervalDays ?? 1;

    if (params.readingMode === 'cumulative' && params.meterReadingLiters != null) {
      if (previousMeter === null) {
        const priorCumulative = [...this.readings]
          .filter((r) => r.meterReadingLiters !== null && r.date < params.date)
          .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
        if (priorCumulative.length > 0) {
          const prev = priorCumulative[priorCumulative.length - 1];
          previousMeter = prev.meterReadingLiters;
          const diffDays = Math.round(
            (new Date(`${params.date}T12:00:00Z`).getTime() -
              new Date(`${prev.date}T12:00:00Z`).getTime()) /
              86400000
          );
          if (diffDays >= 1) intervalDays = diffDays;
        }
      }
      if (previousMeter === null) {
        throw new Error('Previous meter reading is required for the first cumulative reading.');
      }
      computedVolume = Reading.computeConsumptionFromMeter(params.meterReadingLiters, previousMeter);
    }

    const reading = this.sensor.captureReading({
      id: params.id,
      userId: this.userId,
      meterId: this.meterId,
      date: params.date,
      volumeLiters: Number(computedVolume),
      nightFlowLph: params.nightFlowLph,
      source: params.source,
      notes: params.notes,
      readingMode: params.readingMode,
      meterReadingLiters: params.meterReadingLiters,
      previousMeterReadingLiters: previousMeter,
      intervalDays,
      activityContext: params.activityContext,
      peopleAtHome: params.peopleAtHome,
    });
    this.readings.push(reading);
    this.readings.sort((a, b) => a.date.localeCompare(b.date));
    return reading;
  }

  public getSummaryMetrics(): UsageSummaryMetrics {
    if (this.readings.length === 0) {
      return {
        totalReadings: 0,
        latestDate: null,
        todayLiters: 0,
        latestWeeklyTotalLiters: 0,
        latestMeterReadingLiters: null,
        latestMeterReadingDate: null,
        averageDailyLiters: 0,
        sevenDayAverageLiters: 0,
        thirtyDayAverageLiters: 0,
        weekdayAverageLiters: 0,
        weekendAverageLiters: 0,
        stdDevLiters: 0,
        totalVolumeLiters: 0,
      };
    }

    const sorted = [...this.readings].sort((a, b) => a.date.localeCompare(b.date));
    const totalVolumeLiters = sorted.reduce((acc, r) => acc + r.volumeLiters, 0);
    const totalCoveredDays = sorted.reduce((acc, r) => acc + r.intervalDays, 0);
    const averageDailyLiters = totalCoveredDays > 0 ? totalVolumeLiters / totalCoveredDays : 0;

    const latest = sorted[sorted.length - 1];
    const last7 = sorted.slice(-7);
    const last30 = sorted.slice(-30);

    const last7Days = last7.reduce((acc, r) => acc + r.intervalDays, 0);
    const last30Days = last30.reduce((acc, r) => acc + r.intervalDays, 0);

    const weekdays = sorted.filter((r) => !r.isWeekend());
    const weekends = sorted.filter((r) => r.isWeekend());

    const dailyRates = sorted.map((r) => r.getDailyVolumeLiters());
    const variance =
      dailyRates.reduce((acc, v) => acc + Math.pow(v - averageDailyLiters, 2), 0) / dailyRates.length;

    const weeklyPeriods = this.getWeeklyAggregation();
    const latestWeeklyTotalLiters =
      weeklyPeriods.length > 0 ? weeklyPeriods[weeklyPeriods.length - 1].totalLiters : 0;
    const latestCum = this.getLatestCumulativeReading();

    return {
      totalReadings: sorted.length,
      latestDate: latest.date,
      todayLiters: Number(latest.getDailyVolumeLiters().toFixed(1)),
      latestWeeklyTotalLiters,
      latestMeterReadingLiters: latestCum?.meterReadingLiters ?? null,
      latestMeterReadingDate: latestCum?.date ?? null,
      averageDailyLiters: Number(averageDailyLiters.toFixed(1)),
      sevenDayAverageLiters: Number(
        (last7.reduce((acc, r) => acc + r.volumeLiters, 0) / Math.max(1, last7Days)).toFixed(1)
      ),
      thirtyDayAverageLiters: Number(
        (last30.reduce((acc, r) => acc + r.volumeLiters, 0) / Math.max(1, last30Days)).toFixed(1)
      ),
      weekdayAverageLiters:
        weekdays.length > 0
          ? Number(
              (
                weekdays.reduce((acc, r) => acc + r.getDailyVolumeLiters(), 0) / weekdays.length
              ).toFixed(1)
            )
          : 0,
      weekendAverageLiters:
        weekends.length > 0
          ? Number(
              (
                weekends.reduce((acc, r) => acc + r.getDailyVolumeLiters(), 0) / weekends.length
              ).toFixed(1)
            )
          : 0,
      stdDevLiters: Number(Math.sqrt(variance).toFixed(1)),
      totalVolumeLiters: Number(totalVolumeLiters.toFixed(1)),
    };
  }

  public getWeeklyAggregation(): AggregatedPeriod[] {
    const groups = new Map<string, Reading[]>();
    for (const reading of this.readings) {
      const weekKey = getISOWeekKey(reading.date);
      const list = groups.get(weekKey) ?? [];
      list.push(reading);
      groups.set(weekKey, list);
    }

    return Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, items]) => {
        const total = items.reduce((s, r) => s + r.volumeLiters, 0);
        const coveredDays = items.reduce((s, r) => s + r.intervalDays, 0);
        const dailyVols = items.map((r) => r.getDailyVolumeLiters());
        return {
          period,
          label: period,
          totalLiters: Number(total.toFixed(1)),
          averageDailyLiters: Number((total / Math.max(1, coveredDays)).toFixed(1)),
          readingCount: items.length,
          maxLiters: Math.max(...dailyVols),
          minLiters: Math.min(...dailyVols),
        };
      });
  }

  public getMonthlyAggregation(): AggregatedPeriod[] {
    const groups = new Map<string, Reading[]>();
    for (const reading of this.readings) {
      const monthKey = reading.date.slice(0, 7);
      const list = groups.get(monthKey) ?? [];
      list.push(reading);
      groups.set(monthKey, list);
    }

    return Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, items]) => {
        const total = items.reduce((s, r) => s + r.volumeLiters, 0);
        const coveredDays = items.reduce((s, r) => s + r.intervalDays, 0);
        const dailyVols = items.map((r) => r.getDailyVolumeLiters());
        const [y, m] = period.split('-');
        const monthDate = new Date(Date.UTC(Number(y), Number(m) - 1, 1));
        const label = monthDate.toLocaleDateString('en-US', {
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        });
        return {
          period,
          label,
          totalLiters: Number(total.toFixed(1)),
          averageDailyLiters: Number((total / Math.max(1, coveredDays)).toFixed(1)),
          readingCount: items.length,
          maxLiters: Math.max(...dailyVols),
          minLiters: Math.min(...dailyVols),
        };
      });
  }
}

function getISOWeekKey(dateStr: string): string {
  const date = new Date(`${dateStr}T12:00:00Z`);
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}
