import type { BriefItem, BriefAi } from '../../../src/utils/morningBrief';

/** One chat request to an OpenAI-compatible endpoint (Berget.ai), so tests can pass a fake. */
export interface ChatRequest {
  model: string;
  max_tokens: number;
  temperature: number;
  messages: { role: 'system' | 'user'; content: string }[];
  response_format: { type: 'json_schema'; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } };
}

export interface ChatResponse {
  choices: { finish_reason: string | null; message: { content: string | null } }[];
  usage?: { prompt_tokens: number; completion_tokens: number };
}

export type ChatClient = (request: ChatRequest) => Promise<ChatResponse>;

/** The part of Anthropic's Messages API this module uses, so tests can pass a fake. */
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

/** One model's answer, whichever API it came from. */
export interface Answer {
  text: string | null;
  /** Null when the model finished normally; otherwise why it stopped. */
  stoppedBy: string | null;
  inputTokens?: number;
  outputTokens?: number;
}

/** Sends the system prompt and the data to one model. */
export type Ask = (model: string, system: string, user: string) => Promise<Answer>;

export type Explain = (items: BriefItem[]) => Promise<BriefAi>;

export const BERGET_BASE_URL = 'https://api.berget.ai/v1';

/**
 * Berget.ai models, tried in order (EU-hosted, billed per token). Gemma 4 writes good
 * Finnish and costs about €0.25/€0.50 per million tokens, so one brief a day is a few
 * cents a month. Mistral Small is the fallback if Berget drops or renames Gemma.
 */
export const BERGET_MODELS = ['google/gemma-4-31B-it', 'mistralai/Mistral-Small-3.2-24B-Instruct-2506'];

/** Claude on Anthropic's API: Haiku 5.5, about $0.10/$0.50 per million tokens. */
export const CLAUDE_MODELS = ['claude-haiku-5-5'];

/** An OpenAI-compatible chat client for Berget.ai. Errors carry the HTTP status. */
export function bergetClient(apiKey: string, baseUrl = BERGET_BASE_URL, timeoutMs = 60_000): ChatClient {
  return async request => {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw Object.assign(new Error(`Berget answered ${response.status}: ${detail}`), { status: response.status });
    }
    return (await response.json()) as ChatResponse;
  };
}

export const SYSTEM_PROMPT = `Kirjoitat lyhyen aamukatsauksen yksityissijoittajalle hänen seuraamistaan osakkeista.
Saat jokaisesta osakkeesta valmiiksi lasketut tekniset luvut edellisen päivän päätöskurssista.

Säännöt:
- Kirjoita suomeksi, selkeästi ja tiiviisti.
- Selitä vain annettuja lukuja. Älä keksi lukuja, uutisia, syitä tai tapahtumia, joita aineistossa ei ole.
- Kun mainitset luvun, käytä samaa lukua kuin aineistossa (pyöristys sallittu).
- Älä anna osto- tai myyntikehotuksia. Setupit ovat sääntöjen tunnistamia kuvioita, ei suosituksia: kuvaile ne sellaisina.
- overview: 2–3 lausetta kokonaiskuvasta.
- stocks: vain osakkeet, joissa on jotain huomionarvoista (setup, RSI-ääripää, poikkeava volyymi, lähellä 52 viikon huippua tai pohjaa, SMA-risteys tai iso päivän liike). Yksi tai kaksi lausetta per osake. Jätä tavalliset osakkeet pois.
- Jos jonkin osakkeen data puuttuu, älä spekuloi sen syystä.

Vastaa pelkkänä JSON-objektina muodossa {"overview": "...", "stocks": [{"code": "...", "note": "..."}]}, ilman muuta tekstiä.`;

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

/** No such model (404), or no access to it (403): worth trying the next one. */
const isUnavailable = (err: unknown) => statusOf(err) === 403 || statusOf(err) === 404;

/** The JSON object in a reply, even if the model wrapped it in a code fence or a sentence. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) throw new Error('Model returned no JSON');
  return JSON.parse(text.slice(start, end + 1));
}

const SCHEMA_NAME = 'morning_brief';

export function bergetAsk(chat: ChatClient): Ask {
  return async (model, system, user) => {
    const response = await chat({
      model,
      max_tokens: 2000,
      temperature: 0.2,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      response_format: { type: 'json_schema', json_schema: { name: SCHEMA_NAME, strict: true, schema: OUTPUT_SCHEMA } },
    });
    const choice = response.choices[0];
    if (!choice) throw new Error('Model returned no answer');
    return {
      text: choice.message.content,
      stoppedBy: choice.finish_reason === 'stop' ? null : String(choice.finish_reason),
      inputTokens: response.usage?.prompt_tokens,
      outputTokens: response.usage?.completion_tokens,
    };
  };
}

export function claudeAsk(client: MessagesClient): Ask {
  return async (model, system, user) => {
    const response = await client.messages.create({
      model,
      max_tokens: 4000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
    });
    return {
      text: response.content.find(block => block.type === 'text')?.text ?? null,
      stoppedBy: response.stop_reason === 'end_turn' ? null : String(response.stop_reason),
      inputTokens: response.usage?.input_tokens,
      outputTokens: response.usage?.output_tokens,
    };
  };
}

export function makeExplain(ask: Ask, models: string[]): Explain {
  return async items => {
    let lastError: unknown = new Error('No model configured');
    for (const model of models) {
      try {
        return await explainWith(ask, model, items);
      } catch (err) {
        if (!isUnavailable(err)) throw err;
        console.warn(`${model} is not available, trying the next model`);
        lastError = err;
      }
    }
    throw lastError;
  };
}

async function explainWith(ask: Ask, model: string, items: BriefItem[]): Promise<BriefAi> {
  const answer = await ask(model, SYSTEM_PROMPT, JSON.stringify(promptPayload(items)));
  if (answer.stoppedBy) throw new Error(`${model} stopped with ${answer.stoppedBy}`);
  if (!answer.text) throw new Error(`${model} returned no text`);

  const parsed = extractJson(answer.text) as { overview?: unknown; stocks?: unknown };
  if (typeof parsed.overview !== 'string' || !Array.isArray(parsed.stocks)) throw new Error(`${model} returned an unexpected shape`);

  // keep only notes about stocks that are actually in the brief
  const codes = new Set(items.map(item => item.code));
  const stocks = parsed.stocks.filter(isNote).filter(note => codes.has(note.code));

  if (answer.inputTokens !== undefined) console.log(`${model} used ${answer.inputTokens} input and ${answer.outputTokens} output tokens`);
  return { overview: parsed.overview.trim(), stocks, model };
}
