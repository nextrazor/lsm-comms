import Ionicons from "@expo/vector-icons/Ionicons";
import type { ExchangeMailSettingsDTO, ExchangeOofSettingsDTO } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { mobileApi } from "../../api";
import type { MobileMailDensity } from "../../storage";
import { useAppTheme } from "../../theme";
import {
  Btn,
  createThemedStyles,
  DateTimeField,
  ErrorBanner,
  ModalSheet,
  SegmentedTabs,
  SwitchRow,
} from "../../ui";
import { EmailHtmlWebView } from "./EmailHtmlWebView";

export interface MailSettingsModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  settings: ExchangeMailSettingsDTO;
  density: MobileMailDensity;
  onUpdateSettings: (patch: Partial<ExchangeMailSettingsDTO>) => Promise<void>;
  onChangeDensity: (density: MobileMailDensity) => void;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

export function MailSettingsModal({
  visible,
  serverUrl,
  token,
  settings,
  density,
  onUpdateSettings,
  onChangeDensity,
  onClose,
  onToast,
}: MailSettingsModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [tab, setTab] = useState<"mail" | "oof">("mail");
  const [draftSig, setDraftSig] = useState(settings.signatureText);
  const [sigSaving, setSigSaving] = useState(false);

  const [oofLoading, setOofLoading] = useState(false);
  const [oofSaving, setOofSaving] = useState(false);
  const [oofError, setOofError] = useState<string | null>(null);
  const [oof, setOof] = useState<ExchangeOofSettingsDTO>({
    state: "Disabled",
    startTime: null,
    endTime: null,
    internalReply: "",
    externalReply: "",
  });

  useEffect(() => {
    if (!visible) return;
    setDraftSig(settings.signatureText);
  }, [settings.signatureText, visible]);

  useEffect(() => {
    if (!visible || tab !== "oof" || !token) return;
    let active = true;
    setOofLoading(true);
    setOofError(null);
    void mobileApi
      .getExchangeOof(serverUrl, token)
      .then((res) => {
        if (active) setOof(res.oof);
      })
      .catch((err) => {
        if (active) setOofError(err instanceof Error ? err.message : "Не удалось загрузить OOF");
      })
      .finally(() => {
        if (active) setOofLoading(false);
      });
    return () => {
      active = false;
    };
  }, [serverUrl, tab, token, visible]);

  const patch = (next: Partial<ExchangeMailSettingsDTO>) => {
    void onUpdateSettings(next).catch(() => {});
  };

  const trusted = settings.trustedImageSenders ?? [];

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={draftSig !== settings.signatureText}
      title="Настройки почты"
      testID="mail-settings-modal"
    >
      <View style={s.body}>
        <SegmentedTabs
          value={tab}
          onChange={(v) => setTab(v === "oof" ? "oof" : "mail")}
          options={[
            { id: "mail", label: "Почта" },
            { id: "oof", label: "Автоответ (OOF)" },
          ]}
        />

        {tab === "mail" ? (
          <>
            <View style={s.card}>
              <Text style={s.sectionTitle}>Чтение и список</Text>
              <SwitchRow
                label="Группировать в цепочки"
                value={settings.groupByConversation}
                onValueChange={(v) => patch({ groupByConversation: v })}
              />
              <SwitchRow
                label="Отмечать прочитанным при открытии"
                value={settings.markReadOnOpen}
                onValueChange={(v) => patch({ markReadOnOpen: v })}
              />
              <SwitchRow
                label="Сворачивать цитируемый текст"
                value={settings.collapseQuotedText}
                onValueChange={(v) => patch({ collapseQuotedText: v })}
              />
              <SwitchRow
                label="Автозагрузка внешних картинок"
                value={settings.autoLoadExternalImages}
                onValueChange={(v) => patch({ autoLoadExternalImages: v })}
              />

              <Text style={s.fieldLabel}>Тема письма</Text>
              <SegmentedTabs
                value={settings.readerTheme}
                onChange={(v) =>
                  patch({ readerTheme: v as ExchangeMailSettingsDTO["readerTheme"] })
                }
                options={[
                  { id: "auto", label: "Авто" },
                  { id: "light", label: "Светлая" },
                  { id: "dark", label: "Тёмная" },
                ]}
              />

              <Text style={s.fieldLabel}>Плотность списка</Text>
              <SegmentedTabs
                value={density}
                onChange={(v) => {
                  const d = v as MobileMailDensity;
                  onChangeDensity(d);
                  patch({ listDensity: d });
                }}
                options={[
                  { id: "comfortable", label: "Комфортная" },
                  { id: "compact", label: "Компактная" },
                ]}
              />
            </View>

            <View style={s.card}>
              <Text style={s.sectionTitle}>Написание и отправка</Text>
              <Text style={s.fieldLabel}>Действие ответа по умолчанию</Text>
              <SegmentedTabs
                value={settings.defaultReplyAction}
                onChange={(v) =>
                  patch({
                    defaultReplyAction: v as ExchangeMailSettingsDTO["defaultReplyAction"],
                  })
                }
                options={[
                  { id: "reply", label: "Ответить" },
                  { id: "reply_all", label: "Ответить всем" },
                ]}
              />

              <Text style={s.fieldLabel}>Формат письма по умолчанию</Text>
              <SegmentedTabs
                value={settings.defaultComposeFormat}
                onChange={(v) =>
                  patch({
                    defaultComposeFormat: v as ExchangeMailSettingsDTO["defaultComposeFormat"],
                  })
                }
                options={[
                  { id: "html", label: "HTML" },
                  { id: "text", label: "Простой текст" },
                ]}
              />

              <SwitchRow
                label="Включать цитату при ответе"
                value={settings.includeQuoteOnReply}
                onValueChange={(v) => patch({ includeQuoteOnReply: v })}
              />

              <Text style={s.fieldLabel}>Задержка отмены отправки</Text>
              <SegmentedTabs
                value={String(settings.undoSendSeconds ?? 0)}
                onChange={(v) => patch({ undoSendSeconds: Number(v) })}
                options={[
                  { id: "0", label: "Выкл" },
                  { id: "5", label: "5 сек" },
                  { id: "10", label: "10 сек" },
                ]}
              />
            </View>

            <View style={s.card}>
              <Text style={s.sectionTitle}>Подпись</Text>
              <SwitchRow
                label="Автоматически добавлять подпись"
                value={settings.signatureEnabled}
                onValueChange={(v) => patch({ signatureEnabled: v })}
              />
              <SwitchRow
                label="Подпись в формате HTML"
                value={Boolean(settings.signatureIsHtml)}
                onValueChange={(v) => patch({ signatureIsHtml: v })}
              />
              <TextInput
                value={draftSig}
                onChangeText={setDraftSig}
                placeholder="С уважением, ..."
                placeholderTextColor={colors.textDim}
                multiline
                style={s.multiline}
              />
              <Btn
                label="Сохранить подпись"
                size="xs"
                loading={sigSaving}
                onPress={() => {
                  setSigSaving(true);
                  void onUpdateSettings({ signatureText: draftSig })
                    .then(() => onToast?.("Подпись сохранена"))
                    .finally(() => setSigSaving(false));
                }}
              />
              {draftSig.trim() ? (
                <View style={s.sigPreview}>
                  <Text style={s.fieldLabel}>Предпросмотр подписи</Text>
                  <EmailHtmlWebView
                    serverUrl={serverUrl}
                    token={token}
                    messageId="signature-preview"
                    bodyHtml={settings.signatureIsHtml ? draftSig : null}
                    bodyText={settings.signatureIsHtml ? null : draftSig}
                    bodyPreview={null}
                    fromEmail={null}
                    autoLoadExternalImages={false}
                    readerTheme={settings.readerTheme}
                    collapseQuotedText={false}
                  />
                </View>
              ) : null}
            </View>

            {trusted.length > 0 ? (
              <View style={s.card}>
                <Text style={s.sectionTitle}>Доверенные отправители изображений</Text>
                <View style={s.trustedWrap}>
                  {trusted.map((email) => (
                    <View key={email} style={s.trustedChip}>
                      <Text style={s.trustedText}>{email}</Text>
                      <Pressable
                        onPress={() =>
                          patch({
                            trustedImageSenders: trusted.filter((x) => x !== email),
                          })
                        }
                      >
                        <Ionicons name="close" size={14} color={colors.textDim} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
          </>
        ) : (
          <View style={s.card}>
            <ErrorBanner message={oofError} onDismiss={() => setOofError(null)} />
            {oofLoading ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <>
                <Text style={s.sectionTitle}>Состояние автоответа (Exchange)</Text>
                <SegmentedTabs
                  value={oof.state}
                  onChange={(state) =>
                    setOof((cur) => ({ ...cur, state: state as ExchangeOofSettingsDTO["state"] }))
                  }
                  options={[
                    { id: "Disabled", label: "Выкл" },
                    { id: "Enabled", label: "Вкл" },
                    { id: "Scheduled", label: "По расписанию" },
                  ]}
                />

                {oof.state === "Scheduled" ? (
                  <View style={s.oofDates}>
                    <DateTimeField
                      label="Начало"
                      mode="datetime"
                      value={oof.startTime ? new Date(oof.startTime) : new Date()}
                      onChange={(d) => setOof((cur) => ({ ...cur, startTime: d.toISOString() }))}
                    />
                    <DateTimeField
                      label="Окончание"
                      mode="datetime"
                      value={
                        oof.endTime ? new Date(oof.endTime) : new Date(Date.now() + 86_400_000)
                      }
                      onChange={(d) => setOof((cur) => ({ ...cur, endTime: d.toISOString() }))}
                    />
                  </View>
                ) : null}

                <Text style={s.fieldLabel}>Текст внутри организации</Text>
                <TextInput
                  value={oof.internalReply}
                  onChangeText={(internalReply) => setOof((cur) => ({ ...cur, internalReply }))}
                  placeholder="Я в отпуске до..."
                  placeholderTextColor={colors.textDim}
                  multiline
                  style={s.multiline}
                />

                <Text style={s.fieldLabel}>Текст внешним отправителям</Text>
                <TextInput
                  value={oof.externalReply}
                  onChangeText={(externalReply) => setOof((cur) => ({ ...cur, externalReply }))}
                  placeholder="Вне офиса..."
                  placeholderTextColor={colors.textDim}
                  multiline
                  style={s.multiline}
                />

                <Btn
                  label="Сохранить автоответ"
                  icon="checkmark"
                  loading={oofSaving}
                  onPress={() => {
                    setOofSaving(true);
                    setOofError(null);
                    void mobileApi
                      .updateExchangeOof(serverUrl, token, oof)
                      .then((res) => {
                        setOof(res.oof);
                        onToast?.("Автоответ Exchange обновлён");
                      })
                      .catch((err) => {
                        setOofError(
                          err instanceof Error ? err.message : "Не удалось сохранить автоответ",
                        );
                      })
                      .finally(() => setOofSaving(false));
                  }}
                />
              </>
            )}
          </View>
        )}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 12 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 12,
    gap: 10,
  },
  sectionTitle: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  fieldLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
  multiline: {
    minHeight: 84,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    color: colors.text,
    padding: 10,
    fontSize: 13.5,
    textAlignVertical: "top",
  },
  sigPreview: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 8,
    gap: 6,
  },
  trustedWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  trustedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  trustedText: { color: colors.text, fontSize: 12 },
  oofDates: { gap: 8 },
}));
