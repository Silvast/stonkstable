import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { unwrap } from './amplify';
import type { TradeGoal } from './trades';
import { parseStoredGoal } from './tradesStorage';

const client = () => generateClient<Schema>();

export async function loadCloudApiKey(): Promise<string | null> {
  const [settings] = unwrap(await client().models.UserSettings.list());
  return settings?.eodhdApiKey || null;
}

export async function saveCloudApiKey(apiKey: string): Promise<void> {
  const userSettings = client().models.UserSettings;
  const [existing] = unwrap(await userSettings.list());

  if (existing) {
    unwrap(await userSettings.update({ id: existing.id, eodhdApiKey: apiKey }));
  } else {
    unwrap(await userSettings.create({ eodhdApiKey: apiKey }));
  }
}

export async function loadCloudTradeGoal(): Promise<TradeGoal | null> {
  const [settings] = unwrap(await client().models.UserSettings.list());
  if (!settings) return null;
  return parseStoredGoal({
    amount: settings.tradeGoalAmount,
    type: settings.tradeGoalType,
    since: settings.tradeGoalSince,
    label: settings.tradeGoalLabel,
  });
}

export async function saveCloudTradeGoal(goal: TradeGoal | null): Promise<void> {
  const userSettings = client().models.UserSettings;
  const [existing] = unwrap(await userSettings.list());
  const fields = {
    tradeGoalAmount: goal?.amount ?? null,
    tradeGoalType: goal?.type ?? null,
    tradeGoalSince: goal?.since ?? null,
    tradeGoalLabel: goal?.label ?? null,
  };

  if (existing) {
    unwrap(await userSettings.update({ id: existing.id, ...fields }));
  } else if (goal) {
    unwrap(await userSettings.create(fields));
  }
}

/** Whether the weekday morning brief is on. An unset value counts as on. */
export async function loadCloudMorningBriefEnabled(): Promise<boolean> {
  const [settings] = unwrap(await client().models.UserSettings.list());
  return settings?.morningBriefEnabled !== false;
}

export async function saveCloudMorningBriefEnabled(enabled: boolean): Promise<void> {
  const userSettings = client().models.UserSettings;
  const [existing] = unwrap(await userSettings.list());

  if (existing) {
    unwrap(await userSettings.update({ id: existing.id, morningBriefEnabled: enabled }));
  } else {
    unwrap(await userSettings.create({ morningBriefEnabled: enabled }));
  }
}
