import type { WhiteboardEmbedToWebMessage } from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useAppTheme } from "../../theme";
import {
  buildWhiteboardEmbedUrl,
  parseWhiteboardEmbedMessage,
  serializeWhiteboardEmbedMessage,
} from "./mobileWhiteboardBridge";

export interface MobileWhiteboardWebViewProps {
  serverUrl: string;
  token: string;
  boardId: string | null;
  meetingId?: string | null;
  breakoutRoomId?: string | null;
  canModerate?: boolean;
  readonly?: boolean;
  onClose?: () => void;
  onBoardChanged?: (boardId: string | null, title?: string) => void;
  onToast?: (msg: string) => void;
}

export function MobileWhiteboardWebView({
  serverUrl,
  token,
  boardId,
  meetingId = null,
  breakoutRoomId = null,
  canModerate = false,
  readonly = false,
  onClose,
  onBoardChanged,
  onToast,
}: MobileWhiteboardWebViewProps) {
  const { colors, isDark } = useAppTheme();
  const webRef = useRef<WebView | null>(null);
  const [ready, setReady] = useState(false);
  const theme: "dark" | "light" = isDark ? "dark" : "light";

  const postToWeb = useCallback((msg: WhiteboardEmbedToWebMessage) => {
    webRef.current?.postMessage(serializeWhiteboardEmbedMessage(msg));
  }, []);

  const sendAuth = useCallback(() => {
    postToWeb({
      type: "AUTH",
      payload: {
        token,
        boardId,
        meetingId,
        breakoutRoomId,
        canModerate,
        readonly,
        theme,
      },
    });
  }, [token, boardId, meetingId, breakoutRoomId, canModerate, readonly, theme, postToWeb]);

  useEffect(() => {
    if (!ready) return;
    postToWeb({ type: "SET_THEME", payload: { theme } });
  }, [ready, theme, postToWeb]);

  useEffect(() => {
    if (!ready) return;
    postToWeb({
      type: "SET_SCOPE",
      payload: { boardId, meetingId, breakoutRoomId },
    });
  }, [ready, boardId, meetingId, breakoutRoomId, postToWeb]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const msg = parseWhiteboardEmbedMessage(event.nativeEvent.data);
      if (!msg) return;
      if (msg.type === "READY") {
        setReady(true);
        sendAuth();
      } else if (msg.type === "CLOSE_REQUESTED") {
        onClose?.();
      } else if (msg.type === "BOARD_CHANGED") {
        onBoardChanged?.(msg.payload.boardId, msg.payload.title);
      } else if (msg.type === "TOAST") {
        onToast?.(msg.payload.message);
      } else if (msg.type === "EXPORT_FILE") {
        const safeName =
          msg.payload.filename.replace(/[^a-zA-Z0-9._-]+/g, "_") || `board-${Date.now()}.png`;
        try {
          const file = new File(Paths.cache, safeName);
          file.create({ overwrite: true });
          file.write(msg.payload.base64Data, { encoding: "base64" });
          void Sharing.isAvailableAsync().then((avail) => {
            if (avail) {
              void Sharing.shareAsync(file.uri, { mimeType: msg.payload.mimeType });
            } else {
              onToast?.(`Файл сохранён: ${safeName}`);
            }
          });
        } catch {
          onToast?.("Не удалось сохранить экспортированный файл");
        }
      }
    },
    [sendAuth, onClose, onBoardChanged, onToast],
  );

  return (
    <View style={[styles.wrap, { backgroundColor: colors.bg }]}>
      <WebView
        ref={webRef}
        source={{ uri: buildWhiteboardEmbedUrl(serverUrl) }}
        originWhitelist={["http://*", "https://*"]}
        javaScriptEnabled
        domStorageEnabled
        onMessage={handleMessage}
        style={[styles.webview, { backgroundColor: colors.bg }]}
      />
      {!ready ? (
        <View style={[styles.loader, { backgroundColor: colors.bg }]}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: "hidden" },
  webview: { flex: 1 },
  loader: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
});
