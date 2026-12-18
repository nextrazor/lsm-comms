import { contextBridge, ipcRenderer } from "electron";
import type { UpdaterState } from "./updater";

/** Subscribe to an Electron IPC channel with optional runtime payload validation. */
export function onChannel<T = void>(
  channel: string,
  cb: (arg: T) => void,
  guard?: (v: unknown) => v is T,
): () => void {
  if (typeof cb !== "function") return () => {};
  const fn = (_e: Electron.IpcRendererEvent, arg: unknown) => {
    if (!guard || guard(arg)) cb(arg as T);
  };
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

const BRIDGES: Record<string, [string, Record<string, unknown>]> = {
  "/connect.html": [
    "lsmConnect",
    {
      getState: () => ipcRenderer.invoke("desktop:get-connect-state"),
      testServer: (url: string) => ipcRenderer.invoke("desktop:test-server-url", url),
      saveAndConnect: (url: string) => ipcRenderer.invoke("desktop:set-server-url", url),
      retryConnect: () => ipcRenderer.invoke("desktop:retry-connect"),
      closeWindow: () => ipcRenderer.invoke("desktop:close-connect-window"),
    },
  ],
  "/updater.html": [
    "lsmUpdater",
    {
      getState: () => ipcRenderer.invoke("desktop:updater-get-state"),
      checkNow: () => ipcRenderer.invoke("desktop:check-updates"),
      download: () => ipcRenderer.invoke("desktop:updater-download"),
      install: () => ipcRenderer.invoke("desktop:updater-install"),
      close: () => ipcRenderer.invoke("desktop:updater-close"),
      onState: (cb: (state: UpdaterState) => void) => onChannel("desktop:updater-state", cb),
    },
  ],
  "/screen-picker.html": [
    "lsmScreenPicker",
    {
      getSources: () => ipcRenderer.invoke("desktop:get-screen-sources"),
      openSystemSettings: () => ipcRenderer.invoke("desktop:open-screen-privacy"),
      resetPermission: () => ipcRenderer.invoke("desktop:reset-os-screen-permission"),
      relaunchApp: () => ipcRenderer.invoke("desktop:relaunch-app"),
      selectSource: (sourceId: string, withSystemAudio: boolean, presetId?: string) =>
        ipcRenderer.invoke("desktop:select-screen-source", { sourceId, withSystemAudio, presetId }),
      cancel: () => ipcRenderer.invoke("desktop:cancel-screen-source"),
    },
  ],
};

let dialogBridgeRegistered = false;

/** Expose the matching local dialog bridge (`lsmConnect`, `lsmUpdater`, or `lsmScreenPicker`) on `file:` dialog pages. */
export function registerDialogBridges(): void {
  if (dialogBridgeRegistered) return;
  if (typeof location === "undefined" || location.protocol !== "file:") return;
  for (const [suffix, [key, api]] of Object.entries(BRIDGES)) {
    if (location.pathname.endsWith(suffix)) {
      dialogBridgeRegistered = true;
      contextBridge.exposeInMainWorld(key, api);
      break;
    }
  }
}

registerDialogBridges();
