import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { ALLOWED_EMAILS_PARAMETER, preSignUp } from './auth/pre-sign-up/resource';
import { ANTHROPIC_KEY_PARAMETER, BERGET_KEY_PARAMETER, morningBrief } from './functions/morning-brief/resource';

const backend = defineBackend({
  auth,
  data,
  preSignUp,
  morningBrief,
});

// old briefs disappear on their own after expiresAt
backend.data.resources.cfnResources.amplifyDynamoDbTables['MorningBrief'].timeToLiveAttribute = {
  attributeName: 'expiresAt',
  enabled: true,
};

// the optional model API keys for the morning brief's summary
const morningBriefLambda = backend.morningBrief.resources.lambda;
const briefStack = Stack.of(morningBriefLambda);
morningBriefLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['ssm:GetParameter'],
    resources: [BERGET_KEY_PARAMETER, ANTHROPIC_KEY_PARAMETER].map(
      name => `arn:aws:ssm:${briefStack.region}:${briefStack.account}:parameter${name}`
    ),
  })
);

const preSignUpLambda = backend.preSignUp.resources.lambda;
const { region, account } = Stack.of(preSignUpLambda);

preSignUpLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['ssm:GetParameter'],
    resources: [`arn:aws:ssm:${region}:${account}:parameter${ALLOWED_EMAILS_PARAMETER}`],
  })
);
