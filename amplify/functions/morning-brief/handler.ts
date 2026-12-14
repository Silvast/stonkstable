import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/morning-brief';
import type { Schema } from '../../data/resource';
import { BriefStore, OwnedFavourite, OwnedSettings, fetchEodhdBars, runMorningBrief } from './run';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const client = generateClient<Schema>({ authMode: 'iam' });

interface Page<T> {
  data: T[];
  nextToken?: string | null;
  errors?: readonly { message: string }[];
}

async function listAll<T>(fetchPage: (nextToken: string | null | undefined) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  let nextToken: string | null | undefined;
  do {
    const page = await fetchPage(nextToken);
    if (page.errors?.length) throw new Error(page.errors.map(error => error.message).join('; '));
    rows.push(...page.data);
    nextToken = page.nextToken;
  } while (nextToken);
  return rows;
}

// owner is the implicit field that owner-based authorization adds to each model
const ownerOf = (row: object): string | null => {
  const owner = (row as { owner?: unknown }).owner;
  return typeof owner === 'string' && owner ? owner : null;
};

const store: BriefStore = {
  async listFavourites() {
    const rows = await listAll(nextToken => client.models.Favourite.list({ nextToken, limit: 1000 }));
    return rows.flatMap((row): OwnedFavourite[] => {
      const owner = ownerOf(row);
      if (!owner || !row.code || !row.exchange) return [];
      return [{ owner, code: row.code, exchange: row.exchange, name: row.name ?? '' }];
    });
  },

  async listSettings() {
    const rows = await listAll(nextToken => client.models.UserSettings.list({ nextToken, limit: 1000 }));
    return rows.flatMap((row): OwnedSettings[] => {
      const owner = ownerOf(row);
      if (!owner) return [];
      return [{ owner, eodhdApiKey: row.eodhdApiKey ?? null, morningBriefEnabled: row.morningBriefEnabled ?? null }];
    });
  },

  async saveBrief(owner, brief, expiresAt) {
    const fields = {
      id: `${owner}#${brief.date}`,
      owner,
      date: brief.date,
      summary: brief.summary.join('\n'),
      itemsJson: JSON.stringify(brief.items),
      source: brief.source,
      generatedAt: brief.generatedAt,
      expiresAt,
    };
    const existing = await client.models.MorningBrief.get({ id: fields.id });
    const saved = existing.data
      ? await client.models.MorningBrief.update(fields)
      : await client.models.MorningBrief.create(fields);
    if (saved.errors?.length) throw new Error(saved.errors.map(error => error.message).join('; '));
  },
};

export const handler = async () => {
  const result = await runMorningBrief(store, fetchEodhdBars);
  console.log(`Morning brief: ${result.briefs} written, ${result.skipped.length} skipped`, result.skipped.map(s => s.reason));
  return result;
};
