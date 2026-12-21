import type { BriefItem, BriefAi } from '../../../src/utils/morningBrief';

/** The part of the Messages API this module uses, so tests can pass a fake. */
export interface MessagesClient {
  messages: {
    create(params: {
      model: string;
      max_tokens: number;
      system: string;
      messages: { role: 'user'; content: string }[];
      output_config: { effort: 'low'; format: { type: 'json_schema'; schema: Record<string, unknown> } };
    }): Promise<{
      stop_reason: string | null;
      content: { type: string; text?: string }[];
      usage?: { input_tokens: number; output_tokens: number };
    }>;
  };
}

export type Explain = (items: BriefItem[]) => Promise<BriefAi>;

/**
 * Tried in order. Claude Haiku 5.5 is the cheapest, but Bedrock grants it per account
 * and answers 403 "not available for this account" without that access. Claude Sonnet 5
 * and Claude Opus 4.8 are open to every Bedrock account; at one call a day Sonnet 5
 * costs about $0.20 a month and Opus 4.8 about $0.60.
 * (Claude Haiku 4.5 is open too, but Bedrock rejects the API version this SDK sends
 * for models older than Claude 4.7.)
 */
/** On Anthropic's own API (used when an API key is saved, see handler.ts). */
export const ANTHROPIC_API_MODELS = ['claude-haiku-5-5'];

export const DEFAULT_MODELS = ['anthropic.claude-haiku-5-5', 'anthropic.claude-sonnet-5', 'anthropic.claude-opus-4-8'];

export const SYSTEM_PROMPT = `Kirjoitat lyhyen aamukatsauksen yksityissijoittajalle hänen seuraamistaan osakkeista.
Saat jokaisesta osakkeesta valmiiksi lasketut tekniset luvut edellisen päivän päätöskurssista.

Säännöt:
- Kirjoita suomeksi, selkeästi ja tiiviisti.
- Selitä vain annettuja lukuja. Älä keksi lukuja, uutisia, syitä tai tapahtumia, joita aineistossa ei ole.
- Kun mainitset luvun, käytä samaa lukua kuin aineistossa (pyöristys sallittu).
- Älä anna osto- tai myyntikehotuksia. Setupit ovat sääntöjen tunnistamia kuvioita, ei suosituksia: kuvaile ne sellaisina.
- overview: 2–3 lausetta kokonaiskuvasta.
- stocks: vain osakkeet, joissa on jotain huomionarvoista (setup, RSI-ääripää, poikkeava volyymi, lähellä 52 viikon huippua tai pohjaa, SMA-risteys tai iso päivän liike). Yksi tai kaksi lausetta per osake. Jätä tavalliset osakkeet pois.
- Jos jonkin osakkeen data puuttuu, älä spekuloi sen syystä.`;

export const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    overview: { type: 'string' },
    stocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['code', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['overview', 'stocks'],
  additionalProperties: false,
};

const round = (value: number | null, digits = 1) =>
  value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits;

/** The numbers the model sees: rounded, and only what the brief shows. */
export function promptPayload(items: BriefItem[]) {
  return items.map(item => {
    if (!item.signals) return { code: item.code, name: item.name, data: 'puuttuu' };
    const s = item.signals;
    return {
      code: item.code,
      name: item.name,
      date: s.asOf,
      close: round(s.close, 2),
      dayChangePct: round(s.dayChangePct),
      rsi14: round(s.rsi, 0),
      rsi14Previous: round(s.rsiPrevious, 0),
      vsSma50Pct: round(s.vsSma50Pct),
      vsSma200Pct: round(s.vsSma200Pct),
      smaCross: s.cross,
      relativeVolume: round(s.relVolume),
      atrPct: round(s.atrPct),
      fromHigh52wPct: round(s.fromHigh52wPct),
      fromLow52wPct: round(s.fromLow52wPct),
      setups: s.setups.map(setup => ({ side: setup.side, name: setup.label, reason: setup.reason })),
    };
  });
}

const isNote = (value: unknown): value is { code: string; note: string } =>
  typeof value === 'object' && value !== null &&
  typeof (value as { code?: unknown }).code === 'string' &&
  typeof (value as { note?: unknown }).note === 'string';

const statusOf = (err: unknown): number | undefined => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
};

/** No access to this model (403) or no such model here (404): worth trying the next one. */
const isUnavailable = (err: unknown) => statusOf(err) === 403 || statusOf(err) === 404;

export function makeExplain(client: MessagesClient, models: string[] = DEFAULT_MODELS): Explain {
  return async items => {
    let lastError: unknown = new Error('No model configured');
    for (const model of models) {
      try {
        return await explainWith(client, model, items);
      } catch (err) {
        if (!isUnavailable(err)) throw err;
        console.warn(`${model} is not available to this account, trying the next model`);
        lastError = err;
      }
    }
    throw lastError;
  };
}

async function explainWith(client: MessagesClient, model: string, items: BriefItem[]): Promise<BriefAi> {
  const response = await client.messages.create({
    model,
    max_tokens: 4000,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: JSON.stringify(promptPayload(items)) }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
  });

  if (response.stop_reason !== 'end_turn') throw new Error(`Model stopped with ${response.stop_reason}`);
  const text = response.content.find(block => block.type === 'text')?.text;
  if (!text) throw new Error('Model returned no text');

  const parsed = JSON.parse(text) as { overview?: unknown; stocks?: unknown };
  if (typeof parsed.overview !== 'string' || !Array.isArray(parsed.stocks)) throw new Error('Model returned an unexpected shape');

  // keep only notes about stocks that are actually in the brief
  const codes = new Set(items.map(item => item.code));
  const stocks = parsed.stocks.filter(isNote).filter(note => codes.has(note.code));

  if (response.usage) console.log(`${model} used ${response.usage.input_tokens} input and ${response.usage.output_tokens} output tokens`);
  return { overview: parsed.overview.trim(), stocks, model };
}
