/** Minimal logger contract shared by Fastify's `app.log` and `console`-like sinks. */
export interface WarnLogger {
  warn: (obj: unknown, msg: string) => void;
}

const fallbackLogger: WarnLogger = {
  warn: (obj, msg) => console.warn(`[async] ${msg}`, obj),
};

/**
 * Runs a background promise without awaiting it while ALWAYS attaching a rejection handler,
 * so a failing side effect can never surface as an `unhandledRejection` and crash the process.
 */
export function fireAndForget(
  promise: Promise<unknown>,
  log: WarnLogger | undefined,
  label: string,
  meta?: Record<string, unknown>,
): void {
  promise.catch((err: unknown) => {
    (log ?? fallbackLogger).warn({ err, ...meta }, `Background task failed: ${label}`);
  });
}
