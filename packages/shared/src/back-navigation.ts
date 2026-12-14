/** Priority tiers for back-gesture / hardware-back navigation (higher runs first). */
export const BackPriority = {
  TAB: 50,
  SCREEN: 100,
  SCREEN_MODE: 200,
  CALL: 300,
  OVERLAY: 400,
  MODAL: 500,
} as const;

export type BackPriorityLevel = (typeof BackPriority)[keyof typeof BackPriority] | number;

export const ROOT_BACK_SCOPE = "root";

export type BackHandlerFn = () => boolean;

export interface RegisterBackHandlerOptions {
  scope?: string;
  priority?: BackPriorityLevel;
}

interface BackEntry {
  id: number;
  scope: string;
  priority: number;
  handler: BackHandlerFn;
}

export interface BackStackManager {
  register: (handler: BackHandlerFn, options?: RegisterBackHandlerOptions) => () => void;
  dispatch: (scope?: string) => boolean;
  hasHandlers: (scope?: string) => boolean;
  getHandlerCount: (scope?: string) => number;
  subscribe: (listener: () => void) => () => void;
}

/**
 * Priority-ordered, scoped LIFO stack for hardware/gesture back handling.
 * Higher `priority` always runs before lower `priority`; within the same tier,
 * more recently registered (deeper) handlers run first.
 */
export function createBackStackManager(): BackStackManager {
  let seq = 0;
  const entries = new Map<number, BackEntry>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  return {
    register(handler, options) {
      const id = ++seq;
      const entry: BackEntry = {
        id,
        scope: options?.scope ?? ROOT_BACK_SCOPE,
        priority: options?.priority ?? BackPriority.SCREEN,
        handler,
      };
      entries.set(id, entry);
      notify();
      return () => {
        if (entries.delete(id)) {
          notify();
        }
      };
    },

    dispatch(scope = ROOT_BACK_SCOPE) {
      const matching: BackEntry[] = [];
      for (const entry of entries.values()) {
        if (entry.scope === scope) matching.push(entry);
      }
      matching.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.id - a.id));
      for (const entry of matching) {
        if (!entries.has(entry.id)) continue;
        if (entry.handler()) return true;
      }
      return false;
    },

    hasHandlers(scope = ROOT_BACK_SCOPE) {
      for (const entry of entries.values()) {
        if (entry.scope === scope) return true;
      }
      return false;
    },

    getHandlerCount(scope = ROOT_BACK_SCOPE) {
      let count = 0;
      for (const entry of entries.values()) {
        if (entry.scope === scope) count += 1;
      }
      return count;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const MAX_TAB_HISTORY = 16;

/**
 * Update a bottom-tab back stack when switching from `currentTab` to `nextTab`.
 * Navigating to `homeTab` resets the stack; revisiting a tab deduplicates it to avoid back loops.
 */
export function pushTabHistory<T extends string>(
  history: readonly T[],
  currentTab: T,
  nextTab: T,
  homeTab: T,
): T[] {
  if (nextTab === homeTab) return [];
  if (nextTab === currentTab) return [...history];
  const filtered = history.filter((tab) => tab !== nextTab && tab !== currentTab);
  filtered.push(currentTab);
  return filtered.length > MAX_TAB_HISTORY ? filtered.slice(-MAX_TAB_HISTORY) : filtered;
}

/**
 * Pop the previous tab on back press, falling back to `homeTab` when not already on it.
 * Returns `null` when already on `homeTab` with an empty history (allowing OS app exit).
 */
export function popTabHistory<T extends string>(
  history: readonly T[],
  currentTab: T,
  homeTab: T,
): { nextTab: T; nextHistory: T[] } | null {
  if (history.length > 0) {
    const nextTab = history[history.length - 1];
    if (nextTab !== undefined) {
      return { nextTab, nextHistory: history.slice(0, -1) };
    }
  }
  if (currentTab !== homeTab) {
    return { nextTab: homeTab, nextHistory: [] };
  }
  return null;
}
