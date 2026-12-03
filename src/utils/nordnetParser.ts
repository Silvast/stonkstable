export interface ParsedOrder {
  side: 'buy' | 'sell';
  instrument: string;
  instrumentUrl?: string;
  account?: string;
  orderType?: string;
  quantity: number;
  price: number;
  currency: string;
  /** absolute value */
  commission: number;
  total?: number;
  /** 'YYYY-MM-DD' */
  validUntil?: string;
  /** 'YYYY-MM-DD', the day the order was placed; only the order details screen shows it */
  date?: string;
}

export type MissingField = 'instrument' | 'side' | 'quantity' | 'price';

export type ParseResult =
  | { ok: true; order: ParsedOrder; warnings: string[] }
  | { ok: false; missing: MissingField[]; partial: Partial<ParsedOrder> };

const NORDNET_HOSTS = ['nordnet.fi', 'nordnet.se', 'nordnet.no', 'nordnet.dk'];

const LABELS = [
  'Toimeksiantotyyppi',
  'Välityspalkkio',
  'Instrumentti',
  'Voimassaolo',
  'Yhteensä',
  'Osta/myy',
  'Hinta/kpl',
  'Määrä',
  'Tili',
] as const;

type Label = (typeof LABELS)[number];

interface Field {
  value: string;
  lines: string[];
}

const BULLETS = /^\s*[*\u2022-]\s*/;

/** `\r\n` → `\n`, no-break spaces → spaces, unicode minus → `-`, no bullets, no blank lines. */
export function normalisePaste(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u202f\u2007]/g, ' ')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .split('\n')
    .map(line => line.trim().replace(BULLETS, '').trim())
    .filter(line => line !== '');
}

const labelAt = (line: string): Label | null => LABELS.find(label => line.startsWith(label)) ?? null;

/** Value of every recognised label: the rest of its line plus the lines up to the next label. */
function fields(lines: string[]): Partial<Record<Label, Field>> {
  const found: { label: Label; index: number }[] = [];
  lines.forEach((line, index) => {
    const label = labelAt(line);
    if (label && !found.some(entry => entry.label === label)) found.push({ label, index });
  });

  const result: Partial<Record<Label, Field>> = {};
  found.forEach((entry, position) => {
    const first = lines[entry.index].slice(entry.label.length).trim().replace(/^[\u00b7:\u2022*\u2013-]\s*/, '').trim();
    const rest = lines.slice(entry.index + 1, found[position + 1]?.index ?? lines.length);
    result[entry.label] = { value: first, lines: rest };
  });
  return result;
}

/** '1 234,50 EUR' → 1234.5, '−0,00' → 0 */
export function parseFinnishNumber(text: string): number | null {
  if (typeof text !== 'string') return null;
  const compact = text.replace(/[\s\u00a0\u202f]/g, '').replace(/[\u2212\u2013\u2014]/g, '-');
  const match = compact.match(/[-+]?\d+(?:[.,]\d+)?/);
  if (!match) return null;

  const value = Number.parseFloat(match[0].replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  return value === 0 ? 0 : value;
}

interface Money {
  value: number;
  currency?: string;
}

function parseMoney(text: string): Money | null {
  const match = text.match(/(-?\d[\d\s.,]*)\s*([A-Za-z]{3})?/);
  if (!match) return null;
  const value = parseFinnishNumber(match[1]);
  if (value === null) return null;
  return { value, currency: match[2]?.toUpperCase() };
}

const MARKDOWN_LINK = /^\[([^\]]+)\]\(([^)]+)\)/;

const isNordnetUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return parsed.protocol === 'https:' && NORDNET_HOSTS.includes(host);
  } catch {
    return false;
  }
};

/** The whole value of a field: the rest of its line and the lines below it. */
const fieldText = (field: Field): string => [field.value, ...field.lines].filter(line => line !== '').join(' ');

function readInstrument(raw: string): { instrument: string; instrumentUrl?: string } {
  const trimmed = raw.trim().replace(/^[\u00b7:\u2022*\u2013-]\s*/, '');
  const link = trimmed.match(MARKDOWN_LINK);
  if (!link) return { instrument: trimmed };

  const instrument = link[1].trim();
  const url = link[2].trim();
  return isNordnetUrl(url) ? { instrument, instrumentUrl: url } : { instrument };
}

