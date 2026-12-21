import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/morning-brief';
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import { fetchEodhdBars, runMorningBrief } from './run';
import { RunGraphql, graphqlStore } from './graphqlStore';
import { DEFAULT_MODELS, Explain, makeExplain } from './explain';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const client = generateClient({ authMode: 'iam' });

const runGraphql: RunGraphql = async (query, variables) => {
  const result = (await client.graphql({ query, variables })) as { data?: unknown; errors?: readonly { message: string }[] };
  if (result.errors?.length) throw new Error(result.errors.map(error => error.message).join('; '));
  return result.data;
};

// Claude on Amazon Bedrock, signed with the function's own IAM role (no keys).
// MORNING_BRIEF_MODEL: comma-separated model IDs tried in order, or 'off' for the
// rule-based brief only.
const modelSetting = process.env.MORNING_BRIEF_MODEL?.trim();
const models = modelSetting ? modelSetting.split(',').map(model => model.trim()).filter(Boolean) : DEFAULT_MODELS;
const explain: Explain | undefined = modelSetting === 'off'
  ? undefined
  : makeExplain(new AnthropicBedrockMantle({ awsRegion: process.env.MORNING_BRIEF_REGION || process.env.AWS_REGION, timeout: 60_000 }), models);

export const handler = async () => {
  const result = await runMorningBrief(graphqlStore(runGraphql), fetchEodhdBars, new Date(), explain);
  console.log(
    `Morning brief: ${result.favourites} favourites for ${result.users} users, ${result.briefs} briefs written ` +
      `(${result.aiFailures} without the model summary), ${result.skipped.length} skipped`,
    result.skipped.map(s => s.reason),
  );
  return result;
};
