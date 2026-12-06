import { useMemo, useState } from 'react';
import { ChartCanvas } from '../components/ChartCanvas';
import { ForecastMethodKey, WorkspacePayload } from '../types/api';

interface PredictionPageProps {
  workspace: WorkspacePayload;
  activeStrategy: ForecastMethodKey;
  activeHorizon: number;
  onChangePredictionConfig: (strategy: ForecastMethodKey, horizon: number) => Promise<void>;
}

export function PredictionPage({
  workspace,
  activeStrategy,
  activeHorizon,
  onChangePredictionConfig,
}: PredictionPageProps) {
  const { forecast } = workspace;
  const [updatingConfig, setUpdatingConfig] = useState(false);
  const [configError, setConfigError] = useState('');

  async function applyConfig(strategy: ForecastMethodKey, horizon: number) {
    if (updatingConfig) return;
    if (strategy === activeStrategy && horizon === activeHorizon) return;
    setConfigError('');
    setUpdatingConfig(true);
    try {
      await onChangePredictionConfig(strategy, horizon);
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Could not update prediction settings.');
    } finally {
      setUpdatingConfig(false);
    }
  }

  const recentHistorical = useMemo(() => forecast.historical.slice(-45), [forecast.historical]);

  const combinedChartData = useMemo(() => {
    const labels = [
      ...recentHistorical.map((h) => h.date.slice(5)),
      ...forecast.future.map((f) => f.date.slice(5)),
    ];

    const actualSeries = [
      ...recentHistorical.map((h) => h.actualLiters),
      ...forecast.future.map(() => null),
    ];

    const predictedSeries = [
      ...recentHistorical.map((h) => h.predictedLiters),
      ...forecast.future.map((f) => f.predictedLiters),
    ];

    return {
      labels,
      datasets: [
        {
          label: 'Actual Water Used (L)',
          data: actualSeries,
          borderColor: '#0284C7',
          backgroundColor: 'rgba(2, 132, 199, 0.06)',
          borderWidth: 1.75,
          pointRadius: 0,
          pointHoverRadius: 4.5,
          pointHoverBackgroundColor: '#0284C7',
          pointHoverBorderColor: '#FFFFFF',
          pointHoverBorderWidth: 2,
          tension: 0.16,
          spanGaps: false,
        },
        {
          label: 'Expected Usage (L)',
          data: predictedSeries,
          borderColor: '#0F766E',
          borderDash: [5, 4],
          borderWidth: 1.75,
          pointRadius: 0,
          pointHoverRadius: 4.5,
          pointHoverBackgroundColor: '#0F766E',
          pointHoverBorderColor: '#FFFFFF',
          pointHoverBorderWidth: 2,
          tension: 0.16,
        },
      ],
    };
  }, [recentHistorical, forecast.future]);

  const combinedChartOptions = useMemo(
    () => ({
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
              ctx.parsed.y === null
                ? ''
                : `${ctx.dataset.label ?? 'Usage'}: ${Math.round(ctx.parsed.y).toLocaleString()} L`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: false,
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

  if (forecast.historical.length === 0) {
    return (
      <div className="panel-soft p-10 text-center max-w-xl mx-auto mt-8">
        <h2 className="font-display text-lg font-semibold text-[#0F172A]">No Readings Available Yet</h2>
        <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
          Add daily water readings or load sample data on the Water Usage page to generate household predictions.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Unboxed Outlook Summary & Controls */}
      <section className="pb-6 border-b border-slate-200 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
          <div className="flex flex-wrap items-baseline gap-8 sm:gap-10">
            <div>
              <div className="text-xs font-medium text-slate-500">Expected Tomorrow</div>
              <div className="font-display tabular-nums text-[28px] leading-tight font-semibold text-[#0F766E] mt-1 whitespace-nowrap">
                {forecast.nextDayPredictedLiters.toLocaleString()}
                <span className="text-sm font-normal text-slate-400 ml-1">L</span>
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Expected Next {activeHorizon} Days</div>
              <div className="font-display tabular-nums text-[28px] leading-tight font-semibold text-[#0F172A] mt-1 whitespace-nowrap">
                {Math.round(forecast.horizonTotalPredictedLiters).toLocaleString()}
                <span className="text-sm font-normal text-slate-400 ml-1">L</span>
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Daily Trend</div>
              <div className="tabular-nums text-sm font-semibold text-slate-700 mt-2 whitespace-nowrap">
                {forecast.slopeLitersPerDay >= 0 ? '+' : ''}
                {forecast.slopeLitersPerDay} L/day
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div>
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Prediction Method</span>
              <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 bg-slate-100 rounded-md max-w-full">
                <button
                  type="button"
                  disabled={updatingConfig}
                  onClick={() => applyConfig('linear_regression', activeHorizon)}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap disabled:opacity-60 ${
                    activeStrategy === 'linear_regression'
                      ? 'bg-white text-[#0F172A] shadow-2xs'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  Trend Forecast (Linear Regression)
                </button>
                <button
                  type="button"
                  disabled={updatingConfig}
                  onClick={() => applyConfig('moving_average', activeHorizon)}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap disabled:opacity-60 ${
                    activeStrategy === 'moving_average'
                      ? 'bg-white text-[#0F172A] shadow-2xs'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  Recent Average (7-Day)
                </button>
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Time Range</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
                {[7, 14, 30].map((days) => (
                  <button
                    key={days}
                    type="button"
                    disabled={updatingConfig}
                    onClick={() => applyConfig(activeStrategy, days)}
                    className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap disabled:opacity-60 ${
                      activeHorizon === days
                        ? 'bg-white text-[#0F172A] shadow-2xs'
                        : 'text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {days} Days
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        {configError && (
          <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-md" role="alert">
            {configError}
          </div>
        )}
      </section>

      {/* Main Split: Chart Left, Daily Estimates Right */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Actual vs Expected Water Usage
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Blue shows past household usage; the dashed teal line shows estimated usage for past and upcoming days.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                <span className="w-3.5 h-0.5 bg-[#0284C7] inline-block" aria-hidden="true" />
                <span>Actual</span>
              </span>
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                <span className="w-3.5 border-t-2 border-dashed border-[#0F766E] inline-block" aria-hidden="true" />
                <span>Expected</span>
              </span>
            </div>
          </div>

          <ChartCanvas
            type="line"
            data={combinedChartData}
            heightClass="h-80"
            testId="prediction-main-chart"
            ariaLabel="Actual versus expected water usage and forecast"
            options={combinedChartOptions}
          />
        </div>

        <div className="lg:col-span-4 panel-bordered overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70">
            <h3 className="font-display text-sm font-semibold text-[#0F172A]">
              Daily Estimates (Next {activeHorizon} Days)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Expected range based on past daily variation
            </p>
          </div>
          <div className="overflow-y-auto max-h-[330px]">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-white border-b border-slate-200">
                <tr className="text-xs font-medium text-slate-500">
                  <th className="py-2 px-4">Date</th>
                  <th className="py-2 px-4 text-right">Expected</th>
                  <th className="py-2 px-4 text-right">Range</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {forecast.future.map((f) => (
                  <tr key={f.date} className="hover:bg-slate-50/70">
                    <td className="py-2 px-4 tabular-nums text-xs text-[#0F172A] whitespace-nowrap">
                      {f.date}
                    </td>
                    <td className="py-2 px-4 text-right tabular-nums text-xs font-semibold text-[#0F766E] whitespace-nowrap">
                      {f.predictedLiters.toLocaleString()} L
                    </td>
                    <td className="py-2 px-4 text-right tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      {Math.round(f.lowerBoundLiters)}–{Math.round(f.upperBoundLiters)} L
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Collapsible Explanation */}
      <details className="pt-4 border-t border-slate-200">
        <summary className="text-xs font-semibold text-slate-700 cursor-pointer select-none hover:text-[#0F172A]">
          How is this prediction calculated?
        </summary>
        <div className="mt-3 space-y-2 text-xs text-slate-600 leading-relaxed max-w-3xl">
          <p>{forecast.explanation}</p>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md font-mono-tabular text-[#0F172A]">
            {forecast.formulaSummary}
          </div>
          <p>
            Average error on past days: <span className="tabular-nums font-medium">{forecast.maeLiters} L</span> (MAE) ·{' '}
            Daily trend:{' '}
            <span className="tabular-nums font-medium">
              {forecast.slopeLitersPerDay >= 0 ? '+' : ''}
              {forecast.slopeLitersPerDay} L/day
            </span>
            {forecast.rSquared !== null ? ` · Fit R² = ${forecast.rSquared}` : ''}
          </p>
        </div>
      </details>
    </div>
  );
}
