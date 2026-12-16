import { HttpError } from "../lib/http.js";

const MAX_TRACKED_KEYS = 10_000;

/**
 * In-memory sliding-window rate limiter (per API process). Each key keeps the timestamps of
 * its recent hits; stale keys are pruned lazily so memory stays bounded.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Records a hit and returns `true` while the key is within its budget. */
  tryConsume(key: string, nowMs = Date.now()): boolean {
    const since = nowMs - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > since);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    this.hits.delete(key);
    this.hits.set(key, recent);
    if (this.hits.size > MAX_TRACKED_KEYS) this.prune(nowMs);
    return true;
  }

  /** Throws HTTP 429 once the key exceeds its budget. */
  consumeOrThrow(key: string, message = "Слишком много запросов, попробуйте позже"): void {
    if (!this.tryConsume(key)) throw new HttpError(429, message);
  }

  reset(): void {
    this.hits.clear();
  }

  private prune(nowMs: number): void {
    const since = nowMs - this.windowMs;
    for (const [key, list] of this.hits) {
      if (list.every((ts) => ts <= since)) this.hits.delete(key);
    }
    while (this.hits.size > MAX_TRACKED_KEYS) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
  }
}

const MINUTE_MS = 60_000;

/** Shared limiters for the chat Telegram-style endpoints. */
export const chatRateLimits = {
  botApiMessages: new SlidingWindowRateLimiter(60, MINUTE_MS),
  botCreate: new SlidingWindowRateLimiter(10, MINUTE_MS),
  inviteJoin: new SlidingWindowRateLimiter(20, MINUTE_MS),
  invitePreview: new SlidingWindowRateLimiter(30, MINUTE_MS),
  topicCreate: new SlidingWindowRateLimiter(30, MINUTE_MS),
  /** New drop-in video chats: keyed both per user and per conversation. */
  videoChatStart: new SlidingWindowRateLimiter(5, 5 * MINUTE_MS),
  /** External Feedback API ticket & comment submissions. */
  feedbackSubmit: new SlidingWindowRateLimiter(30, MINUTE_MS),
  feedbackRead: new SlidingWindowRateLimiter(120, MINUTE_MS),
};
