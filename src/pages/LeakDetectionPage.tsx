import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Info,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { ChartCanvas } from '../components/ChartCanvas';
import { ContextPromptBanner } from '../components/ContextPromptBanner';
import { ActivityContext, AlertStatus, UserSettings, WorkspacePayload } from '../types/api';
import {
  formatAlertHeadline,
  formatCompactAlertReason,
  formatExpectedRange,
  formatShortRiskTier,
} from '../utils/plainLanguage';

interface LeakDetectionPageProps {
  workspace: WorkspacePayload;
  onUpdateThresholds: (patch: Partial<UserSettings>) => Promise<void>;
  onUpdateAlertStatus: (alertId: number, status: AlertStatus) => Promise<void>;
  onSubmitReadingContext: (
    readingId: number,
    payload: { activityContext: ActivityContext; peopleAtHome?: number | null }
  ) => Promise<void>;
}

export function LeakDetectionPage({
  workspace,
  onUpdateThresholds,
  onUpdateAlertStatus,
  onSubmitReadingContext,
}: LeakDetectionPageProps) {
  const { settings, alerts, leakAnalysis, readings } = workspace;

  const [spikePct, setSpikePct] = useState(String(settings.spikePercentThreshold));
  const [highRiskPct, setHighRiskPct] = useState(String(settings.highRiskPercentThreshold));
  const [nightFlowLph, setNightFlowLph] = useState(String(settings.nightFlowThresholdLph));
  const [consecutiveDays, setConsecutiveDays] = useState(String(settings.consecutiveAbnormalDays));
  const [zThresh, setZThresh] = useState(String(settings.historicalZThreshold));
  const [thresholdError, setThresholdError] = useState('');
  const [thresholdSaved, setThresholdSaved] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingAlertId, setPendingAlertId] = useState<number | null>(null);
  const [actionError, setActionError] = useState('');

  const [statusFilter, setStatusFilter] = useState<'all' | AlertStatus>('all');

  useEffect(() => {
    setSpikePct(String(settings.spikePercentThreshold));
    setHighRiskPct(String(settings.highRiskPercentThreshold));
    setNightFlowLph(String(settings.nightFlowThresholdLph));
    setConsecutiveDays(String(settings.consecutiveAbnormalDays));
    setZThresh(String(settings.historicalZThreshold));
  }, [settings]);

  const needsCheckCount = useMemo(
    () => alerts.filter((a) => a.status === 'Active').length,
    [alerts]
  );
  const checkedCount = useMemo(
    () => alerts.filter((a) => a.status === 'Acknowledged').length,
    [alerts]
  );
  const resolvedCount = useMemo(
    () => alerts.filter((a) => a.status === 'Resolved').length,
    [alerts]
  );
  const totalOpenAlertsCount = needsCheckCount + checkedCount;

  const overnightAlertsCount = useMemo(
    () =>
      alerts.filter(
        (a) => a.status !== 'Resolved' && a.nightFlowLph >= settings.nightFlowThresholdLph
      ).length,
    [alerts, settings.nightFlowThresholdLph]
  );

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => (statusFilter === 'all' ? true : a.status === statusFilter));
  }, [alerts, statusFilter]);

  const recentNightFlow = useMemo(() => readings.slice(-45), [readings]);

  const nightFlowChartData = useMemo(
    () => ({
      labels: recentNightFlow.map((r) => r.date.slice(5)),
      datasets: [
        {
          label: 'Overnight Flow (L/hour)',
          data: recentNightFlow.map((r) => r.nightFlowLph),
          backgroundColor: recentNightFlow.map((r) =>
            r.nightFlowLph >= settings.nightFlowThresholdLph ? '#DC2626' : '#0284C7'
          ),
          borderRadius: 2,
        },
        {
          label: `Normal Limit (${settings.nightFlowThresholdLph} L/hour)`,
          data: recentNightFlow.map(() => settings.nightFlowThresholdLph),
          type: 'line' as const,
          borderColor: '#D97706',
          borderDash: [5, 4],
          borderWidth: 1.5,
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
        },
      ],
    }),
    [recentNightFlow, settings.nightFlowThresholdLph]
  );

  const nightFlowChartOptions = useMemo(
    () => ({
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
              `${ctx.dataset.label ?? 'Flow'}: ${(ctx.parsed.y ?? 0).toFixed(1)} L/h`,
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
            callback: (val: string | number) => `${val} L/h`,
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

  async function handleAlertAction(alertId: number, status: AlertStatus) {
    if (pendingAlertId === alertId) return;
    setActionError('');
    setPendingAlertId(alertId);
    try {
      await onUpdateAlertStatus(alertId, status);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update alert status.');
    } finally {
      setPendingAlertId(null);
    }
  }

  async function handleSaveThresholds(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setThresholdError('');
    setThresholdSaved('');

    const s = Number(spikePct);
    const h = Number(highRiskPct);
    const n = Number(nightFlowLph);
    const c = Number(consecutiveDays);
    const z = Number(zThresh);

    if (Number.isNaN(s) || s < 5 || s > 300) {
      setThresholdError('Daily spike alert % must be between 5% and 300%.');
      return;
    }
    if (Number.isNaN(h) || h <= s || h > 500) {
      setThresholdError('Urgent spike % must be higher than the daily spike % and up to 500%.');
      return;
    }
    if (Number.isNaN(n) || n < 1 || n > 500) {
      setThresholdError('Overnight flow limit must be between 1 and 500 L/hour.');
      return;
    }
    if (Number.isNaN(c) || c < 1 || c > 14) {
      setThresholdError('Consecutive days must be between 1 and 14.');
      return;
    }
    if (Number.isNaN(z) || z < 1 || z > 6) {
      setThresholdError('Unusual variation score must be between 1.0 and 6.0.');
      return;
    }

    setSaving(true);
    try {
      await onUpdateThresholds({
        spikePercentThreshold: s,
        highRiskPercentThreshold: h,
        nightFlowThresholdLph: n,
        consecutiveAbnormalDays: Math.round(c),
        historicalZThreshold: z,
      });
      setThresholdSaved('Settings saved and water readings re-checked.');
    } catch (err) {
      setThresholdError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  }

  const isHighRiskOverall = leakAnalysis.overallRiskLevel === 'High Risk';
  const hasOpenAlerts = totalOpenAlertsCount > 0;
  const latestPending = leakAnalysis.pendingContextReadings[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Contextual Question Banner if an isolated unusual day needs confirmation */}
      {latestPending && (
        <ContextPromptBanner
          pending={latestPending}
          householdSize={workspace.user.householdSize}
          onSubmitContext={onSubmitReadingContext}
        />
      )}

      {/* 1. Compact KPI Summary Strip */}
      <section aria-label="Leak alert summary metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Total Active Alerts</span>
            <BellRing className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
          </div>
          <div className="font-display tabular-nums text-2xl font-semibold text-[#0F172A] mt-2">
            {totalOpenAlertsCount}
          </div>
          <p className="text-xs text-slate-500 mt-1">Open notices not yet fixed</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Needs Check</span>
            <ShieldAlert className="w-4 h-4 text-[#DC2626] shrink-0" aria-hidden="true" />
          </div>
          <div className="font-display tabular-nums text-2xl font-semibold text-[#DC2626] mt-2">
            {needsCheckCount}
          </div>
          <p className="text-xs text-slate-500 mt-1">Awaiting inspection</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Checked</span>
            <Clock className="w-4 h-4 text-[#B45309] shrink-0" aria-hidden="true" />
          </div>
          <div className="font-display tabular-nums text-2xl font-semibold text-[#B45309] mt-2">
            {checkedCount}
          </div>
          <p className="text-xs text-slate-500 mt-1">Under observation</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Resolved</span>
            <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
          </div>
          <div className="font-display tabular-nums text-2xl font-semibold text-[#15803D] mt-2">
            {resolvedCount}
          </div>
          <p className="text-xs text-slate-500 mt-1">Confirmed fixed</p>
        </div>
      </section>

      {/* 2. Visually Distinct Alert Overview Banner */}
      <section
        aria-label="Leak detection overview"
        className={`rounded-lg border p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          !hasOpenAlerts
            ? 'bg-emerald-50/70 border-emerald-200 text-[#0F172A]'
            : isHighRiskOverall
            ? 'bg-red-50/70 border-red-200 text-[#0F172A]'
            : 'bg-amber-50/75 border-amber-200 text-[#0F172A]'
        }`}
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 shrink-0">
            {!hasOpenAlerts ? (
              <CheckCircle2 className="w-5 h-5 text-[#15803D]" aria-hidden="true" />
            ) : isHighRiskOverall ? (
              <ShieldAlert className="w-5 h-5 text-[#DC2626]" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-[#B45309]" aria-hidden="true" />
            )}
          </div>
          <div className="space-y-0.5">
            <h2 className="font-display text-sm font-semibold tracking-normal text-[#0F172A]">
              {hasOpenAlerts
                ? isHighRiskOverall
                  ? 'Urgent: Unusual overnight or high water usage detected'
                  : 'Unusual overnight or high water usage detected'
                : 'No unusual overnight or high water usage detected'}
            </h2>
            <p className="text-xs text-slate-700 leading-relaxed">
              {hasOpenAlerts
                ? `${totalOpenAlertsCount} open alert${totalOpenAlertsCount === 1 ? '' : 's'} flagged across recent readings${
                    overnightAlertsCount > 0
                      ? `, including ${overnightAlertsCount} with continuous overnight flow above ${settings.nightFlowThresholdLph} L/hour`
                      : ''
                  }. Inspect fixtures around your home and update each alert status below.`
                : 'Recent daily totals and overnight water flow stayed within your learned household patterns.'}
            </p>
          </div>
        </div>

        {needsCheckCount > 0 && statusFilter !== 'Active' && (
          <button
            type="button"
            onClick={() => setStatusFilter('Active')}
            className="self-start sm:self-center px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Review Needs Check ({needsCheckCount})
          </button>
        )}
      </section>

      {/* 3. Segmented Filter Header + 4. Compact Explainable Alert Cards */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              Detected Alerts
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare actual usage against learned expectations and mark alerts after inspecting.
            </p>
          </div>

          <div
            role="group"
            aria-label="Filter alerts by status"
            className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200/80 rounded-lg w-full sm:w-auto"
          >
            {(
              [
                ['all', 'All', alerts.length],
                ['Active', 'Needs Check', needsCheckCount],
                ['Acknowledged', 'Checked', checkedCount],
                ['Resolved', 'Resolved', resolvedCount],
              ] as const
            ).map(([status, label, count]) => {
              const active = statusFilter === status;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(status)}
                  className={`inline-flex items-center justify-center sm:justify-start gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-[#0F172A] shadow-2xs'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`tabular-nums text-[11px] ${
                      active ? 'text-slate-600' : 'text-slate-400'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {actionError && (
          <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-md" role="alert">
            {actionError}
          </div>
        )}

        {filteredAlerts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg py-10 px-4 text-center text-sm text-slate-500">
            {readings.length === 0
              ? 'No water readings available to check yet.'
              : 'No alerts match this filter right now.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredAlerts.map((alert) => {
              const riskTier = formatShortRiskTier(alert.riskLevel);
              const isResolved = alert.status === 'Resolved';
              const isHigh = alert.riskLevel === 'High Risk';
              const isMedium = alert.riskLevel === 'Medium Risk';
              const isHighNight = alert.nightFlowLph >= settings.nightFlowThresholdLph;
              const diffVal = Math.round(
                alert.expectedMaxLiters > 0
                  ? alert.differenceLiters
                  : alert.actualLiters - alert.expectedLiters
              );
              const diffPct =
                alert.expectedLiters > 0
                  ? Math.round(((alert.actualLiters - alert.expectedLiters) / alert.expectedLiters) * 100)
                  : 0;

              const riskTextColor = isResolved
                ? 'text-[#15803D]'
                : isHigh
                ? 'text-[#DC2626]'
                : isMedium
                ? 'text-[#B45309]'
                : 'text-[#0284C7]';

              const statusLabel =
                alert.status === 'Active'
                  ? 'Needs check'
                  : alert.status === 'Acknowledged'
                  ? 'Checked'
                  : 'Resolved';

              const statusTextColor =
                alert.status === 'Resolved'
                  ? 'text-[#15803D]'
                  : alert.status === 'Acknowledged'
                  ? 'text-[#B45309]'
                  : 'text-[#DC2626]';

              return (
                <article
                  key={alert.id}
                  className={`bg-white border rounded-lg p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-4 ${
                    isResolved
                      ? 'border-emerald-200/80'
                      : isHigh
                      ? 'border-red-200/80'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Card Metadata Header */}
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${riskTextColor}`}>
                          {isResolved ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          ) : isHigh ? (
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          ) : isMedium ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          ) : (
                            <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          )}
                          <span>{isResolved ? `${riskTier} Risk (Fixed)` : `${riskTier} Risk`}</span>
                        </span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="tabular-nums font-medium text-slate-500">
                          {alert.date}
                        </span>
                      </div>
                      <span className={`font-medium whitespace-nowrap ${statusTextColor}`}>
                        {statusLabel}
                      </span>
                    </div>

                    {/* Title, Pattern & Reason */}
                    <div className="space-y-1">
                      <h3 className="font-display text-[15px] font-semibold tracking-normal text-[#0F172A] leading-snug">
                        {formatAlertHeadline(alert)}
                      </h3>
                      {alert.abnormalPattern && (
                        <p className="text-[11px] font-medium text-slate-500">
                          Pattern: {alert.abnormalPattern}
                        </p>
                      )}
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {formatCompactAlertReason(alert)}
                      </p>
                    </div>

                    {/* 4-Metric Explainable Breakdown */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50/90 rounded-md px-3 py-2.5">
                      <div>
                        <div className="text-[11px] text-slate-500">Actual Usage</div>
                        <div className="tabular-nums text-sm font-semibold text-[#0F172A] mt-0.5">
                          {Math.round(alert.actualLiters)} L
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Expected Range</div>
                        <div className="tabular-nums text-xs font-semibold text-slate-700 mt-0.5">
                          {Math.round(alert.expectedLiters)} L
                          <span className="block text-[10px] font-normal text-slate-500">
                            ({formatExpectedRange(alert)})
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Difference</div>
                        <div
                          className={`tabular-nums text-sm font-semibold mt-0.5 ${
                            diffVal > 0 && !isResolved ? 'text-[#B45309]' : 'text-slate-700'
                          }`}
                        >
                          {diffVal >= 0 ? '+' : ''}
                          {diffVal} L
                          <span className="block text-[10px] font-normal text-slate-500">
                            ({diffPct >= 0 ? '+' : ''}
                            {diffPct}%)
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Overnight Flow</div>
                        <div
                          className={`tabular-nums text-sm font-semibold mt-0.5 ${
                            isHighNight && !isResolved ? 'text-[#DC2626]' : 'text-slate-700'
                          }`}
                        >
                          {alert.nightFlowLph.toFixed(1)} L/h
                        </div>
                      </div>
                    </div>

                    {/* Recommended Next Action */}
                    <p className="text-xs text-slate-600 leading-relaxed">
                      <span className="font-semibold text-[#0F172A]">Next step:</span>{' '}
                      {alert.recommendedAction}
                    </p>
                  </div>

                  {/* Balanced Card Footer Actions */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                    {alert.status === 'Active' && (
                      <button
                        type="button"
                        disabled={pendingAlertId === alert.id}
                        onClick={() => handleAlertAction(alert.id, 'Acknowledged')}
                        aria-label={`Mark alert ${alert.date} (${alert.id}) as checked`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                        <span>{pendingAlertId === alert.id ? 'Updating...' : 'Mark as Checked'}</span>
                      </button>
                    )}
                    {alert.status !== 'Resolved' && (
                      <button
                        type="button"
                        disabled={pendingAlertId === alert.id}
                        onClick={() => handleAlertAction(alert.id, 'Resolved')}
                        aria-label={`Resolve alert ${alert.date} (${alert.id})`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B] disabled:opacity-50 whitespace-nowrap"
                      >
                        <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Mark Fixed</span>
                      </button>
                    )}
                    {alert.status === 'Resolved' && (
                      <button
                        type="button"
                        disabled={pendingAlertId === alert.id}
                        onClick={() => handleAlertAction(alert.id, 'Active')}
                        aria-label={`Reopen alert ${alert.date} (${alert.id})`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reopen</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Overnight Flow Chart */}
      {recentNightFlow.length > 0 && (
        <section className="pt-6 border-t border-slate-200 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-[#0F172A]">
                Overnight Water Flow (Last 45 Days)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Red bars mark nights where flow exceeded {settings.nightFlowThresholdLph} L/hour while taps should be off.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 bg-[#0284C7] rounded-xs inline-block" aria-hidden="true" />
                <span>Normal</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 bg-[#DC2626] rounded-xs inline-block" aria-hidden="true" />
                <span>High overnight</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-3.5 border-t-2 border-dashed border-[#D97706] inline-block" aria-hidden="true" />
                <span>Limit ({settings.nightFlowThresholdLph} L/h)</span>
              </span>
            </div>
          </div>

          <ChartCanvas
            type="bar"
            data={nightFlowChartData as never}
            heightClass="h-56"
            testId="leaks-nightflow-chart"
            ariaLabel="Overnight water flow chart"
            options={nightFlowChartOptions}
          />
        </section>
      )}

      {/* Collapsible Sensitivity Settings */}
      <details className="panel-soft p-5">
        <summary className="text-sm font-semibold text-[#0F172A] cursor-pointer select-none">
          Adjust leak detection sensitivity settings
        </summary>
        <p className="text-xs text-slate-500 mt-1 mb-4">
          Fine-tune how sensitive the system is before flagging a possible leak.
        </p>

        {thresholdError && (
          <div className="mb-3 p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-md" role="alert">
            {thresholdError}
          </div>
        )}
        {thresholdSaved && (
          <div className="mb-3 p-3 text-xs text-[#15803D] bg-emerald-50 border border-emerald-200 rounded-md" role="status">
            {thresholdSaved}
          </div>
        )}

        <form onSubmit={handleSaveThresholds} noValidate className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label htmlFor="thresh-spike" className="block text-xs font-medium text-slate-700 mb-1">
              Daily Spike Notice (% above usual)
            </label>
            <input
              id="thresh-spike"
              type="number"
              step="1"
              value={spikePct}
              onChange={(e) => setSpikePct(e.target.value)}
              className="field-input tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="thresh-high" className="block text-xs font-medium text-slate-700 mb-1">
              Urgent Spike (% above usual)
            </label>
            <input
              id="thresh-high"
              type="number"
              step="1"
              value={highRiskPct}
              onChange={(e) => setHighRiskPct(e.target.value)}
              className="field-input tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="thresh-night" className="block text-xs font-medium text-slate-700 mb-1">
              Overnight Flow Limit (L/hour)
            </label>
            <input
              id="thresh-night"
              type="number"
              step="0.5"
              value={nightFlowLph}
              onChange={(e) => setNightFlowLph(e.target.value)}
              className="field-input tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="thresh-consec" className="block text-xs font-medium text-slate-700 mb-1">
              Repeated High-Use Days
            </label>
            <input
              id="thresh-consec"
              type="number"
              step="1"
              value={consecutiveDays}
              onChange={(e) => setConsecutiveDays(e.target.value)}
              className="field-input tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="thresh-z" className="block text-xs font-medium text-slate-700 mb-1">
              Variation Sensitivity (Z-Score)
            </label>
            <input
              id="thresh-z"
              type="number"
              step="0.1"
              value={zThresh}
              onChange={(e) => setZThresh(e.target.value)}
              className="field-input tabular-nums"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={saving}
              className="w-full px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B] disabled:opacity-50 whitespace-nowrap"
            >
              {saving ? 'Updating...' : 'Save & Re-Check'}
            </button>
          </div>
        </form>
      </details>
    </div>
  );
}
