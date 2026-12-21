import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/morning-brief';
import { fetchEodhdBars, runMorningBrief } from './run';
import { RunGraphql, graphqlStore } from './graphqlStore';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const client = generateClient({ authMode: 'iam' });

const runGraphql: RunGraphql = async (query, variables) => {
  const result = (await client.graphql({ query, variables })) as { data?: unknown; errors?: readonly { message: string }[] };
  if (result.errors?.length) throw new Error(result.errors.map(error => error.message).join('; '));
  return result.data;
};

export const handler = async () => {
  const result = await runMorningBrief(graphqlStore(runGraphql), fetchEodhdBars);
  console.log(
    `Morning brief: ${result.favourites} favourites for ${result.users} users, ${result.briefs} briefs written, ${result.skipped.length} skipped`,
    result.skipped.map(s => s.reason),
  );
  return result;
};
