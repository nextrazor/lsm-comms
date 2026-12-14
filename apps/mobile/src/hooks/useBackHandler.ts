import {
  type BackHandlerFn,
  BackPriority,
  type BackPriorityLevel,
  createBackStackManager,
  ROOT_BACK_SCOPE,
} from "@lsm/shared/client";
import { createContext, useCallback, useContext, useEffect, useId, useRef } from "react";
import { BackHandler } from "react-native";

export { BackPriority };

const mobileBackManager = createBackStackManager();

const BackScopeContext = createContext<string>(ROOT_BACK_SCOPE);

export const BackScopeProvider = BackScopeContext.Provider;

/**
 * Provides an isolated back-handler scope for a React Native `<Modal>` so in-tree
 * overlays/modes inside the modal intercept Android back presses before the modal closes.
 */
export function useBackScopeModalClose(onClose: () => void): {
  scopeId: string;
  handleRequestClose: () => void;
} {
  const scopeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const handleRequestClose = useCallback(() => {
    if (!mobileBackManager.dispatch(scopeId)) {
      onCloseRef.current();
    }
  }, [scopeId]);

  return { scopeId, handleRequestClose };
}

/**
 * Registers a priority-ordered handler in the active back scope (root Activity or enclosing Modal).
 * Uses a ref for `handler` so closure updates never reorder the stack.
 */
export function useBackHandler(
  handler: BackHandlerFn,
  options?: { enabled?: boolean; priority?: BackPriorityLevel },
): void {
  const scope = useContext(BackScopeContext);
  const enabled = options?.enabled ?? true;
  const priority = options?.priority ?? BackPriority.SCREEN;
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return mobileBackManager.register(() => handlerRef.current(), { scope, priority });
  }, [enabled, priority, scope]);
}

/**
 * Mounts the single root Android hardware/gesture back listener for the Activity.
 * Call once at the top level of `AppContent`.
 */
export function useRootBackHandler(): void {
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () =>
      mobileBackManager.dispatch(ROOT_BACK_SCOPE),
    );
    return () => sub.remove();
  }, []);
}
