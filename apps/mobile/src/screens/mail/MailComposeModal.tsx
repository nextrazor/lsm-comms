import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeMailImportance,
  type ExchangeMailSettingsDTO,
  formatAttachmentBytes,
  getComposeModeLabel,
  type MailComposeInitial,
  type PublicUser,
  type SendExchangeMailInput,
} from "@lsm/shared/client";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMailCompose } from "../../hooks/useMailCompose";
import { useAppTheme } from "../../theme";
import {
  Btn,
  createThemedStyles,
  DateTimeField,
  ErrorBanner,
  FormField,
  ModalSheet,
  SegmentedTabs,
  SwitchRow,
} from "../../ui";
import { MailRecipientPicker } from "./MailRecipientPicker";
import { MailRichEditor } from "./MailRichEditor";

export interface MailComposeModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  initial: MailComposeInitial | null;
  mailSettings: ExchangeMailSettingsDTO;
  directoryUsers: PublicUser[];
  sending: boolean;
  onSend: (payload: SendExchangeMailInput) => Promise<
    | {
        ok: boolean;
        message: import("@lsm/shared/client").ExchangeMailMessageDTO | null;
      }
    | undefined
  >;
  onOpenMailSettings?: () => void;
  onClose: () => void;
}

function getNextMondayNine(): Date {
  const d = new Date();
  const day = d.getDay();
  const delta = (8 - day) % 7 || 7;
  d.setDate(d.getDate() + delta);
  d.setHours(9, 0, 0, 0);
  return d;
}

