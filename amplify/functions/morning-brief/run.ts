import type { Bar } from '../../../src/utils/indicators';
import { buildSignals } from '../../../src/utils/signals';
import { BriefItem, MorningBrief, helsinkiDate, summarizeBrief } from '../../../src/utils/morningBrief';
import type { Explain } from './explain';

export interface OwnedFavourite {
  owner: string;
  code: string;
  exchange: string;
  name: string;
}

export interface OwnedSettings {
  owner: string;
  eodhdApiKey: string | null;
  morningBriefEnabled: boolean | null;
}

export interface BriefStore {
  listFavourites(): Promise<OwnedFavourite[]>;
  listSettings(): Promise<OwnedSettings[]>;
  saveBrief(owner: string, brief: MorningBrief, expiresAt: number): Promise<void>;
}

export type FetchBars = (code: string, exchange: string, apiKey: string, from: string, to: string) => Promise<Bar[]>;

// about 400 calendar days gives the ~260 trading days that SMA200 and the 52-week range need
const HISTORY_DAYS = 400;
const KEEP_DAYS = 30;
const PARALLEL_FETCHES = 4;

const isoDay = (at: Date) => at.toISOString().slice(0, 10);

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

export interface RunResult {
  /** Favourites read, and how many users they belong to: both 0 points at the data access. */
  favourites: number;
  users: number;
  briefs: number;
  /** Briefs where the model's explanation failed and only the rule-based summary was saved. */
  aiFailures: number;
  skipped: { owner: string; reason: string }[];
}

export async function runMorningBrief(
  store: BriefStore,
  fetchBars: FetchBars,
  now = new Date(),
  explainers: Explain[] = [],
): Promise<RunResult> {
  const [favourites, settings] = await Promise.all([store.listFavourites(), store.listSettings()]);
  const settingsByOwner = new Map(settings.map(row => [row.owner, row]));

  const byOwner = new Map<string, OwnedFavourite[]>();
  for (const fav of favourites) {
    const key = `${fav.code}.${fav.exchange}`;
    const list = byOwner.get(fav.owner) ?? [];
    if (!list.some(existing => `${existing.code}.${existing.exchange}` === key)) list.push(fav);
    byOwner.set(fav.owner, list);
  }

  const from = isoDay(new Date(now.getTime() - HISTORY_DAYS * 86_400_000));
  const to = isoDay(now);
  const result: RunResult = { favourites: favourites.length, users: byOwner.size, briefs: 0, aiFailures: 0, skipped: [] };

  for (const [owner, favs] of byOwner) {
    const userSettings = settingsByOwner.get(owner);
    if (userSettings?.morningBriefEnabled === false) {
      result.skipped.push({ owner, reason: 'turned off' });
      continue;
    }
    const apiKey = userSettings?.eodhdApiKey?.trim();
    if (!apiKey) {
      result.skipped.push({ owner, reason: 'no API key' });
      continue;
    }

    const items = await mapLimited(favs, PARALLEL_FETCHES, async (fav): Promise<BriefItem> => {
      const base = { code: fav.code, exchange: fav.exchange, name: fav.name };
      try {
        const signals = buildSignals(await fetchBars(fav.code, fav.exchange, apiKey, from, to));
        return signals ? { ...base, signals } : { ...base, signals: null, error: 'Not enough price history' };
      } catch (err) {
        return { ...base, signals: null, error: err instanceof Error ? err.message : 'Could not load prices' };
      }
    });

    const brief: MorningBrief = {
      date: helsinkiDate(now),
      summary: summarizeBrief(items),
      items,
      source: 'rules',
      generatedAt: now.toISOString(),
      ai: [],
    };

    // Every configured model writes its own summary, side by side for comparison. The
    // rule-based summary always stays, so a failed model call never loses the brief.
    if (explainers.length && items.some(item => item.signals)) {
      const outcomes = await Promise.allSettled(explainers.map(explain => explain(items)));
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled') brief.ai.push(outcome.value);
        else {
          result.aiFailures++;
          console.error('A model summary failed:', outcome.reason instanceof Error ? outcome.reason.message : outcome.reason);
        }
      }
      if (brief.ai.length) brief.source = brief.ai.map(ai => ai.model).join(',');
    }

    await store.saveBrief(owner, brief, Math.floor(now.getTime() / 1000) + KEEP_DAYS * 86_400);
    result.briefs++;
  }

  return result;
}

/** Daily bars from EODHD, called directly (the site's /api/eodhd proxy is for browsers). */
export const fetchEodhdBars: FetchBars = async (code, exchange, apiKey, from, to) => {
  const url = new URL(`https://eodhd.com/api/eod/${encodeURIComponent(`${code}.${exchange}`)}`);
  url.search = new URLSearchParams({ from, to, period: 'd', fmt: 'json', api_token: apiKey }).toString();

  const response = await fetch(url);
  if (!response.ok) throw new Error(`EODHD answered ${response.status}`);
  const data = (await response.json()) as unknown;
  if (!Array.isArray(data)) throw new Error('EODHD returned no price list');
  return data as Bar[];
};
