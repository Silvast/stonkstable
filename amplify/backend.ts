import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { ALLOWED_EMAILS_PARAMETER, preSignUp } from './auth/pre-sign-up/resource';
import { morningBrief } from './functions/morning-brief/resource';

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

// Claude on Amazon Bedrock (bedrock-mantle endpoint) for the morning brief's summary
backend.morningBrief.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock-mantle:CreateInference'],
    resources: ['*'],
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
