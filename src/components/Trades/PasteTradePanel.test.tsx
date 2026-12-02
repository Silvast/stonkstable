import { describe, it, expect, beforeEach, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '../../test/utils/testHelpers'
import PasteTradePanel from './PasteTradePanel'
import { loadTrades, saveTrades } from '../../utils/tradesStorage'
import type { Trade } from '../../utils/trades'

vi.mock('../../utils/screenshotOcr', () => ({
    readScreenshots: vi.fn(async () => `Toimeksiannon tiedot
Osta - 28.11.2026
Nimi T SHRT NVIDIA NORDNET FI25
Tili (A01) Uusi nousu
Määrä 173
Toimeksiantohinta 2,51 EUR
Toteutunut (kpl) 173
Toteutunut keskihinta 2,50 EUR
Tila Valmis`),
}))

const SELL = `Vahvista toimeksianto
* Instrumentti
MINI L NOKIA NORDNET FI24
* Osta/myy
Myyntitoimeksianto
* Määrä200
* Hinta/kpl1,92 EUR
* Välityspalkkio−0,00 EUR`

const position: Trade = {
    id: 't1',
    instrument: 'MINI L NOKIA NORDNET FI24',
    quantity: 200,
    currency: 'EUR',
    open: { price: 1.62, commission: 2, date: '2026-10-09' },
    createdAt: '2026-10-09T08:00:00.000Z',
}

describe('PasteTradePanel', () => {
    beforeEach(() => {
        localStorage.clear()
        saveTrades([position])
    })

    it('closes only the edited quantity of a matching position', async () => {
        const user = userEvent.setup()
        render(<PasteTradePanel onSaved={vi.fn()} />)

        fireEvent.change(screen.getByLabelText('Paste a Nordnet order confirmation'), { target: { value: SELL } })
        await user.clear(screen.getByLabelText('Quantity'))
        await user.type(screen.getByLabelText('Quantity'), '100')
        await user.click(screen.getByRole('button', { name: 'Close position' }))

        const trades = loadTrades()
        expect(trades.find(trade => trade.close)?.quantity).toBe(100)
        expect(trades.find(trade => !trade.close)?.quantity).toBe(100)
    })

    it('fills the form from an uploaded screenshot and saves it after review', async () => {
        const user = userEvent.setup()
        render(<PasteTradePanel onSaved={vi.fn()} />)

        const file = new File(['png'], 'IMG_1833.png', { type: 'image/png' })
        await user.upload(screen.getByTestId('screenshot-input'), file)

        expect(await screen.findByDisplayValue('T SHRT NVIDIA NORDNET FI25')).toBeInTheDocument()
        expect(screen.getByLabelText('Quantity')).toHaveValue('173')
        expect(screen.getByLabelText('Price per unit')).toHaveValue('2.5')
        expect(screen.getByLabelText('Date')).toHaveValue('2026-11-28')

        await user.type(screen.getByLabelText('Commission'), '3')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        const saved = loadTrades().find(trade => trade.instrument === 'T SHRT NVIDIA NORDNET FI25')
        expect(saved).toMatchObject({ quantity: 173, open: { price: 2.5, commission: 3, date: '2026-11-28' } })
    })
})

describe('PasteTradePanel drafts', () => {
    beforeEach(() => {
        localStorage.clear()
    })

    it('keeps a half-typed trade when the panel is shown again', async () => {
        const user = userEvent.setup()
        const first = render(<PasteTradePanel onSaved={vi.fn()} />)
        await user.type(screen.getByLabelText('Instrument'), 'NOKIA')
        await user.type(screen.getByLabelText('Quantity'), '10')
        first.unmount()

        render(<PasteTradePanel onSaved={vi.fn()} />)

        expect(screen.getByLabelText('Instrument')).toHaveValue('NOKIA')
        expect(screen.getByLabelText('Quantity')).toHaveValue('10')
    })

    it('keeps edits made after a paste when the panel is shown again', async () => {
        const user = userEvent.setup()
        const first = render(<PasteTradePanel onSaved={vi.fn()} />)
        fireEvent.change(screen.getByLabelText('Paste a Nordnet order confirmation'), { target: { value: SELL } })
        await user.clear(screen.getByLabelText('Quantity'))
        await user.type(screen.getByLabelText('Quantity'), '50')
        first.unmount()

        render(<PasteTradePanel onSaved={vi.fn()} />)

        expect(screen.getByLabelText('Quantity')).toHaveValue('50')
    })

    it('does not wipe typed fields when choosing to enter manually', async () => {
        const user = userEvent.setup()
        render(<PasteTradePanel onSaved={vi.fn()} />)
        await user.type(screen.getByLabelText('Instrument'), 'NOKIA')

        await user.click(screen.getByRole('button', { name: 'Enter manually' }))

        expect(screen.getByLabelText('Instrument')).toHaveValue('NOKIA')
        expect(screen.getByLabelText('Instrument')).toHaveFocus()
    })

    it('starts empty again after saving', async () => {
        const user = userEvent.setup()
        render(<PasteTradePanel onSaved={vi.fn()} />)
        await user.type(screen.getByLabelText('Instrument'), 'NOKIA')
        await user.type(screen.getByLabelText('Quantity'), '10')
        await user.type(screen.getByLabelText('Price per unit'), '3.5')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(screen.getByLabelText('Instrument')).toHaveValue('')
        expect(sessionStorage.getItem('stonkstable:tradeDraft:fields')).toContain('"instrument":""')
    })
})
