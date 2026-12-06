import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { ChartCanvas } from '../components/ChartCanvas';
import { ContextPromptBanner } from '../components/ContextPromptBanner';
import {
  ActivityContext,
  DataSource,
  PendingContextReading,
  ReadingItem,
  ReadingMode,
  WorkspacePayload,
} from '../types/api';
import { SaveReadingPayload } from '../utils/apiClient';
import { formatActivityLabel } from '../utils/plainLanguage';

interface MonitoringPageProps {
  workspace: WorkspacePayload;
  onAddReading: (payload: SaveReadingPayload) => Promise<PendingContextReading | null>;
  onUpdateReading: (id: number, payload: SaveReadingPayload) => Promise<PendingContextReading | null>;
  onSubmitReadingContext: (
    readingId: number,
    payload: { activityContext: ActivityContext; peopleAtHome?: number | null }
  ) => Promise<void>;
  onDeleteReading: (id: number) => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onClearDemo: () => Promise<void>;
}

export function MonitoringPage({
  workspace,
  onAddReading,
  onUpdateReading,
  onSubmitReadingContext,
  onDeleteReading,
  onLoadDemo,
  onClearDemo,
}: MonitoringPageProps) {
  const today = new Date().toISOString().slice(0, 10);

  const [entryMode, setEntryMode] = useState<ReadingMode>('cumulative');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingSource, setEditingSource] = useState<DataSource>('manual');
  const [date, setDate] = useState(today);
  const [meterReadingLiters, setMeterReadingLiters] = useState('');
  const [previousMeterReadingLiters, setPreviousMeterReadingLiters] = useState(
    workspace.summary.latestMeterReadingLiters !== null
      ? String(workspace.summary.latestMeterReadingLiters)
      : ''
  );
  const [volumeLiters, setVolumeLiters] = useState('');
  const [nightFlowLph, setNightFlowLph] = useState('2.5');
  const [notes, setNotes] = useState('');
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [peopleAtHome, setPeopleAtHome] = useState('');
  const [activityContext, setActivityContext] = useState<ActivityContext>('');

  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyDemo, setBusyDemo] = useState<'load' | 'clear' | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'manual' | 'demo'>('all');

  // Keep previous meter reading synced to latest cumulative index when not editing
  useEffect(() => {
    if (editingId === null && workspace.summary.latestMeterReadingLiters !== null) {
      setPreviousMeterReadingLiters(String(workspace.summary.latestMeterReadingLiters));
    }
  }, [workspace.summary.latestMeterReadingLiters, editingId]);

  const latestCumulativePrior = useMemo(() => {
    const cum = workspace.readings
      .filter((r) => r.meterReadingLiters !== null && r.id !== editingId && r.date <= date)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    return cum.length > 0 ? cum[cum.length - 1] : null;
  }, [workspace.readings, editingId, date]);

  const cumulativePreview = useMemo(() => {
    if (entryMode !== 'cumulative') return null;
    const curr = Number(meterReadingLiters);
    const prev = Number(previousMeterReadingLiters);
    if (!meterReadingLiters || previousMeterReadingLiters === '' || Number.isNaN(curr) || Number.isNaN(prev)) {
      return null;
    }
    if (curr <= prev) {
      return { invalid: true, message: 'Latest meter reading must be greater than the previous reading.' } as const;
    }
    const diff = Number((curr - prev).toFixed(1));
    let intervalDays = 1;
    if (latestCumulativePrior && latestCumulativePrior.date < date) {
      const days = Math.round(
        (new Date(`${date}T12:00:00Z`).getTime() -
          new Date(`${latestCumulativePrior.date}T12:00:00Z`).getTime()) /
          86400000
      );
      if (days >= 1 && days <= 60) intervalDays = days;
    }
    const dailyRate = Number((diff / intervalDays).toFixed(1));
    return { invalid: false, totalLiters: diff, intervalDays, dailyRate } as const;
  }, [entryMode, meterReadingLiters, previousMeterReadingLiters, latestCumulativePrior, date]);

  const filteredReadings = useMemo(() => {
    return workspace.readings
      .filter((r) => {
        if (startDate && r.date < startDate) return false;
        if (endDate && r.date > endDate) return false;
        if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  }, [workspace.readings, startDate, endDate, sourceFilter]);

  const chronologicalFiltered = useMemo(
    () => [...filteredReadings].sort((a, b) => a.date.localeCompare(b.date)),
    [filteredReadings]
  );

  const dailyChartData = useMemo(
    () => ({
      labels: chronologicalFiltered.map((r) => r.date.slice(5)),
      datasets: [
        {
          label: 'Daily Water Used (L)',
          data: chronologicalFiltered.map((r) =>
            r.intervalDays > 1 ? Number((r.volumeLiters / r.intervalDays).toFixed(1)) : r.volumeLiters
          ),
          borderColor: '#0284C7',
          backgroundColor: 'rgba(2, 132, 199, 0.06)',
          borderWidth: 1.75,
          pointRadius: chronologicalFiltered.length <= 14 ? 3 : 0,
          pointHoverRadius: 4.5,
          pointHoverBackgroundColor: '#0284C7',
          pointHoverBorderColor: '#FFFFFF',
          pointHoverBorderWidth: 2,
          tension: 0.16,
          fill: true,
        },
      ],
    }),
    [chronologicalFiltered]
  );

  const dailyChartOptions = useMemo(
    () => ({
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx: { parsed: { y: number | null } }) =>
              `Used: ${Math.round(ctx.parsed.y ?? 0).toLocaleString()} L/day`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          grace: '8%',
          border: { display: false },
          grid: { color: '#F1F5F9' },
          ticks: {
            color: '#64748B',
            font: { family: '"DM Sans", sans-serif', size: 11 },
            callback: (val: string | number) => `${val} L`,
          },
        },
        x: {
          border: { display: false },
          grid: { display: false },
          ticks: {
            color: '#64748B',
            maxTicksLimit: 9,
            font: { family: '"DM Sans", sans-serif', size: 11 },
          },
        },
      },
    }),
    []
  );

  function startEdit(r: ReadingItem) {
    setEditingId(r.id);
    setEditingSource(r.source);
    setEntryMode(r.readingMode === 'cumulative' ? 'cumulative' : 'daily');
    setDate(r.date);
    setVolumeLiters(String(r.volumeLiters));
    setMeterReadingLiters(r.meterReadingLiters !== null ? String(r.meterReadingLiters) : '');
    setPreviousMeterReadingLiters(
      r.previousMeterReadingLiters !== null ? String(r.previousMeterReadingLiters) : ''
    );
    setNightFlowLph(String(r.nightFlowLph));
    setNotes(r.notes);
    setActivityContext(r.activityContext || '');
    setPeopleAtHome(r.peopleAtHome !== null ? String(r.peopleAtHome) : '');
    setShowOptionalDetails(Boolean(r.activityContext || r.peopleAtHome !== null));
    setFormError('');
    setFormSuccess('');
  }

  function resetForm() {
    setEditingId(null);
    setEditingSource('manual');
    setDate(today);
    setVolumeLiters('');
    setMeterReadingLiters('');
    setPreviousMeterReadingLiters(
      workspace.summary.latestMeterReadingLiters !== null
        ? String(workspace.summary.latestMeterReadingLiters)
        : ''
    );
    setNightFlowLph('2.5');
    setNotes('');
    setActivityContext('');
    setPeopleAtHome('');
    setShowOptionalDetails(false);
    setFormError('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFormError('');
    setFormSuccess('');

    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setFormError('Please choose a valid date.');
      return;
    }

    const night = Number(nightFlowLph);
    if (nightFlowLph === '' || Number.isNaN(night) || night < 0 || night > 2000) {
      setFormError('Overnight flow must be between 0 and 2,000 liters per hour.');
      return;
    }

    if (notes.trim().length > 240) {
      setFormError('Note must be 240 characters or fewer.');
      return;
    }

    let parsedPeople: number | null = null;
    if (peopleAtHome.trim() !== '') {
      const p = Number(peopleAtHome);
      if (!Number.isInteger(p) || p < 1 || p > 20) {
        setFormError('People at home must be a whole number between 1 and 20.');
        return;
      }
      parsedPeople = p;
    }

    let payload: SaveReadingPayload;

    if (entryMode === 'cumulative') {
      const curr = Number(meterReadingLiters);
      const prev = Number(previousMeterReadingLiters);
      if (!meterReadingLiters || Number.isNaN(curr) || curr <= 0) {
        setFormError('Please enter your current cumulative meter reading.');
        return;
      }
      if (previousMeterReadingLiters === '' || Number.isNaN(prev) || prev < 0) {
        setFormError('Please enter your previous meter reading so consumption can be calculated.');
        return;
      }
      if (curr <= prev) {
        setFormError('Latest meter reading must be greater than the previous meter reading.');
        return;
      }
      payload = {
        date,
        readingMode: 'cumulative',
        meterReadingLiters: curr,
        previousMeterReadingLiters: prev,
        nightFlowLph: night,
        notes: notes.trim(),
        activityContext,
        peopleAtHome: parsedPeople,
      };
    } else {
      const vol = Number(volumeLiters);
      if (!volumeLiters || Number.isNaN(vol) || vol <= 0 || vol > 50000) {
        setFormError('Water used must be between 1 and 50,000 liters.');
        return;
      }
      payload = {
        date,
        readingMode: 'daily',
        volumeLiters: vol,
        nightFlowLph: night,
        notes: notes.trim(),
        activityContext,
        peopleAtHome: parsedPeople,
      };
    }

    setSubmitting(true);
    try {
      if (editingId !== null) {
        await onUpdateReading(editingId, { ...payload, source: editingSource });
        setFormSuccess(`Updated reading for ${date}.`);
        resetForm();
      } else {
        const pending = await onAddReading(payload);
        const addedLabel =
          entryMode === 'cumulative' && cumulativePreview && !cumulativePreview.invalid
            ? `${cumulativePreview.totalLiters} L`
            : `${payload.volumeLiters} L`;
        setFormSuccess(
          pending
            ? `Saved reading (${addedLabel}) for ${date}. Please answer the quick question below.`
            : `Saved reading (${addedLabel}) for ${date}.`
        );
        setVolumeLiters('');
        setMeterReadingLiters('');
        setNotes('');
        setActivityContext('');
        setPeopleAtHome('');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save reading.');
    } finally {
      setSubmitting(false);
    }
  }

  const latestPending = workspace.leakAnalysis.pendingContextReadings[0] ?? null;

  return (
    <div className="space-y-8">
      {/* Contextual Question Only When Unusually High Usage Is Detected */}
      {latestPending && (
        <ContextPromptBanner
          pending={latestPending}
          householdSize={workspace.user.householdSize}
          onSubmitContext={onSubmitReadingContext}
        />
      )}

      {/* Clean Structured Reading Entry Panel */}
      <section className="panel-soft p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              {editingId !== null ? 'Edit Water Reading' : 'Log Water Reading'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {entryMode === 'cumulative'
                ? 'Enter your cumulative water meter index — consumption is calculated automatically from the previous reading.'
                : 'Enter daily water usage directly. Overnight flow is normally 1 to 4 L/hour when taps are off.'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div
              role="group"
              aria-label="Reading entry mode"
              className="inline-flex items-center gap-0.5 p-0.5 bg-slate-200/70 rounded-md"
            >
              <button
                type="button"
                onClick={() => setEntryMode('cumulative')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  entryMode === 'cumulative'
                    ? 'bg-white text-[#0F172A] shadow-2xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                Meter Reading
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('daily')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  entryMode === 'daily'
                    ? 'bg-white text-[#0F172A] shadow-2xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                Daily Total
              </button>
            </div>

            {editingId !== null && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#0F172A] underline"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Cancel Edit</span>
              </button>
            )}
          </div>
        </div>

        {formError && (
          <div className="mb-4 p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-md" role="alert">
            {formError}
          </div>
        )}
        {formSuccess && (
          <div className="mb-4 p-3 text-xs text-[#15803D] bg-emerald-50 border border-emerald-200 rounded-md" role="status">
            {formSuccess}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-2">
              <label htmlFor="reading-date" className="block text-xs font-medium text-slate-700 mb-1">
                Date
              </label>
              <input
                id="reading-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="field-input tabular-nums"
              />
            </div>

            {entryMode === 'cumulative' ? (
              <>
                <div className="lg:col-span-3">
                  <label htmlFor="reading-meter-current" className="block text-xs font-medium text-slate-700 mb-1">
                    Current Meter Reading (L)
                  </label>
                  <input
                    id="reading-meter-current"
                    type="number"
                    step="0.1"
                    min="1"
                    required
                    placeholder="e.g. 12850"
                    value={meterReadingLiters}
                    onChange={(e) => setMeterReadingLiters(e.target.value)}
                    className="field-input tabular-nums"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label htmlFor="reading-meter-previous" className="block text-xs font-medium text-slate-700 mb-1">
                    Previous Meter (L)
                  </label>
                  <input
                    id="reading-meter-previous"
                    type="number"
                    step="0.1"
                    min="0"
                    required
                    placeholder="e.g. 12540"
                    value={previousMeterReadingLiters}
                    onChange={(e) => setPreviousMeterReadingLiters(e.target.value)}
                    className="field-input tabular-nums"
                  />
                </div>
              </>
            ) : (
              <div className="lg:col-span-3">
                <label htmlFor="reading-volume" className="block text-xs font-medium text-slate-700 mb-1">
                  Water Used (Liters)
                </label>
                <input
                  id="reading-volume"
                  type="number"
                  step="0.1"
                  min="1"
                  max="50000"
                  required
                  placeholder="e.g. 315"
                  value={volumeLiters}
                  onChange={(e) => setVolumeLiters(e.target.value)}
                  className="field-input tabular-nums"
                />
              </div>
            )}

            <div className="lg:col-span-2">
              <label htmlFor="reading-nightflow" className="block text-xs font-medium text-slate-700 mb-1">
                Overnight (L/hour)
              </label>
              <input
                id="reading-nightflow"
                type="number"
                step="0.1"
                min="0"
                max="2000"
                required
                placeholder="e.g. 2.5"
                value={nightFlowLph}
                onChange={(e) => setNightFlowLph(e.target.value)}
                className="field-input tabular-nums"
              />
            </div>

            <div className={entryMode === 'cumulative' ? 'lg:col-span-3' : 'lg:col-span-5'}>
              <label htmlFor="reading-notes" className="block text-xs font-medium text-slate-700 mb-1">
                Note
              </label>
              <input
                id="reading-notes"
                type="text"
                maxLength={240}
                placeholder="Optional note"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="field-input"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {entryMode === 'cumulative' && (
                <div className="text-slate-600">
                  {cumulativePreview ? (
                    cumulativePreview.invalid ? (
                      <span className="text-[#DC2626] font-medium">{cumulativePreview.message}</span>
                    ) : (
                      <span className="text-[#0F766E] font-medium tabular-nums">
                        Calculated consumption: {cumulativePreview.totalLiters.toLocaleString()} L
                        {cumulativePreview.intervalDays > 1
                          ? ` across ${cumulativePreview.intervalDays} days (${cumulativePreview.dailyRate.toLocaleString()} L/day)`
                          : ' (1 day)'}
                      </span>
                    )
                  ) : latestCumulativePrior ? (
                    <span className="tabular-nums text-slate-500">
                      Last recorded meter reading: {latestCumulativePrior.meterReadingLiters?.toLocaleString()} L on{' '}
                      {latestCumulativePrior.date}
                    </span>
                  ) : (
                    <span className="text-slate-500">
                      Enter your starting previous meter index once; future entries auto-subtract the latest reading.
                    </span>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowOptionalDetails((v) => !v)}
                className="text-xs font-medium text-slate-600 hover:text-[#0F172A] underline"
              >
                {showOptionalDetails ? 'Hide optional context' : 'Add optional activity or people at home'}
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B] disabled:opacity-50 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>
                {submitting
                  ? 'Saving...'
                  : editingId !== null
                  ? 'Save Changes'
                  : 'Save Reading'}
              </span>
            </button>
          </div>

          {showOptionalDetails && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200/70">
              <div>
                <label htmlFor="reading-activity" className="block text-xs font-medium text-slate-700 mb-1">
                  Extra Household Activity (Optional)
                </label>
                <select
                  id="reading-activity"
                  value={activityContext}
                  onChange={(e) => setActivityContext(e.target.value as ActivityContext)}
                  className="field-input"
                >
                  <option value="">Not specified</option>
                  <option value="washing_machine">Washing machine</option>
                  <option value="cleaning">Cleaning</option>
                  <option value="gardening">Gardening</option>
                  <option value="other">Other activity</option>
                  <option value="none">No additional activity</option>
                </select>
              </div>
              <div>
                <label htmlFor="reading-people" className="block text-xs font-medium text-slate-700 mb-1">
                  People at Home (Optional — default {workspace.user.householdSize})
                </label>
                <input
                  id="reading-people"
                  type="number"
                  min="1"
                  max="20"
                  step="1"
                  placeholder={`Leave blank for usual (${workspace.user.householdSize})`}
                  value={peopleAtHome}
                  onChange={(e) => setPeopleAtHome(e.target.value)}
                  className="field-input tabular-nums"
                />
              </div>
            </div>
          )}
        </form>

        <div className="mt-4 pt-3 border-t border-slate-200/70 flex flex-wrap items-center gap-3 text-xs text-slate-500">
          <span>Sample dataset:</span>
          <button
            type="button"
            disabled={busyDemo !== null}
            onClick={async () => {
              if (busyDemo !== null) return;
              setFormError('');
              setFormSuccess('');
              setBusyDemo('load');
              try {
                await onLoadDemo();
                setFormSuccess('Loaded 92 days of sample water readings.');
              } catch (err) {
                setFormError(err instanceof Error ? err.message : 'Could not load sample data.');
              } finally {
                setBusyDemo(null);
              }
            }}
            className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50"
          >
            {busyDemo === 'load' ? 'Loading...' : 'Load 92-Day Sample'}
          </button>
          <button
            type="button"
            disabled={busyDemo !== null}
            onClick={async () => {
              if (busyDemo !== null) return;
              setFormError('');
              setFormSuccess('');
              setBusyDemo('clear');
              try {
                await onClearDemo();
                setFormSuccess('Cleared sample data while keeping your own readings.');
              } catch (err) {
                setFormError(err instanceof Error ? err.message : 'Could not clear sample data.');
              } finally {
                setBusyDemo(null);
              }
            }}
            className="text-xs font-medium text-slate-500 hover:text-[#0F172A] underline disabled:opacity-50"
          >
            {busyDemo === 'clear' ? 'Clearing...' : 'Clear Sample Data'}
          </button>
        </div>
      </section>

      {/* Calculated Daily & Weekly Consumption Strip */}
      <section
        aria-label="Calculated daily and weekly usage"
        className="grid grid-cols-1 sm:grid-cols-3 border-y border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200"
      >
        <div className="py-4 sm:pr-6">
          <div className="text-xs font-medium text-slate-500">Calculated Daily Usage</div>
          <div className="font-display tabular-nums text-xl font-semibold text-[#0F172A] mt-1">
            {workspace.summary.todayLiters.toLocaleString()} L
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            7-day average: {workspace.summary.sevenDayAverageLiters.toLocaleString()} L/day
          </div>
        </div>

        <div className="py-4 sm:px-6">
          <div className="text-xs font-medium text-slate-500">Latest Weekly Consumption</div>
          <div className="font-display tabular-nums text-xl font-semibold text-[#0F172A] mt-1">
            {workspace.summary.latestWeeklyTotalLiters.toLocaleString()} L
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Weekday avg {workspace.summary.weekdayAverageLiters} L · Weekend avg {workspace.summary.weekendAverageLiters} L
          </div>
        </div>

        <div className="py-4 sm:pl-6">
          <div className="text-xs font-medium text-slate-500">Latest Cumulative Meter Index</div>
          <div className="font-display tabular-nums text-xl font-semibold text-[#0F172A] mt-1">
            {workspace.summary.latestMeterReadingLiters !== null
              ? `${workspace.summary.latestMeterReadingLiters.toLocaleString()} L`
              : 'Not logged yet'}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {workspace.summary.latestMeterReadingDate
              ? `Recorded on ${workspace.summary.latestMeterReadingDate}`
              : 'Log a meter reading above to track index'}
          </div>
        </div>
      </section>

      {/* Filter Bar + Usage Chart */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-3 border-b border-slate-200">
          <div>
            <h3 className="font-display text-base font-semibold text-[#0F172A]">
              Daily Water Usage Trend
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Showing {filteredReadings.length} of {workspace.readings.length} readings
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="filter-start" className="block text-[11px] font-medium text-slate-500 mb-1">
                From
              </label>
              <input
                id="filter-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="field-input py-1.5 text-xs tabular-nums w-auto"
              />
            </div>
            <div>
              <label htmlFor="filter-end" className="block text-[11px] font-medium text-slate-500 mb-1">
                To
              </label>
              <input
                id="filter-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="field-input py-1.5 text-xs tabular-nums w-auto"
              />
            </div>
            <div>
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Show</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
                {(
                  [
                    ['all', 'All'],
                    ['manual', 'Added by you'],
                    ['demo', 'Sample data'],
                  ] as const
                ).map(([src, label]) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setSourceFilter(src)}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      sourceFilter === src
                        ? 'bg-white text-[#0F172A] shadow-2xs'
                        : 'text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {(startDate || endDate || sourceFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  setSourceFilter('all');
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Clear Filters
              </button>
            )}
          </div>
        </div>

        {chronologicalFiltered.length > 0 && (
          <ChartCanvas
            type="line"
            data={dailyChartData}
            heightClass="h-64"
            testId="monitoring-daily-chart"
            ariaLabel="Daily water consumption trend"
            options={dailyChartOptions}
          />
        )}
      </section>

      {/* Clean Hairline Reading History Table */}
      <section className="pt-4 border-t border-slate-200">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Reading History
          </h2>
          <span className="text-xs text-slate-500">Newest first</span>
        </div>

        {filteredReadings.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
            {workspace.readings.length === 0
              ? 'No water readings stored yet. Add a water reading above or load sample data.'
              : 'No readings match your selected dates.'}
          </div>
        ) : (
          <div className="overflow-x-auto border-y border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4 text-right">Water Used</th>
                  <th className="py-2.5 px-4 text-right">Overnight Flow</th>
                  <th className="py-2.5 px-4">Entry Details</th>
                  <th className="py-2.5 px-4">Note</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredReadings.map((r) => {
                  const ctxLabel = formatActivityLabel(r.activityContext);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 tabular-nums text-xs text-[#0F172A] whitespace-nowrap">
                        {r.date}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-medium text-[#0F172A] whitespace-nowrap">
                        {r.volumeLiters.toLocaleString()} L
                        {r.intervalDays > 1 && (
                          <span className="block text-[11px] font-normal text-slate-500">
                            {Math.round(r.volumeLiters / r.intervalDays)} L/day ({r.intervalDays}d)
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right tabular-nums text-xs whitespace-nowrap ${
                          r.nightFlowLph >= workspace.settings.nightFlowThresholdLph
                            ? 'text-[#DC2626] font-semibold'
                            : 'text-slate-600'
                        }`}
                      >
                        {r.nightFlowLph.toFixed(1)} L/h
                      </td>
                      <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                        <span
                          className={
                            r.source === 'manual' ? 'text-[#0F766E] font-medium' : 'text-slate-500'
                          }
                        >
                          {r.readingMode === 'cumulative' && r.meterReadingLiters !== null
                            ? `Meter: ${r.meterReadingLiters.toLocaleString()} L`
                            : r.source === 'manual'
                            ? 'Added by you'
                            : 'Sample data'}
                        </span>
                        {(ctxLabel || r.peopleAtHome !== null) && (
                          <span className="block text-[11px] text-slate-500">
                            {[ctxLabel, r.peopleAtHome !== null ? `${r.peopleAtHome} at home` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 max-w-xs truncate">
                        {r.notes || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEdit(r)}
                            aria-label={`Edit reading ${r.date} (${r.id})`}
                            className="p-1.5 text-slate-500 hover:text-[#0F766E] rounded-md hover:bg-slate-100"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === r.id}
                            onClick={async () => {
                              if (deletingId === r.id) return;
                              setFormError('');
                              setFormSuccess('');
                              setDeletingId(r.id);
                              try {
                                await onDeleteReading(r.id);
                                if (editingId === r.id) resetForm();
                                setFormSuccess(`Deleted reading for ${r.date}.`);
                              } catch (err) {
                                setFormError(err instanceof Error ? err.message : 'Could not delete reading.');
                              } finally {
                                setDeletingId(null);
                              }
                            }}
                            aria-label={`Delete reading ${r.date} (${r.id})`}
                            className="p-1.5 text-slate-500 hover:text-[#DC2626] rounded-md hover:bg-red-50 disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