function readSide(field: Field): 'buy' | 'sell' | undefined {
  const raw = fieldText(field);
  if (/osto/i.test(raw)) return 'buy';
  if (/myynti|myy/i.test(raw)) return 'sell';
  return undefined;
}

function readAccount(field: Field | undefined): string | undefined {
  if (!field) return undefined;
  const account = fieldText(field).replace(/\s+/g, ' ').replace(/\s*\u00b7\s*/g, ' · ').trim();
  return account === '' ? undefined : account;
}

function readDate(field: Field | undefined): string | undefined {
  if (!field) return undefined;
  const match = fieldText(field).match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  if (!match) return undefined;
  return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
}

const TOTAL_MISMATCH = "Total doesn't match quantity × price";

/**
 * Parses the text of a Nordnet "Vahvista toimeksianto" screen.
 * Copying from the web page mangles the layout, so labels are matched at the
 * start of a line and values may sit on the label line or on the lines below it.
 */
export function parseNordnetOrder(text: string): ParseResult {
  const parsed = fields(normalisePaste(text));

  const instrument = parsed.Instrumentti ? readInstrument(fieldText(parsed.Instrumentti)) : undefined;
  const side = parsed['Osta/myy'] ? readSide(parsed['Osta/myy']) : undefined;
  const quantity = parseFinnishNumber(parsed['Määrä'] ? fieldText(parsed['Määrä']) : '');
  const price = parsed['Hinta/kpl'] ? parseMoney(fieldText(parsed['Hinta/kpl'])) : null;
  const commission = parsed['Välityspalkkio'] ? parseMoney(fieldText(parsed['Välityspalkkio'])) : null;
  const total = parsed['Yhteensä'] ? parseMoney(fieldText(parsed['Yhteensä'])) : null;
  const account = readAccount(parsed.Tili);
  const validUntil = readDate(parsed.Voimassaolo);

  const partial: Partial<ParsedOrder> = {
    ...(instrument?.instrument ? { instrument: instrument.instrument } : {}),
    ...(instrument?.instrumentUrl ? { instrumentUrl: instrument.instrumentUrl } : {}),
    ...(side ? { side } : {}),
    ...(quantity !== null && quantity > 0 ? { quantity } : {}),
    ...(price ? { price: price.value } : {}),
    ...(price?.currency ? { currency: price.currency } : {}),
    ...(parsed.Toimeksiantotyyppi?.value.trim() ? { orderType: parsed.Toimeksiantotyyppi.value.trim() } : {}),
    ...(account ? { account } : {}),
    ...(commission ? { commission: Math.abs(commission.value) } : {}),
    ...(total ? { total: total.value } : {}),
    ...(validUntil ? { validUntil } : {}),
  };

  const missing: MissingField[] = [];
  if (!partial.instrument) missing.push('instrument');
  if (!partial.side) missing.push('side');
  if (!partial.quantity) missing.push('quantity');
  if (!price || !(price.value > 0)) missing.push('price');

  if (missing.length > 0) return { ok: false, missing, partial };

  const order: ParsedOrder = {
    side: partial.side as 'buy' | 'sell',
    instrument: partial.instrument as string,
    quantity: partial.quantity as number,
    price: partial.price as number,
    currency: partial.currency ?? 'EUR',
    commission: partial.commission ?? 0,
    ...(partial.instrumentUrl ? { instrumentUrl: partial.instrumentUrl } : {}),
    ...(partial.account ? { account: partial.account } : {}),
    ...(partial.orderType ? { orderType: partial.orderType } : {}),
    ...(total ? { total: total.value } : {}),
    ...(validUntil ? { validUntil } : {}),
  };

  const warnings: string[] = [];
  const gross = order.quantity * order.price;
  const expectedTotal = order.side === 'buy' ? gross + order.commission : gross - order.commission;
  if (total && Math.abs(total.value - expectedTotal) > 0.01) {
    warnings.push(TOTAL_MISMATCH);
  }

  return { ok: true, order, warnings };
}

/* ---------- "Toimeksiannon tiedot": the order details screen of the Nordnet app ---------- */

