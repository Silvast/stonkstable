// The morning brief: built by the scheduled job in amplify/functions/morning-brief,
// read by the Analysis page. Keep it free of browser and React imports.
import { SIGNAL_RULES, StockSignals } from './signals';

export interface BriefItem {
  code: string;
  exchange: string;
  name: string;
  signals: StockSignals | null;
  error?: string;
}

/** The language model's explanation of the numbers, when one was written. */
export interface BriefAi {
  overview: string;
  stocks: { code: string; note: string }[];
  model: string;
}

export interface MorningBrief {
  /** The day the brief was made for, 'YYYY-MM-DD' (Helsinki time). */
  date: string;
  summary: string[];
  items: BriefItem[];
  /** 'rules' for the code-written summary only; otherwise the models in `ai`, comma-separated. */
  source: string;
  generatedAt: string;
  /** The models' summaries, one per model, in the order they are shown. Empty when none was written. */
  ai: BriefAi[];
}

const list = (items: BriefItem[]) => items.map(item => item.code).join(', ');

const withSetups = (items: BriefItem[], side: 'long' | 'short') =>
  items
    .filter(item => item.signals?.setups.some(setup => setup.side === side))
    .map(item => `${item.code} (${item.signals!.setups.filter(setup => setup.side === side).map(setup => setup.label).join(', ')})`)
    .join(', ');

/** A short, rule-based summary of the brief, one sentence per line. */
export function summarizeBrief(items: BriefItem[]): string[] {
  const loaded = items.filter((item): item is BriefItem & { signals: StockSignals } => item.signals !== null);
  const failed = items.filter(item => item.signals === null);
  const lines: string[] = [];

  if (loaded.length === 0) {
    return failed.length ? [`Could not load data for ${list(failed)}.`] : ['No favourites to check.'];
  }

  const up = loaded.filter(item => (item.signals.dayChangePct ?? 0) > 0).length;
  const down = loaded.filter(item => (item.signals.dayChangePct ?? 0) < 0).length;
  lines.push(`${loaded.length} ${loaded.length === 1 ? 'favourite' : 'favourites'} checked: ${up} up, ${down} down on the last close.`);

  const longs = withSetups(loaded, 'long');
  const shorts = withSetups(loaded, 'short');
  if (longs) lines.push(`Long setups: ${longs}.`);
  if (shorts) lines.push(`Short setups: ${shorts}.`);
  if (!longs && !shorts) lines.push('No setups today.');

  const overbought = loaded.filter(item => (item.signals.rsi ?? 0) > SIGNAL_RULES.rsiOverbought);
  const oversold = loaded.filter(item => item.signals.rsi !== null && item.signals.rsi < SIGNAL_RULES.rsiOversold);
  if (overbought.length) lines.push(`Overbought (RSI above ${SIGNAL_RULES.rsiOverbought}): ${list(overbought)}.`);
  if (oversold.length) lines.push(`Oversold (RSI below ${SIGNAL_RULES.rsiOversold}): ${list(oversold)}.`);

  const nearHigh = loaded.filter(item => -item.signals.fromHigh52wPct <= SIGNAL_RULES.nearHighPct);
  if (nearHigh.length) lines.push(`Within ${SIGNAL_RULES.nearHighPct} % of the 52-week high: ${list(nearHigh)}.`);

  const unusual = loaded.filter(item => (item.signals.relVolume ?? 0) >= SIGNAL_RULES.relVolumeUnusual);
  if (unusual.length) lines.push(`Unusual volume (${SIGNAL_RULES.relVolumeUnusual}× average or more): ${list(unusual)}.`);

  const golden = loaded.filter(item => item.signals.cross === 'golden');
  const death = loaded.filter(item => item.signals.cross === 'death');
  if (golden.length) lines.push(`Golden cross (SMA50 above SMA200): ${list(golden)}.`);
  if (death.length) lines.push(`Death cross (SMA50 below SMA200): ${list(death)}.`);

  if (failed.length) lines.push(`Could not load data for ${list(failed)}.`);
  return lines;
}

/** Items with a setup first, then by the size of the day's move. */
export function sortBriefItems(items: BriefItem[]): BriefItem[] {
  const setupCount = (item: BriefItem) => item.signals?.setups.length ?? -1;
  const move = (item: BriefItem) => Math.abs(item.signals?.dayChangePct ?? 0);
  return [...items].sort((a, b) => setupCount(b) - setupCount(a) || move(b) - move(a) || a.code.localeCompare(b.code));
}

/** 'YYYY-MM-DD' for the given moment in Helsinki time. */
export function helsinkiDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

const toAi = (value: unknown): BriefAi | null => {
  const ai = value as Partial<BriefAi> | null;
  if (!ai || typeof ai.overview !== 'string' || !Array.isArray(ai.stocks)) return null;
  return { overview: ai.overview, stocks: ai.stocks, model: ai.model ?? '' };
};

// aiJson holds a list of summaries; briefs written before the comparison hold a single one.
const parseAi = (json: string | null | undefined): BriefAi[] => {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return (Array.isArray(parsed) ? parsed : [parsed]).map(toAi).filter((ai): ai is BriefAi => ai !== null);
  } catch {
    return [];
  }
};

/** Reads a stored brief row; anything malformed comes back as null. */
export function parseStoredBrief(row: {
  date?: string | null;
  summary?: string | null;
  itemsJson?: string | null;
  aiJson?: string | null;
  source?: string | null;
  generatedAt?: string | null;
}): MorningBrief | null {
  if (!row.date || !row.itemsJson) return null;
  try {
    const items = JSON.parse(row.itemsJson) as unknown;
    if (!Array.isArray(items)) return null;
    return {
      date: row.date,
      summary: (row.summary ?? '').split('\n').filter(Boolean),
      items: items as BriefItem[],
      source: row.source ?? 'rules',
      generatedAt: row.generatedAt ?? '',
      ai: parseAi(row.aiJson),
    };
  } catch {
    return null;
  }
}
