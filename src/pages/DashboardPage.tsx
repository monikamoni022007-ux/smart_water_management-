import { useMemo, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, Droplets } from 'lucide-react';
import { ChartCanvas } from '../components/ChartCanvas';
import { ContextPromptBanner } from '../components/ContextPromptBanner';
import { RiskIndicator } from '../components/RiskIndicator';
import { PageId } from '../components/Sidebar';
import { ActivityContext, WorkspacePayload } from '../types/api';
import {
  formatAlertHeadline,
  formatAlertSummary,
  formatExpectedRange,
  formatHouseholdStatus,
} from '../utils/plainLanguage';

interface DashboardPageProps {
  workspace: WorkspacePayload;
  onNavigate: (page: PageId) => void;
  onAcknowledgeAlert: (alertId: number) => Promise<void>;
  onSubmitReadingContext: (
    readingId: number,
    payload: { activityContext: ActivityContext; peopleAtHome?: number | null }
  ) => Promise<void>;
  onLoadDemo: () => Promise<void>;
}

export function DashboardPage({
  workspace,
  onNavigate,
  onAcknowledgeAlert,
  onSubmitReadingContext,
  onLoadDemo,
}: DashboardPageProps) {
  const { summary, forecast, leakAnalysis, conservation, alerts, readings } = workspace;
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [pendingAlertId, setPendingAlertId] = useState<number | null>(null);

  const recent30 = useMemo(() => forecast.historical.slice(-30), [forecast.historical]);
  const activeAlerts = useMemo(
    () => alerts.filter((a) => a.status === 'Active'),
    [alerts]
  );

  const statusText = formatHouseholdStatus(
    leakAnalysis.overallRiskLevel,
    leakAnalysis.activeAlertsCount
  );

  const todayDiff = Math.round(summary.todayLiters - conservation.goal.dailyTargetLiters);
  const monthlyUsed = Math.round(conservation.recentThirtyDayTotalLiters);
  const monthlyDiff = Math.round(conservation.goal.monthlyLimitLiters - monthlyUsed);

  const usageChartData = useMemo(
    () => ({
      labels: recent30.map((p) => p.date.slice(5)),
      datasets: [
        {
          label: 'Water Used (L)',
          data: recent30.map((p) => p.actualLiters),
          borderColor: '#0284C7',
          backgroundColor: 'rgba(2, 132, 199, 0.06)',
          borderWidth: 1.75,
          pointRadius: 0,
          pointHoverRadius: 4.5,
          pointHoverBackgroundColor: '#0284C7',
          pointHoverBorderColor: '#FFFFFF',
          pointHoverBorderWidth: 2,
          tension: 0.16,
          fill: true,
        },
        {
          label: `Daily Goal (${conservation.goal.dailyTargetLiters} L)`,
          data: recent30.map(() => conservation.goal.dailyTargetLiters),
          borderColor: '#0F766E',
          borderDash: [5, 5],
          borderWidth: 1.5,
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
        },
      ],
    }),
    [recent30, conservation.goal.dailyTargetLiters]
  );

  const usageChartOptions = useMemo(
    () => ({
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
              `${ctx.dataset.label ?? 'Usage'}: ${Math.round(ctx.parsed.y ?? 0).toLocaleString()} L`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: false,
          grace: '10%',
          border: { display: false },
          grid: { color: '#F1F5F9' },
          ticks: {
            color: '#64748B',
            font: { family: '"DM Sans", sans-serif', size: 11 },
            callback: (value: string | number) => `${value} L`,
          },
        },
        x: {
          border: { display: false },
          grid: { display: false },
          ticks: {
            color: '#64748B',
            maxTicksLimit: 8,
            font: { family: '"DM Sans", sans-serif', size: 11 },
          },
        },
      },
    }),
    []
  );

  if (readings.length === 0) {
    return (
      <div className="panel-soft p-10 text-center max-w-xl mx-auto mt-10">
        <div className="w-10 h-10 rounded-md bg-white text-[#0F766E] border border-slate-200 flex items-center justify-center mx-auto mb-4">
          <Droplets className="w-5 h-5" aria-hidden="true" />
        </div>
        <h2 className="font-display text-lg font-semibold text-[#0F172A]">
          Welcome to Your Home Water Tracker
        </h2>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed max-w-md mx-auto">
          You have not added any water readings yet. Enter your first daily meter reading or load sample household data to start tracking.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="px-4 py-2 text-sm font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
          >
            Add First Reading
          </button>
          <button
            type="button"
            disabled={loadingDemo}
            onClick={async () => {
              if (loadingDemo) return;
              setLoadingDemo(true);
              try {
                await onLoadDemo();
              } finally {
                setLoadingDemo(false);
              }
            }}
            className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
          >
            {loadingDemo ? 'Loading...' : 'Load Sample Data'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-9">
      {/* Unboxed Editorial 4-Metric Summary Bar */}
      <section
        aria-label="Household water summary"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200"
      >
        <div className="py-5 sm:pr-6">
          <div className="text-xs font-medium text-slate-500">Today's Water Usage</div>
          <div className="mt-1.5 font-display tabular-nums text-[28px] leading-tight font-semibold text-[#0F172A] whitespace-nowrap">
            {summary.todayLiters.toLocaleString()}
            <span className="text-sm font-normal text-slate-400 ml-1">L</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {todayDiff <= 0
              ? `${Math.abs(todayDiff).toLocaleString()} L under ${conservation.goal.dailyTargetLiters.toLocaleString()} L goal`
              : `${todayDiff.toLocaleString()} L above ${conservation.goal.dailyTargetLiters.toLocaleString()} L goal`}
          </div>
        </div>

        <div className="py-5 sm:px-6">
          <div className="text-xs font-medium text-slate-500">Your Monthly Usage</div>
          <div className="mt-1.5 font-display tabular-nums text-[28px] leading-tight font-semibold text-[#0F172A] whitespace-nowrap">
            {monthlyUsed.toLocaleString()}
            <span className="text-sm font-normal text-slate-400 ml-1">L</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {monthlyDiff >= 0
              ? `${monthlyDiff.toLocaleString()} L left of ${conservation.goal.monthlyLimitLiters.toLocaleString()} L limit`
              : `${Math.abs(monthlyDiff).toLocaleString()} L over ${conservation.goal.monthlyLimitLiters.toLocaleString()} L limit`}
          </div>
        </div>

        <div className="py-5 sm:px-6">
          <div className="text-xs font-medium text-slate-500">Current Water Status</div>
          <div className="mt-2.5">
            <RiskIndicator level={leakAnalysis.overallRiskLevel} plain />
          </div>
          <div className="mt-2 text-xs text-slate-600 leading-snug">{statusText.headline}</div>
        </div>

        <div className="py-5 sm:pl-6">
          <div className="text-xs font-medium text-slate-500">Your Water-Saving Goal</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-display tabular-nums text-[28px] leading-tight font-semibold text-[#0F766E] whitespace-nowrap">
              {conservation.targetAdherencePercent}%
            </span>
            <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {conservation.daysWithinDailyTarget} of {conservation.totalEvaluatedDays} days
            </span>
          </div>
          <div className="mt-2.5 w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#0F766E] rounded-full"
              style={{ width: `${Math.min(100, conservation.targetAdherencePercent)}%` }}
            />
          </div>
        </div>
      </section>

      {leakAnalysis.pendingContextReadings.length > 0 && (
        <ContextPromptBanner
          pending={leakAnalysis.pendingContextReadings[0]}
          householdSize={workspace.user.householdSize}
          onSubmitContext={onSubmitReadingContext}
        />
      )}

      {/* Water Usage Trend Section (Hairline Framed, No Box Shadow) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              Water Usage Trends (Last 30 Days)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Daily water used by your home compared with your {conservation.goal.dailyTargetLiters} L daily goal
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <span className="w-3.5 h-0.5 bg-[#0284C7] inline-block rounded-full" aria-hidden="true" />
              <span>Water Used (L)</span>
            </span>
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <span className="w-3.5 border-t-2 border-dashed border-[#0F766E] inline-block" aria-hidden="true" />
              <span>Daily Goal ({conservation.goal.dailyTargetLiters} L)</span>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('monitoring')}
              className="inline-flex items-center gap-1 font-medium text-[#0F766E] hover:text-[#0D625B] whitespace-nowrap"
            >
              <span>See All Readings</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="pt-2">
          <ChartCanvas
            type="line"
            data={usageChartData}
            heightClass="h-72"
            testId="dashboard-usage-chart"
            ariaLabel="Daily water usage over the last 30 days"
            options={usageChartOptions}
          />
        </div>
      </section>

      {/* Important Leak Alerts (Clean Editorial Divider List) */}
      <section className="pt-6 border-t border-slate-200">
        {activeAlerts.length === 0 ? (
          <div className="flex items-center justify-between gap-4 py-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
              <span>No possible leak alerts right now. Recent usage looks normal.</span>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('leaks')}
              className="text-xs font-medium text-[#0F766E] hover:underline whitespace-nowrap"
            >
              Leak History
            </button>
          </div>
        ) : (
          <div>
            <div className="flex items-baseline justify-between gap-4 mb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Possible Leak Detected ({activeAlerts.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Days where water use looked unusually high or kept running overnight
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('leaks')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:text-[#0D625B] whitespace-nowrap shrink-0"
              >
                <span>Review All</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="divide-y divide-slate-200/80 border-t border-slate-200/80">
              {activeAlerts.slice(0, 3).map((alert) => (
                <div
                  key={alert.id}
                  className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <RiskIndicator level={alert.riskLevel} plain />
                      <span className="text-xs text-slate-300" aria-hidden="true">·</span>
                      <span className="tabular-nums text-xs text-slate-500">{alert.date}</span>
                      <span className="text-xs text-slate-300" aria-hidden="true">·</span>
                      <span className="text-sm font-medium text-[#0F172A]">
                        {formatAlertHeadline(alert)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {formatAlertSummary(alert)}{' '}
                      <span className="text-slate-500 tabular-nums">
                        (Expected range: {formatExpectedRange(alert)})
                      </span>
                    </p>
                    <p className="text-xs text-slate-700 leading-relaxed">
                      <span className="font-medium text-[#0F172A]">Next step:</span>{' '}
                      {alert.recommendedAction}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={pendingAlertId === alert.id}
                    onClick={async () => {
                      if (pendingAlertId === alert.id) return;
                      setPendingAlertId(alert.id);
                      try {
                        await onAcknowledgeAlert(alert.id);
                      } finally {
                        setPendingAlertId(null);
                      }
                    }}
                    aria-label={`Mark alert on ${alert.date} as checked`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 whitespace-nowrap shrink-0 self-start sm:self-center"
                  >
                    <Check className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    <span>{pendingAlertId === alert.id ? 'Updating...' : 'Mark as Checked'}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
