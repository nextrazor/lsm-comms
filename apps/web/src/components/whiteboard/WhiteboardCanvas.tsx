import type { BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  createStickyNoteElements,
  createWhiteboardTemplateElements,
  type WhiteboardDetailDTO,
  type WhiteboardElementRecord,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { Loader2 } from "lucide-react";
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  type ExcalidrawModule,
  loadExcalidrawModule,
  toExcalidrawAppState,
  toOrderedElements,
  toWhiteboardRecords,
} from "./excalidrawRuntime";

const EXCALIDRAW_UI_OPTIONS = {
  canvasActions: {
    saveToActiveFile: false,
    loadScene: false,
    export: false,
    toggleTheme: null,
  },
} as const;

export interface WhiteboardCanvasHandle {
  insertStickyNote: (opts?: { background?: string; stroke?: string; text?: string }) => void;
  insertTemplate: (templateId: WhiteboardTemplateId) => void;
  setLaserTool: () => void;
  exportPngBlob: () => Promise<Blob>;
  exportSvgBlob: () => Promise<Blob>;
  fitContent: () => void;
}

export interface WhiteboardCanvasProps {
  board: WhiteboardDetailDTO;
  theme: "dark" | "light";
  readOnly: boolean;
  isCollaborating?: boolean;
  onApiReady: (api: ExcalidrawImperativeAPI | null) => void;
  onSceneChange: (
    elements: readonly WhiteboardElementRecord[],
    files: Record<string, { id: string; mimeType: string; dataURL: string }>,
  ) => void;
  onPointerUpdate?: (
    x: number,
    y: number,
    button: "up" | "down",
    tool: "pointer" | "laser",
  ) => void;
  onScrollChange?: (scrollX: number, scrollY: number, zoom: number) => void;
}

