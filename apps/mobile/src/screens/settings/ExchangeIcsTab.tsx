import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { CalendarFeedInfoDTO } from "../../types";
import { Btn, Card, copyText, createThemedStyles, ErrorBanner, SectionHeader } from "../../ui";

export function ExchangeIcsTab({ serverUrl, token }: { serverUrl: string; token: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [feed, setFeed] = useState<CalendarFeedInfoDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"https" | "webcal" | null>(null);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.getCalendarFeedToken(serverUrl, token);
      setFeed(res.feed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить .ics ссылку");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const handleCopy = (kind: "https" | "webcal", url: string) => {
    void copyText(url).then((ok) => {
      if (!ok) return;
      setCopiedField(kind);
      setTimeout(() => setCopiedField((prev) => (prev === kind ? null : prev)), 1800);
    });
  };

  const handleRotate = () => {
    Alert.alert(
      "Перевыпустить токен подписки?",
      "Старая ссылка .ics / webcal:// перестанет обновляться — её нужно будет заново добавить в Outlook или Apple Calendar.",
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Перевыпустить",
          style: "destructive",
          onPress: () => {
            setRotating(true);
            setError(null);
            void mobileApi
              .rotateCalendarFeedToken(serverUrl, token)
              .then((res) => setFeed(res.feed))
              .catch((err: unknown) =>
                setError(err instanceof Error ? err.message : "Не удалось обновить токен"),
              )
              .finally(() => setRotating(false));
          },
        },
      ],
    );
  };

  return (
    <View style={s.root}>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />
      {loading ? (
        <Card>
          <View style={s.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        </Card>
      ) : feed ? (
        <>
          <Card>
            <SectionHeader title="Подписка на календарь (.ics / webcal)" />
            <Text style={s.muted}>
              Используйте эту приватную ссылку для подписки только на чтение из Outlook, Apple
              Calendar, Яндекс.Календаря или Thunderbird.
            </Text>

            <View style={s.urlBlock}>
              <Text style={s.urlLabel}>HTTPS (.ics)</Text>
              <Text selectable style={s.urlVal}>
                {feed.httpsUrl}
              </Text>
              <Btn
                label={copiedField === "https" ? "Скопировано" : "Копировать HTTPS"}
                icon={copiedField === "https" ? "checkmark" : "copy-outline"}
                size="sm"
                variant="secondary"
                onPress={() => handleCopy("https", feed.httpsUrl)}
              />
            </View>

            <View style={s.urlBlock}>
              <Text style={s.urlLabel}>Webcal (webcal://)</Text>
              <Text selectable style={s.urlVal}>
                {feed.webcalUrl}
              </Text>
              <Btn
                label={copiedField === "webcal" ? "Скопировано" : "Копировать Webcal"}
                icon={copiedField === "webcal" ? "checkmark" : "copy-outline"}
                size="sm"
                variant="secondary"
                onPress={() => handleCopy("webcal", feed.webcalUrl)}
              />
            </View>

            <Text style={s.meta}>Токен обновлён: {formatShortDateTime(feed.rotatedAt)}</Text>
            <Btn
              label="Перевыпустить токен"
              icon="refresh-outline"
              variant="danger"
              loading={rotating}
              onPress={handleRotate}
            />
          </Card>

          <Card>
            <View style={s.hintHead}>
              <Ionicons name="information-circle-outline" size={16} color={colors.primary} />
              <SectionHeader title="Как подключить в Outlook / iOS" />
            </View>
            <Text style={s.muted}>
              1. В Outlook: Календарь → Добавить календарь → Подписаться из Интернета → вставьте
              HTTPS-ссылку.{"\n"}
              2. На iPhone/iPad: Настройки → Календарь → Учётные записи → Новая → Другое → Подписной
              календарь.
            </Text>
          </Card>
        </>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 12 },
  center: { paddingVertical: 20, alignItems: "center" },
  muted: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  urlBlock: {
    backgroundColor: colors.inputBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 10,
    gap: 6,
  },
  urlLabel: { color: colors.textDim, fontSize: 11, fontWeight: "700" },
  urlVal: { color: colors.text, fontSize: 11.5, fontFamily: "monospace" },
  meta: { color: colors.textMuted, fontSize: 11.5 },
  hintHead: { flexDirection: "row", alignItems: "center", gap: 6 },
}));
