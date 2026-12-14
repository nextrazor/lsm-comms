import { Ionicons } from "@expo/vector-icons";
import type { ScheduledMessageDTO } from "@lsm/shared/client";
import { ScrollView, Text, View } from "react-native";
import { formatMobilePreview } from "../../chatUtils";
import { formatShortDateTime, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, EmptyState, ModalSheet } from "../../ui";

interface ScheduledMessagesDrawerProps {
  visible: boolean;
  items: ScheduledMessageDTO[];
  busyId: string | null;
  onClose: () => void;
  onSendNow: (scheduledId: string) => void;
  onDelete: (scheduledId: string) => void;
}

export function ScheduledMessagesDrawer({
  visible,
  items,
  busyId,
  onClose,
  onSendNow,
  onDelete,
}: ScheduledMessagesDrawerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const sorted = [...items].sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor));

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Отложенные сообщения"
      subtitle={`${items.length} в очереди`}
      maxHeight="80%"
    >
      {sorted.length === 0 ? (
        <EmptyState
          icon="time-outline"
          title="Нет отложенных сообщений"
          description="Нажмите на значок часов рядом с полем ввода или зажмите кнопку отправки, чтобы запланировать сообщение."
        />
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.list}>
          {sorted.map((item) => {
            const isBusy = busyId === item.id;
            return (
              <View key={item.id} style={s.card}>
                <View style={s.cardHeader}>
                  <View style={s.timePill}>
                    <Ionicons name="time-outline" size={13} color={colors.primary} />
                    <Text style={s.timeTxt}>{formatShortDateTime(item.scheduledFor)}</Text>
                  </View>
                </View>
                <Text style={s.contentTxt} numberOfLines={4}>
                  {formatMobilePreview(item.type, item.content)}
                </Text>
                <View style={s.actions}>
                  <Btn
                    label="Отправить сейчас"
                    variant="primary"
                    size="sm"
                    loading={isBusy}
                    onPress={() => onSendNow(item.id)}
                  />
                  <Btn
                    label="Удалить"
                    variant="danger"
                    size="sm"
                    disabled={isBusy}
                    onPress={() => onDelete(item.id)}
                  />
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  list: { gap: 10, paddingBottom: 16 },
  card: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 8,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  timePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
  },
  timeTxt: { fontSize: 12, fontWeight: "700", color: c.primary },
  contentTxt: { fontSize: 14, color: c.text, lineHeight: 20 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
