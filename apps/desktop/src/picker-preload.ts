import { contextBridge, ipcRenderer } from "electron";

export interface ScreenSourceItem {
  id: string;
  name: string;
  kind: "screen" | "window";
  thumbnailDataUrl: string;
  appIconDataUrl: string | null;
}

export interface ScreenSourcesResponse {
  sources: ScreenSourceItem[];
  permissionError: string | null;
  platform: string;
  selectedPreset?: string;
}

contextBridge.exposeInMainWorld("lsmScreenPicker", {
  getSources: (): Promise<ScreenSourcesResponse> => ipcRenderer.invoke("desktop:get-screen-sources"),
  openSystemSettings: (): Promise<void> => ipcRenderer.invoke("desktop:open-screen-privacy"),
  selectSource: (sourceId: string, withSystemAudio: boolean, presetId?: string): Promise<void> =>
    ipcRenderer.invoke("desktop:select-screen-source", { sourceId, withSystemAudio, presetId }),
  cancel: (): Promise<void> => ipcRenderer.invoke("desktop:cancel-screen-source"),
});
