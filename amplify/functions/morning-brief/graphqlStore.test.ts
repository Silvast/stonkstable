import { describe, it, expect, vi } from 'vitest'
import type { MorningBrief } from '../../../src/utils/morningBrief'
import { RunGraphql, graphqlStore } from './graphqlStore'

const brief: MorningBrief = {
    date: '2026-12-21', summary: ['one', 'two'], items: [], source: 'rules', generatedAt: '2026-12-21T04:30:00Z', ai: [],
}

describe('graphqlStore', () => {
    it('selects owner on favourites, follows pages and drops broken rows', async () => {
        const run = vi.fn<RunGraphql>()
            .mockResolvedValueOnce({ listFavourites: { items: [{ owner: 'sub-a::ansku', code: 'NOKIA', exchange: 'HE', name: 'Nokia' }, null], nextToken: 't1' } })
            .mockResolvedValueOnce({ listFavourites: { items: [{ owner: null, code: 'X', exchange: 'US' }, { owner: 'sub-a::ansku', code: 'AAPL', exchange: 'US', name: null }], nextToken: null } })

        const favourites = await graphqlStore(run).listFavourites()

        expect(favourites).toEqual([
            { owner: 'sub-a::ansku', code: 'NOKIA', exchange: 'HE', name: 'Nokia' },
            { owner: 'sub-a::ansku', code: 'AAPL', exchange: 'US', name: '' },
        ])
        expect(run.mock.calls[0][0]).toMatch(/items \{ owner code exchange name \}/)
        expect(run.mock.calls[1][1]).toEqual({ limit: 1000, nextToken: 't1' })
    })

    it('reads settings with their owner', async () => {
        const run = vi.fn<RunGraphql>().mockResolvedValueOnce({
            listUserSettings: { items: [{ owner: 'sub-a::ansku', eodhdApiKey: 'key', morningBriefEnabled: null }], nextToken: null },
        })

        expect(await graphqlStore(run).listSettings()).toEqual([{ owner: 'sub-a::ansku', eodhdApiKey: 'key', morningBriefEnabled: null }])
        expect(run.mock.calls[0][0]).toMatch(/owner eodhdApiKey morningBriefEnabled/)
    })

    it('creates a new brief with the owner set', async () => {
        const run = vi.fn<RunGraphql>()
            .mockResolvedValueOnce({ getMorningBrief: null })
            .mockResolvedValueOnce({ createMorningBrief: { id: 'x' } })

        await graphqlStore(run).saveBrief('sub-a::ansku', brief, 123)

        expect(run.mock.calls[0][1]).toEqual({ id: 'sub-a::ansku#2026-12-21' })
        expect(run.mock.calls[1][0]).toMatch(/createMorningBrief/)
        expect(run.mock.calls[1][1]).toEqual({
            input: {
                id: 'sub-a::ansku#2026-12-21', owner: 'sub-a::ansku', date: '2026-12-21', summary: 'one\ntwo',
                itemsJson: '[]', aiJson: null, source: 'rules', generatedAt: '2026-12-21T04:30:00Z', expiresAt: 123,
            },
        })
    })

    it('replaces the day\'s brief on a rerun', async () => {
        const run = vi.fn<RunGraphql>()
            .mockResolvedValueOnce({ getMorningBrief: { id: 'sub-a::ansku#2026-12-21' } })
            .mockResolvedValueOnce({ updateMorningBrief: { id: 'x' } })

        await graphqlStore(run).saveBrief('sub-a::ansku', brief, 123)

        expect(run.mock.calls[1][0]).toMatch(/updateMorningBrief/)
    })
})
