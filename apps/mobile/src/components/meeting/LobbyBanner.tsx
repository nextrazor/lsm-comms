import Ionicons from "@expo/vector-icons/Ionicons";
import type { LobbyRequestDTO } from "@lsm/shared/client";
import { Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { Btn, createThemedStyles } from "../../ui";

export function LobbyBanner({
  requests,
  busyId,
  onAdmit,
  onReject,
  onOpenList,
}: {
  requests: LobbyRequestDTO[];
  busyId: string | null;
  onAdmit: (id: string) => void;
  onReject: (id: string) => void;
  onOpenList: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const first = requests[0];
  if (!first) return null;

  const isBusy = busyId === first.id;

  return (
    <View style={s.wrap}>
      <View style={s.topRow}>
        <Ionicons name="shield-outline" size={16} color={colors.warningText} />
        <Text style={s.title} numberOfLines={1}>
          {first.displayName} в зале ожидания
          {requests.length > 1 ? ` (+ ещё ${requests.length - 1})` : ""}
        </Text>
        {requests.length > 1 ? (
          <Btn size="xs" variant="ghost" label="Все" onPress={onOpenList} />
        ) : null}
      </View>
      <View style={s.actions}>
        <Btn
          size="xs"
          variant="primary"
          icon="checkmark"
          label="Допустить"
          loading={isBusy}
          onPress={() => onAdmit(first.id)}
          style={{ flex: 1 }}
        />
        <Btn
          size="xs"
          variant="danger"
          icon="close"
          label="Отклонить"
          disabled={isBusy}
          onPress={() => onReject(first.id)}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: {
    marginHorizontal: 12,
    marginTop: 6,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    gap: 8,
  },
  topRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flex: 1, color: colors.warningText, fontSize: 12, fontWeight: "700" },
  actions: { flexDirection: "row", gap: 8 },
}));
