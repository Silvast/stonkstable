import { describe, it, expect, vi } from 'vitest'
import type { BriefItem } from '../../../src/utils/morningBrief'
import type { StockSignals } from '../../../src/utils/signals'
import { DEFAULT_MODEL, MessagesClient, OUTPUT_SCHEMA, makeExplain, promptPayload } from './explain'

const signals = (overrides: Partial<StockSignals> = {}): StockSignals => ({
    asOf: '2026-12-11', close: 12.3456, dayChangePct: 1.234, rsi: 48.7, rsiPrevious: 44.2,
    sma20: 12, sma50: 11.5, sma200: 10, vsSma50Pct: 7.35, vsSma200Pct: 23.44, cross: null,
    relVolume: 1.26, atrPct: 2.04, gapPct: 0, high52w: 13, low52w: 9, fromHigh52wPct: -5.06, fromLow52wPct: 37.2,
    setups: [{ id: 'trendPullback', side: 'long', label: 'Trend pullback', reason: 'Above SMA50' }], ...overrides,
})

const items: BriefItem[] = [
    { code: 'NOKIA', exchange: 'HE', name: 'Nokia', signals: signals() },
    { code: 'UPM', exchange: 'HE', name: 'UPM', signals: null, error: 'EODHD answered 404' },
]

const reply = (text: string, stop_reason = 'end_turn') => ({
    stop_reason,
    content: [{ type: 'thinking' }, { type: 'text', text }],
    usage: { input_tokens: 900, output_tokens: 200 },
})

const fakeClient = (response: ReturnType<typeof reply>) => {
    const create = vi.fn<MessagesClient['messages']['create']>(async () => response)
    return { client: { messages: { create } } as MessagesClient, create }
}

describe('promptPayload', () => {
    it('rounds the numbers and marks missing data', () => {
        const [nokia, upm] = promptPayload(items)
        expect(nokia).toMatchObject({ code: 'NOKIA', close: 12.35, dayChangePct: 1.2, rsi14: 49, vsSma50Pct: 7.4, relativeVolume: 1.3 })
        expect(nokia).toMatchObject({ setups: [{ side: 'long', name: 'Trend pullback', reason: 'Above SMA50' }] })
        expect(upm).toEqual({ code: 'UPM', name: 'UPM', data: 'puuttuu' })
    })
})

describe('makeExplain', () => {
    it('asks Haiku for structured output at low effort and returns its notes', async () => {
        const { client, create } = fakeClient(reply(JSON.stringify({
            overview: 'Markkina oli rauhallinen.',
            stocks: [{ code: 'NOKIA', note: 'RSI nousee 44:stä 49:ään.' }, { code: 'MADEUP', note: 'x' }],
        })))

        const ai = await makeExplain(client)(items)

        expect(ai).toEqual({ overview: 'Markkina oli rauhallinen.', stocks: [{ code: 'NOKIA', note: 'RSI nousee 44:stä 49:ään.' }], model: DEFAULT_MODEL })
        const params = create.mock.calls[0][0]
        expect(params.model).toBe('anthropic.claude-haiku-5-5')
        expect(params.output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } })
        expect(JSON.parse(params.messages[0].content)).toHaveLength(2)
        expect(params.system).toMatch(/Älä keksi lukuja/)
    })

    it('throws on a refusal or a cut-off answer so the caller can fall back', async () => {
        await expect(makeExplain(fakeClient(reply('{}', 'refusal')).client)(items)).rejects.toThrow(/refusal/)
        await expect(makeExplain(fakeClient(reply('{"overview":"x"', 'max_tokens')).client)(items)).rejects.toThrow(/max_tokens/)
    })

    it('throws on an unexpected shape', async () => {
        await expect(makeExplain(fakeClient(reply('{"summary":"x"}')).client)(items)).rejects.toThrow(/unexpected shape/)
    })
})
