import { useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { ActivityContext, PendingContextReading } from '../types/api';

interface ContextPromptBannerProps {
  pending: PendingContextReading;
  householdSize: number;
  onSubmitContext: (
    readingId: number,
    payload: { activityContext: ActivityContext; peopleAtHome?: number | null }
  ) => Promise<void>;
}

const CONTEXT_OPTIONS: Array<{ value: ActivityContext; label: string }> = [
  { value: 'washing_machine', label: 'Washing machine' },
  { value: 'cleaning', label: 'Cleaning' },
  { value: 'gardening', label: 'Gardening' },
  { value: 'other', label: 'Other activity' },
  { value: 'none', label: 'No additional activity' },
];

export function ContextPromptBanner({
  pending,
  householdSize,
  onSubmitContext,
}: ContextPromptBannerProps) {
  const [peopleInput, setPeopleInput] = useState(
    pending.peopleAtHome !== null ? String(pending.peopleAtHome) : ''
  );
  const [submittingCtx, setSubmittingCtx] = useState<ActivityContext | null>(null);
  const [error, setError] = useState('');

  async function handleSelect(choice: ActivityContext) {
    if (submittingCtx !== null) return;
    setError('');

    let parsedPeople: number | null | undefined = undefined;
    if (peopleInput.trim() !== '') {
      const n = Number(peopleInput);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        setError('People at home must be a whole number between 1 and 20.');
        return;
      }
      parsedPeople = n;
    }

    setSubmittingCtx(choice);
    try {
      await onSubmitContext(pending.readingId, {
        activityContext: choice,
        peopleAtHome: parsedPeople,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save context.');
    } finally {
      setSubmittingCtx(null);
    }
  }

  return (
    <section
      aria-label="Unusual water usage follow-up question"
      className="rounded-lg border border-amber-200 bg-amber-50/75 p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-start gap-3">
        <HelpCircle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1 min-w-0 flex-1">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">
            {pending.promptMessage}
          </h2>
          <p className="text-xs text-slate-700 leading-relaxed">
            On <span className="tabular-nums font-medium">{pending.date}</span>, water usage was{' '}
            <span className="tabular-nums font-semibold text-[#0F172A]">
              {Math.round(pending.actualLiters)} L
            </span>{' '}
            compared to your learned range of{' '}
            <span className="tabular-nums font-medium">
              {Math.round(pending.expectedMinLiters)}–{Math.round(pending.expectedMaxLiters)} L
            </span>{' '}
            (+{Math.round(pending.differenceLiters)} L, +{pending.deviationPercent}%). Sharing any
            extra activity helps avoid false leak alerts.
          </p>
        </div>
      </div>

      {error && (
        <div className="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-md px-3 py-2" role="alert">
          {error}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          {CONTEXT_OPTIONS.map((opt) => {
            const isNoActivity = opt.value === 'none';
            const isBusy = submittingCtx === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={submittingCtx !== null}
                onClick={() => handleSelect(opt.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap disabled:opacity-50 ${
                  isNoActivity
                    ? 'bg-white border-red-200 text-[#DC2626] hover:bg-red-50'
                    : 'bg-white border-slate-200 text-[#0F172A] hover:bg-slate-50 hover:border-slate-300'
                }`}
              >
                {isBusy ? 'Saving...' : opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor={`ctx-people-${pending.readingId}`} className="text-[11px] text-slate-600 whitespace-nowrap">
            People home (optional):
          </label>
          <input
            id={`ctx-people-${pending.readingId}`}
            type="number"
            min="1"
            max="20"
            step="1"
            placeholder={`e.g. ${householdSize}`}
            value={peopleInput}
            onChange={(e) => setPeopleInput(e.target.value)}
            className="field-input w-20 py-1 text-xs tabular-nums bg-white"
          />
        </div>
      </div>
    </section>
  );
}
