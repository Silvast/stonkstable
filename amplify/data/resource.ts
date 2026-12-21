import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import { morningBrief } from '../functions/morning-brief/resource';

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
      // the weekday morning brief; empty counts as on
      morningBriefEnabled: a.boolean(),
    })
    .authorization((allow) => [allow.owner()]),

  // Written by the scheduled morning-brief function, one row per user per day.
  // The id is '<owner>#<date>' so a rerun on the same day replaces the row.
  MorningBrief: a
    .model({
      // Declared so the function can set it: an implicit owner field is left out of
      // the create input. Users can only read it, never hand a brief to someone else.
      owner: a.string().authorization((allow) => [allow.owner().to(['read', 'delete'])]),
      date: a.string().required(),
      summary: a.string(),
      itemsJson: a.string(),
      // the model's explanation (overview + per-stock notes), empty when it failed or is off
      aiJson: a.string(),
      source: a.string(),
      generatedAt: a.datetime(),
      // epoch seconds; DynamoDB removes the row after this (TTL set in backend.ts)
      expiresAt: a.integer(),
    })
    .authorization((allow) => [allow.owner().to(['read', 'delete'])]),
})
  // lets the scheduled function read every user's favourites and settings and write their briefs
  .authorization((allow) => [allow.resource(morningBrief)]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
