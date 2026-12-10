import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { unwrap } from './amplify';
import { MorningBrief, parseStoredBrief } from './morningBrief';

const client = () => generateClient<Schema>();

/** The newest morning brief for the signed-in user, or null when there is none. */
export async function loadLatestBrief(): Promise<MorningBrief | null> {
  const briefs = client().models.MorningBrief;
  const rows: Parameters<typeof parseStoredBrief>[0][] = [];
  let nextToken: string | null | undefined = undefined;

  do {
    const result: Awaited<ReturnType<typeof briefs.list>> = await briefs.list({ nextToken });
    rows.push(...unwrap(result));
    nextToken = result.nextToken;
  } while (nextToken);

  const parsed = rows.map(parseStoredBrief).filter((brief): brief is MorningBrief => brief !== null);
  parsed.sort((a, b) => b.date.localeCompare(a.date));
  return parsed[0] ?? null;
}
