import Ionicons from "@expo/vector-icons/Ionicons";
import { describeExternalCallHoldReason, type ExternalCallHoldState } from "@lsm/shared/client";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { createThemedStyles } from "../../ui";

export function ExternalCallHoldBanner({
  state,
  resuming = false,
  onResume,
}: {
  state: ExternalCallHoldState;
  resuming?: boolean;
  onResume: () => void;
}) {
  const s = useStyles();
  if (!state.active) return null;
  return (
    <View testID="external-call-hold-banner" style={s.wrap}>
      <View style={s.row}>
        <Ionicons name="call-outline" size={18} color="#fcd34d" />
        <View style={s.textCol}>
          <Text style={s.title}>Конференция на удержании</Text>
          <Text style={s.subtitle} numberOfLines={2}>
            {describeExternalCallHoldReason(state.reason)} — соединение сохранено
          </Text>
        </View>
      </View>
      <Pressable
        testID="external-call-resume-btn"
        disabled={resuming}
        onPress={onResume}
        style={[s.btn, resuming && s.dimmed]}
      >
        {resuming ? (
          <ActivityIndicator size="small" color="#18181b" />
        ) : (
          <Ionicons name="refresh" size={15} color="#18181b" />
        )}
        <Text style={s.btnText}>Вернуться в конференцию</Text>
      </Pressable>
    </View>
  );
}

const useStyles = createThemedStyles(() => ({
  wrap: {
    marginHorizontal: 12,
    marginTop: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: "rgba(245, 158, 11, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(251, 191, 36, 0.45)",
    gap: 8,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  textCol: { flex: 1, minWidth: 0 },
  title: { color: "#fef3c7", fontSize: 13, fontWeight: "700" },
  subtitle: { color: "#fde68a", fontSize: 11, marginTop: 1 },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#f59e0b",
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  btnText: { color: "#18181b", fontSize: 12, fontWeight: "700" },
  dimmed: { opacity: 0.6 },
}));
