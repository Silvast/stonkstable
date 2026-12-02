import { describe, it, expect, beforeEach, vi } from 'vitest'
import { makeDataClient, okResult, errorResult } from '../test/mocks/amplify'

const generateClient = vi.hoisted(() => vi.fn())
vi.mock('aws-amplify/data', () => ({ generateClient }))

import { listCloudTrades, createCloudTrade, updateCloudTrade, deleteCloudTrades, toCloudTrade } from './tradesCloud'
import type { Trade } from './trades'

const closed: Trade = {
    id: 't1',
    instrument: 'MINI L NOKIA NORDNET FI24',
    account: 'Uusi nousu · 20339206',
    quantity: 200,
    currency: 'EUR',
    open: { price: 1.62, commission: 0, date: '2026-10-09' },
    close: { price: 1.92, commission: 1.5, date: '2026-10-20' },
    note: 'took profit',
    createdAt: '2026-10-09T08:00:00.000Z',
}

const row = (id: string, trade: Trade) => ({
    id,
    tradeId: trade.id,
    instrument: trade.instrument,
    instrumentUrl: null,
    account: trade.account ?? null,
    quantity: trade.quantity,
    currency: trade.currency,
    openPrice: trade.open.price,
    openCommission: trade.open.commission,
    openDate: trade.open.date,
    closePrice: trade.close?.price ?? null,
    closeCommission: trade.close?.commission ?? null,
    closeDate: trade.close?.date ?? null,
    priceNow: null,
    note: trade.note ?? null,
    loggedAt: trade.createdAt,
    createdAt: '2026-12-01T00:00:00.000Z',
})

describe('tradesCloud', () => {
    let client: ReturnType<typeof makeDataClient>
    let model: ReturnType<typeof makeDataClient>['models']['Trade']

    beforeEach(() => {
        client = makeDataClient()
        model = client.models.Trade
        generateClient.mockReturnValue(client)
    })

    it('maps a flat row back to the same trade, keeping the app id', () => {
        expect(toCloudTrade(row('r1', closed))).toEqual({ rowId: 'r1', trade: closed })
    })

    it('treats a row without a close price as an open position', () => {
        const { close: _close, ...open } = closed
        expect(toCloudTrade(row('r1', open))?.trade.close).toBeUndefined()
    })

    it('drops rows that are not valid trades', () => {
        expect(toCloudTrade({ ...row('r1', closed), quantity: 0 })).toBeNull()
        expect(toCloudTrade({ ...row('r1', closed), tradeId: '' })).toBeNull()
    })

    it('follows nextToken until every page is read', async () => {
        model.list
            .mockReturnValueOnce(okResult([row('r1', closed)], 'page-2'))
            .mockReturnValueOnce(okResult([row('r2', { ...closed, id: 't2' })]))

        const result = await listCloudTrades()

        expect(result.map(r => r.trade.id)).toEqual(['t1', 't2'])
        expect(model.list).toHaveBeenNthCalledWith(2, { nextToken: 'page-2' })
    })

    it('creates a flat row and returns its row id', async () => {
        model.create.mockReturnValueOnce(okResult(row('r9', closed)))

        expect(await createCloudTrade(closed)).toEqual({ rowId: 'r9', trade: closed })
        expect(model.create).toHaveBeenCalledWith(expect.objectContaining({
            tradeId: 't1', openPrice: 1.62, closePrice: 1.92, closeDate: '2026-10-20',
        }))
    })

    it('clears the close fields when a trade is reopened', async () => {
        model.update.mockReturnValueOnce(okResult({}))
        const { close: _close, ...reopened } = closed

        await updateCloudTrade('r1', reopened)

        expect(model.update).toHaveBeenCalledWith(expect.objectContaining({
            id: 'r1', closePrice: null, closeCommission: null, closeDate: null,
        }))
    })

    it('throws when the account refuses a delete', async () => {
        model.delete.mockReturnValueOnce(errorResult())
        await expect(deleteCloudTrades(['r1'])).rejects.toThrow('Not Authorized')
    })

    it('fails clearly when the backend has no Trade model yet', async () => {
        generateClient.mockReturnValue({ models: { Favourite: client.models.Favourite } })
        await expect(listCloudTrades()).rejects.toThrow('not deployed')
    })
})
