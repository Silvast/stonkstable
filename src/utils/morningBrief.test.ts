import { describe, it, expect } from 'vitest'
import { BriefItem, helsinkiDate, parseStoredBrief, sortBriefItems, summarizeBrief } from './morningBrief'
import { StockSignals } from './signals'

const signals = (overrides: Partial<StockSignals> = {}): StockSignals => ({
    asOf: '2026-12-09', close: 100, dayChangePct: 1, rsi: 50, rsiPrevious: 50,
    sma20: 100, sma50: 100, sma200: 100, vsSma50Pct: 0, vsSma200Pct: 0, cross: null,
    relVolume: 1, atrPct: 2, gapPct: 0, high52w: 120, low52w: 80, fromHigh52wPct: -16.7, fromLow52wPct: 25,
    setups: [], ...overrides,
})

const item = (code: string, s: StockSignals | null, error?: string): BriefItem =>
    ({ code, exchange: 'HE', name: code, signals: s, ...(error ? { error } : {}) })

describe('summarizeBrief', () => {
    it('counts the day and says when there are no setups', () => {
        const lines = summarizeBrief([item('A', signals({ dayChangePct: 2 })), item('B', signals({ dayChangePct: -1 }))])
        expect(lines[0]).toBe('2 favourites checked: 1 up, 1 down on the last close.')
        expect(lines).toContain('No setups today.')
    })

    it('lists setups, extremes, crosses and failures', () => {
        const lines = summarizeBrief([
            item('NOKIA', signals({ setups: [{ id: 'trendPullback', side: 'long', label: 'Trend pullback', reason: 'x' }], fromHigh52wPct: -2 })),
            item('KNEBV', signals({ rsi: 75, setups: [{ id: 'overboughtFade', side: 'short', label: 'Overbought fade', reason: 'y' }] })),
            item('FORTUM', signals({ rsi: 25, relVolume: 2.5, cross: 'death' })),
            item('UPM', null, 'EODHD answered 404'),
        ])
        expect(lines).toContain('Long setups: NOKIA (Trend pullback).')
        expect(lines).toContain('Short setups: KNEBV (Overbought fade).')
        expect(lines).toContain('Overbought (RSI above 70): KNEBV.')
        expect(lines).toContain('Oversold (RSI below 30): FORTUM.')
        expect(lines).toContain('Within 5 % of the 52-week high: NOKIA.')
        expect(lines).toContain('Unusual volume (2× average or more): FORTUM.')
        expect(lines).toContain('Death cross (SMA50 below SMA200): FORTUM.')
        expect(lines).toContain('Could not load data for UPM.')
        expect(lines).not.toContain('No setups today.')
    })

    it('handles a brief where nothing loaded', () => {
        expect(summarizeBrief([item('UPM', null)])).toEqual(['Could not load data for UPM.'])
        expect(summarizeBrief([])).toEqual(['No favourites to check.'])
    })
})

describe('sortBriefItems', () => {
    it('puts setups first, then the biggest moves, failures last', () => {
        const sorted = sortBriefItems([
            item('FAIL', null),
            item('SMALL', signals({ dayChangePct: 0.5 })),
            item('BIG', signals({ dayChangePct: -4 })),
            item('SETUP', signals({ setups: [{ id: 'oversoldBounce', side: 'long', label: 'Oversold bounce', reason: '' }] })),
        ])
        expect(sorted.map(i => i.code)).toEqual(['SETUP', 'BIG', 'SMALL', 'FAIL'])
    })
})

describe('helsinkiDate', () => {
    it('uses Helsinki time, not UTC', () => {
        expect(helsinkiDate(new Date('2026-12-09T22:30:00Z'))).toBe('2026-12-10')
        expect(helsinkiDate(new Date('2026-07-01T04:30:00Z'))).toBe('2026-07-01')
    })
})

describe('parseStoredBrief', () => {
    it('reads a stored row', () => {
        const brief = parseStoredBrief({
            date: '2026-12-10', summary: 'one\ntwo', itemsJson: JSON.stringify([item('A', signals())]),
            source: 'rules', generatedAt: '2026-12-10T04:30:00Z',
        })
        expect(brief?.summary).toEqual(['one', 'two'])
        expect(brief?.items[0].code).toBe('A')
    })

    it('reads the model summary and ignores a broken one', () => {
        const row = { date: '2026-12-10', itemsJson: '[]' }
        const ai = { overview: 'Rauhallista.', stocks: [{ code: 'A', note: 'x' }], model: 'anthropic.claude-haiku-5-5' }
        const other = { overview: 'Hiljaista.', stocks: [], model: 'google/gemma-4-31B-it' }
        expect(parseStoredBrief({ ...row, aiJson: JSON.stringify([other, ai]) })?.ai).toEqual([other, ai])
        // briefs written before the comparison hold a single summary
        expect(parseStoredBrief({ ...row, aiJson: JSON.stringify(ai) })?.ai).toEqual([ai])
        expect(parseStoredBrief({ ...row, aiJson: '{oops' })?.ai).toEqual([])
        expect(parseStoredBrief(row)?.ai).toEqual([])
    })

    it('returns null for broken rows', () => {
        expect(parseStoredBrief({ date: '2026-12-10', itemsJson: '{oops' })).toBeNull()
        expect(parseStoredBrief({ date: '2026-12-10', itemsJson: '{}' })).toBeNull()
        expect(parseStoredBrief({ itemsJson: '[]' })).toBeNull()
    })
})