export const WhiteboardCanvas = memo(
  forwardRef<WhiteboardCanvasHandle, WhiteboardCanvasProps>(function WhiteboardCanvas(
    {
      board,
      theme,
      readOnly,
      isCollaborating = true,
      onApiReady,
      onSceneChange,
      onPointerUpdate,
      onScrollChange,
    },
    ref,
  ) {
    const [mod, setMod] = useState<ExcalidrawModule | null>(null);
    const [loadErr, setLoadErr] = useState<string | null>(null);
    const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
    const onApiReadyRef = useRef(onApiReady);
    onApiReadyRef.current = onApiReady;
    const onSceneChangeRef = useRef(onSceneChange);
    onSceneChangeRef.current = onSceneChange;
    const onPointerUpdateRef = useRef(onPointerUpdate);
    onPointerUpdateRef.current = onPointerUpdate;
    const onScrollChangeRef = useRef(onScrollChange);
    onScrollChangeRef.current = onScrollChange;
    const initialDataCacheRef = useRef<{
      boardId: string;
      data: {
        elements: ReturnType<typeof toOrderedElements>;
        appState: ReturnType<typeof toExcalidrawAppState>;
        scrollToContent: boolean;
      };
    } | null>(null);

    if (initialDataCacheRef.current?.boardId !== board.id) {
      initialDataCacheRef.current = {
        boardId: board.id,
        data: {
          elements: toOrderedElements(board.elements),
          appState: toExcalidrawAppState(board.appState, theme),
          scrollToContent: board.elements.length > 0,
        },
      };
    }
    const initialData = initialDataCacheRef.current.data;

    const handleExcalidrawApi = useCallback((api: ExcalidrawImperativeAPI) => {
      apiRef.current = api;
      onApiReadyRef.current(api);
    }, []);

    const handleExcalidrawChange = useCallback(
      (
        elements: Parameters<typeof toWhiteboardRecords>[0],
        _appState: unknown,
        files: BinaryFiles,
      ) => {
        const simplifiedFiles: Record<string, { id: string; mimeType: string; dataURL: string }> =
          {};
        for (const [k, f] of Object.entries(files)) {
          if (f?.id && f.dataURL) {
            simplifiedFiles[k] = {
              id: f.id,
              mimeType: f.mimeType,
              dataURL: f.dataURL,
            };
          }
        }
        onSceneChangeRef.current(toWhiteboardRecords(elements), simplifiedFiles);
      },
      [],
    );

    const handleExcalidrawPointerUpdate = useCallback(
      (payload: {
        pointer: { x: number; y: number; tool: "pointer" | "laser" };
        button: "up" | "down";
      }) => {
        onPointerUpdateRef.current?.(
          payload.pointer.x,
          payload.pointer.y,
          payload.button,
          payload.pointer.tool,
        );
      },
      [],
    );

    const handleExcalidrawScrollChange = useCallback(
      (scrollX: number, scrollY: number, zoom: { value: number }) => {
        onScrollChangeRef.current?.(scrollX, scrollY, zoom.value);
      },
      [],
    );

    useEffect(() => {
      let active = true;
      void loadExcalidrawModule()
        .then((loaded) => {
          if (active) setMod(loaded);
        })
        .catch((err) => {
          if (active) {
            setLoadErr(err instanceof Error ? err.message : "Не удалось загрузить холст");
          }
        });
      return () => {
        active = false;
      };
    }, []);

    useEffect(() => {
      return () => {
        apiRef.current = null;
        onApiReadyRef.current(null);
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        insertStickyNote: (opts) => {
          const api = apiRef.current;
          if (!api || !mod) return;
          const st = api.getAppState();
          const zoom = st.zoom.value || 1;
          const cx = -st.scrollX + st.width / (2 * zoom) - 95;
          const cy = -st.scrollY + st.height / (2 * zoom) - 75;
          const notes = createStickyNoteElements({
            x: Math.round(cx),
            y: Math.round(cy),
            backgroundColor: opts?.background,
            strokeColor: opts?.stroke,
            text: opts?.text,
          });
          const merged = [...api.getSceneElementsIncludingDeleted(), ...toOrderedElements(notes)];
          api.updateScene({
            elements: merged,
            captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
          });
        },
        insertTemplate: (templateId) => {
          const api = apiRef.current;
          if (!api || !mod || templateId === "blank") return;
          const st = api.getAppState();
          const zoom = st.zoom.value || 1;
          const ox = Math.round(-st.scrollX + st.width / (2 * zoom) - 340);
          const oy = Math.round(-st.scrollY + st.height / (2 * zoom) - 180);
          const tplEls = toOrderedElements(
            createWhiteboardTemplateElements(templateId, { originX: ox, originY: oy }),
          );
          const merged = [...api.getSceneElementsIncludingDeleted(), ...tplEls];
          api.updateScene({
            elements: merged,
            captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
          });
          window.requestAnimationFrame(() => {
            api.scrollToContent(tplEls, { fitToContent: true, animate: true });
          });
        },
        setLaserTool: () => {
          apiRef.current?.setActiveTool({ type: "laser" });
        },
        exportPngBlob: async () => {
          const api = apiRef.current;
          if (!api || !mod) throw new Error("Холст ещё загружается");
          return mod.exportToBlob({
            elements: api.getSceneElements(),
            appState: {
              ...api.getAppState(),
              exportWithDarkMode: theme === "dark",
              exportBackground: true,
            },
            files: api.getFiles(),
            mimeType: "image/png",
          });
        },
        exportSvgBlob: async () => {
          const api = apiRef.current;
          if (!api || !mod) throw new Error("Холст ещё загружается");
          const svgEl = await mod.exportToSvg({
            elements: api.getSceneElements(),
            appState: {
              ...api.getAppState(),
              exportWithDarkMode: theme === "dark",
              exportBackground: true,
            },
            files: api.getFiles(),
          });
          const xml = new XMLSerializer().serializeToString(svgEl);
          return new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
        },
        fitContent: () => {
          const api = apiRef.current;
          if (!api) return;
          api.scrollToContent(undefined, { fitToContent: true, animate: true });
        },
      }),
      [mod, theme],
    );

    if (loadErr) {
      return (
        <div className="flex h-full w-full items-center justify-center p-6 text-sm text-rose-400">
          {loadErr}
        </div>
      );
    }

    if (!mod) {
      return (
        <div className="flex h-full w-full items-center justify-center gap-2 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Загрузка доски...</span>
        </div>
      );
    }

    const ExcalidrawComp = mod.Excalidraw;

    return (
      <div className="lsm-excalidraw-host" data-testid="whiteboard-canvas-host">
        <ExcalidrawComp
          key={board.id}
          excalidrawAPI={handleExcalidrawApi}
          initialData={initialData}
          theme={theme}
          langCode="ru-RU"
          viewModeEnabled={readOnly}
          isCollaborating={isCollaborating}
          aiEnabled={false}
          UIOptions={EXCALIDRAW_UI_OPTIONS}
          onChange={handleExcalidrawChange}
          onPointerUpdate={handleExcalidrawPointerUpdate}
          onScrollChange={handleExcalidrawScrollChange}
        />
      </div>
    );
  }),
);
