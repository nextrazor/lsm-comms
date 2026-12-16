import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useAppTheme } from "../theme";
import { Btn, createThemedStyles, ErrorBanner, FormField, ModalSheet, SwitchRow } from "../ui";

interface MobilePollCreatorModalProps {
  visible: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    question: string;
    options: string[];
    allowMultiple: boolean;
    isAnonymous: boolean;
  }) => Promise<void>;
}

export function MobilePollCreatorModal({
  visible,
  submitting,
  onClose,
  onSubmit,
}: MobilePollCreatorModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [question, setQuestion] = useState("");
  const nextOptIdRef = useRef(2);
  const [options, setOptions] = useState<Array<{ id: number; text: string }>>([
    { id: 0, text: "" },
    { id: 1, text: "" },
  ]);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setQuestion("");
      const firstId = nextOptIdRef.current;
      nextOptIdRef.current += 2;
      setOptions([
        { id: firstId, text: "" },
        { id: firstId + 1, text: "" },
      ]);
      setAllowMultiple(false);
      setIsAnonymous(false);
      setLocalError(null);
    }
  }, [visible]);

  const cleanOptions = options.map((o) => o.text.trim()).filter(Boolean);
  const canSubmit = question.trim().length > 0 && cleanOptions.length >= 2 && !submitting;

  const handleCreate = async () => {
    const q = question.trim();
    if (!q) return setLocalError("Введите вопрос опроса");
    if (cleanOptions.length < 2) return setLocalError("Укажите минимум 2 варианта ответа");
    setLocalError(null);
    try {
      await onSubmit({ question: q, options: cleanOptions, allowMultiple, isAnonymous });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Не удалось создать опрос");
    }
  };

  const isDirty =
    question.trim().length > 0 ||
    options.some((o) => o.text.trim().length > 0) ||
    options.length > 2 ||
    allowMultiple ||
    isAnonymous;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      title="Новый опрос"
      scrollable
      maxHeight="88%"
      footer={
        <Btn
          label={submitting ? "Создание..." : "Создать опрос"}
          loading={submitting}
          disabled={!canSubmit}
          onPress={() => void handleCreate()}
        />
      }
    >
      <ErrorBanner message={localError} onDismiss={() => setLocalError(null)} />
      <FormField
        label="Вопрос"
        value={question}
        onChangeText={setQuestion}
        placeholder="Например: Когда проводим ретро?"
        maxLength={300}
      />
      <Text style={s.label}>Варианты ответа</Text>
      {options.map((opt, idx) => (
        <View key={opt.id} style={s.optionRow}>
          <TextInput
            value={opt.text}
            onChangeText={(v) =>
              setOptions((prev) => prev.map((o) => (o.id === opt.id ? { ...o, text: v } : o)))
            }
            placeholder={`Вариант ${idx + 1}`}
            placeholderTextColor={colors.textDim}
            maxLength={150}
            returnKeyType={idx === options.length - 1 ? "done" : "next"}
            onSubmitEditing={
              idx === options.length - 1 && canSubmit ? () => void handleCreate() : undefined
            }
            style={s.optInput}
          />
          {options.length > 2 ? (
            <Pressable
              onPress={() => setOptions((prev) => prev.filter((o) => o.id !== opt.id))}
              hitSlop={8}
              style={({ pressed }) => [s.rmBtn, pressed && { opacity: 0.72 }]}
            >
              <Ionicons name="trash-outline" size={16} color={colors.dangerText} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {options.length < 10 ? (
        <Pressable
          onPress={() => {
            const id = nextOptIdRef.current++;
            setOptions((prev) => [...prev, { id, text: "" }]);
          }}
          style={({ pressed }) => [s.addBtn, pressed && { opacity: 0.72 }]}
        >
          <Ionicons name="add-circle-outline" size={17} color={colors.primaryText} />
          <Text style={s.addText}>Добавить вариант</Text>
        </Pressable>
      ) : null}
      <SwitchRow
        label="Выбор нескольких вариантов"
        value={allowMultiple}
        onValueChange={setAllowMultiple}
      />
      <SwitchRow label="Анонимное голосование" value={isAnonymous} onValueChange={setIsAnonymous} />
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  label: { color: colors.textMuted, fontSize: 12, fontWeight: "600", marginTop: 2 },
  optionRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  optInput: {
    flex: 1,
    backgroundColor: colors.inputBg,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    color: colors.text,
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  rmBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: colors.dangerSurface,
    alignItems: "center",
    justifyContent: "center",
  },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 6 },
  addText: { color: colors.primaryText, fontSize: 13.5, fontWeight: "600" },
}));
