import type { MorningBrief } from '../../../src/utils/morningBrief';
import type { BriefStore, OwnedFavourite, OwnedSettings } from './run';

/**
 * Runs one GraphQL request against the app's AppSync API as the function's IAM role.
 *
 * The store uses plain GraphQL instead of client.models because the models client
 * never selects or sends `owner`: owner-based authorization adds that field to the
 * GraphQL types, but not to the model list the client builds its queries from. The
 * function needs it to know whose favourites it reads and whom each brief is for.
 */
export type RunGraphql = (query: string, variables: Record<string, unknown>) => Promise<unknown>;

interface Connection<T> {
  items: (T | null)[];
  nextToken?: string | null;
}

const LIST_FAVOURITES = /* GraphQL */ `
  query ListFavourites($limit: Int, $nextToken: String) {
    listFavourites(limit: $limit, nextToken: $nextToken) {
      items { owner code exchange name }
      nextToken
    }
  }
`;

const LIST_SETTINGS = /* GraphQL */ `
  query ListUserSettings($limit: Int, $nextToken: String) {
    listUserSettings(limit: $limit, nextToken: $nextToken) {
      items { owner eodhdApiKey morningBriefEnabled }
      nextToken
    }
  }
`;

const GET_BRIEF = /* GraphQL */ `
  query GetMorningBrief($id: ID!) {
    getMorningBrief(id: $id) { id }
  }
`;

const BRIEF_FIELDS = 'id owner date';

const CREATE_BRIEF = /* GraphQL */ `
  mutation CreateMorningBrief($input: CreateMorningBriefInput!) {
    createMorningBrief(input: $input) { ${BRIEF_FIELDS} }
  }
`;

const UPDATE_BRIEF = /* GraphQL */ `
  mutation UpdateMorningBrief($input: UpdateMorningBriefInput!) {
    updateMorningBrief(input: $input) { ${BRIEF_FIELDS} }
  }
`;

const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

async function listAll<T>(run: RunGraphql, query: string, field: string): Promise<T[]> {
  const rows: T[] = [];
  let nextToken: string | null | undefined;
  do {
    const data = (await run(query, { limit: 1000, nextToken })) as Record<string, Connection<T>>;
    const page = data[field];
    rows.push(...page.items.filter((item): item is T => item !== null));
    nextToken = page.nextToken;
  } while (nextToken);
  return rows;
}

export function graphqlStore(run: RunGraphql): BriefStore {
  return {
    async listFavourites() {
      const rows = await listAll<Record<string, unknown>>(run, LIST_FAVOURITES, 'listFavourites');
      return rows.flatMap((row): OwnedFavourite[] => {
        const owner = str(row.owner);
        const code = str(row.code);
        const exchange = str(row.exchange);
        if (!owner || !code || !exchange) return [];
        return [{ owner, code, exchange, name: str(row.name) ?? '' }];
      });
    },

    async listSettings() {
      const rows = await listAll<Record<string, unknown>>(run, LIST_SETTINGS, 'listUserSettings');
      return rows.flatMap((row): OwnedSettings[] => {
        const owner = str(row.owner);
        if (!owner) return [];
        const enabled = row.morningBriefEnabled;
        return [{ owner, eodhdApiKey: str(row.eodhdApiKey), morningBriefEnabled: typeof enabled === 'boolean' ? enabled : null }];
      });
    },

    async saveBrief(owner: string, brief: MorningBrief, expiresAt: number) {
      const input: Record<string, unknown> = {
        id: `${owner}#${brief.date}`,
        owner,
        date: brief.date,
        summary: brief.summary.join('\n'),
        itemsJson: JSON.stringify(brief.items),
        aiJson: brief.ai.length ? JSON.stringify(brief.ai) : null,
        source: brief.source,
        generatedAt: brief.generatedAt,
        expiresAt,
      };
      const existing = (await run(GET_BRIEF, { id: input.id })) as { getMorningBrief: { id: string } | null };
      await run(existing.getMorningBrief ? UPDATE_BRIEF : CREATE_BRIEF, { input });
    },
  };
}