/** Lower case, no diacritics, single spaces: OCR often loses ä/ö or adds stray spaces. */
const fold = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

type DetailLabel =
  | 'id' | 'type' | 'orderPrice' | 'avgPrice' | 'filledQty' | 'filledPct' | 'validity'
  | 'updated' | 'commission' | 'description' | 'name' | 'quantity' | 'account' | 'status'
  | 'rate' | 'tradeDate' | 'sum';

/** Tested in order against the folded start of each line, so longer labels come first. */
const DETAIL_LABELS: [DetailLabel, RegExp][] = [
  ['id', /^toimeksiannon id\b/],
  ['type', /^toimeksiantotyyppi\b/],
  ['orderPrice', /^toimeksiantohinta\b/],
  ['avgPrice', /^toteutunut keskihinta\b/],
  ['filledQty', /^toteutunut ?\(k[^)]*\)/],
  ['filledPct', /^toteutunut ?\(%\)/],
  ['validity', /^voimassaolo\b/],
  ['updated', /^paivitetty\b/],
  ['commission', /^valityspalkkio\b/],
  ['description', /^kuvaus\b/],
  ['name', /^nimi\b/],
  ['quantity', /^maara\b/],
  ['account', /^tili\b/],
  ['status', /^tila\b/],
  // the transaction view (Osto · 2026-12-02): Kurssi, Summa and Kauppapäivä
  ['rate', /^kurssi\b/],
  ['tradeDate', /^kauppapaiva\b/],
  ['sum', /^summa\b/],
];

/**
 * The header under the title: "Osta · 2.12.2026" / "Myy · 2.12.2026" on the order
 * details screen, "Osto · 2026-12-02" / "Myynti · 2026-12-02" on the transaction view.
 */
const HEADER = /^(osta|osto|myy|myynti)\b[^\p{L}\d]*(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{1,2}-\d{1,2})/u;

