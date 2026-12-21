import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/morning-brief';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import { GetParameterCommand, ParameterNotFound, SSMClient } from '@aws-sdk/client-ssm';
import { fetchEodhdBars, runMorningBrief } from './run';
import { RunGraphql, graphqlStore } from './graphqlStore';
import { ANTHROPIC_API_MODELS, DEFAULT_MODELS, Explain, makeExplain } from './explain';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const client = generateClient({ authMode: 'iam' });

const runGraphql: RunGraphql = async (query, variables) => {
  const result = (await client.graphql({ query, variables })) as { data?: unknown; errors?: readonly { message: string }[] };
  if (result.errors?.length) throw new Error(result.errors.map(error => error.message).join('; '));
  return result.data;
};

const ssm = new SSMClient();

/** The Anthropic API key saved in SSM, or null when there is none. */
async function loadAnthropicKey(): Promise<string | null> {
  const name = process.env.ANTHROPIC_KEY_PARAMETER;
  if (!name) return null;
  try {
    const { Parameter } = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    return Parameter?.Value?.trim() || null;
  } catch (err) {
    if (!(err instanceof ParameterNotFound)) console.error('Could not read the Anthropic API key:', err instanceof Error ? err.message : err);
    return null;
  }
}

// MORNING_BRIEF_MODEL: comma-separated model IDs tried in order, or 'off' for the
// rule-based brief only. Without it: Anthropic's API when a key is saved, else Bedrock
// (signed with the function's IAM role).
async function chooseExplain(): Promise<Explain | undefined> {
  const setting = process.env.MORNING_BRIEF_MODEL?.trim();
  if (setting === 'off') return undefined;
  const chosen = setting ? setting.split(',').map(model => model.trim()).filter(Boolean) : null;

  const apiKey = await loadAnthropicKey();
  if (apiKey) return makeExplain(new Anthropic({ apiKey, timeout: 60_000 }), chosen ?? ANTHROPIC_API_MODELS);

  const bedrock = new AnthropicBedrockMantle({ awsRegion: process.env.MORNING_BRIEF_REGION || process.env.AWS_REGION, timeout: 60_000 });
  return makeExplain(bedrock, chosen ?? DEFAULT_MODELS);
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
