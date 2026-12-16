import { useCallback, useEffect, useRef, useState } from "react";
import {
  AUDIO_RECOVERY_RETRY_DELAYS_MS,
  type AudioOutputDeviceInfo,
  type AudioOutputKind,
  type AudioRouteSnapshot,
  buildFallbackAudioDevices,
} from "../audioRouting";
import { ensureBluetoothConnectPermission, openAppPermissionSettings } from "../mediaPermissions";
import {
  getCallAudioRouteState,
  recoverCallAudioRouting,
  selectCallAudioDevice,
  startCallAudioRouting,
  stopCallAudioRouting,
  subscribeCallAudioRouteChanges,
} from "../nativeAudioRouting";
import type { MobileAudioOutputPreference } from "../storage";
import type { MeetingToastInput } from "./useMeetingSession";

export function useCallAudioRouting(onShowToast?: (toast: MeetingToastInput) => void) {
  const audioOutputPrefRef = useRef<MobileAudioOutputPreference>("auto");
  const manualAudioRouteRef = useRef<string | null>(null);
  const audioRecoveryTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  const [activeAudioRoute, setActiveAudioRoute] = useState<string>("speaker");
  const [activeAudioKind, setActiveAudioKind] = useState<AudioOutputKind>("speaker");
  const [audioDevices, setAudioDevices] = useState<AudioOutputDeviceInfo[]>(() =>
    buildFallbackAudioDevices("speaker"),
  );
  const [bluetoothPermissionMissing, setBluetoothPermissionMissing] = useState(false);

  const clearTimers = useCallback(() => {
    for (const t of audioRecoveryTimersRef.current) clearTimeout(t);
    audioRecoveryTimersRef.current = [];
  }, []);

  const applySnapshot = useCallback((snap: AudioRouteSnapshot) => {
    setActiveAudioRoute(snap.activeId);
    setActiveAudioKind(snap.activeKind);
    setAudioDevices(snap.devices);
    setBluetoothPermissionMissing(!snap.hasBluetoothPermission);
  }, []);

  useEffect(() => subscribeCallAudioRouteChanges(applySnapshot), [applySnapshot]);

  const refreshAudioOutputs = useCallback(async () => {
    try {
      const snap = await getCallAudioRouteState();
      applySnapshot(snap);
    } catch {
      /* keep last known state */
    }
  }, [applySnapshot]);

  const startSession = useCallback(
    async (pref: MobileAudioOutputPreference) => {
      audioOutputPrefRef.current = pref;
      manualAudioRouteRef.current = null;
      const snap = await startCallAudioRouting(pref).catch(() => null);
      if (snap) applySnapshot(snap);
      const settleTimer = setTimeout(() => {
        void refreshAudioOutputs();
      }, 650);
      audioRecoveryTimersRef.current.push(settleTimer);
    },
    [applySnapshot, refreshAudioOutputs],
  );

  const stopSession = useCallback(() => {
    clearTimers();
    manualAudioRouteRef.current = null;
    void stopCallAudioRouting();
  }, [clearTimers]);

  const selectAudioRoute = useCallback(
    async (deviceId: string) => {
      manualAudioRouteRef.current = deviceId;
      try {
        const snap = await selectCallAudioDevice(deviceId);
        applySnapshot(snap);
      } catch {
        onShowToastRef.current?.({
          title: "Не удалось переключить вывод звука",
          kind: "warning",
        });
      }
    },
    [applySnapshot],
  );

  const requestBluetoothPermission = useCallback(async () => {
    const status = await ensureBluetoothConnectPermission();
    if (status === "granted") {
      setBluetoothPermissionMissing(false);
      const snap = await recoverCallAudioRouting(
        audioOutputPrefRef.current,
        manualAudioRouteRef.current,
      ).catch(() => null);
      if (snap) applySnapshot(snap);
      return;
    }
    onShowToastRef.current?.({
      title: "Нужен доступ к Bluetooth",
      body: "Разрешите «Устройства поблизости» в настройках Android, чтобы выбирать Bluetooth-гарнитуры.",
      kind: "warning",
      actionLabel: "Настройки",
      onAction: () => void openAppPermissionSettings(),
    });
  }, [applySnapshot]);

  const recoverAfterInterruption = useCallback(async () => {
    clearTimers();
    const snap = await recoverCallAudioRouting(
      audioOutputPrefRef.current,
      manualAudioRouteRef.current,
    ).catch(() => null);
    if (snap) applySnapshot(snap);
    for (const delayMs of AUDIO_RECOVERY_RETRY_DELAYS_MS) {
      const id = setTimeout(() => {
        void refreshAudioOutputs();
      }, delayMs);
      audioRecoveryTimersRef.current.push(id);
    }
  }, [applySnapshot, clearTimers, refreshAudioOutputs]);

  return {
    activeAudioRoute,
    activeAudioKind,
    audioDevices,
    bluetoothPermissionMissing,
    startSession,
    stopSession,
    refreshAudioOutputs,
    selectAudioRoute,
    requestBluetoothPermission,
    recoverAfterInterruption,
  };
}
