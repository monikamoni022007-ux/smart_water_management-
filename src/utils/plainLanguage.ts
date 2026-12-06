import { ActivityContext, AlertItem, AlertRiskLevel } from '../types/api';

export function formatAlertHeadline(alert: AlertItem): string {
  const rule = alert.ruleTriggered.toLowerCase();
  if (rule.includes('nighttime') && rule.includes('surge')) {
    return 'High water use and overnight flow detected';
  }
  if (rule.includes('nighttime')) {
    return 'Water kept running overnight';
  }
  if (rule.includes('surge')) {
    return 'Unusually high water use for the day';
  }
  if (rule.includes('sustained')) {
    return 'Water use stayed high for multiple days';
  }
  return 'Unusual water use pattern noticed';
}

export function formatAlertSummary(alert: AlertItem): string {
  const diff = Math.round(alert.actualLiters - alert.expectedLiters);
  const actual = Math.round(alert.actualLiters);
  const expected = Math.round(alert.expectedLiters);
  const parts: string[] = [];

  if (diff > 0) {
    parts.push(`Your home used ${actual} L, which is ${diff} L more than the usual ${expected} L.`);
  } else {
    parts.push(`Daily usage was ${actual} L (usual is around ${expected} L).`);
  }

  if (alert.nightFlowLph >= 10) {
    parts.push(
      `Overnight flow stayed at ${alert.nightFlowLph.toFixed(1)} L per hour when taps are normally off.`
    );
  }

  return `${parts.join(' ')} This suggests a possible leak.`;
}

export function formatAlertRiskLabel(level: AlertRiskLevel): string {
  switch (level) {
    case 'High Risk':
      return 'Needs urgent check';
    case 'Medium Risk':
      return 'Worth checking soon';
    case 'Low Risk':
      return 'Minor notice';
    default:
      return 'All normal';
  }
}

export function formatHouseholdStatus(
  overallRisk: AlertRiskLevel,
  activeCount: number
): { headline: string; detail: string } {
  if (activeCount === 0 || overallRisk === 'Normal') {
    return {
      headline: 'All normal',
      detail: 'No unusual water use or possible leaks detected recently.',
    };
  }
  if (overallRisk === 'High Risk') {
    return {
      headline: 'Check for a possible leak',
      detail: `${activeCount} active alert${activeCount === 1 ? '' : 's'} — high usage or overnight flow needs attention.`,
    };
  }
  return {
    headline: 'Possible leak notice',
    detail: `${activeCount} active alert${activeCount === 1 ? '' : 's'} — review recent overnight or high-usage days.`,
  };
}

export function formatShortRiskTier(level: AlertRiskLevel): 'High' | 'Medium' | 'Low' | 'Normal' {
  switch (level) {
    case 'High Risk':
      return 'High';
    case 'Medium Risk':
      return 'Medium';
    case 'Low Risk':
      return 'Low';
    default:
      return 'Normal';
  }
}

export function formatActivityLabel(ctx: ActivityContext | string | undefined): string {
  switch (ctx) {
    case 'washing_machine':
      return 'Washing machine';
    case 'cleaning':
      return 'Cleaning';
    case 'gardening':
      return 'Gardening';
    case 'other':
      return 'Other activity';
    case 'none':
      return 'No extra activity';
    default:
      return '';
  }
}

export function formatCompactAlertReason(alert: AlertItem): string {
  const diff = Math.round(
    alert.expectedMaxLiters > 0
      ? alert.differenceLiters
      : alert.actualLiters - alert.expectedLiters
  );
  const pct =
    alert.expectedLiters > 0
      ? Math.round(((alert.actualLiters - alert.expectedLiters) / alert.expectedLiters) * 100)
      : 0;
  const hasHighNightFlow = alert.nightFlowLph >= 10;
  const activityLabel = formatActivityLabel(alert.activityContext);

  if (diff > 0 && hasHighNightFlow && alert.activityContext === 'washing_machine') {
    return `Even with ${activityLabel.toLowerCase()} reported, continuous ${alert.nightFlowLph.toFixed(1)} L/h overnight flow and +${diff} L (+${pct}%) excess point to a possible leak.`;
  }
  if (diff > 0 && hasHighNightFlow) {
    return `Usage ran ${diff} L (+${pct}%) above usual with continuous ${alert.nightFlowLph.toFixed(1)} L/h flow overnight.`;
  }
  if (hasHighNightFlow) {
    return `Continuous ${alert.nightFlowLph.toFixed(1)} L/h water flow persisted overnight while taps are normally off.`;
  }
  if (alert.activityContext === 'none' && diff > 0) {
    return `Daily usage rose ${diff} L (+${pct}%) above your learned baseline with no additional household activity reported.`;
  }
  if (alert.activityContext && alert.activityContext !== 'none' && diff > 0) {
    return `Usage remained ${diff} L (+${pct}%) above your usual baseline even after accounting for ${activityLabel.toLowerCase()}.`;
  }
  if (diff > 0) {
    return `Daily consumption jumped ${diff} L (+${pct}%) above your household's usual baseline.`;
  }
  return 'Water consumption stayed elevated across consecutive monitoring periods.';
}

export function formatExpectedRange(alert: AlertItem): string {
  const min = Math.round(alert.expectedMinLiters || alert.expectedLiters * 0.85);
  const max = Math.round(alert.expectedMaxLiters || alert.expectedLiters * 1.2);
  return `${min}–${max} L`;
}
