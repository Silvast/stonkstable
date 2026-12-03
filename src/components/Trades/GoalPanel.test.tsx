import { describe, it, expect, beforeEach, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { render, screen } from '../../test/utils/testHelpers'
import GoalPanel from './GoalPanel'
import { saveTradeGoal, saveTrades } from '../../utils/tradesStorage'
import type { Trade } from '../../utils/trades'

const trade = (overrides: Partial<Trade> = {}): Trade => ({
    id: 't1',
    instrument: 'MINI L NOKIA NORDNET FI24',
    quantity: 200,
    currency: 'EUR',
    open: { price: 1.62, commission: 0, date: '2026-10-09' },
    createdAt: '2026-10-09T08:00:00.000Z',
    ...overrides,
})

const renderPanel = () => {
    const onEditGoal = vi.fn()
    render(<GoalPanel onEditGoal={onEditGoal} />)
    return onEditGoal
}

/** The KPI tile that carries this caption. */
const tile = (label: string) => screen.getByText(label).parentElement as HTMLElement

describe('GoalPanel', () => {
    beforeEach(() => {
        localStorage.clear()
    })

    it('asks for an amount when there is no goal, and saves it', async () => {
        render(<GoalPanel onEditGoal={vi.fn()} />)

        expect(screen.getByText('Set a goal')).toBeInTheDocument()

        const field = screen.getByLabelText('Goal amount')
        await userEvent.type(field, '1000')
        await userEvent.click(screen.getByRole('button', { name: 'Save goal' }))

        expect(screen.getByText('Make 1,000.00 €')).toBeInTheDocument()
    })

    it('shows the realised profit against the goal', () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR', since: '2026-10-01' })
        saveTrades([trade({ close: { price: 1.92, commission: 0, date: '2026-10-16' } })])
        renderPanel()

        expect(screen.getByText('Make 1,000.00 €')).toBeInTheDocument()
        expect(screen.getByText('since 1 Oct 2026')).toBeInTheDocument()
        expect(screen.getByText('of 1,000.00 € · +6.0% · +42.00 € after tax')).toBeInTheDocument()
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '6')
        expect(screen.getByText('1 of 1')).toBeInTheDocument()
    })

    it('shows the realised profit after 30 % tax on each winning trade', () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR' })
        saveTrades([
            trade({ close: { price: 1.92, commission: 0, date: '2026-10-16' } }), // +60
            trade({ id: 'loss', close: { price: 1.52, commission: 0, date: '2026-10-17' } }), // −20
        ])
        renderPanel()

        // 60 × 0.7 − 20
        expect(tile('Realised')).toHaveTextContent('after tax +22.00 €')
        expect(screen.getByText(/· \+22\.00 € after tax/)).toBeInTheDocument()
    })

    it('shows the average per trade after tax for a percent goal', () => {
        saveTradeGoal({ amount: 5, currency: 'EUR', type: 'percent' })
        saveTrades([trade({ close: { price: 1.701, commission: 0, date: '2026-10-16' } })]) // +5 %
        renderPanel()

        expect(tile('Realised')).toHaveTextContent('+16.20 €after tax +11.34 €')
        expect(screen.getByText(/average per trade · \+3\.5% after tax · goal \+5\.0%/)).toBeInTheDocument()
    })

    it('adds no tax line to a loss', () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR' })
        saveTrades([trade({ close: { price: 1.52, commission: 0, date: '2026-10-17' } })])
        renderPanel()

        expect(screen.queryByText(/after tax/)).not.toBeInTheDocument()
    })

    it('projects the open positions with a price now', () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR' })
        saveTrades([trade({ priceNow: 1.8 })])
        renderPanel()

        expect(screen.getByText('Open positions would take this to +36.00 €, before selling commission.')).toBeInTheDocument()
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
    })

    it('shows a dash for the open P&L while no price now is set', () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR' })
        saveTrades([trade()])
        renderPanel()

        expect(screen.getByText('Open P&L')).toBeInTheDocument()
        expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    })

    it('leaves trades in other currencies out of the totals', () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR' })
        saveTrades([
            trade({ close: { price: 1.92, commission: 0, date: '2026-10-16' } }),
            trade({ id: 'usd', currency: 'USD', close: { price: 1.92, commission: 0, date: '2026-10-16' } }),
        ])
        renderPanel()

        expect(screen.getByText('USD trades are left out of these totals.')).toBeInTheDocument()
        expect(tile('Realised')).toHaveTextContent('+60.00 €')
    })

    it('opens the goal dialog', async () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR' })
        const onEditGoal = renderPanel()

        await userEvent.click(screen.getByRole('button', { name: 'Edit goal' }))

        expect(onEditGoal).toHaveBeenCalled()
    })

    it('ignores trades closed before the goal started', () => {
        saveTradeGoal({ amount: 1000, currency: 'EUR', since: '2026-10-20' })
        saveTrades([trade({ close: { price: 1.92, commission: 0, date: '2026-10-16' } })])
        renderPanel()

        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
        expect(tile('Win rate')).toHaveTextContent('—')
        expect(tile('Average per trade')).toHaveTextContent('—')
    })
})
describe('GoalPanel with a percent goal', () => {
    beforeEach(() => {
        localStorage.clear()
    })

    it('saves a percent-per-trade goal from the empty state', async () => {
        render(<GoalPanel onEditGoal={vi.fn()} />)

        await userEvent.click(screen.getByRole('button', { name: '%' }))
        await userEvent.type(screen.getByLabelText('Percent per trade'), '5')
        await userEvent.click(screen.getByRole('button', { name: 'Save goal' }))

        expect(screen.getByText('Make +5.0% per trade')).toBeInTheDocument()
    })

    it('shows the average return per trade against the goal', () => {
        saveTradeGoal({ amount: 5, currency: 'EUR', type: 'percent' })
        saveTrades([
            trade({ close: { price: 1.782, commission: 0, date: '2026-10-12' } }), // +10 %
            trade({ id: 't2', close: { price: 1.62, commission: 0, date: '2026-10-13' } }), // 0 %
        ])
        renderPanel()

        expect(screen.getByText('+5.0%')).toBeInTheDocument()
        expect(screen.getByText('average per trade · +3.5% after tax · goal +5.0%')).toBeInTheDocument()
        expect(tile('Reached goal')).toHaveTextContent('1 of 2')
    })
})
