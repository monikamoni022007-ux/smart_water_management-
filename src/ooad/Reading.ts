export type DataSource = 'demo' | 'manual';
export type ReadingMode = 'daily' | 'cumulative';
export type ActivityContext = '' | 'washing_machine' | 'cleaning' | 'gardening' | 'other' | 'none';

export const ALLOWED_ACTIVITY_CONTEXTS: ReadonlyArray<ActivityContext> = [
  '',
  'washing_machine',
  'cleaning',
  'gardening',
  'other',
  'none',
];

export interface ReadingInput {
  date: string;
  volumeLiters?: number;
  nightFlowLph: number;
  notes?: string;
  source?: DataSource;
  meterId?: string;
  readingMode?: ReadingMode;
  meterReadingLiters?: number | null;
  previousMeterReadingLiters?: number | null;
  intervalDays?: number;
  activityContext?: ActivityContext;
  peopleAtHome?: number | null;
}

export interface ReadingProps {
  id: number;
  userId: number;
  meterId: string;
  date: string;
  volumeLiters: number;
  nightFlowLph: number;
  source: DataSource;
  notes: string;
  readingMode?: ReadingMode;
  meterReadingLiters?: number | null;
  previousMeterReadingLiters?: number | null;
  intervalDays?: number;
  activityContext?: ActivityContext;
  peopleAtHome?: number | null;
  createdAt?: string;
}

export class Reading {
  public readonly id: number;
  public readonly userId: number;
  public readonly meterId: string;
  public readonly date: string;
  public readonly volumeLiters: number;
  public readonly nightFlowLph: number;
  public readonly source: DataSource;
  public readonly notes: string;
  public readonly readingMode: ReadingMode;
  public readonly meterReadingLiters: number | null;
  public readonly previousMeterReadingLiters: number | null;
  public readonly intervalDays: number;
  public readonly activityContext: ActivityContext;
  public readonly peopleAtHome: number | null;
  public readonly createdAt: string;

  constructor(props: ReadingProps) {
    this.id = props.id;
    this.userId = props.userId;
    this.meterId = props.meterId;
    this.date = props.date;
    this.volumeLiters = Number(props.volumeLiters);
    this.nightFlowLph = Number(props.nightFlowLph);
    this.source = props.source;
    this.notes = props.notes ?? '';
    this.readingMode = props.readingMode === 'cumulative' ? 'cumulative' : 'daily';
    this.meterReadingLiters =
      props.meterReadingLiters !== undefined && props.meterReadingLiters !== null
        ? Number(props.meterReadingLiters)
        : null;
    this.previousMeterReadingLiters =
      props.previousMeterReadingLiters !== undefined && props.previousMeterReadingLiters !== null
        ? Number(props.previousMeterReadingLiters)
        : null;
    this.intervalDays = Math.max(1, Math.round(Number(props.intervalDays ?? 1)));
    this.activityContext = ALLOWED_ACTIVITY_CONTEXTS.includes(props.activityContext ?? '')
      ? (props.activityContext ?? '')
      : '';
    this.peopleAtHome =
      props.peopleAtHome !== undefined && props.peopleAtHome !== null
        ? Math.max(1, Math.min(20, Math.round(Number(props.peopleAtHome))))
        : null;
    this.createdAt = props.createdAt ?? new Date().toISOString();
  }

  public isWeekend(): boolean {
    const parsed = new Date(`${this.date}T12:00:00Z`);
    const day = parsed.getUTCDay();
    return day === 0 || day === 6;
  }

  public getDayOfWeek(): number {
    const parsed = new Date(`${this.date}T12:00:00Z`);
    return parsed.getUTCDay();
  }

  /**
   * Returns daily-equivalent water consumption in liters.
   * For standard daily readings (intervalDays = 1), equals volumeLiters.
   * For multi-day cumulative meter intervals, divides interval volume by covered days.
   */
  public getDailyVolumeLiters(): number {
    if (this.intervalDays <= 1) return this.volumeLiters;
    return Number((this.volumeLiters / this.intervalDays).toFixed(1));
  }

