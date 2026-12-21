import { defineFunction } from '@aws-amplify/backend';

// EventBridge cron runs in UTC. 04:30 UTC is 06:30 in Helsinki in winter and
// 07:30 in summer, so the brief is ready before 08:00 all year. Days 2-6 are Monday to Friday.
export const MORNING_BRIEF_SCHEDULE = '30 4 ? * 2-6 *';

// Optional SecureStrings with model API keys. Each saved key adds a model-written summary
// of the signals (Berget.ai and Claude, shown one under the other for comparison);
// with neither the brief is rule-based only.
export const BERGET_KEY_PARAMETER = '/stonkstable/berget-api-key';
export const ANTHROPIC_KEY_PARAMETER = '/stonkstable/anthropic-api-key';

export const morningBrief = defineFunction({
  name: 'morning-brief',
  entry: './handler.ts',
  schedule: MORNING_BRIEF_SCHEDULE,
  timeoutSeconds: 300,
  memoryMB: 512,
  resourceGroupName: 'data',
  environment: {
    BERGET_KEY_PARAMETER,
    ANTHROPIC_KEY_PARAMETER,
  },
});