function getTomorrowNine(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

export function MailComposeModal({
  visible,
  serverUrl,
  token,
  initial,
  mailSettings,
  directoryUsers,
  sending,
  onSend,
  onOpenMailSettings,
  onClose,
}: MailComposeModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const compose = useMailCompose({
    visible,
    initial,
    mailSettings,
    sending,
    onSend,
    onClose,
  });

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleDate, setScheduleDate] = useState<Date>(() => new Date(Date.now() + 3600_000));

  const title = getComposeModeLabel(initial?.mode, compose.draftId);
  const subtitle =
    compose.autosaveStatus === "saving"
      ? "Сохранение черновика..."
      : compose.autosaveStatus === "saved" && compose.autosaveAt
        ? `Черновик сохранён в ${compose.autosaveAt}`
        : compose.autosaveStatus === "error"
          ? "Не удалось автосохранить"
          : undefined;

  const editorKey = useMemo(
    () => `${compose.draftId ?? initial?.replyToMessageId ?? "new"}:${visible ? "1" : "0"}`,
    [compose.draftId, initial?.replyToMessageId, visible],
  );

  const hasQuote = Boolean(initial?.quotedText || initial?.quotedHtml);

  return (
    <ModalSheet
      visible={visible}
      onClose={compose.requestClose}
      title={title}
      subtitle={subtitle}
      testID="mail-compose-modal"
      footer={
        <View style={s.footer}>
          <Btn
            label="Черновик"
            icon="save-outline"
            variant="outline"
            size="sm"
            disabled={sending}
            onPress={() => {
              void compose.saveDraft();
            }}
          />
          <Btn
            label="Отложить"
            icon="time-outline"
            variant="secondary"
            size="sm"
            disabled={sending}
            onPress={() => {
              setScheduleDate(new Date(Date.now() + 3600_000));
              setScheduleOpen((v) => !v);
            }}
          />
          <Btn
            label="Отправить"
            icon="send"
            size="sm"
            loading={sending}
            onPress={() => {
              void compose.submitSend();
            }}
            style={s.flex1}
          />
        </View>
      }
    >
      <View style={s.body}>
        <ErrorBanner message={compose.error} onDismiss={() => compose.setError(null)} />

        {compose.confirmDiscardOpen ? (
          <View style={s.guardCard}>
            <Text style={s.guardTitle}>Есть несохранённые изменения. Сохранить черновик?</Text>
            <View style={s.guardRow}>
              <Btn
                label="Сохранить"
                size="xs"
                onPress={() => {
                  void compose.saveDraft().then(onClose);
                }}
                style={s.flex1}
              />
              <Btn label="Удалить" size="xs" variant="danger" onPress={onClose} style={s.flex1} />
              <Btn
                label="Отмена"
                size="xs"
                variant="outline"
                onPress={() => compose.setConfirmDiscardOpen(false)}
              />
            </View>
          </View>
        ) : null}

        {compose.emptySubjectWarning ? (
          <View style={s.guardCard}>
            <Text style={s.guardTitle}>Отправить письмо без темы?</Text>
            <View style={s.guardRow}>
              <Btn
                label="Отправить без темы"
                size="xs"
                onPress={() => {
                  void compose.submitSend({ allowEmptySubject: true });
                }}
                style={s.flex1}
              />
              <Btn
                label="Указать тему"
                size="xs"
                variant="outline"
                onPress={() => compose.submitSend({ allowEmptySubject: false })}
              />
            </View>
          </View>
        ) : null}

        {compose.missingAttWarning ? (
          <View style={s.guardCard}>
            <Text style={s.guardTitle}>Вы упомянули вложение, но файлы не прикреплены.</Text>
            <View style={s.guardRow}>
              <Btn
                label="Прикрепить"
                icon="attach"
                size="xs"
                variant="secondary"
                onPress={() => {
                  void compose.pickFiles();
                }}
                style={s.flex1}
              />
              <Btn
                label="Всё равно отправить"
                size="xs"
                onPress={() => {
                  void compose.submitSend({
                    allowEmptySubject: true,
                    ignoreMissingAttachment: true,
                  });
                }}
                style={s.flex1}
              />
            </View>
          </View>
        ) : null}

        {scheduleOpen ? (
          <View style={s.scheduleCard}>
            <Text style={s.sectionLabel}>Запланировать отправку</Text>
            <View style={s.presetsRow}>
              <Btn
                label="+1 час"
                size="xs"
                variant="outline"
                onPress={() => setScheduleDate(new Date(Date.now() + 3600_000))}
              />
              <Btn
                label="Завтра 09:00"
                size="xs"
                variant="outline"
                onPress={() => setScheduleDate(getTomorrowNine())}
              />
              <Btn
                label="Пн 09:00"
                size="xs"
                variant="outline"
                onPress={() => setScheduleDate(getNextMondayNine())}
              />
            </View>
            <DateTimeField mode="datetime" value={scheduleDate} onChange={setScheduleDate} />
            <Btn
              label="Запланировать"
              icon="calendar-outline"
              size="sm"
              loading={sending}
              onPress={() => {
                void compose
                  .submitSend({
                    scheduledAt: scheduleDate.toISOString(),
                    allowEmptySubject: true,
                    ignoreMissingAttachment: true,
                  })
                  .then((ok) => {
                    if (ok) setScheduleOpen(false);
                  });
              }}
              fullWidth
            />
          </View>
        ) : null}

        <MailRecipientPicker
          serverUrl={serverUrl}
          token={token}
          directoryUsers={directoryUsers}
          toList={compose.toList}
          ccList={compose.ccList}
          bccList={compose.bccList}
          showCcBcc={compose.showCcBcc}
          onToggleCcBcc={() => compose.setShowCcBcc(true)}
          onChangeTo={compose.setToList}
          onChangeCc={compose.setCcList}
          onChangeBcc={compose.setBccList}
        />

        <FormField
          label="Тема"
          value={compose.subject}
          onChangeText={compose.setSubject}
          placeholder="Тема письма"
        />

        <View style={s.optionsCard}>
          <Text style={s.sectionLabel}>Важность</Text>
          <SegmentedTabs
            value={compose.importance}
            onChange={(v) => compose.setImportance(v as ExchangeMailImportance)}
            options={[
              { id: "low", label: "Низкая" },
              { id: "normal", label: "Обычная" },
              { id: "high", label: "Высокая" },
            ]}
          />
          <SwitchRow
            label="Уведомление о прочтении"
            value={compose.requestReadReceipt}
            onValueChange={compose.setRequestReadReceipt}
          />
          {hasQuote ? (
            <SwitchRow
              label="Включить цитируемое сообщение"
              value={compose.includeQuote}
              onValueChange={compose.setIncludeQuote}
            />
          ) : null}
        </View>

        <MailRichEditor
          editorKey={editorKey}
          revision={compose.editorRevision}
          format={compose.bodyFormat}
          htmlValue={compose.htmlBody}
          plainValue={compose.plainBody}
          onChangeFormat={compose.setBodyFormat}
          onChangeHtml={(html, text) => {
            compose.setHtmlBody(html);
            compose.setPlainBody(text);
          }}
          onChangePlain={compose.setPlainBody}
          onPickInlineImages={() => compose.pickImages("inline")}
          pickerBusy={compose.pickerBusy}
        />

        <View style={s.optionsCard}>
          <View style={s.attHeaderRow}>
            <Text style={s.sectionLabel}>Подпись в письме</Text>
            {onOpenMailSettings ? (
              <Btn
                label="Настроить"
                icon="settings-outline"
                size="xs"
                variant="outline"
                onPress={onOpenMailSettings}
              />
            ) : null}
          </View>
          {compose.signatures.length === 0 ? (
            <Text style={s.sigEmptyHint}>
              Подписи не настроены. Нажмите «Настроить», чтобы создать подпись с логотипом.
            </Text>
          ) : (
            <View style={s.attChips}>
              {compose.signatures.map((sig) => {
                const active = compose.activeSignatureId === sig.id;
                return (
                  <Pressable
                    key={sig.id}
                    onPress={() => compose.applySignature(sig)}
                    style={[s.attChip, active && s.sigChipActive]}
                  >
                    <Text style={[s.attName, active && s.sigChipActiveText]} numberOfLines={1}>
                      {sig.name}
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => compose.applySignature(null)}
                style={[s.attChip, !compose.activeSignatureId && s.sigChipActive]}
              >
                <Text style={[s.attName, !compose.activeSignatureId && s.sigChipActiveText]}>
                  Без подписи
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        <View style={s.attSection}>
          <View style={s.attHeaderRow}>
            <Text style={s.sectionLabel}>
              Вложения ({compose.attachments.length + compose.existingAttachments.length})
            </Text>
            <View style={s.guardRow}>
              <Btn
                label="Файл"
                icon="attach"
                size="xs"
                variant="outline"
                disabled={compose.pickerBusy}
                onPress={() => {
                  void compose.pickFiles();
                }}
              />
              <Btn
                label="Фото"
                icon="image-outline"
                size="xs"
                variant="outline"
                disabled={compose.pickerBusy}
                onPress={() => {
                  void compose.pickImages("attachment");
                }}
              />
            </View>
          </View>

          {compose.existingAttachments.length + compose.attachments.length > 0 ? (
            <View style={s.attChips}>
              {compose.existingAttachments.map((att) => (
                <View key={att.attachmentId} style={s.attChip}>
                  <Text style={s.attName} numberOfLines={1}>
                    {att.name} ({formatAttachmentBytes(att.size)})
                  </Text>
                  <Pressable onPress={() => compose.removeExistingAttachment(att.attachmentId)}>
                    <Ionicons name="close" size={14} color={colors.textDim} />
                  </Pressable>
                </View>
              ))}
              {compose.attachments.map((att, i) => (
                <View key={`${att.name}:${att.size}:${String(i).length}`} style={s.attChip}>
                  <Text style={s.attName} numberOfLines={1}>
                    {att.name} ({formatAttachmentBytes(att.size)})
                  </Text>
                  <Pressable onPress={() => compose.removeAttachment(i)}>
                    <Ionicons name="close" size={14} color={colors.textDim} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 12 },
  flex1: { flex: 1 },
  footer: { flexDirection: "row", gap: 8 },
  guardCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    backgroundColor: colors.warningSurface,
    padding: 10,
    gap: 8,
  },
  guardTitle: { color: colors.warningText, fontSize: 13, fontWeight: "700" },
  guardRow: { flexDirection: "row", gap: 8 },
  scheduleCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
    padding: 10,
    gap: 8,
  },
  presetsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  sectionLabel: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  optionsCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 10,
    gap: 8,
  },
  attSection: { gap: 8 },
  attHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  attChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  attChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: "100%",
  },
  attName: { color: colors.text, fontSize: 12, fontWeight: "600", flexShrink: 1 },
  sigChipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  sigChipActiveText: { color: colors.accent },
  sigEmptyHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
}));
