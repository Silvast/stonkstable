import { describe, it, expect } from 'vitest'
import { Bar } from './indicators'
import { SETUP_RULES, buildSignals } from './signals'

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)

const barsFrom = (closes: number[], volumes?: number[]): Bar[] =>
    closes.map((close, i) => ({ date: day(i), open: close, high: close + 1, low: close - 1, close, volume: volumes?.[i] ?? 1000 }))

type RuleInput = Parameters<(typeof SETUP_RULES)[number]['matches']>[0]

const input = (overrides: Partial<RuleInput>): RuleInput => ({
    asOf: '2026-12-10', close: 100, dayChangePct: 0, rsi: 50, rsiPrevious: 50,
    sma20: 100, sma50: 100, sma200: 100, vsSma50Pct: 0, vsSma200Pct: 0, cross: null,
    relVolume: 1, atrPct: 2, gapPct: 0, high52w: 120, low52w: 80, fromHigh52wPct: -16.7, fromLow52wPct: 25,
    previousHigh52w: 120, ...overrides,
})

const rule = (id: string) => SETUP_RULES.find(r => r.id === id)!

describe('buildSignals', () => {
    it('needs at least 20 bars', () => {
        expect(buildSignals(barsFrom(Array(19).fill(100)))).toBeNull()
        expect(buildSignals(barsFrom(Array(20).fill(100)))).not.toBeNull()
    })

    it('sorts bars by date and measures the last close', () => {
        const bars = barsFrom(Array.from({ length: 30 }, (_, i) => 100 + i)).reverse()
        const signals = buildSignals(bars)!
        expect(signals.asOf).toBe(day(29))
        expect(signals.close).toBe(129)
        expect(signals.dayChangePct).toBeCloseTo((129 / 128 - 1) * 100)
    })

    it('leaves SMA200 empty without 200 bars', () => {
        const signals = buildSignals(barsFrom(Array(60).fill(100)))!
        expect(signals.sma50).toBe(100)
        expect(signals.sma200).toBeNull()
        expect(signals.vsSma200Pct).toBeNull()
        expect(signals.cross).toBeNull()
    })

    it('measures the 52-week range over the last 252 bars only', () => {
        const closes = [500, ...Array(260).fill(100)]
        const signals = buildSignals(barsFrom(closes))!
        expect(signals.high52w).toBe(101)
        expect(signals.low52w).toBe(99)
        expect(signals.fromHigh52wPct).toBeCloseTo((100 / 101 - 1) * 100)
    })

    it('spots a golden cross in the last few bars', () => {
        const closes = [...Array(250).fill(100), 110, 120, 130, 140]
        expect(buildSignals(barsFrom(closes))!.cross).toBe('golden')
    })

    it('spots a death cross in the last few bars', () => {
        const closes = [...Array(250).fill(100), 90, 80, 70, 60]
        expect(buildSignals(barsFrom(closes))!.cross).toBe('death')
    })

    it('flags a 52-week breakout on high volume', () => {
        const closes = [...Array(60).fill(100), 105]
        const volumes = [...Array(60).fill(1000), 3000]
        const signals = buildSignals(barsFrom(closes, volumes))!
        expect(signals.setups.map(s => s.id)).toContain('breakout52w')
    })

    it('does not flag a breakout on ordinary volume', () => {
        const signals = buildSignals(barsFrom([...Array(60).fill(100), 105]))!
        expect(signals.setups.map(s => s.id)).not.toContain('breakout52w')
    })

    it('flags an oversold bounce after a long fall', () => {
        const closes = [...Array.from({ length: 40 }, (_, i) => 200 - i * 2), 125]
        const signals = buildSignals(barsFrom(closes))!
        expect(signals.setups.map(s => s.id)).toContain('oversoldBounce')
        expect(signals.setups.every(s => s.reason.length > 0)).toBe(true)
    })

    it('flags an overbought fade after a long rise', () => {
        const closes = [...Array.from({ length: 40 }, (_, i) => 100 + i * 2), 175]
        const signals = buildSignals(barsFrom(closes))!
        expect(signals.setups.map(s => s.id)).toContain('overboughtFade')
        expect(signals.setups.find(s => s.id === 'overboughtFade')!.side).toBe('short')
    })
})

describe('setup rules', () => {
    it('trend pullback: above SMA50, RSI 40-55 rising, volume up', () => {
        const matching = input({ close: 105, sma50: 100, rsi: 48, rsiPrevious: 44, relVolume: 1.3 })
        expect(rule('trendPullback').matches(matching)).toMatch(/Above SMA50/)
        expect(rule('trendPullback').matches({ ...matching, close: 95 })).toBeNull()
        expect(rule('trendPullback').matches({ ...matching, rsi: 60 })).toBeNull()
        expect(rule('trendPullback').matches({ ...matching, rsiPrevious: 50 })).toBeNull()
        expect(rule('trendPullback').matches({ ...matching, relVolume: 1 })).toBeNull()
    })

    it('downtrend rally: below SMA50, RSI 45-60 falling, volume up', () => {
        const matching = input({ close: 95, sma50: 100, rsi: 52, rsiPrevious: 56, relVolume: 1.4 })
        expect(rule('downtrendRally').matches(matching)).toMatch(/Below SMA50/)
        expect(rule('downtrendRally').matches({ ...matching, close: 105 })).toBeNull()
        expect(rule('downtrendRally').matches({ ...matching, rsiPrevious: 50 })).toBeNull()
    })

    it('overbought fade needs the price near the 52-week high', () => {
        const matching = input({ rsi: 68, rsiPrevious: 74, fromHigh52wPct: -2 })
        expect(rule('overboughtFade').matches(matching)).not.toBeNull()
        expect(rule('overboughtFade').matches({ ...matching, fromHigh52wPct: -10 })).toBeNull()
    })

    it('rules skip missing values instead of matching', () => {
        const empty = input({ rsi: null, rsiPrevious: null, sma50: null, relVolume: null, previousHigh52w: null })
        expect(SETUP_RULES.map(r => r.matches(empty))).toEqual(SETUP_RULES.map(() => null))
    })
})
