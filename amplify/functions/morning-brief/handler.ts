import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/morning-brief';
import { GetParameterCommand, ParameterNotFound, SSMClient } from '@aws-sdk/client-ssm';
import { fetchEodhdBars, runMorningBrief } from './run';
import { RunGraphql, graphqlStore } from './graphqlStore';
import { DEFAULT_MODELS, Explain, bergetClient, makeExplain } from './explain';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const client = generateClient({ authMode: 'iam' });

const runGraphql: RunGraphql = async (query, variables) => {
  const result = (await client.graphql({ query, variables })) as { data?: unknown; errors?: readonly { message: string }[] };
  if (result.errors?.length) throw new Error(result.errors.map(error => error.message).join('; '));
  return result.data;
};

const ssm = new SSMClient();

/** The Berget.ai API key saved in SSM, or null when there is none. */
async function loadApiKey(): Promise<string | null> {
  const name = process.env.BERGET_KEY_PARAMETER;
  if (!name) return null;
  try {
    const { Parameter } = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    return Parameter?.Value?.trim() || null;
  } catch (err) {
    if (!(err instanceof ParameterNotFound)) console.error('Could not read the Berget API key:', err instanceof Error ? err.message : err);
    return null;
  }
}

// MORNING_BRIEF_MODEL: comma-separated Berget model IDs tried in order, or 'off' for the
// rule-based brief only. Without a saved key the brief is rule-based too.
async function chooseExplain(): Promise<Explain | undefined> {
  const setting = process.env.MORNING_BRIEF_MODEL?.trim();
  if (setting === 'off') return undefined;
  const apiKey = await loadApiKey();
  if (!apiKey) {
    console.log('No Berget API key saved, writing the rule-based brief only');
    return undefined;
  }
  const chosen = setting ? setting.split(',').map(model => model.trim()).filter(Boolean) : DEFAULT_MODELS;
  return makeExplain(bergetClient(apiKey), chosen);
}

export const handler = async () => {
  const result = await runMorningBrief(graphqlStore(runGraphql), fetchEodhdBars, new Date(), await chooseExplain());
  console.log(
    `Morning brief: ${result.favourites} favourites for ${result.users} users, ${result.briefs} briefs written ` +
      `(${result.aiFailures} without the model summary), ${result.skipped.length} skipped`,
    result.skipped.map(s => s.reason),
  );
  return result;
};
