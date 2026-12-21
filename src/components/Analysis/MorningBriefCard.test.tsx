import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MorningBriefCard from './MorningBriefCard'
import { MorningBrief } from '../../utils/morningBrief'
import { StockSignals } from '../../utils/signals'

const signals = (overrides: Partial<StockSignals> = {}): StockSignals => ({
    asOf: '2026-12-09', close: 12.34, dayChangePct: 1.5, rsi: 48, rsiPrevious: 44,
    sma20: 12, sma50: 11.5, sma200: 10, vsSma50Pct: 7.3, vsSma200Pct: 23.4, cross: null,
    relVolume: 1.3, atrPct: 2, gapPct: 0, high52w: 13, low52w: 9, fromHigh52wPct: -5.1, fromLow52wPct: 37,
    setups: [], ...overrides,
})

const brief: MorningBrief = {
    date: '2026-12-10',
    summary: ['2 favourites checked: 1 up, 1 down on the last close.', 'Long setups: NOKIA (Trend pullback).'],
    items: [
        { code: 'UPM', exchange: 'HE', name: 'UPM-Kymmene', signals: null, error: 'EODHD answered 404' },
        { code: 'NOKIA', exchange: 'HE', name: 'Nokia', signals: signals({ setups: [{ id: 'trendPullback', side: 'long', label: 'Trend pullback', reason: 'Above SMA50' }] }) },
    ],
    source: 'rules',
    generatedAt: '2026-12-10T04:30:00Z',
    ai: [],
}

describe('MorningBriefCard', () => {
    it('shows the summary and a row per favourite, setups first', () => {
        render(<MorningBriefCard state="ready" brief={brief} onOpen={() => {}} today="2026-12-10" />)

        expect(screen.getByText('Long setups: NOKIA (Trend pullback).')).toBeInTheDocument()
        expect(screen.getByText('Long · Trend pullback')).toBeInTheDocument()
        expect(screen.getByText('EODHD answered 404')).toBeInTheDocument()
        const codes = screen.getAllByRole('button', { name: /^Analyse / }).map(b => b.textContent)
        expect(codes).toEqual(['NOKIA', 'UPM'])
        expect(screen.queryByText(/Latest from/)).not.toBeInTheDocument()
    })

    it('opens a stock in the analysis when its code is clicked', async () => {
        const onOpen = vi.fn()
        render(<MorningBriefCard state="ready" brief={brief} onOpen={onOpen} today="2026-12-10" />)

        await userEvent.click(screen.getByRole('button', { name: 'Analyse NOKIA' }))
        expect(onOpen).toHaveBeenCalledWith('NOKIA', 'HE')
    })

    it('says when the brief is from an earlier day', () => {
        render(<MorningBriefCard state="ready" brief={brief} onOpen={() => {}} today="2026-12-11" />)
        expect(screen.getByText(/Latest from/)).toBeInTheDocument()
    })

    it('can be hidden', async () => {
        render(<MorningBriefCard state="ready" brief={brief} onOpen={() => {}} today="2026-12-10" />)
        await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
        expect(screen.queryByText('Long · Trend pullback')).not.toBeInTheDocument()
    })

    it('explains what to expect before the first brief', () => {
        render(<MorningBriefCard state="ready" brief={null} onOpen={() => {}} />)
        expect(screen.getByText(/first brief arrives/)).toBeInTheDocument()
    })

    it('shows the model summary instead of the rule lines when there is one', () => {
        const withAi: MorningBrief = { ...brief, ai: [{ overview: 'Suosikit liikkuivat maltillisesti.', stocks: [{ code: 'NOKIA', note: 'Trendi jatkuu.' }], model: 'anthropic.claude-haiku-5-5' }] }
        render(<MorningBriefCard state="ready" brief={withAi} onOpen={() => {}} today="2026-12-10" />)

        expect(screen.getByText('Suosikit liikkuivat maltillisesti.')).toBeInTheDocument()
        expect(screen.getByText(/Trendi jatkuu\./)).toBeInTheDocument()
        expect(screen.queryByText('Long setups: NOKIA (Trend pullback).')).not.toBeInTheDocument()
        expect(screen.getByText(/written by Claude Haiku 5\.5 from/)).toBeInTheDocument()
    })

    it('shows two summaries one under the other, each under its model name', () => {
        const withAi: MorningBrief = { ...brief, ai: [
            { overview: 'Gemman katsaus.', stocks: [], model: 'google/gemma-4-31B-it' },
            { overview: 'Clauden katsaus.', stocks: [{ code: 'NOKIA', note: 'RSI nousee.' }], model: 'claude-haiku-5-5' },
        ] }
        render(<MorningBriefCard state="ready" brief={withAi} onOpen={() => {}} today="2026-12-10" />)

        const sections = screen.getAllByRole('region', { name: /^Summary by/ })
        expect(sections.map(section => section.getAttribute('aria-label'))).toEqual(['Summary by gemma-4-31B-it', 'Summary by Claude Haiku 5.5'])
        expect(within(sections[0]).getByText('Gemman katsaus.')).toBeInTheDocument()
        expect(within(sections[1]).getByText(/RSI nousee\./)).toBeInTheDocument()
        expect(screen.getByText(/Summaries written by gemma-4-31B-it and Claude Haiku 5\.5 from/)).toBeInTheDocument()
    })
})
