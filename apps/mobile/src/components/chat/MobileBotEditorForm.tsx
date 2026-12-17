import type { ChatBotDTO, CreateChatBotInput } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  type BotEditorFormState,
  botToEditorForm,
  buildBotEditorInput,
  EMPTY_BOT_FORM,
} from "../../lib/mobileChatTelegramHelpers";
import { Btn, createThemedStyles, FormField, SwitchRow } from "../../ui";

interface MobileBotEditorFormProps {
  /** `null` creates a new bot; a bot switches the form into edit mode (username is fixed). */
  initial: ChatBotDTO | null;
  saving: boolean;
  onSubmit: (input: CreateChatBotInput) => void;
  onCancel?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Create/edit form for a Bot API bot: profile, webhook (+ secret), slash commands, visibility. */
export function MobileBotEditorForm({
  initial,
  saving,
  onSubmit,
  onCancel,
  onDirtyChange,
}: MobileBotEditorFormProps) {
  const s = useStyles();
  const mode = initial ? "edit" : "create";
  const [form, setForm] = useState<BotEditorFormState>(
    initial ? botToEditorForm(initial) : EMPTY_BOT_FORM,
  );
  useEffect(() => setForm(initial ? botToEditorForm(initial) : EMPTY_BOT_FORM), [initial]);
  const hasInput = Boolean(
    form.displayName.trim() ||
      form.username.trim() ||
      form.description.trim() ||
      form.webhookUrl.trim() ||
      form.commands.trim(),
  );
  useEffect(() => {
    onDirtyChange?.(mode === "edit" || hasInput);
  }, [hasInput, mode, onDirtyChange]);
  const patch = (next: Partial<BotEditorFormState>) => setForm((f) => ({ ...f, ...next }));
  const result = buildBotEditorInput(form, mode);

  return (
    <View style={s.form}>
      <FormField
        label="Имя бота"
        value={form.displayName}
        onChangeText={(displayName) => patch({ displayName })}
        placeholder="Помощник"
        maxLength={80}
      />
      {mode === "create" ? (
        <FormField
          label="Username"
          value={form.username}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(username) => patch({ username })}
          placeholder="@helper_bot"
        />
      ) : (
        <Text style={s.username}>@{form.username}</Text>
      )}
      <FormField
        label="Описание"
        value={form.description}
        multiline
        maxLength={300}
        onChangeText={(description) => patch({ description })}
        placeholder="Что умеет бот"
      />
      <FormField
        label="Webhook URL (необязательно)"
        value={form.webhookUrl}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onChangeText={(webhookUrl) => patch({ webhookUrl })}
        placeholder="https://example.com/hook"
      />
      <FormField
        label="Секрет webhook (необязательно)"
        value={form.webhookSecret}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        onChangeText={(webhookSecret) => patch({ webhookSecret })}
        hint={mode === "edit" ? "Оставьте пустым, чтобы сохранить текущий секрет" : undefined}
      />
      <FormField
        label="Команды (по одной в строке)"
        value={form.commands}
        multiline
        autoCapitalize="none"
        onChangeText={(commands) => patch({ commands })}
        placeholder={"/start - Запустить бота\n/help - Помощь"}
        hint="Формат: /команда - описание"
        inputStyle={s.commandsInput}
      />
      <SwitchRow
        icon={form.isPublic ? "globe-outline" : "lock-closed-outline"}
        label="Публичный бот"
        subtitle={
          form.isPublic
            ? "Любой сотрудник может подключить бота и написать ему"
            : "Доступен только вам и администраторам"
        }
        value={form.isPublic}
        onValueChange={(isPublic) => patch({ isPublic })}
      />
      <Text style={s.hint}>
        Режим приватности: в группах бот по умолчанию видит только команды и упоминания.
      </Text>
      {!result.ok && (form.displayName || form.username || form.commands || form.webhookUrl) ? (
        <Text style={s.error}>{result.error}</Text>
      ) : null}
      <Btn
        label={mode === "edit" ? "Сохранить" : "Создать бота"}
        icon={mode === "edit" ? "checkmark-outline" : "add-circle-outline"}
        fullWidth
        loading={saving}
        disabled={!result.ok}
        onPress={() => {
          if (result.ok) onSubmit(result.input);
        }}
      />
      {onCancel ? <Btn label="Отмена" variant="outline" fullWidth onPress={onCancel} /> : null}
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  form: { gap: 12 },
  username: { fontSize: 14, fontWeight: "600", color: c.textSecondary },
  commandsInput: { minHeight: 84, textAlignVertical: "top" },
  hint: { fontSize: 12, color: c.textMuted },
  error: { fontSize: 12, color: c.dangerText },
}));