const isoDate = (day: string, month: string, year: string): string =>
  `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

function firstDate(text: string | undefined): string | undefined {
  const finnish = text?.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  if (finnish) return isoDate(finnish[1], finnish[2], finnish[3]);
  const iso = text?.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  return iso ? isoDate(iso[3], iso[2], iso[1]) : undefined;
}

/**
 * True when the text looks like the app's order details screen
 * (for example text read from a screenshot) rather than the web confirmation.
 */
export function isOrderDetailsText(text: string): boolean {
  const folded = fold(text);
  return /toimeksiannon tiedot|toteutunut keskihinta|toteutunut ?\(k|(^|\n)kurssi\b|(^|\n)kauppapaiva\b/m.test(folded)
    || normalisePaste(text).some(line => HEADER.test(fold(line)));
}

/** The app shows the account with a round initials badge, which OCR reads as a short junk word. */
function cleanAccount(value: string): string | undefined {
  const words = value.split(' ').filter(word => word !== '');
  const badge = words[0]?.replace(/[^\p{L}\p{N}]/gu, '') ?? '';
  if (words.length > 1 && badge.length <= 3 && !/^\d+$/.test(badge)) words.shift();
  const account = words.join(' ').trim();
  return account === '' ? undefined : account;
}

const USED_ORDER_PRICE = 'Used the order price (Toimeksiantohinta): add a screenshot that shows Toteutunut keskihinta for the price you actually paid';
const NO_COMMISSION = 'The screenshot does not show the commission: add it if you paid one';
const NOT_FILLED = (status: string) => `The order status is "${status}", not Valmis`;

/**
 * Parses the text of the Nordnet app's "Toimeksiannon tiedot" screen, typically
 * read from one or more screenshots. Each label and its value are on one line,
 * and text from several overlapping screenshots can be joined together.
 */
export function parseNordnetOrderDetails(text: string): ParseResult {
  const lines = normalisePaste(text);
  const values: Partial<Record<DetailLabel, string>> = {};
  let header: RegExpMatchArray | null = null;

  for (const line of lines) {
    const folded = fold(line);
    if (!header) header = folded.match(HEADER);
    const entry = DETAIL_LABELS.find(([, pattern]) => pattern.test(folded));
    if (!entry || values[entry[0]] !== undefined) continue;
    // strip the label from the original line by its length in the folded text
    const labelLength = (folded.match(entry[1]) as RegExpMatchArray)[0].length;
    const original = line.replace(/\s+/g, ' ').trim();
    values[entry[0]] = original.slice(labelLength).replace(/^[\s:\u00b7-]+/, '').trim();
  }

  const instrument = (values.name || values.description || '').trim();
  const side = header ? (header[1].startsWith('os') ? 'buy' : 'sell') : undefined;

  const filled = parseFinnishNumber(values.filledQty ?? '');
  const ordered = parseFinnishNumber(values.quantity ?? '');
  const quantity = filled !== null && filled > 0 ? filled : ordered;

  const average = values.avgPrice ? parseMoney(values.avgPrice) : null;
  const orderPrice = values.orderPrice ? parseMoney(values.orderPrice) : null;
  const rate = values.rate ? parseMoney(values.rate) : null;
  const executed = [average, rate].find(money => money && money.value > 0) ?? null;
  const price = executed ?? orderPrice;
  let commission = values.commission ? parseMoney(values.commission) : null;
  // the transaction view has no commission row, but Summa is quantity × price plus (buy) or minus (sell) it
  const sum = values.sum ? parseMoney(values.sum) : null;

  const date = (header ? firstDate(header[2]) : undefined) ?? firstDate(values.tradeDate) ?? firstDate(values.updated);
  const validUntil = firstDate(values.validity);
  const account = values.account ? cleanAccount(values.account) : undefined;

  if (!commission && sum && side && quantity !== null && quantity > 0 && executed) {
    const gross = quantity * executed.value;
    const implied = Math.round((side === 'buy' ? Math.abs(sum.value) - gross : gross - Math.abs(sum.value)) * 100) / 100;
    if (implied >= 0 && implied <= gross * 0.05) commission = { value: implied, currency: sum.currency };
  }

  const partial: Partial<ParsedOrder> = {
    ...(instrument ? { instrument } : {}),
    ...(side ? { side } : {}),
    ...(quantity !== null && quantity > 0 ? { quantity } : {}),
    ...(price && price.value > 0 ? { price: price.value } : {}),
    ...(price?.currency ? { currency: price.currency } : {}),
    ...(values.type ? { orderType: values.type } : {}),
    ...(account ? { account } : {}),
    ...(commission ? { commission: Math.abs(commission.value) } : {}),
    ...(validUntil ? { validUntil } : {}),
    ...(date ? { date } : {}),
  };

  const missing: MissingField[] = [];
  if (!partial.instrument) missing.push('instrument');
  if (!partial.side) missing.push('side');
  if (!partial.quantity) missing.push('quantity');
  if (!partial.price) missing.push('price');
  if (missing.length > 0) return { ok: false, missing, partial };

  const warnings: string[] = [];
  if (!executed) warnings.push(USED_ORDER_PRICE);
  if (!commission) warnings.push(NO_COMMISSION);
  if (values.status && !/^valmis/.test(fold(values.status))) warnings.push(NOT_FILLED(values.status));

  const order: ParsedOrder = {
    side: partial.side as 'buy' | 'sell',
    instrument: partial.instrument as string,
    quantity: partial.quantity as number,
    price: partial.price as number,
    currency: partial.currency ?? 'EUR',
    commission: partial.commission ?? 0,
    ...(partial.account ? { account: partial.account } : {}),
    ...(partial.orderType ? { orderType: partial.orderType } : {}),
    ...(validUntil ? { validUntil } : {}),
    ...(date ? { date } : {}),
  };
  return { ok: true, order, warnings };
}

/* ---------- the app's order confirmation: "Osto: NAME", Hinta, Transaktiokulu ---------- */

type AppLabel = 'account' | 'type' | 'quantity' | 'price' | 'sum' | 'validity' | 'commission' | 'total';

const APP_LABELS: [AppLabel, RegExp][] = [
  ['type', /^toimeksiantotyyppi\b/],
  ['commission', /^(transaktiokulu|valityspalkkio)\b/],
  ['quantity', /^maara\b/],
  ['price', /^hinta\b/],
  ['sum', /^summa\b/],
  ['validity', /^voimassa\b/],
  ['total', /^yhteensa\b/],
  ['account', /^tili\b/],
];

/** The heading line: "Osto: NAME" or "Myynti: NAME". */
const APP_HEADING = /^(osto|myynti|osta|myy)\s*:(?!\s*\d)/;

/** OCR reads the chevron or badge after the name as "2)", ">" or "›": drop such short trailing tokens. */
function cleanInstrument(name: string): string {
  const words = name.replace(/\s+/g, ' ').trim().split(' ');
  while (words.length > 1 && /^(\d{1,2}[)\]]|[^\p{L}\p{N}]+)$/u.test(words[words.length - 1])) words.pop();
  return words.join(' ').trim();
}

export function isAppConfirmationText(text: string): boolean {
  return normalisePaste(text).some(line => APP_HEADING.test(fold(line)));
}

/**
 * Parses the Nordnet app's order confirmation, typically read from a screenshot:
 * "Osto: NAME", then Tili, Toimeksiantotyyppi, Määrä, Hinta, Summa, Voimassa,
 * Transaktiokulu and Yhteensä, each with its value on the same line.
 */
export function parseNordnetAppConfirmation(text: string): ParseResult {
  const values: Partial<Record<AppLabel, string>> = {};
  let side: 'buy' | 'sell' | undefined;
  let instrument = '';

  for (const line of normalisePaste(text)) {
    const original = line.replace(/\s+/g, ' ').trim();
    const folded = fold(original);
    const heading = folded.match(APP_HEADING);
    if (heading && !side) {
      side = heading[1].startsWith('os') ? 'buy' : 'sell';
      instrument = cleanInstrument(original.slice(heading[0].length));
      continue;
    }
    const entry = APP_LABELS.find(([, pattern]) => pattern.test(folded));
    if (!entry || values[entry[0]] !== undefined) continue;
    const labelLength = (folded.match(entry[1]) as RegExpMatchArray)[0].length;
    values[entry[0]] = original.slice(labelLength).replace(/^[\s:\u00b7-]+/, '').trim();
  }

  const quantity = parseFinnishNumber(values.quantity ?? '');
  const price = values.price ? parseMoney(values.price) : null;
  const commission = values.commission ? parseMoney(values.commission) : null;
  const total = values.total ? parseMoney(values.total) : null;
  const account = values.account ? cleanAccount(values.account) : undefined;

  const partial: Partial<ParsedOrder> = {
    ...(instrument ? { instrument } : {}),
    ...(side ? { side } : {}),
    ...(quantity !== null && quantity > 0 ? { quantity } : {}),
    ...(price && price.value > 0 ? { price: price.value } : {}),
    ...(price?.currency ? { currency: price.currency } : {}),
    ...(values.type ? { orderType: values.type } : {}),
    ...(account ? { account } : {}),
    ...(commission ? { commission: Math.abs(commission.value) } : {}),
    ...(total ? { total: total.value } : {}),
  };

  const missing: MissingField[] = [];
  if (!partial.instrument) missing.push('instrument');
  if (!partial.side) missing.push('side');
  if (!partial.quantity) missing.push('quantity');
  if (!partial.price) missing.push('price');
  if (missing.length > 0) return { ok: false, missing, partial };

  const order: ParsedOrder = {
    side: partial.side as 'buy' | 'sell',
    instrument: partial.instrument as string,
    quantity: partial.quantity as number,
    price: partial.price as number,
    currency: partial.currency ?? 'EUR',
    commission: partial.commission ?? 0,
    ...(partial.account ? { account: partial.account } : {}),
    ...(partial.orderType ? { orderType: partial.orderType } : {}),
    ...(total ? { total: total.value } : {}),
  };

  const warnings: string[] = [];
  const gross = order.quantity * order.price;
  const expectedTotal = order.side === 'buy' ? gross + order.commission : gross - order.commission;
  if (total && Math.abs(total.value - expectedTotal) > 0.01) warnings.push(TOTAL_MISMATCH);
  return { ok: true, order, warnings };
}

/** Reads the pasted web confirmation, the app's confirmation or the app's order details screen. */
export function parseNordnetText(text: string): ParseResult {
  if (isOrderDetailsText(text)) return parseNordnetOrderDetails(text);
  if (isAppConfirmationText(text)) return parseNordnetAppConfirmation(text);
  return parseNordnetOrder(text);
}
