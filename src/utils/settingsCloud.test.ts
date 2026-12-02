import { describe, it, expect, beforeEach, vi } from 'vitest'
import { makeDataClient, okResult, errorResult } from '../test/mocks/amplify'

const generateClient = vi.hoisted(() => vi.fn())
vi.mock('aws-amplify/data', () => ({ generateClient }))

import { loadCloudApiKey, saveCloudApiKey, loadCloudTradeGoal, saveCloudTradeGoal } from './settingsCloud'

describe('settingsCloud', () => {
    let settings: ReturnType<typeof makeDataClient>['models']['UserSettings']

    beforeEach(() => {
        const client = makeDataClient()
        settings = client.models.UserSettings
        generateClient.mockReturnValue(client)
    })

    describe('loadCloudApiKey', () => {
        it('returns the saved key', async () => {
            settings.list.mockReturnValueOnce(okResult([{ id: 's1', eodhdApiKey: 'saved-key' }]))

            expect(await loadCloudApiKey()).toBe('saved-key')
        })

        it('returns null when nothing is saved', async () => {
            settings.list.mockReturnValueOnce(okResult([]))

            expect(await loadCloudApiKey()).toBeNull()
        })

        it('returns null when the saved key is empty', async () => {
            settings.list.mockReturnValueOnce(okResult([{ id: 's1', eodhdApiKey: null }]))

            expect(await loadCloudApiKey()).toBeNull()
        })

        it('throws when the response has errors', async () => {
            settings.list.mockReturnValueOnce(errorResult())

            await expect(loadCloudApiKey()).rejects.toThrow('Not Authorized')
        })
    })

    describe('saveCloudApiKey', () => {
        it('updates the existing settings row', async () => {
            settings.list.mockReturnValueOnce(okResult([{ id: 's1', eodhdApiKey: 'old' }]))
            settings.update.mockReturnValueOnce(okResult({ id: 's1', eodhdApiKey: 'new' }))

            await saveCloudApiKey('new')

            expect(settings.update).toHaveBeenCalledWith({ id: 's1', eodhdApiKey: 'new' })
            expect(settings.create).not.toHaveBeenCalled()
        })

        it('creates the settings row when there is none', async () => {
            settings.list.mockReturnValueOnce(okResult([]))
            settings.create.mockReturnValueOnce(okResult({ id: 's1', eodhdApiKey: 'new' }))

            await saveCloudApiKey('new')

            expect(settings.create).toHaveBeenCalledWith({ eodhdApiKey: 'new' })
        })

        it('throws when saving fails', async () => {
            settings.list.mockReturnValueOnce(okResult([{ id: 's1', eodhdApiKey: 'old' }]))
            settings.update.mockReturnValueOnce(errorResult())

            await expect(saveCloudApiKey('new')).rejects.toThrow('Not Authorized')
        })
    })

    describe('trade goal', () => {
        it('reads a percent goal back from the settings row', async () => {
            settings.list.mockReturnValueOnce(okResult([{ id: 's1', tradeGoalAmount: 5, tradeGoalType: 'percent', tradeGoalSince: null, tradeGoalLabel: null }]))

            expect(await loadCloudTradeGoal()).toEqual({ amount: 5, currency: 'EUR', type: 'percent' })
        })

        it('returns null when no goal is saved', async () => {
            settings.list.mockReturnValueOnce(okResult([{ id: 's1', eodhdApiKey: 'k', tradeGoalAmount: null }]))

            expect(await loadCloudTradeGoal()).toBeNull()
        })

        it('updates the existing row and clears the goal fields on removal', async () => {
            settings.list.mockReturnValueOnce(okResult([{ id: 's1', eodhdApiKey: 'k' }]))
            settings.update.mockReturnValueOnce(okResult({}))

            await saveCloudTradeGoal(null)

            expect(settings.update).toHaveBeenCalledWith({ id: 's1', tradeGoalAmount: null, tradeGoalType: null, tradeGoalSince: null, tradeGoalLabel: null })
        })

        it('creates a row only when there is a goal to save', async () => {
            settings.list.mockReturnValue(okResult([]))
            settings.create.mockReturnValueOnce(okResult({}))

            await saveCloudTradeGoal(null)
            expect(settings.create).not.toHaveBeenCalled()

            await saveCloudTradeGoal({ amount: 1000, currency: 'EUR' })
            expect(settings.create).toHaveBeenCalledWith(expect.objectContaining({ tradeGoalAmount: 1000, tradeGoalType: null }))
        })
    })
})
