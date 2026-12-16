import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatShortDateTime, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, DateTimeField, ErrorBanner, ModalSheet } from "../../ui";

interface ScheduleMessageModalProps {
  visible: boolean;
  messagePreview: string;
  initialDate?: Date;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (scheduledFor: Date) => Promise<void>;
}

function getDefaultScheduleDate(): Date {
  return new Date(Date.now() + 30 * 60_000);
}

function getTomorrowMorning(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

export function ScheduleMessageModal({
  visible,
  messagePreview,
  initialDate,
  submitting = false,
  onClose,
  onConfirm,
}: ScheduleMessageModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [date, setDate] = useState<Date>(() => initialDate ?? getDefaultScheduleDate());
  const [initialMs, setInitialMs] = useState(() => date.getTime());
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const next = initialDate ?? getDefaultScheduleDate();
    setDate(next);
    setInitialMs(next.getTime());
    setErr(null);
  }, [initialDate, visible]);

  const applyPreset = (target: Date) => {
    setDate(target);
    setErr(null);
  };

  const handleConfirm = async () => {
    if (date.getTime() <= Date.now() + 15_000) {
      setErr("Выберите время хотя бы на минуту в будущем");
      return;
    }
    setErr(null);
    try {
      await onConfirm(date);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось запланировать сообщение");
    }
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={date.getTime() !== initialMs}
      title="Отложенное сообщение"
      maxHeight="72%"
      footer={({ requestClose }) => (
        <View style={s.footer}>
          <Btn label="Отмена" variant="ghost" size="sm" onPress={requestClose} />
          <Btn
            label={`Запланировать (${formatShortDateTime(date.toISOString())})`}
            variant="primary"
            size="sm"
            loading={submitting}
            onPress={() => {
              void handleConfirm();
            }}
          />
        </View>
      )}
    >
      <View style={s.body}>
        {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

        {messagePreview.trim() ? (
          <View style={s.previewBox}>
            <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.primary} />
            <Text style={s.previewText} numberOfLines={3}>
              {messagePreview.trim()}
            </Text>
          </View>
        ) : null}

        <Text style={s.sectionLabel}>Быстрый выбор</Text>
        <View style={s.presetGrid}>
          <Pressable
            onPress={() => applyPreset(new Date(Date.now() + 5 * 60_000))}
            style={s.presetBtn}
          >
            <Text style={s.presetTxt}>Через 5 мин</Text>
          </Pressable>
          <Pressable
            onPress={() => applyPreset(new Date(Date.now() + 30 * 60_000))}
            style={s.presetBtn}
          >
            <Text style={s.presetTxt}>Через 30 мин</Text>
          </Pressable>
          <Pressable
            onPress={() => applyPreset(new Date(Date.now() + 60 * 60_000))}
            style={s.presetBtn}
          >
            <Text style={s.presetTxt}>Через 1 час</Text>
          </Pressable>
          <Pressable onPress={() => applyPreset(getTomorrowMorning())} style={s.presetBtn}>
            <Text style={s.presetTxt}>Завтра 09:00</Text>
          </Pressable>
        </View>

        <DateTimeField
          label="Дата и время отправки"
          mode="datetime"
          value={date}
          minimumDate={new Date()}
          onChange={(next) => {
            setDate(next);
            setErr(null);
          }}
        />
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  body: { gap: 12, paddingBottom: 8 },
  previewBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  previewText: { flex: 1, fontSize: 13, color: c.textSecondary, lineHeight: 18 },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  presetGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  presetBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  presetTxt: { fontSize: 13, fontWeight: "600", color: c.primary },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
