import { z } from "zod";
import * as C from "./constants.js";

const devicePrefFields = {
  notifyMessages: z.boolean().optional(),
  notifyCalls: z.boolean().optional(),
  notifyMail: z.boolean().optional(),
  notifyMeetings: z.boolean().optional(),
  privacyHideContent: z.boolean().optional(),
};

export const registerDeviceTokenSchema = z.object({
  platform: z.enum(C.DEVICE_PLATFORMS),
  token: z.string().trim().min(8).max(512),
  deviceLabel: z.string().trim().max(120).optional(),
  appVersion: z.string().trim().max(40).optional(),
  ...devicePrefFields,
});

export const updateDeviceTokenSchema = z.object({
  deviceLabel: z.string().trim().min(1).max(120).optional(),
  ...devicePrefFields,
});

export const deleteDeviceTokenSchema = z.object({
  token: z.string().trim().max(512).optional(),
  id: z.string().uuid().optional(),
});

export const clientPresenceStateSchema = z.object({
  focused: z.boolean(),
  pushEndpoint: z.string().trim().max(2048).nullable().optional(),
  deviceToken: z.string().trim().max(512).nullable().optional(),
  clientType: z.enum(["web", "pwa", "desktop", "mobile"]).optional(),
  activeConversationId: z.string().trim().max(128).nullable().optional(),
});

const pushPreferencesFields = {
  deviceLabel: z.string().trim().min(1).max(120),
  notifyMessages: z.boolean(),
  notifyCalls: z.boolean(),
  notifyMail: z.boolean(),
  notifyMeetings: z.boolean(),
  privacyHideContent: z.boolean(),
};
export const updatePushPreferencesSchema = z.object(pushPreferencesFields).partial();
export const upsertPushSubscriptionSchema = updatePushPreferencesSchema.extend({
  endpoint: z.string().url().max(2048),
  keys: z.object({ p256dh: z.string().min(16).max(512), auth: z.string().min(8).max(256) }),
});
export const deletePushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).optional(),
  id: z.string().uuid().optional(),
});
