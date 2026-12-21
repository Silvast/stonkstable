import { describe, it, expect, vi } from 'vitest'
import type { BriefItem } from '../../../src/utils/morningBrief'
import type { StockSignals } from '../../../src/utils/signals'
import { BERGET_MODELS, ChatClient, ChatResponse, MessagesClient, OUTPUT_SCHEMA, bergetAsk, bergetClient, claudeAsk, extractJson, makeExplain, promptPayload } from './explain'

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

const reply = (text: string, finish_reason = 'stop'): ChatResponse => ({
    choices: [{ finish_reason, message: { content: text } }],
    usage: { prompt_tokens: 900, completion_tokens: 200 },
})

const fakeClient = (response: ChatResponse) => {
    const client = vi.fn<ChatClient>(async () => response)
    return { client, create: client }
}

describe('promptPayload', () => {
    it('rounds the numbers and marks missing data', () => {
        const [nokia, upm] = promptPayload(items)
        expect(nokia).toMatchObject({ code: 'NOKIA', close: 12.35, dayChangePct: 1.2, rsi14: 49, vsSma50Pct: 7.4, relativeVolume: 1.3 })
        expect(nokia).toMatchObject({ setups: [{ side: 'long', name: 'Trend pullback', reason: 'Above SMA50' }] })
        expect(upm).toEqual({ code: 'UPM', name: 'UPM', data: 'puuttuu' })
    })
})

describe('extractJson', () => {
    it('reads JSON wrapped in a code fence or a sentence', () => {
        expect(extractJson('```json\n{"overview":"x","stocks":[]}\n```')).toEqual({ overview: 'x', stocks: [] })
        expect(extractJson('Tässä: {"a":1} .')).toEqual({ a: 1 })
        expect(() => extractJson('ei mitään')).toThrow(/no JSON/)
    })
})

const DEFAULT_MODELS = BERGET_MODELS

describe('makeExplain with Berget', () => {
    it('asks for the JSON schema and returns the notes', async () => {
        const { client, create } = fakeClient(reply(JSON.stringify({
            overview: 'Markkina oli rauhallinen.',
            stocks: [{ code: 'NOKIA', note: 'RSI nousee 44:stä 49:ään.' }, { code: 'MADEUP', note: 'x' }],
        })))

        const ai = await makeExplain(bergetAsk(client), BERGET_MODELS)(items)

        expect(ai).toEqual({ overview: 'Markkina oli rauhallinen.', stocks: [{ code: 'NOKIA', note: 'RSI nousee 44:stä 49:ään.' }], model: DEFAULT_MODELS[0] })
        const request = create.mock.calls[0][0]
        expect(request.model).toBe(DEFAULT_MODELS[0])
        expect(request.response_format.json_schema.schema).toBe(OUTPUT_SCHEMA)
        expect(request.messages[0]).toMatchObject({ role: 'system', content: expect.stringMatching(/Älä keksi lukuja/) })
        expect(JSON.parse(request.messages[1].content)).toHaveLength(2)
    })

    it('throws on a cut-off answer or an unexpected shape so the caller can fall back', async () => {
        const explain = (response: ChatResponse) => makeExplain(bergetAsk(fakeClient(response).client), BERGET_MODELS)(items)
        await expect(explain(reply('{"overview":"x"', 'length'))).rejects.toThrow(/length/)
        await expect(explain(reply('{"summary":"x"}'))).rejects.toThrow(/unexpected shape/)
        await expect(explain({ choices: [] })).rejects.toThrow(/no answer/)
    })

    it('moves on to the next model when one is missing', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const client = vi.fn<ChatClient>()
            .mockRejectedValueOnce(Object.assign(new Error('model not found'), { status: 404 }))
            .mockResolvedValueOnce(reply(JSON.stringify({ overview: 'OK', stocks: [] })))

        const ai = await makeExplain(bergetAsk(client), BERGET_MODELS)(items)

        expect(client.mock.calls.map(call => call[0].model)).toEqual(DEFAULT_MODELS)
        expect(ai.model).toBe(DEFAULT_MODELS[1])
        warn.mockRestore()
    })

    it('does not try other models for other errors, and fails when none is available', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const throttled = vi.fn<ChatClient>().mockRejectedValue(Object.assign(new Error('slow down'), { status: 429 }))
        await expect(makeExplain(bergetAsk(throttled), BERGET_MODELS)(items)).rejects.toThrow('slow down')
        expect(throttled).toHaveBeenCalledTimes(1)

        const missing = vi.fn<ChatClient>().mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))
        await expect(makeExplain(bergetAsk(missing), BERGET_MODELS)(items)).rejects.toThrow('not found')
        expect(missing).toHaveBeenCalledTimes(DEFAULT_MODELS.length)
        warn.mockRestore()
    })
})

describe('makeExplain with Claude', () => {
    const claudeReply = (text: string, stop_reason = 'end_turn') => ({
        stop_reason,
        content: [{ type: 'thinking' }, { type: 'text', text }],
        usage: { input_tokens: 900, output_tokens: 200 },
    })

    it('asks Haiku for structured output at low effort', async () => {
        const create = vi.fn<MessagesClient['messages']['create']>(async () => claudeReply(JSON.stringify({ overview: 'Rauhallista.', stocks: [{ code: 'NOKIA', note: 'x' }] })))

        const ai = await makeExplain(claudeAsk({ messages: { create } }), ['claude-haiku-5-5'])(items)

        expect(ai).toEqual({ overview: 'Rauhallista.', stocks: [{ code: 'NOKIA', note: 'x' }], model: 'claude-haiku-5-5' })
        const params = create.mock.calls[0][0]
        expect(params.output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } })
        expect(params.system).toMatch(/Älä keksi lukuja/)
    })

    it('throws on a refusal', async () => {
        const create = vi.fn<MessagesClient['messages']['create']>(async () => claudeReply('{}', 'refusal'))
        await expect(makeExplain(claudeAsk({ messages: { create } }), ['claude-haiku-5-5'])(items)).rejects.toThrow(/refusal/)
    })
})

describe('bergetClient', () => {
    it('posts to chat/completions with the key and reports the status on errors', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response(JSON.stringify(reply('{}')), { status: 200 }))
            .mockResolvedValueOnce(new Response('bad key', { status: 401 }))
        const client = bergetClient('secret', 'https://example.test/v1')
        const request = { model: 'm', max_tokens: 1, temperature: 0, messages: [], response_format: { type: 'json_schema', json_schema: { name: 'n', strict: true, schema: {} } } } as const

        await expect(client({ ...request, messages: [] })).resolves.toMatchObject({ choices: [{ finish_reason: 'stop' }] })
        const [url, init] = fetchMock.mock.calls[0]
        expect(url).toBe('https://example.test/v1/chat/completions')
        expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer secret')

        await expect(client({ ...request, messages: [] })).rejects.toMatchObject({ status: 401, message: expect.stringMatching(/401: bad key/) })
        fetchMock.mockRestore()
    })
})
