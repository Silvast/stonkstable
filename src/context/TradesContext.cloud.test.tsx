import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import type { AuthStatus } from './AuthContext'

const authState = vi.hoisted(() => ({
    initial: 'signedIn' as AuthStatus,
    setStatus: (_status: AuthStatus) => {},
}))
vi.mock('./AuthContext', async () => {
    const { createContext, createElement, useContext, useState } = await import('react')
    const StatusContext = createContext<AuthStatus>('signedOut')
    return {
        AuthProvider: ({ children }: { children: React.ReactNode }) => {
            const [status, setStatus] = useState<AuthStatus>(authState.initial)
            authState.setStatus = setStatus
            return createElement(StatusContext.Provider, { value: status }, children)
        },
        useAuth: () => ({ status: useContext(StatusContext) }),
    }
})

const cloud = vi.hoisted(() => ({
    listCloudTrades: vi.fn(),
    createCloudTrade: vi.fn(),
    updateCloudTrade: vi.fn(),
    deleteCloudTrades: vi.fn(),
}))
vi.mock('../utils/tradesCloud', () => cloud)

const settings = vi.hoisted(() => ({
    loadCloudTradeGoal: vi.fn(),
    saveCloudTradeGoal: vi.fn(),
}))
vi.mock('../utils/settingsCloud', () => settings)

import { AuthProvider } from './AuthContext'
import { TradesProvider, useTrades } from './TradesContext'
import { loadTrades, loadTradeGoal, saveTrades, saveTradeGoal } from '../utils/tradesStorage'
import type { Trade, TradeGoal } from '../utils/trades'

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider><TradesProvider>{children}</TradesProvider></AuthProvider>
)

const nokia: Trade = {
    id: 't1',
    instrument: 'MINI L NOKIA NORDNET FI24',
    quantity: 200,
    currency: 'EUR',
    open: { price: 1.62, commission: 0, date: '2026-10-09' },
    createdAt: '2026-10-09T08:00:00.000Z',
}
const sampo: Trade = { ...nokia, id: 't2', instrument: 'SAMPO', quantity: 10, open: { price: 40, commission: 1, date: '2026-10-12' } }
const goal: TradeGoal = { amount: 1000, currency: 'EUR' }

const inCloud = (trade: Trade, rowId: string) => ({ rowId, trade })

const renderSynced = async () => {
    const hook = renderHook(() => useTrades(), { wrapper })
    await waitFor(() => expect(hook.result.current.syncing).toBe(false))
    return hook
}

