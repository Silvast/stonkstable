import { type ClientSchema, a, defineData } from '@aws-amplify/backend';

const schema = a.schema({
  Favourite: a
    .model({
      code: a.string().required(),
      exchange: a.enum(['US', 'HE', 'LSE']),
      name: a.string(),
      currency: a.string(),
      addedAt: a.datetime(),
    })
    .authorization((allow) => [allow.owner()]),

  Trade: a
    .model({
      // the app's own trade id, kept so undo and edits stay stable across devices
      tradeId: a.string().required(),
      instrument: a.string().required(),
      instrumentUrl: a.string(),
      account: a.string(),
      quantity: a.float().required(),
      currency: a.string().required(),
      openPrice: a.float().required(),
      openCommission: a.float(),
      // 'YYYY-MM-DD' kept as plain strings: older local trades can have an empty date
      openDate: a.string(),
      closePrice: a.float(),
      closeCommission: a.float(),
      closeDate: a.string(),
      priceNow: a.float(),
      note: a.string(),
      loggedAt: a.datetime(),
    })
    .authorization((allow) => [allow.owner()]),

  UserSettings: a
    .model({
      eodhdApiKey: a.string(),
      tradeGoalAmount: a.float(),
      // 'percent' for a per-trade percent goal, empty for a total in euros
      tradeGoalType: a.string(),
      tradeGoalSince: a.string(),
      tradeGoalLabel: a.string(),
    })
    .authorization((allow) => [allow.owner()]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
