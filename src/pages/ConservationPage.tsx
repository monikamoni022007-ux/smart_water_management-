import { useEffect, useMemo, useState } from 'react';
import { ChartCanvas } from '../components/ChartCanvas';
import { ConservationGoal, WorkspacePayload } from '../types/api';

interface ConservationPageProps {
  workspace: WorkspacePayload;
  onSaveGoal: (goal: Omit<ConservationGoal, 'userId' | 'id'>) => Promise<void>;
}

export function ConservationPage({ workspace, onSaveGoal }: ConservationPageProps) {
  const { conservation } = workspace;
  const { goal } = conservation;

  const [dailyTarget, setDailyTarget] = useState(String(goal.dailyTargetLiters));
  const [monthlyLimit, setMonthlyLimit] = useState(String(goal.monthlyLimitLiters));
  const [baselineDaily, setBaselineDaily] = useState(String(goal.baselineDailyLiters));
  const [actionStartDate, setActionStartDate] = useState(goal.actionStartDate);
  const [actionLabel, setActionLabel] = useState(goal.actionLabel);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDailyTarget(String(goal.dailyTargetLiters));
    setMonthlyLimit(String(goal.monthlyLimitLiters));
    setBaselineDaily(String(goal.baselineDailyLiters));
    setActionStartDate(goal.actionStartDate);
    setActionLabel(goal.actionLabel);
  }, [goal]);

  const comparisonChartData = useMemo(
    () => ({
      labels: ['Before Change', 'After Change', 'Daily Goal'],
      datasets: [
        {
          label: 'Liters per day',
          data: [
            conservation.beforeAvgLiters,
            conservation.afterAvgLiters,
            goal.dailyTargetLiters,
          ],
          backgroundColor: ['#94A3B8', '#0F766E', '#0284C7'],
          borderRadius: 4,
          barThickness: 34,
        },
      ],
    }),
    [conservation.beforeAvgLiters, conservation.afterAvgLiters, goal.dailyTargetLiters]
  );

  const comparisonChartOptions = useMemo(
    () => ({
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx: { parsed: { y: number | null } }) =>
              `${Math.round(ctx.parsed.y ?? 0).toLocaleString()} L/day`,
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
            color: '#334155',
            font: { family: '"DM Sans", sans-serif', size: 12 },
          },
        },
      },
    }),
    []
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setFormError('');
    setFormSuccess('');

    const dt = Number(dailyTarget);
    const ml = Number(monthlyLimit);
    const bl = Number(baselineDaily);

    if (Number.isNaN(dt) || dt < 50 || dt > 20000) {
      setFormError('Daily goal must be between 50 and 20,000 liters.');
      return;
    }
    if (Number.isNaN(ml) || ml < 1000 || ml > 600000) {
      setFormError('Monthly limit must be between 1,000 and 600,000 liters.');
      return;
    }
    if (Number.isNaN(bl) || bl < 50 || bl > 25000) {
      setFormError('Previous daily average must be between 50 and 25,000 liters.');
      return;
    }
    if (!actionStartDate || !/^\d{4}-\d{2}-\d{2}$/.test(actionStartDate)) {
      setFormError('Please select a valid date for when your water-saving change started.');
      return;
    }
    if (actionLabel.trim().length < 3) {
      setFormError('Please describe the water-saving step you took.');
      return;
    }

    setSaving(true);
    try {
      await onSaveGoal({
        dailyTargetLiters: dt,
        monthlyLimitLiters: ml,
        baselineDailyLiters: bl,
        actionStartDate,
        actionLabel: actionLabel.trim(),
      });
      setFormSuccess('Your water-saving goals have been updated.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save goals.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Unboxed 3-Metric Impact Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 border-y border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="py-5 sm:pr-6">
          <div className="text-xs font-medium text-slate-500">Water Saved Per Day</div>
          <div
            className={`font-display tabular-nums text-[28px] leading-tight font-semibold mt-1.5 ${
              conservation.estimatedDailySavingsLiters >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'
            }`}
          >
            {conservation.estimatedDailySavingsLiters >= 0 ? '+' : ''}
            {conservation.estimatedDailySavingsLiters}
            <span className="text-sm font-normal text-slate-400 ml-1">L/day</span>
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {conservation.savingsPercent >= 0
              ? `${conservation.savingsPercent}% less than before`
              : 'Above previous daily average'}
          </div>
        </div>

        <div className="py-5 sm:px-6">
          <div className="text-xs font-medium text-slate-500">Estimated Total Saved</div>
          <div className="font-display tabular-nums text-[28px] leading-tight font-semibold text-[#15803D] mt-1.5">
            {conservation.estimatedTotalSavedLiters.toLocaleString()}
            <span className="text-sm font-normal text-slate-400 ml-1">L</span>
          </div>
          <div className="text-xs text-slate-500 mt-1.5">Since {goal.actionStartDate}</div>
        </div>

        <div className="py-5 sm:pl-6">
          <div className="text-xs font-medium text-slate-500">Monthly Budget Remaining</div>
          <div
            className={`font-display tabular-nums text-[28px] leading-tight font-semibold mt-1.5 ${
              conservation.monthlyLimitRemainingLiters >= 0 ? 'text-[#0F766E]' : 'text-[#DC2626]'
            }`}
          >
            {Math.round(conservation.monthlyLimitRemainingLiters).toLocaleString()}
            <span className="text-sm font-normal text-slate-400 ml-1">L</span>
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {conservation.daysWithinDailyTarget} of {conservation.totalEvaluatedDays} days met daily goal
          </div>
        </div>
      </section>

      {/* Targets Form & Before/After Chart */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-6 panel-soft p-6">
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Your Water-Saving Goal
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Set a daily target and track how a water-saving change reduces your household usage.
          </p>

          {formError && (
            <div className="mb-3 p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-md" role="alert">
              {formError}
            </div>
          )}
          {formSuccess && (
            <div className="mb-3 p-3 text-xs text-[#15803D] bg-emerald-50 border border-emerald-200 rounded-md" role="status">
              {formSuccess}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="goal-daily" className="block text-xs font-medium text-slate-700 mb-1">
                  Daily Goal (Liters)
                </label>
                <input
                  id="goal-daily"
                  type="number"
                  value={dailyTarget}
                  onChange={(e) => setDailyTarget(e.target.value)}
                  className="field-input tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="goal-monthly" className="block text-xs font-medium text-slate-700 mb-1">
                  Monthly Limit (Liters)
                </label>
                <input
                  id="goal-monthly"
                  type="number"
                  value={monthlyLimit}
                  onChange={(e) => setMonthlyLimit(e.target.value)}
                  className="field-input tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="goal-baseline" className="block text-xs font-medium text-slate-700 mb-1">
                  Previous Avg (L/day)
                </label>
                <input
                  id="goal-baseline"
                  type="number"
                  value={baselineDaily}
                  onChange={(e) => setBaselineDaily(e.target.value)}
                  className="field-input tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="goal-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Started On
                </label>
                <input
                  id="goal-date"
                  type="date"
                  value={actionStartDate}
                  onChange={(e) => setActionStartDate(e.target.value)}
                  className="field-input tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="goal-label" className="block text-xs font-medium text-slate-700 mb-1">
                  What change did you make?
                </label>
                <input
                  id="goal-label"
                  type="text"
                  value={actionLabel}
                  onChange={(e) => setActionLabel(e.target.value)}
                  className="field-input"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B] disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Goals'}
              </button>
            </div>
          </form>
        </div>

        <div className="lg:col-span-6 pt-1">
          <h3 className="font-display text-base font-semibold text-[#0F172A]">
            Before vs After Comparison
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            {workspace.readings.length === 0
              ? 'Add water readings or load sample data to compare usage before and after your change.'
              : `Average daily use before ${goal.actionStartDate} (${conservation.beforeAvgLiters} L) vs after (${conservation.afterAvgLiters} L).`}
          </p>
          <ChartCanvas
            type="bar"
            data={comparisonChartData}
            heightClass="h-60"
            testId="conservation-comparison-chart"
            ariaLabel="Before and after water conservation comparison"
            options={comparisonChartOptions}
          />
        </div>
      </section>

      {/* Practical Recommendations */}
      <section className="pt-6 border-t border-slate-200">
        <div className="mb-3">
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Practical Ways to Save Water
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Suggestions tailored to your household’s recent readings.
          </p>
        </div>

        <div className="divide-y divide-slate-200/80 border-t border-slate-200/80">
          {conservation.recommendations.map((rec) => (
            <div
              key={rec.id}
              className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-semibold text-[#0F172A]">{rec.title}</div>
                <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">{rec.rationale}</p>
              </div>
              <div className="tabular-nums text-xs font-semibold text-[#15803D] whitespace-nowrap shrink-0">
                Save ~{rec.estimatedDailySavingsLiters} L/day
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
