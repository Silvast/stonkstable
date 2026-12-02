import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import type { Trade } from './trades';
import { parseStoredTrade } from './tradesStorage';
import { unwrap } from './amplify';

export interface CloudTrade {
  /** the Amplify row id, which differs from `trade.id` */
  rowId: string;
  trade: Trade;
}

const client = () => generateClient<Schema>();

const trades = () => {
  const model = client().models.Trade;
  // A frontend built against an older backend has no Trade model yet.
  if (!model) throw new Error('Trade sync is not deployed yet');
  return model;
};

const toRow = (trade: Trade) => ({
  tradeId: trade.id,
  instrument: trade.instrument,
  instrumentUrl: trade.instrumentUrl ?? null,
  account: trade.account ?? null,
  quantity: trade.quantity,
  currency: trade.currency,
  openPrice: trade.open.price,
  openCommission: trade.open.commission,
  openDate: trade.open.date,
  closePrice: trade.close?.price ?? null,
  closeCommission: trade.close?.commission ?? null,
  closeDate: trade.close?.date ?? null,
  priceNow: trade.priceNow ?? null,
  note: trade.note ?? null,
  loggedAt: trade.createdAt,
});

export const toCloudTrade = (row: unknown): CloudTrade | null => {
  if (!row || typeof row !== 'object') return null;
  const raw = row as Record<string, unknown>;
  if (typeof raw.id !== 'string' || typeof raw.tradeId !== 'string' || raw.tradeId === '') return null;

  const trade = parseStoredTrade({
    id: raw.tradeId,
    instrument: raw.instrument,
    instrumentUrl: raw.instrumentUrl,
    account: raw.account,
    quantity: raw.quantity,
    currency: raw.currency,
    open: { price: raw.openPrice, commission: raw.openCommission, date: raw.openDate },
    ...(typeof raw.closePrice === 'number'
      ? { close: { price: raw.closePrice, commission: raw.closeCommission, date: raw.closeDate } }
      : {}),
    priceNow: raw.priceNow,
    note: raw.note,
    createdAt: raw.loggedAt ?? raw.createdAt,
  });

  return trade ? { rowId: raw.id, trade } : null;
};

export async function listCloudTrades(): Promise<CloudTrade[]> {
  const model = trades();
  const rows: unknown[] = [];
  let nextToken: string | null | undefined = undefined;

  do {
    const result: Awaited<ReturnType<typeof model.list>> = await model.list({ nextToken });
    rows.push(...unwrap(result));
    nextToken = result.nextToken;
  } while (nextToken);

  return rows.map(toCloudTrade).filter((row): row is CloudTrade => row !== null);
}

export async function createCloudTrade(trade: Trade): Promise<CloudTrade> {
  const created = toCloudTrade(unwrap(await trades().create(toRow(trade))));
  if (!created) throw new Error(`Could not save ${trade.instrument}`);
  return created;
}

export async function updateCloudTrade(rowId: string, trade: Trade): Promise<void> {
  unwrap(await trades().update({ id: rowId, ...toRow(trade) }));
}

export async function deleteCloudTrades(rowIds: string[]): Promise<void> {
  const model = trades();
  const results = await Promise.all(rowIds.map(id => model.delete({ id })));
  results.forEach(unwrap);
}
