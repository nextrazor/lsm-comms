import Ionicons from "@expo/vector-icons/Ionicons";
import type { VoiceTranscriptViewState } from "@lsm/shared/client";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

interface MobileVoiceTranscriptBoxProps {
  state: VoiceTranscriptViewState;
  isOutgoing: boolean;
  copied: boolean;
  onCopy: () => void;
  onRetry: () => void;
}

export function MobileVoiceTranscriptBox({
  state,
  isOutgoing,
  copied,
  onCopy,
  onRetry,
}: MobileVoiceTranscriptBoxProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const outgoingDark = isOutgoing && isDark;
  const accentTint = outgoingDark ? "#fff" : colors.primary;

  return (
    <View
      testID="mobile-voice-transcript-box"
      style={[s.transcriptBox, outgoingDark && s.transcriptBoxOut]}
    >
      {state.phase === "loading" ? (
        <View style={s.loadingRow}>
          <ActivityIndicator size="small" color={accentTint} />
          <Text style={[s.muted, isOutgoing && { color: colors.outgoingTextMuted }]}>
            Расшифровываем голосовое сообщение…
          </Text>
        </View>
      ) : null}

      {state.phase === "completed" && state.text ? (
        <View style={s.textRow}>
          <Text
            selectable
            testID="mobile-voice-transcript-text"
            style={[s.text, isOutgoing && { color: colors.outgoingText }]}
          >
            {state.text}
          </Text>
          <Pressable
            hitSlop={8}
            onPress={onCopy}
            style={({ pressed }) => [s.copyBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons
              name={copied ? "checkmark" : "copy-outline"}
              size={14}
              color={copied ? "#10b981" : isOutgoing ? colors.outgoingTextMuted : colors.textMuted}
            />
          </Pressable>
        </View>
      ) : null}

      {state.phase === "empty" ? (
        <View style={s.statusRow}>
          <Text
            style={[
              s.muted,
              { fontStyle: "italic" },
              isOutgoing && { color: colors.outgoingTextMuted },
            ]}
          >
            Речь не распознана
          </Text>
          <Pressable
            hitSlop={8}
            onPress={onRetry}
            style={({ pressed }) => [s.retryBtn, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="refresh" size={12} color={accentTint} />
            <Text style={[s.retryText, { color: accentTint }]}>Повторить</Text>
          </Pressable>
        </View>
      ) : null}

      {state.phase === "failed" ? (
        <View style={s.statusRow}>
          <Text style={[s.err, outgoingDark && { color: "#fca5a5" }]}>{state.error}</Text>
          <Pressable
            hitSlop={8}
            onPress={onRetry}
            style={({ pressed }) => [s.retryBtn, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="refresh" size={12} color={accentTint} />
            <Text style={[s.retryText, { color: accentTint }]}>Повторить</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  transcriptBox: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 0.75,
    borderTopColor: colors.surfaceBorder,
  },
  transcriptBoxOut: { borderTopColor: "rgba(255,255,255,0.22)" },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  textRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  text: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.text },
  copyBtn: { padding: 2, marginTop: 1 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  muted: { flex: 1, fontSize: 12, color: colors.textMuted },
  err: { flex: 1, fontSize: 12, color: colors.danger },
  retryBtn: { flexDirection: "row", alignItems: "center", gap: 3, paddingVertical: 2 },
  retryText: { fontSize: 12, fontWeight: "600" },
}));
