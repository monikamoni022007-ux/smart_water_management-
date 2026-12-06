import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatActivityLabel,
  formatAlertHeadline,
  formatAlertSummary,
  formatCompactAlertReason,
  formatExpectedRange,
  formatHouseholdStatus,
  formatShortRiskTier,
} from './plainLanguage';
import { AlertItem } from '../types/api';

const sampleAlert: AlertItem = {
  id: 1,
  userId: 1,
  date: '2026-11-15',
  riskLevel: 'Medium Risk',
  ruleTriggered: 'Continuous Nighttime Flow + Multi-Period Sustained Elevation',
  reason: 'Raw technical reason',
  expectedLiters: 347.3,
  expectedMinLiters: 295,
  expectedMaxLiters: 416,
  differenceLiters: 54.7,
  actualLiters: 402,
  nightFlowLph: 15.4,
  abnormalPattern: 'Continuous overnight flow',
  activityContext: '',
  recommendedAction: 'Check toilet cistern flapper valves.',
  status: 'Active',
  createdAt: '2026-11-15T00:00:00Z',
};

test('plainLanguage formats clear household alert text', () => {
  assert.equal(formatAlertHeadline(sampleAlert), 'Water kept running overnight');
  const summary = formatAlertSummary(sampleAlert);
  assert.ok(summary.includes('402 L'));
  assert.ok(summary.includes('possible leak'));
  assert.equal(formatShortRiskTier('High Risk'), 'High');
  assert.equal(formatShortRiskTier('Medium Risk'), 'Medium');
  const compact = formatCompactAlertReason(sampleAlert);
  assert.ok(compact.includes('15.4 L/h'));
  assert.ok(compact.includes('+16%'));
  assert.equal(formatExpectedRange(sampleAlert), '295–416 L');
  assert.equal(formatActivityLabel('washing_machine'), 'Washing machine');
});

test('formatHouseholdStatus returns calm plain-English summary', () => {
  assert.equal(formatHouseholdStatus('Normal', 0).headline, 'All normal');
  assert.equal(formatHouseholdStatus('High Risk', 2).headline, 'Check for a possible leak');
});

