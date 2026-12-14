import * as Network from "expo-network";
import { useEffect, useState } from "react";

interface MobileNetworkStatus {
  isConnected: boolean;
  isInternetReachable: boolean | null;
  type: Network.NetworkStateType;
}

/**
 * Treat LAN/corporate VPN networks with `isConnected === true` as connected even when
 * public internet reachability probe (`isInternetReachable`) is false on self-hosted setups.
 */
export function normalizeNetworkState(state: Network.NetworkState): MobileNetworkStatus {
  const type = state.type ?? Network.NetworkStateType.UNKNOWN;
  const isConnected = state.isConnected !== false && type !== Network.NetworkStateType.NONE;
  const isInternetReachable =
    typeof state.isInternetReachable === "boolean" ? state.isInternetReachable : null;
  return { isConnected, isInternetReachable, type };
}

async function getNetworkStatusAsync(): Promise<MobileNetworkStatus> {
  try {
    const state = await Network.getNetworkStateAsync();
    return normalizeNetworkState(state);
  } catch {
    return {
      isConnected: true,
      isInternetReachable: null,
      type: Network.NetworkStateType.UNKNOWN,
    };
  }
}

async function getIsConnectedAsync(): Promise<boolean> {
  const status = await getNetworkStatusAsync();
  return status.isConnected;
}

function addNetworkChangeListener(
  listener: (connected: boolean, status: MobileNetworkStatus) => void,
): () => void {
  try {
    const sub = Network.addNetworkStateListener((event) => {
      const normalized = normalizeNetworkState(event);
      listener(normalized.isConnected, normalized);
    });
    return () => {
      try {
        sub.remove();
      } catch {
        /* ignore */
      }
    };
  } catch {
    return () => {};
  }
}

export function useNetworkConnected(): boolean {
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    let active = true;
    void getIsConnectedAsync().then((next) => {
      if (active) setConnected(next);
    });
    const unsubscribe = addNetworkChangeListener((next) => {
      if (active) setConnected(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return connected;
}