describe('TradesContext signed in', () => {
    beforeEach(() => {
        localStorage.clear()
        vi.clearAllMocks()
        authState.initial = 'signedIn'
        cloud.listCloudTrades.mockResolvedValue([])
        cloud.createCloudTrade.mockImplementation(async (trade: Trade) => inCloud(trade, `row-${trade.id}`))
        cloud.updateCloudTrade.mockResolvedValue(undefined)
        cloud.deleteCloudTrades.mockResolvedValue(undefined)
        settings.loadCloudTradeGoal.mockResolvedValue(null)
        settings.saveCloudTradeGoal.mockResolvedValue(undefined)
    })

    it('shows the account\'s trades and reports them as synced', async () => {
        cloud.listCloudTrades.mockResolvedValue([inCloud(nokia, 'r1')])
        settings.loadCloudTradeGoal.mockResolvedValue(goal)

        const { result } = await renderSynced()

        expect(result.current.trades).toEqual([nokia])
        expect(result.current.goal).toEqual(goal)
        expect(result.current.synced).toBe(true)
        expect(result.current.syncError).toBeNull()
    })

    it('uploads trades and the goal saved only in this browser, then clears the local copy', async () => {
        saveTrades([nokia, sampo])
        saveTradeGoal(goal)
        cloud.listCloudTrades.mockResolvedValue([inCloud(nokia, 'r1')])

        const { result } = await renderSynced()

        expect(cloud.createCloudTrade).toHaveBeenCalledTimes(1)
        expect(cloud.createCloudTrade).toHaveBeenCalledWith(sampo)
        expect(settings.saveCloudTradeGoal).toHaveBeenCalledWith(goal)
        expect(result.current.trades.map(trade => trade.id)).toEqual(['t1', 't2'])
        expect(result.current.goal).toEqual(goal)
        expect(loadTrades()).toEqual([])
        expect(loadTradeGoal()).toBeNull()
    })

    it('keeps the local copy and says so when an upload fails', async () => {
        saveTrades([nokia])
        cloud.createCloudTrade.mockRejectedValue(new Error('boom'))

        const { result } = await renderSynced()

        expect(result.current.syncError).toMatch(/Couldn't save/)
        expect(loadTrades()).toEqual([nokia])
    })

    it('stays on this browser\'s list when the account cannot be read', async () => {
        saveTrades([nokia])
        cloud.listCloudTrades.mockRejectedValue(new Error('offline'))

        const { result } = await renderSynced()

        expect(result.current.synced).toBe(false)
        expect(result.current.trades).toEqual([nokia])
        expect(result.current.syncError).toMatch(/Couldn't load/)

        act(() => { result.current.addTrade({ ...sampo }) })
        expect(loadTrades()).toHaveLength(2)
        expect(cloud.createCloudTrade).not.toHaveBeenCalled()
    })

    it('saves new, changed and deleted trades to the account', async () => {
        cloud.listCloudTrades.mockResolvedValue([inCloud(nokia, 'r1')])
        const { result } = await renderSynced()

        let added: Trade | undefined
        act(() => { added = result.current.addTrade({ ...sampo }) })
        await waitFor(() => expect(cloud.createCloudTrade).toHaveBeenCalledWith(added))

        act(() => result.current.closeTrade('t1', { price: 1.92, commission: 0, date: '2026-10-20' }))
        await waitFor(() => expect(cloud.updateCloudTrade).toHaveBeenCalledWith('r1', expect.objectContaining({
            id: 't1', close: { price: 1.92, commission: 0, date: '2026-10-20' },
        })))

        act(() => result.current.removeTrade(added!.id))
        await waitFor(() => expect(cloud.deleteCloudTrades).toHaveBeenCalledWith([`row-${added!.id}`]))

        expect(loadTrades()).toEqual([])
    })

    it('saves the goal to the account and rolls back if that fails', async () => {
        const { result } = await renderSynced()

        act(() => result.current.setGoal(goal))
        await waitFor(() => expect(settings.saveCloudTradeGoal).toHaveBeenCalledWith(goal))
        expect(result.current.goal).toEqual(goal)

        settings.saveCloudTradeGoal.mockRejectedValueOnce(new Error('boom'))
        act(() => result.current.setGoal({ amount: 5000, currency: 'EUR' }))
        await waitFor(() => expect(result.current.goal).toEqual(goal))
        expect(result.current.syncError).toMatch(/Couldn't save/)
        expect(loadTradeGoal()).toBeNull()
    })

    it('reloads the account list after a failed save', async () => {
        cloud.listCloudTrades.mockResolvedValue([inCloud(nokia, 'r1')])
        const { result } = await renderSynced()
        cloud.deleteCloudTrades.mockRejectedValueOnce(new Error('boom'))

        act(() => result.current.removeTrade('t1'))

        await waitFor(() => expect(result.current.syncError).toMatch(/Couldn't save/))
        await waitFor(() => expect(result.current.trades).toEqual([nokia]))
    })

    it('switches back to this browser\'s list on sign-out', async () => {
        cloud.listCloudTrades.mockResolvedValue([inCloud(nokia, 'r1')])
        const { result } = await renderSynced()

        saveTrades([sampo])
        act(() => authState.setStatus('signedOut'))

        await waitFor(() => expect(result.current.trades).toEqual([sampo]))
        expect(result.current.synced).toBe(false)
    })
})
