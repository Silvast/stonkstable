import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/morning-brief';
import { GetParameterCommand, ParameterNotFound, SSMClient } from '@aws-sdk/client-ssm';
import Anthropic from '@anthropic-ai/sdk';
import { fetchEodhdBars, runMorningBrief } from './run';
import { RunGraphql, graphqlStore } from './graphqlStore';
import { BERGET_MODELS, CLAUDE_MODELS, Explain, bergetAsk, bergetClient, claudeAsk, makeExplain } from './explain';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const client = generateClient({ authMode: 'iam' });

const runGraphql: RunGraphql = async (query, variables) => {
  const result = (await client.graphql({ query, variables })) as { data?: unknown; errors?: readonly { message: string }[] };
  if (result.errors?.length) throw new Error(result.errors.map(error => error.message).join('; '));
  return result.data;
};

const ssm = new SSMClient();

/** An API key saved in SSM under the parameter named by this env var, or null when there is none. */
async function loadKey(envVar: string): Promise<string | null> {
  const name = process.env[envVar];
  if (!name) return null;
  try {
    const { Parameter } = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    return Parameter?.Value?.trim() || null;
  } catch (err) {
    if (!(err instanceof ParameterNotFound)) console.error(`Could not read ${name}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

// One summary per saved key, shown one under the other: Berget.ai first, then Claude.
// MORNING_BRIEF_MODEL=off writes the rule-based brief only.
async function chooseExplainers(): Promise<Explain[]> {
  if (process.env.MORNING_BRIEF_MODEL?.trim() === 'off') return [];
  const [bergetKey, anthropicKey] = await Promise.all([loadKey('BERGET_KEY_PARAMETER'), loadKey('ANTHROPIC_KEY_PARAMETER')]);
  const explainers: Explain[] = [];
  if (bergetKey) explainers.push(makeExplain(bergetAsk(bergetClient(bergetKey)), BERGET_MODELS));
  if (anthropicKey) explainers.push(makeExplain(claudeAsk(new Anthropic({ apiKey: anthropicKey, timeout: 60_000 })), CLAUDE_MODELS));
  if (!explainers.length) console.log('No model API key saved, writing the rule-based brief only');
  return explainers;
}

export const handler = async () => {
  const result = await runMorningBrief(graphqlStore(runGraphql), fetchEodhdBars, new Date(), await chooseExplainers());
  console.log(
    `Morning brief: ${result.favourites} favourites for ${result.users} users, ${result.briefs} briefs written ` +
      `(${result.aiFailures} model summaries failed), ${result.skipped.length} skipped`,
    result.skipped.map(s => s.reason),
  );
  return result;
};
