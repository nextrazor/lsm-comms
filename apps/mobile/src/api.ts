import {
  ApiError,
  buildAuthAssetUrl,
  createLsmApi,
  type LsmApi,
  resolveLivekitUrlForDevice,
} from "@lsm/shared/client";

export { ApiError, buildAuthAssetUrl, resolveLivekitUrlForDevice };

type MobileApi = {
  [K in keyof LsmApi]: LsmApi[K] extends (...args: infer A) => infer R
    ? (baseUrl: string, ...args: A) => R
    : never;
};

const apiCache = new Map<string, LsmApi>();
const getClient = (baseUrl: string): LsmApi => {
  const key = baseUrl.replace(/\/+$/, "");
  let client = apiCache.get(key);
  if (!client) {
    client = createLsmApi(() => key);
    apiCache.set(key, client);
  }
  return client;
};

export const mobileApi: MobileApi = new Proxy({} as MobileApi, {
  get:
    (_target, prop: string) =>
    (baseUrl: string, ...args: unknown[]) => {
      const fn = (getClient(baseUrl) as unknown as Record<string, (...a: unknown[]) => unknown>)[
        prop
      ];
      if (typeof fn !== "function") {
        throw new TypeError(`mobileApi.${prop} is not a function`);
      }
      return fn(...args);
    },
});
