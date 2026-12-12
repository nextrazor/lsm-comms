import {
  ApiError, UploadAbortedError, buildAuthAssetUrl, createLsmApi, normalizeCalendarEvent, resolveLivekitUrlForDevice,
  type LsmApi, type StagedAttachmentDTO,
} from "@lsm/shared/client";

export { ApiError, UploadAbortedError as MobileUploadAbortedError, buildAuthAssetUrl, normalizeCalendarEvent, resolveLivekitUrlForDevice, type StagedAttachmentDTO as MobileStagedAttachmentDTO };

type MobileApi = {
  [K in keyof LsmApi]: LsmApi[K] extends (...args: infer A) => infer R ? (baseUrl: string, ...args: A) => R : never;
};

const apiCache = new Map<string, LsmApi>();
const getClient = (baseUrl: string): LsmApi => {
  const key = baseUrl.replace(/\/+$/, "");
  let client = apiCache.get(key);
  if (!client) { client = createLsmApi(() => key); apiCache.set(key, client); }
  return client;
};

export const mobileApi: MobileApi = new Proxy({} as MobileApi, {
  get: (_target, prop: string) => (baseUrl: string, ...args: unknown[]) =>
    (getClient(baseUrl) as unknown as Record<string, (...a: unknown[]) => unknown>)[prop](...args),
});
