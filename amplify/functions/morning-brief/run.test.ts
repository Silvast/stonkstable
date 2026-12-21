import { describe, it, expect, vi } from 'vitest'
import type { Bar } from '../../../src/utils/indicators'
import type { MorningBrief } from '../../../src/utils/morningBrief'
import { BriefStore, FetchBars, OwnedFavourite, OwnedSettings, runMorningBrief } from './run'

const bars = (count: number): Bar[] =>
    Array.from({ length: count }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
        open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 1000,
    }))

const makeStore = (favourites: OwnedFavourite[], settings: OwnedSettings[]) => {
    const saved: { owner: string; brief: MorningBrief; expiresAt: number }[] = []
    const store: BriefStore = {
        listFavourites: async () => favourites,
        listSettings: async () => settings,
        saveBrief: async (owner, brief, expiresAt) => { saved.push({ owner, brief, expiresAt }) },
    }
    return { store, saved }
}

const fav = (owner: string, code: string, exchange = 'HE'): OwnedFavourite => ({ owner, code, exchange, name: `${code} Oyj` })
const NOW = new Date('2026-12-10T04:30:00Z')

describe('runMorningBrief', () => {
    it('writes one brief per user with their own key', async () => {
        const { store, saved } = makeStore(
            [fav('ansku', 'NOKIA'), fav('ansku', 'AAPL', 'US'), fav('other', 'UPM')],
            [
                { owner: 'ansku', eodhdApiKey: 'key-a', morningBriefEnabled: null },
                { owner: 'other', eodhdApiKey: 'key-b', morningBriefEnabled: true },
            ],
        )
        const fetchBars = vi.fn<FetchBars>(async () => bars(60))

        const result = await runMorningBrief(store, fetchBars, NOW)

        expect(result.briefs).toBe(2)
        expect(fetchBars).toHaveBeenCalledWith('NOKIA', 'HE', 'key-a', '2025-11-05', '2026-12-10')
        expect(fetchBars).toHaveBeenCalledWith('UPM', 'HE', 'key-b', '2025-11-05', '2026-12-10')
        const ansku = saved.find(s => s.owner === 'ansku')!
        expect(ansku.brief.date).toBe('2026-12-10')
        expect(ansku.brief.source).toBe('rules')
        expect(ansku.brief.items.map(i => i.code)).toEqual(['NOKIA', 'AAPL'])
        expect(ansku.brief.items.every(i => i.signals !== null)).toBe(true)
        expect(ansku.brief.summary[0]).toMatch(/^2 favourites checked/)
        expect(ansku.expiresAt).toBe(Math.floor(NOW.getTime() / 1000) + 30 * 86_400)
    })

    it('skips users who turned it off or have no key', async () => {
        const { store, saved } = makeStore(
            [fav('off', 'NOKIA'), fav('nokey', 'UPM'), fav('nosettings', 'KNEBV')],
            [
                { owner: 'off', eodhdApiKey: 'k', morningBriefEnabled: false },
                { owner: 'nokey', eodhdApiKey: '  ', morningBriefEnabled: true },
            ],
        )
        const fetchBars = vi.fn<FetchBars>(async () => bars(60))

        const result = await runMorningBrief(store, fetchBars, NOW)

        expect(result.briefs).toBe(0)
        expect(result.skipped.map(s => s.reason).sort()).toEqual(['no API key', 'no API key', 'turned off'])
        expect(fetchBars).not.toHaveBeenCalled()
        expect(saved).toHaveLength(0)
    })

    it('keeps going when one stock fails or has too little history', async () => {
        const { store, saved } = makeStore(
            [fav('ansku', 'NOKIA'), fav('ansku', 'BROKEN'), fav('ansku', 'NEW'), fav('ansku', 'NOKIA')],
            [{ owner: 'ansku', eodhdApiKey: 'k', morningBriefEnabled: true }],
        )
        const fetchBars = vi.fn<FetchBars>(async (code) => {
            if (code === 'BROKEN') throw new Error('EODHD answered 404')
            return code === 'NEW' ? bars(5) : bars(60)
        })

        await runMorningBrief(store, fetchBars, NOW)

        const items = saved[0].brief.items
        expect(items.map(i => i.code)).toEqual(['NOKIA', 'BROKEN', 'NEW'])
        expect(items[1]).toMatchObject({ signals: null, error: 'EODHD answered 404' })
        expect(items[2]).toMatchObject({ signals: null, error: 'Not enough price history' })
        expect(fetchBars).toHaveBeenCalledTimes(3)
    })

    it('adds the model summary when one is given', async () => {
        const { store, saved } = makeStore([fav('ansku', 'NOKIA')], [{ owner: 'ansku', eodhdApiKey: 'k', morningBriefEnabled: true }])
        const explain = vi.fn(async () => ({ overview: 'Rauhallista.', stocks: [], model: 'anthropic.claude-haiku-5-5' }))

        const result = await runMorningBrief(store, async () => bars(60), NOW, [explain])

        expect(result.aiFailures).toBe(0)
        expect(saved[0].brief.ai.map(ai => ai.overview)).toEqual(['Rauhallista.'])
        expect(saved[0].brief.source).toBe('anthropic.claude-haiku-5-5')
        expect(saved[0].brief.summary.length).toBeGreaterThan(0)
    })

    it('keeps every model\'s summary in order, and the ones that worked when another fails', async () => {
        const { store, saved } = makeStore([fav('ansku', 'NOKIA')], [{ owner: 'ansku', eodhdApiKey: 'k', morningBriefEnabled: true }])
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const gemma = vi.fn(async () => ({ overview: 'G', stocks: [], model: 'google/gemma-4-31B-it' }))
        const claude = vi.fn(async () => ({ overview: 'C', stocks: [], model: 'claude-haiku-5-5' }))
        const broken = vi.fn(async () => { throw new Error('down') })

        const result = await runMorningBrief(store, async () => bars(60), NOW, [gemma, broken, claude])

        expect(result.aiFailures).toBe(1)
        expect(saved[0].brief.ai.map(ai => ai.overview)).toEqual(['G', 'C'])
        expect(saved[0].brief.source).toBe('google/gemma-4-31B-it,claude-haiku-5-5')
        error.mockRestore()
    })

    it('saves the rule-based brief when the model call fails', async () => {
        const { store, saved } = makeStore([fav('ansku', 'NOKIA')], [{ owner: 'ansku', eodhdApiKey: 'k', morningBriefEnabled: true }])
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const explain = vi.fn(async () => { throw new Error('AccessDeniedException') })

        const result = await runMorningBrief(store, async () => bars(60), NOW, [explain])

        expect(result.aiFailures).toBe(1)
        expect(saved[0].brief.ai).toEqual([])
        expect(saved[0].brief.source).toBe('rules')
        error.mockRestore()
    })

    it('does not call the model when no stock loaded', async () => {
        const { store } = makeStore([fav('ansku', 'NOKIA')], [{ owner: 'ansku', eodhdApiKey: 'k', morningBriefEnabled: true }])
        const explain = vi.fn()

        await runMorningBrief(store, async () => { throw new Error('down') }, NOW, [explain])

        expect(explain).not.toHaveBeenCalled()
    })
})
