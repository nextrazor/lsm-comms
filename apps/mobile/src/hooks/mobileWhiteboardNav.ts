import { useCallback, useEffect, useState } from "react";

type SlugListener = (slug: string) => void;

let pendingSlug: string | null = null;
const listeners = new Set<SlugListener>();

export function emitPendingWhiteboardSlug(slug: string): void {
  const clean = slug.trim();
  if (!clean) return;
  pendingSlug = clean;
  for (const fn of listeners) fn(clean);
}

function consumePendingWhiteboardSlug(): string | null {
  const cur = pendingSlug;
  pendingSlug = null;
  return cur;
}

export function usePendingWhiteboardSlug(onSlug: (slug: string) => void): void {
  const [tick, setTick] = useState(0);
  const handle = useCallback(
    (s: string) => {
      onSlug(s);
      setTick((n) => n + 1);
    },
    [onSlug],
  );
  useEffect(() => {
    void tick;
    const initial = consumePendingWhiteboardSlug();
    if (initial) handle(initial);
    listeners.add(handle);
    return () => {
      listeners.delete(handle);
    };
  }, [handle, tick]);
}