  public static computeConsumptionFromMeter(
    currentMeterReading: number,
    previousMeterReading: number
  ): number {
    if (!Number.isFinite(currentMeterReading) || !Number.isFinite(previousMeterReading)) {
      throw new Error('Meter readings must be valid numbers.');
    }
    if (previousMeterReading < 0 || currentMeterReading < 0) {
      throw new Error('Meter readings cannot be negative.');
    }
    if (currentMeterReading <= previousMeterReading) {
      throw new Error('Latest meter reading must be greater than the previous meter reading.');
    }
    return Number((currentMeterReading - previousMeterReading).toFixed(1));
  }

  public static validateInput(input: Partial<ReadingInput>): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!input.date || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
      errors.push('Date must be a valid YYYY-MM-DD value.');
    } else {
      const d = new Date(`${input.date}T00:00:00Z`);
      if (Number.isNaN(d.getTime())) {
        errors.push('Date is invalid.');
      }
    }

    const mode: ReadingMode = input.readingMode === 'cumulative' ? 'cumulative' : 'daily';

    if (mode === 'cumulative') {
      const curr = input.meterReadingLiters;
      const prev = input.previousMeterReadingLiters;
      if (curr === undefined || curr === null || Number.isNaN(Number(curr)) || Number(curr) <= 0) {
        errors.push('Current cumulative meter reading must be a positive number.');
      }
      if (prev === undefined || prev === null || Number.isNaN(Number(prev)) || Number(prev) < 0) {
        errors.push('Previous meter reading is required for cumulative calculation.');
      }
      if (
        curr !== undefined &&
        curr !== null &&
        prev !== undefined &&
        prev !== null &&
        !Number.isNaN(Number(curr)) &&
        !Number.isNaN(Number(prev))
      ) {
        if (Number(curr) <= Number(prev)) {
          errors.push('Latest meter reading must be greater than the previous meter reading.');
        } else {
          const diff = Number(curr) - Number(prev);
          const days = Math.max(1, Math.round(Number(input.intervalDays ?? 1)));
          if (diff <= 0 || diff / days > 50000) {
            errors.push('Calculated daily water volume must be between 1 and 50,000 liters.');
          }
        }
      }
    } else {
      if (
        input.volumeLiters === undefined ||
        input.volumeLiters === null ||
        Number.isNaN(Number(input.volumeLiters))
      ) {
        errors.push('Water volume (liters) is required.');
      } else {
        const vol = Number(input.volumeLiters);
        if (vol <= 0 || vol > 50000) {
          errors.push('Water volume must be between 1 and 50,000 liters.');
        }
      }
    }

    if (
      input.nightFlowLph === undefined ||
      input.nightFlowLph === null ||
      Number.isNaN(Number(input.nightFlowLph))
    ) {
      errors.push('Nighttime flow (L/h) is required.');
    } else {
      const night = Number(input.nightFlowLph);
      if (night < 0 || night > 2000) {
        errors.push('Nighttime flow must be between 0 and 2,000 L/h.');
      }
    }

    if (
      input.activityContext !== undefined &&
      !ALLOWED_ACTIVITY_CONTEXTS.includes(input.activityContext)
    ) {
      errors.push('Activity context value is not recognized.');
    }

    if (input.peopleAtHome !== undefined && input.peopleAtHome !== null) {
      const people = Number(input.peopleAtHome);
      if (!Number.isInteger(people) || people < 1 || people > 20) {
        errors.push('People at home must be a whole number between 1 and 20.');
      }
    }

    if (input.notes && input.notes.length > 240) {
      errors.push('Notes must be 240 characters or fewer.');
    }

    return { valid: errors.length === 0, errors };
  }

  public toJSON() {
    return {
      id: this.id,
      userId: this.userId,
      meterId: this.meterId,
      date: this.date,
      volumeLiters: this.volumeLiters,
      nightFlowLph: this.nightFlowLph,
      source: this.source,
      notes: this.notes,
      readingMode: this.readingMode,
      meterReadingLiters: this.meterReadingLiters,
      previousMeterReadingLiters: this.previousMeterReadingLiters,
      intervalDays: this.intervalDays,
      activityContext: this.activityContext,
      peopleAtHome: this.peopleAtHome,
      createdAt: this.createdAt,
    };
  }
}
