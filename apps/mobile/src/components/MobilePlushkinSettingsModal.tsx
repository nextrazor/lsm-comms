import Ionicons from "@expo/vector-icons/Ionicons";
import type { PlushkinResponseStyle, PlushkinUserPreferencesDTO } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { mobileApi } from "../api";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

const STYLE_OPTIONS: ReadonlyArray<{ id: PlushkinResponseStyle; label: string }> = [
  { id: "balanced", label: "Баланс" },
  { id: "concise", label: "Кратко" },
  { id: "detailed", label: "Подробно" },
  { id: "technical", label: "Технично" },
];

export function MobilePlushkinSettingsControl({
  serverUrl,
  token,
  onResetContext,
}: {
  serverUrl: string;
  token: string;
  onResetContext?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [prefs, setPrefs] = useState<PlushkinUserPreferencesDTO>({
    responseStyle: "balanced",
    customInstructions: "",
    memoryNotes: [],
  });

  const loadPrefs = () => {
    setLoading(true);
    setLoadError(null);
    return mobileApi
      .getPlushkinPreferences(serverUrl, token)
      .then((res) => {
        setPrefs(res.preferences);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        setLoadError(
          err instanceof Error ? err.message : "Не удалось загрузить сохранённые настройки",
        );
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setLoadError(null);
    void mobileApi
      .getPlushkinPreferences(serverUrl, token)
      .then((res) => {
        if (alive) {
          setPrefs(res.preferences);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (alive) {
          setLoadError(
            err instanceof Error ? err.message : "Не удалось загрузить сохранённые настройки",
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, serverUrl, token]);

  const memoryNotes = prefs.memoryNotes ?? [];
  const addMemory = () => {
    const clean = memoryDraft.trim().slice(0, 200);
    if (!clean || memoryNotes.includes(clean)) return;
    setPrefs((p) => ({ ...p, memoryNotes: [...(p.memoryNotes ?? []), clean].slice(0, 15) }));
    setMemoryDraft("");
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await mobileApi.updatePlushkinPreferences(serverUrl, token, prefs);
      setPrefs(res.preferences);
      setOpen(false);
    } catch (err) {
      Alert.alert("Ошибка", err instanceof Error ? err.message : "Не удалось сохранить настройки");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Pressable
        testID="mobile-plushkin-prefs-btn"
        onPress={() => setOpen(true)}
        style={s.triggerBtn}
      >
        <Ionicons name="options-outline" size={13} color={colors.primary} />
        <Text style={s.triggerTxt}>Стиль</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <View style={s.sheetHead}>
              <Text style={s.sheetTitle}>Персонализация Плюшкина</Text>
              <Pressable onPress={() => setOpen(false)} style={s.iconBtn}>
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </Pressable>
            </View>

            <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
              {loadError ? (
                <View style={s.errorBox}>
                  <Text style={s.errorTxt}>{loadError}</Text>
                  <Pressable onPress={() => void loadPrefs()} style={s.retryBtn}>
                    <Text style={s.retryTxt}>Повторить</Text>
                  </Pressable>
                </View>
              ) : null}
              <Text style={s.label}>Стиль ответов</Text>
              <View style={s.styleGrid}>
                {STYLE_OPTIONS.map((opt) => {
                  const active = prefs.responseStyle === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => setPrefs((p) => ({ ...p, responseStyle: opt.id }))}
                      style={[s.styleBtn, active && s.styleBtnActive]}
                    >
                      <Text style={[s.styleTxt, active && s.styleTxtActive]}>{opt.label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={s.label}>Персональные инструкции (Custom Instructions)</Text>
              <TextInput
                multiline
                numberOfLines={3}
                maxLength={1500}
                value={prefs.customInstructions}
                onChangeText={(t) => setPrefs((p) => ({ ...p, customInstructions: t }))}
                placeholder="Например: отвечай по делу, приводи примеры на TypeScript..."
                placeholderTextColor={colors.textDim}
                style={s.textArea}
              />

              <View style={s.memHeadRow}>
                <Text style={s.label}>Память Плюшкина ({memoryNotes.length}/15)</Text>
                {memoryNotes.length > 0 ? (
                  <Pressable onPress={() => setPrefs((p) => ({ ...p, memoryNotes: [] }))}>
                    <Text style={s.clearMemTxt}>Очистить</Text>
                  </Pressable>
                ) : null}
              </View>
              {memoryNotes.length > 0 ? (
                <View style={s.memWrap}>
                  {memoryNotes.map((note) => (
                    <View key={note} style={s.memPill}>
                      <Text style={s.memTxt} numberOfLines={1}>
                        {note}
                      </Text>
                      <Pressable
                        hitSlop={6}
                        onPress={() =>
                          setPrefs((p) => ({
                            ...p,
                            memoryNotes: (p.memoryNotes ?? []).filter((x) => x !== note),
                          }))
                        }
                      >
                        <Ionicons name="close-circle" size={14} color={colors.textMuted} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}
              <View style={s.memInputRow}>
                <TextInput
                  value={memoryDraft}
                  onChangeText={setMemoryDraft}
                  onSubmitEditing={addMemory}
                  placeholder="Запомнить факт между тредами..."
                  placeholderTextColor={colors.textDim}
                  style={s.memInput}
                />
                <Pressable onPress={addMemory} style={s.addBtn}>
                  <Ionicons name="add" size={18} color="#fff" />
                </Pressable>
              </View>
            </ScrollView>

            <View style={s.footer}>
              {onResetContext ? (
                <Pressable
                  onPress={() => {
                    setOpen(false);
                    onResetContext();
                  }}
                  style={s.resetBtn}
                >
                  <Ionicons name="refresh" size={14} color={colors.textMuted} />
                  <Text style={s.resetTxt}>Сбросить контекст чата</Text>
                </Pressable>
              ) : (
                <View />
              )}
              <Pressable
                disabled={saving || loading || Boolean(loadError)}
                onPress={() => void handleSave()}
                style={[s.saveBtn, (saving || loading || Boolean(loadError)) && { opacity: 0.45 }]}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={s.saveTxt}>Сохранить</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  triggerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primarySurface,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  triggerTxt: { fontSize: 11, fontWeight: "600", color: colors.primary },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "82%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    gap: 12,
  },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  iconBtn: { padding: 4 },
  body: { maxHeight: 400 },
  label: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.textMuted,
    marginTop: 10,
    marginBottom: 6,
  },
  styleGrid: { flexDirection: "row", gap: 6 },
  styleBtn: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
  },
  styleBtnActive: { backgroundColor: colors.primary },
  styleTxt: { fontSize: 11.5, fontWeight: "600", color: colors.textMuted },
  styleTxtActive: { color: "#fff" },
  textArea: {
    minHeight: 76,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.inputBg,
    color: colors.text,
    padding: 10,
    fontSize: 13,
    textAlignVertical: "top",
  },
  memWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  memPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 14,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: "100%",
  },
  memTxt: { fontSize: 11.5, color: colors.text, maxWidth: 230 },
  memInputRow: { flexDirection: "row", gap: 6, alignItems: "center" },
  memInput: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.inputBg,
    color: colors.text,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12.5,
  },
  addBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 6,
  },
  resetBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: colors.surfaceAlt,
  },
  resetTxt: { fontSize: 12, color: colors.textMuted, fontWeight: "600" },
  saveBtn: {
    borderRadius: 10,
    backgroundColor: colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  saveTxt: { color: "#fff", fontSize: 13, fontWeight: "700" },
  memHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  clearMemTxt: { fontSize: 11, fontWeight: "600", color: colors.danger, marginTop: 12 },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 4,
  },
  errorTxt: { flex: 1, fontSize: 11.5, color: colors.danger },
  retryBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: colors.primarySurface,
  },
  retryTxt: { fontSize: 11, fontWeight: "600", color: colors.primary },
}));
