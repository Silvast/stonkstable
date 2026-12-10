// Signals for the morning brief. Shared by the browser and the scheduled job in
// amplify/functions/morning-brief, so keep it free of browser and React imports.
import { Bar, atr, gapPercent, relativeVolume, rsi, sma } from './indicators';

/** Every threshold the setup rules use, in one place so they are easy to tune. */
export const SIGNAL_RULES = {
  rsiOversold: 30,
  rsiOverbought: 70,
  pullbackRsiLow: 40,
  pullbackRsiHigh: 55,
  rallyRsiLow: 45,
  rallyRsiHigh: 60,
  relVolumeElevated: 1.2,
  relVolumeHigh: 1.5,
  relVolumeUnusual: 2,
  nearHighPct: 5,
  crossLookbackBars: 5,
  weeks52Bars: 252,
};

export const MIN_SIGNAL_BARS = 20;

export type SetupSide = 'long' | 'short';
export type SetupId = 'trendPullback' | 'oversoldBounce' | 'breakout52w' | 'overboughtFade' | 'downtrendRally';
export type Cross = 'golden' | 'death';

export interface Setup {
  id: SetupId;
  side: SetupSide;
  label: string;
  reason: string;
}

export interface StockSignals {
  asOf: string;
  close: number;
  dayChangePct: number | null;
  rsi: number | null;
  rsiPrevious: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  vsSma50Pct: number | null;
  vsSma200Pct: number | null;
  /** SMA50 crossed SMA200 within the last few bars. */
  cross: Cross | null;
  relVolume: number | null;
  atrPct: number | null;
  gapPct: number | null;
  /** Highs and lows over the last year, or over all bars when there is less. */
  high52w: number;
  low52w: number;
  fromHigh52wPct: number;
  fromLow52wPct: number;
  setups: Setup[];
}

const percentFrom = (value: number, base: number | null): number | null =>
  base ? (value / base - 1) * 100 : null;

const fixed = (value: number, digits = 0) => value.toFixed(digits);

const crossOf = (closes: number[]): Cross | null => {
  const lookback = SIGNAL_RULES.crossLookbackBars;
  if (closes.length < 200 + lookback) return null;

  const fastNow = sma(closes, 50);
  const slowNow = sma(closes, 200);
  const before = closes.slice(0, -lookback);
  const fastBefore = sma(before, 50);
  const slowBefore = sma(before, 200);
  if (fastNow === null || slowNow === null || fastBefore === null || slowBefore === null) return null;

  if (fastBefore <= slowBefore && fastNow > slowNow) return 'golden';
  if (fastBefore >= slowBefore && fastNow < slowNow) return 'death';
  return null;
};

type SetupInput = Omit<StockSignals, 'setups'> & { previousHigh52w: number | null };

interface SetupRule {
  id: SetupId;
  side: SetupSide;
  label: string;
  matches: (s: SetupInput) => string | null;
}

/** Each rule returns its reason when it matches, or null. */
export const SETUP_RULES: SetupRule[] = [
  {
    id: 'trendPullback',
    side: 'long',
    label: 'Trend pullback',
    matches: s => {
      if (s.rsi === null || s.rsiPrevious === null || s.sma50 === null || s.relVolume === null) return null;
      const inBand = s.rsi >= SIGNAL_RULES.pullbackRsiLow && s.rsi <= SIGNAL_RULES.pullbackRsiHigh;
      if (s.close > s.sma50 && inBand && s.rsi > s.rsiPrevious && s.relVolume >= SIGNAL_RULES.relVolumeElevated) {
        return `Above SMA50, RSI ${fixed(s.rsi)} turning up, volume ${fixed(s.relVolume, 1)}× average`;
      }
      return null;
    },
  },
  {
    id: 'oversoldBounce',
    side: 'long',
    label: 'Oversold bounce',
    matches: s => {
      if (s.rsi === null || s.rsiPrevious === null) return null;
      if (s.rsiPrevious < SIGNAL_RULES.rsiOversold && s.rsi > s.rsiPrevious) {
        return `RSI turning up from ${fixed(s.rsiPrevious)} to ${fixed(s.rsi)}`;
      }
      return null;
    },
  },
  {
    id: 'breakout52w',
    side: 'long',
    label: '52-week breakout',
    matches: s => {
      if (s.previousHigh52w === null || s.relVolume === null) return null;
      if (s.close > s.previousHigh52w && s.relVolume >= SIGNAL_RULES.relVolumeHigh) {
        return `Closed at a new 52-week high on ${fixed(s.relVolume, 1)}× average volume`;
      }
      return null;
    },
  },
  {
    id: 'overboughtFade',
    side: 'short',
    label: 'Overbought fade',
    matches: s => {
      if (s.rsi === null || s.rsiPrevious === null) return null;
      if (s.rsiPrevious > SIGNAL_RULES.rsiOverbought && s.rsi < s.rsiPrevious && -s.fromHigh52wPct <= SIGNAL_RULES.nearHighPct) {
        return `RSI turning down from ${fixed(s.rsiPrevious)}, ${fixed(-s.fromHigh52wPct, 1)} % below the 52-week high`;
      }
      return null;
    },
  },
  {
    id: 'downtrendRally',
    side: 'short',
    label: 'Downtrend rally',
    matches: s => {
      if (s.rsi === null || s.rsiPrevious === null || s.sma50 === null || s.relVolume === null) return null;
      const inBand = s.rsi >= SIGNAL_RULES.rallyRsiLow && s.rsi <= SIGNAL_RULES.rallyRsiHigh;
      if (s.close < s.sma50 && inBand && s.rsi < s.rsiPrevious && s.relVolume >= SIGNAL_RULES.relVolumeElevated) {
        return `Below SMA50, RSI ${fixed(s.rsi)} turning down, volume ${fixed(s.relVolume, 1)}× average`;
      }
      return null;
    },
  },
];

export function buildSignals(input: Bar[]): StockSignals | null {
  if (input.length < MIN_SIGNAL_BARS) return null;

  const bars = [...input].sort((a, b) => a.date.localeCompare(b.date));
  const closes = bars.map(bar => bar.close);
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];

  const year = bars.slice(-SIGNAL_RULES.weeks52Bars);
  const high52w = Math.max(...year.map(bar => bar.high));
  const low52w = Math.min(...year.map(bar => bar.low));
  const priorYear = year.slice(0, -1);
  const previousHigh52w = priorYear.length ? Math.max(...priorYear.map(bar => bar.high)) : null;

  const rsiValue = rsi(closes);
  const sma20 = sma(closes, 20);
  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);

  const base: Omit<StockSignals, 'setups'> = {
    asOf: last.date,
    close: last.close,
    dayChangePct: percentFrom(last.close, prev.close),
    rsi: rsiValue?.value ?? null,
    rsiPrevious: rsiValue?.previous ?? null,
    sma20,
    sma50,
    sma200,
    vsSma50Pct: percentFrom(last.close, sma50),
    vsSma200Pct: percentFrom(last.close, sma200),
    cross: crossOf(closes),
    relVolume: relativeVolume(bars.map(bar => bar.volume)),
    atrPct: atr(bars)?.percent ?? null,
    gapPct: gapPercent(bars),
    high52w,
    low52w,
    fromHigh52wPct: percentFrom(last.close, high52w) ?? 0,
    fromLow52wPct: percentFrom(last.close, low52w) ?? 0,
  };

  const setups = SETUP_RULES.flatMap(rule => {
    const reason = rule.matches({ ...base, previousHigh52w });
    return reason ? [{ id: rule.id, side: rule.side, label: rule.label, reason }] : [];
  });

  return { ...base, setups };
}
