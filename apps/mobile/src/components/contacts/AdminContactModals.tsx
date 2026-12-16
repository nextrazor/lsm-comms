import Ionicons from "@expo/vector-icons/Ionicons";
import {
  appendContactTagUnique,
  buildQuickTagPool,
  CONTACT_MAX_TAG_LENGTH,
  CONTACT_MAX_TAGS,
  normalizeContactTag,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import {
  Btn,
  createThemedStyles,
  ErrorBanner,
  FormField,
  hapticSuccess,
  ModalSheet,
} from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";
import { ResetUserPasswordModal } from "./ResetUserPasswordModal";

export { ResetUserPasswordModal };

export interface EditUserTagsModalProps {
  visible: boolean;
  user: PublicUser | null;
  serverUrl: string;
  token?: string;
  availableTags?: string[];
  quickTagPool?: string[];
  onClose: () => void;
  onSave?: (userId: string, tags: string[]) => Promise<void>;
  onUpdated?: (user: PublicUser, quickTagPool?: string[]) => void;
}

export function EditUserTagsModal({
  visible,
  user,
  serverUrl,
  token,
  availableTags = [],
  quickTagPool = [],
  onClose,
  onSave,
  onUpdated,
}: EditUserTagsModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [sessionPoolTags, setSessionPoolTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible && user) {
      setDraftTags((user.tags ?? []).slice(0, CONTACT_MAX_TAGS));
      setTagInput("");
      setError(null);
    }
  }, [visible, user]);

  const effectiveQuickPool = useMemo(
    () =>
      buildQuickTagPool({
        availableTags,
        customPoolTags: [...quickTagPool, ...sessionPoolTags],
        draftTags,
      }),
    [availableTags, quickTagPool, sessionPoolTags, draftTags],
  );

  if (!visible || !user) return null;

  const addDraftTag = () => {
    const cleaned = normalizeContactTag(tagInput);
    if (cleaned) {
      setDraftTags((prev) => appendContactTagUnique(prev, cleaned));
      setSessionPoolTags((prev) => appendContactTagUnique(prev, cleaned));
    }
    setTagInput("");
  };

  const handleSave = async () => {
    if (saving) return;
    const pendingTag = normalizeContactTag(tagInput);
    const nextTags = appendContactTagUnique(draftTags, tagInput);
    if (pendingTag) setSessionPoolTags((prev) => appendContactTagUnique(prev, pendingTag));
    setSaving(true);
    setError(null);
    try {
      if (onSave) await onSave(user.id, nextTags);
      else if (token) {
        const res = await mobileApi.updateUserTags(serverUrl, token, user.id, nextTags);
        onUpdated?.(res.user, res.quickTagPool);
      } else {
        throw new Error("Недостаточно прав или отсутствует токен сессии");
      }
      hapticSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить теги пользователя");
    } finally {
      setSaving(false);
    }
  };

  const isDirty =
    tagInput.trim().length > 0 || JSON.stringify(draftTags) !== JSON.stringify(user.tags ?? []);

  return (
    <ModalSheet
      visible={visible}
      onClose={() => {
        if (!saving) onClose();
      }}
      dirty={isDirty}
      title={user.displayName}
      subtitle={`Теги сотрудника (${draftTags.length}/${CONTACT_MAX_TAGS})`}
      headerLeft={
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={user.displayName}
          avatarUrl={user.avatarUrl}
          size={36}
          fontSize={13}
        />
      }
      scrollable
      maxHeight="86%"
      testID="contact-tags-modal"
      footer={({ requestClose }) => (
        <View style={s.footerRow}>
          <Btn
            label="Отмена"
            variant="secondary"
            disabled={saving}
            onPress={requestClose}
            style={s.flex1}
          />
          <Btn
            label="Сохранить"
            loading={saving}
            testID="save-contact-tags-btn"
            onPress={() => {
              void handleSave();
            }}
            style={s.flex1}
          />
        </View>
      )}
    >
      <View style={s.block}>
        <Text style={s.sectionLabel}>Текущие теги</Text>
        <View style={s.tagsBox}>
          {draftTags.length > 0 ? (
            draftTags.map((tag) => (
              <View key={tag} style={s.activeTagPill}>
                <Text style={s.activeTagText}>#{tag}</Text>
                <Pressable
                  hitSlop={6}
                  disabled={saving}
                  onPress={() =>
                    setDraftTags((p) => p.filter((t) => t.toLowerCase() !== tag.toLowerCase()))
                  }
                  accessibilityLabel={`Удалить тег ${tag}`}
                >
                  <Ionicons name="close-circle" size={15} color={colors.primaryText} />
                </Pressable>
              </View>
            ))
          ) : (
            <Text style={s.emptyText}>Теги не назначены</Text>
          )}
        </View>
      </View>

      <View style={s.block}>
        <Text style={s.sectionLabel}>Добавить тег</Text>
        <View style={s.inputRow}>
          <FormField
            testID="contact-tag-input"
            value={tagInput}
            onChangeText={setTagInput}
            onSubmitEditing={addDraftTag}
            maxLength={CONTACT_MAX_TAG_LENGTH + 4}
            placeholder="Например: Backend, DevOps..."
            editable={!saving && draftTags.length < CONTACT_MAX_TAGS}
            containerStyle={s.flex1}
          />
          <Btn
            label="Добавить"
            icon="add"
            size="sm"
            disabled={
              saving || draftTags.length >= CONTACT_MAX_TAGS || !normalizeContactTag(tagInput)
            }
            onPress={addDraftTag}
          />
        </View>
      </View>

      <View style={s.block}>
        <Text style={s.sectionLabel}>Быстрый выбор</Text>
        <View style={s.presetsWrap}>
          {effectiveQuickPool.map((preset) => {
            const selected = draftTags.some((t) => t.toLowerCase() === preset.toLowerCase());
            const disabled = saving || (!selected && draftTags.length >= CONTACT_MAX_TAGS);
            return (
              <Pressable
                key={preset}
                testID={`quick-tag-pool-item-${preset}`}
                disabled={disabled}
                onPress={() =>
                  setDraftTags((p) =>
                    selected
                      ? p.filter((t) => t.toLowerCase() !== preset.toLowerCase())
                      : appendContactTagUnique(p, preset),
                  )
                }
                style={({ pressed }) => [
                  s.presetPill,
                  selected && s.presetPillActive,
                  disabled && s.disabled,
                  pressed && !disabled && { opacity: 0.78 },
                ]}
              >
                <Text style={[s.presetText, selected && s.presetTextActive]}>#{preset}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1 },
  block: { gap: 10 },
  sectionLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  tagsBox: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    minHeight: 46,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
  },
  activeTagPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  activeTagText: { color: colors.primaryText, fontSize: 12, fontWeight: "600" },
  emptyText: { color: colors.textDim, fontSize: 12 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  presetsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  presetPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
  },
  presetPillActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  presetText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  presetTextActive: { color: "#ffffff" },
  disabled: { opacity: 0.45 },
  footerRow: { flexDirection: "row", gap: 10 },
}));
