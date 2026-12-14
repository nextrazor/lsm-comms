import type { ConversationSummaryDTO } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { Btn, createThemedStyles, FormField, SwitchRow } from "../../ui";

const PRESET_TAGS = ["команда", "проект", "новости", "поддержка", "разработка"];

interface ChatInfoEditFormProps {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  onSaved: (updated: ConversationSummaryDTO) => void;
  onError: (msg: string) => void;
}

export function ChatInfoEditForm({
  serverUrl,
  token,
  conversation,
  onSaved,
  onError,
}: ChatInfoEditFormProps) {
  const s = useStyles();
  const [title, setTitle] = useState(conversation.title ?? "");
  const [description, setDescription] = useState(conversation.description ?? "");
  const [tags, setTags] = useState<string[]>(conversation.tags ? [...conversation.tags] : []);
  const [customTag, setCustomTag] = useState("");
  const [isPublic, setIsPublic] = useState(conversation.isPublic ?? true);
  const [isBroadcast, setIsBroadcast] = useState(Boolean(conversation.isBroadcast));
  const [commentsEnabled, setCommentsEnabled] = useState(conversation.commentsEnabled ?? true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTitle(conversation.title ?? "");
    setDescription(conversation.description ?? "");
    setTags(conversation.tags ? [...conversation.tags] : []);
    setCustomTag("");
    setIsPublic(conversation.isPublic ?? true);
    setIsBroadcast(Boolean(conversation.isBroadcast));
    setCommentsEnabled(conversation.commentsEnabled ?? true);
  }, [conversation]);

  const allTagOptions = useMemo(() => Array.from(new Set([...PRESET_TAGS, ...tags])), [tags]);

  const toggleTag = (raw: string) => {
    const clean = raw.trim().toLowerCase();
    if (!clean) return;
    setTags((prev) => (prev.includes(clean) ? prev.filter((t) => t !== clean) : [...prev, clean]));
  };

  const handleSave = async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      onError("Введите название");
      return;
    }
    setSaving(true);
    try {
      const res = await mobileApi.updateConversation(serverUrl, token, conversation.id, {
        title: trimmed,
        description: description.trim() || null,
        tags,
        ...(conversation.type === "channel" ? { isPublic, isBroadcast, commentsEnabled } : {}),
      });
      onSaved(res.conversation);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось сохранить изменения");
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={s.editBox}>
      <FormField label="Название" value={title} onChangeText={setTitle} maxLength={100} />
      <FormField
        label="Описание"
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={400}
      />
      <Text style={s.editLabel}>Теги</Text>
      <View style={s.tagsEditRow}>
        {allTagOptions.map((tag) => {
          const active = tags.includes(tag);
          return (
            <Pressable
              key={tag}
              onPress={() => toggleTag(tag)}
              style={[s.tagChip, active && s.tagChipActive]}
            >
              <Text style={[s.tagChipTxt, active && { color: "#ffffff" }]}>#{tag}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.customTagRow}>
        <View style={{ flex: 1 }}>
          <FormField
            label="Свой тег"
            value={customTag}
            onChangeText={setCustomTag}
            placeholder="релизы"
            maxLength={24}
          />
        </View>
        <Btn
          label="Добавить"
          variant="secondary"
          size="sm"
          onPress={() => {
            toggleTag(customTag);
            setCustomTag("");
          }}
        />
      </View>
      {conversation.type === "channel" ? (
        <View style={s.switches}>
          <SwitchRow label="Публичный канал" value={isPublic} onValueChange={setIsPublic} />
          <SwitchRow label="Режим вещания" value={isBroadcast} onValueChange={setIsBroadcast} />
          <SwitchRow
            label="Комментарии под постами"
            value={commentsEnabled}
            onValueChange={setCommentsEnabled}
          />
        </View>
      ) : null}
      <Btn
        label="Сохранить"
        variant="primary"
        loading={saving}
        onPress={() => {
          void handleSave();
        }}
      />
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  editBox: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 8,
  },
  editLabel: { fontSize: 12, fontWeight: "700", color: c.textSecondary },
  tagsEditRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tagChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  tagChipActive: { backgroundColor: c.primary, borderColor: c.primary },
  tagChipTxt: { fontSize: 12, fontWeight: "600", color: c.textSecondary },
  customTagRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  switches: { gap: 4 },
}));
