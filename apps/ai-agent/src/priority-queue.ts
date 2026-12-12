export type SessionTaskPriority = 0 | 1 | 2;

interface QueuedTask {
  coalesceKey?: string;
  run: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

type PriorityBuckets = [QueuedTask[], QueuedTask[], QueuedTask[]];

/** Per-session O(1) 3-bucket priority queue: 0 = floor/lifecycle, 1 = direct wake, 2 = passive/heartbeat. */
export class SessionPriorityQueue {
  private readonly queues = new Map<string, PriorityBuckets>();
  private readonly running = new Set<string>();

  public enqueue(
    sessionId: string,
    priority: SessionTaskPriority,
    run: () => Promise<void>,
    opts?: { coalesceKey?: string; maxPendingForPriority?: number },
  ): Promise<void> {
    let buckets = this.queues.get(sessionId);
    if (!buckets) {
      buckets = [[], [], []];
      this.queues.set(sessionId, buckets);
    }

    if (opts?.coalesceKey) {
      for (let p = 0; p < 3; p++) {
        const idx = buckets[p]!.findIndex((t) => t.coalesceKey === opts.coalesceKey);
        if (idx >= 0) {
          const existing = buckets[p]![idx]!;
          existing.run = run;
          if (priority < p) {
            buckets[p]!.splice(idx, 1);
            buckets[priority]!.push(existing);
          }
          return new Promise<void>((resolve, reject) => {
            const prevResolve = existing.resolve;
            const prevReject = existing.reject;
            existing.resolve = () => {
              prevResolve();
              resolve();
            };
            existing.reject = (err) => {
              prevReject(err);
              reject(err);
            };
          });
        }
      }
    }

    const bucket = buckets[priority]!;
    if (opts?.maxPendingForPriority && opts.maxPendingForPriority > 0) {
      while (bucket.length >= opts.maxPendingForPriority) bucket.shift()?.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      bucket.push({ coalesceKey: opts?.coalesceKey, run, resolve, reject });
      if (!this.running.has(sessionId)) void this.drain(sessionId);
    });
  }

  public async waitIdleAll(): Promise<void> {
    while (this.running.size > 0 || this.queues.size > 0) {
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  private async drain(sessionId: string): Promise<void> {
    if (this.running.has(sessionId)) return;
    this.running.add(sessionId);
    try {
      while (true) {
        const buckets = this.queues.get(sessionId);
        const next = buckets
          ? (buckets[0].shift() ?? buckets[1].shift() ?? buckets[2].shift())
          : undefined;
        if (!next) {
          this.queues.delete(sessionId);
          break;
        }
        try {
          await next.run();
          next.resolve();
        } catch (err) {
          next.reject(err);
        }
      }
    } finally {
      this.running.delete(sessionId);
      const rem = this.queues.get(sessionId);
      if (rem && (rem[0].length || rem[1].length || rem[2].length)) void this.drain(sessionId);
    }
  }
}
