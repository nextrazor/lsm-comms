import Ionicons from "@expo/vector-icons/Ionicons";
import {
  buildCorporateSignatureHtml,
  type ExchangeMailSettingsDTO,
  getNormalizedMailSignatures,
  type MailSignatureDTO,
  syncLegacyMailSignatureFields,
} from "@lsm/shared/client";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useState } from "react";
import { Image, Pressable, Text, TextInput, View } from "react-native";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, SegmentedTabs, SwitchRow } from "../../ui";
import { EmailHtmlWebView } from "./EmailHtmlWebView";

export interface MailSignatureSectionProps {
  serverUrl: string;
  token: string;
  accountEmail?: string;
  settings: ExchangeMailSettingsDTO;
  onUpdateSettings: (patch: Partial<ExchangeMailSettingsDTO>) => Promise<void>;
  onToast?: (msg: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function makeSigId(): string {
  return `sig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function MailSignatureSection({
  serverUrl,
  token,
  accountEmail,
  settings,
  onUpdateSettings,
  onToast,
  onDirtyChange,
}: MailSignatureSectionProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [signatures, setSignatures] = useState<MailSignatureDTO[]>(() =>
    getNormalizedMailSignatures(settings),
  );
  const [selectedId, setSelectedId] = useState<string>(() => signatures[0]?.id ?? "");
  const [defaultNewId, setDefaultNewId] = useState<string | null>(
    settings.defaultNewSignatureId ?? signatures[0]?.id ?? null,
  );
  const [defaultReplyId, setDefaultReplyId] = useState<string | null>(
    settings.defaultReplySignatureId === undefined
      ? (settings.defaultNewSignatureId ?? signatures[0]?.id ?? null)
      : settings.defaultReplySignatureId,
  );
  const [mode, setMode] = useState<"builder" | "editor">("editor");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Corporate template builder state
  const [tplLogo, setTplLogo] = useState<string | null>(null);
  const [tplDivider, setTplDivider] = useState(true);
  const [tplGreeting, setTplGreeting] = useState("С уважением,");
  const [tplFullName, setTplFullName] = useState("");
  const [tplJobTitle, setTplJobTitle] = useState("");
  const [tplDepartment, setTplDepartment] = useState("");
  const [tplEmail, setTplEmail] = useState(accountEmail ?? "");
  const [tplPhoneLabel, setTplPhoneLabel] = useState("моб.");
  const [tplPhone, setTplPhone] = useState("");
  const [tplExtra, setTplExtra] = useState("");

  useEffect(() => {
    const next = getNormalizedMailSignatures(settings);
    setSignatures(next);
    setSelectedId((cur) => (next.some((x) => x.id === cur) ? cur : (next[0]?.id ?? "")));
    setDefaultNewId(settings.defaultNewSignatureId ?? next[0]?.id ?? null);
    setDefaultReplyId(
      settings.defaultReplySignatureId === undefined
        ? (settings.defaultNewSignatureId ?? next[0]?.id ?? null)
        : settings.defaultReplySignatureId,
    );
    setDirty(false);
  }, [settings]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const activeSig = signatures.find((x) => x.id === selectedId) ?? signatures[0] ?? null;

  const markChanged = (nextList: MailSignatureDTO[]) => {
    setSignatures(nextList);
    setDirty(true);
  };

  const handleAdd = (openBuilder: boolean) => {
    if (signatures.length >= 10) return;
    const id = makeSigId();
    const created: MailSignatureDTO = {
      id,
      name: signatures.length === 0 ? "Основная подпись" : `Подпись ${signatures.length + 1}`,
      html: "",
      isHtml: true,
    };
    const next = [...signatures, created];
    markChanged(next);
    setSelectedId(id);
    if (signatures.length === 0) {
      setDefaultNewId(id);
      setDefaultReplyId(id);
    }
    setMode(openBuilder ? "builder" : "editor");
  };

  const handlePatchActive = (patch: Partial<MailSignatureDTO>) => {
    if (!activeSig) return;
    markChanged(signatures.map((x) => (x.id === activeSig.id ? { ...x, ...patch } : x)));
  };

  const handleDeleteActive = () => {
    if (!activeSig) return;
    const next = signatures.filter((x) => x.id !== activeSig.id);
    markChanged(next);
    setSelectedId(next[0]?.id ?? "");
    if (defaultNewId === activeSig.id) setDefaultNewId(next[0]?.id ?? null);
    if (defaultReplyId === activeSig.id) setDefaultReplyId(next[0]?.id ?? null);
  };

  const handlePickLogo = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      onToast?.("Нет доступа к фотогалерее");
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      base64: true,
      quality: 0.8,
    });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    const b64 = asset.base64 ?? (await new File(asset.uri).base64());
    if (b64.length > 180_000) {
      onToast?.("Выберите логотип меньшего размера (до 130 КБ)");
      return;
    }
    const mime = asset.mimeType || "image/png";
    setTplLogo(`data:${mime};base64,${b64}`);
  };

  const handleApplyBuilder = () => {
    const html = buildCorporateSignatureHtml({
      logoDataUrl: tplLogo,
      logoWidth: 80,
      showTopDivider: tplDivider,
      greeting: tplGreeting,
      fullName: tplFullName,
      jobTitle: tplJobTitle,
      department: tplDepartment,
      email: tplEmail,
      phoneLabel: tplPhoneLabel,
      phone: tplPhone,
      extraLine: tplExtra,
    });
    if (!activeSig) {
      const id = makeSigId();
      markChanged([{ id, name: "Рабочая подпись", html, isHtml: true }]);
      setSelectedId(id);
      setDefaultNewId(id);
      setDefaultReplyId(id);
    } else {
      handlePatchActive({ html, isHtml: true });
    }
    setMode("editor");
  };

  const handleSave = () => {
    setSaving(true);
    const synced = syncLegacyMailSignatureFields({
      ...settings,
      signatureEnabled: settings.signatureEnabled || signatures.length > 0,
      signatures,
      defaultNewSignatureId: defaultNewId,
      defaultReplySignatureId: defaultReplyId,
    });
    void onUpdateSettings({
      signatureEnabled: synced.signatureEnabled,
      signatureText: synced.signatureText,
      signatureIsHtml: synced.signatureIsHtml,
      signatures: synced.signatures,
      defaultNewSignatureId: synced.defaultNewSignatureId,
      defaultReplySignatureId: synced.defaultReplySignatureId,
    })
      .then(() => {
        setDirty(false);
        onToast?.("Подписи сохранены");
      })
      .finally(() => setSaving(false));
  };

  return (
    <View style={s.card}>
      <View style={s.headRow}>
        <Text style={s.sectionTitle}>Подписи</Text>
        {signatures.length < 10 ? (
          <View style={s.rowGap}>
            <Btn
              label="С логотипом"
              icon="image-outline"
              size="xs"
              variant="secondary"
              onPress={() => handleAdd(true)}
            />
            <Btn
              label="Новая"
              icon="add"
              size="xs"
              variant="outline"
              onPress={() => handleAdd(false)}
            />
          </View>
        ) : null}
      </View>

      <SwitchRow
        label="Автоматически добавлять подпись"
        value={settings.signatureEnabled}
        onValueChange={(v) => {
          void onUpdateSettings({ signatureEnabled: v }).catch(() => {});
        }}
      />

      {signatures.length > 0 ? (
        <>
          <View style={s.chipsWrap}>
            {signatures.map((sig) => (
              <Pressable
                key={sig.id}
                onPress={() => setSelectedId(sig.id)}
                style={[s.sigChip, sig.id === activeSig?.id && s.sigChipActive]}
              >
                <Text
                  style={[s.sigChipText, sig.id === activeSig?.id && s.sigChipTextActive]}
                  numberOfLines={1}
                >
                  {sig.name}
                </Text>
              </Pressable>
            ))}
          </View>

          {settings.signatureEnabled ? (
            <View style={s.defaultsWrap}>
              <Text style={s.fieldLabel}>Для новых писем</Text>
              <View style={s.chipsWrap}>
                <Pressable
                  onPress={() => {
                    setDefaultNewId(null);
                    setDirty(true);
                  }}
                  style={[s.sigChip, defaultNewId === null && s.sigChipActive]}
                >
                  <Text style={[s.sigChipText, defaultNewId === null && s.sigChipTextActive]}>
                    Без подписи
                  </Text>
                </Pressable>
                {signatures.map((sig) => (
                  <Pressable
                    key={`new-${sig.id}`}
                    onPress={() => {
                      setDefaultNewId(sig.id);
                      setDirty(true);
                    }}
                    style={[s.sigChip, defaultNewId === sig.id && s.sigChipActive]}
                  >
                    <Text style={[s.sigChipText, defaultNewId === sig.id && s.sigChipTextActive]}>
                      {sig.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={s.fieldLabel}>Для ответов и пересылок</Text>
              <View style={s.chipsWrap}>
                <Pressable
                  onPress={() => {
                    setDefaultReplyId(null);
                    setDirty(true);
                  }}
                  style={[s.sigChip, defaultReplyId === null && s.sigChipActive]}
                >
                  <Text style={[s.sigChipText, defaultReplyId === null && s.sigChipTextActive]}>
                    Без подписи
                  </Text>
                </Pressable>
                {signatures.map((sig) => (
                  <Pressable
                    key={`rep-${sig.id}`}
                    onPress={() => {
                      setDefaultReplyId(sig.id);
                      setDirty(true);
                    }}
                    style={[s.sigChip, defaultReplyId === sig.id && s.sigChipActive]}
                  >
                    <Text style={[s.sigChipText, defaultReplyId === sig.id && s.sigChipTextActive]}>
                      {sig.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {activeSig ? (
            <View style={s.editorBox}>
              <View style={s.nameRow}>
                <TextInput
                  value={activeSig.name}
                  onChangeText={(name) => handlePatchActive({ name })}
                  placeholder="Название подписи"
                  placeholderTextColor={colors.textDim}
                  style={[s.input, s.flex1]}
                />
                <Pressable onPress={handleDeleteActive} style={s.delBtn}>
                  <Ionicons name="trash-outline" size={16} color={colors.danger} />
                </Pressable>
              </View>

              <SegmentedTabs
                value={mode}
                onChange={(v) => setMode(v === "builder" ? "builder" : "editor")}
                options={[
                  { id: "editor", label: "Текст / HTML" },
                  { id: "builder", label: "Конструктор с логотипом" },
                ]}
              />

              {mode === "builder" ? (
                <View style={s.builderWrap}>
                  <View style={s.rowGap}>
                    {tplLogo ? (
                      <Image source={{ uri: tplLogo }} style={s.logoThumb} resizeMode="contain" />
                    ) : null}
                    <Btn
                      label={tplLogo ? "Заменить логотип" : "Выбрать логотип"}
                      icon="image-outline"
                      size="xs"
                      variant="secondary"
                      onPress={() => {
                        void handlePickLogo();
                      }}
                    />
                    {tplLogo ? (
                      <Btn
                        label="Убрать"
                        size="xs"
                        variant="outline"
                        onPress={() => setTplLogo(null)}
                      />
                    ) : null}
                  </View>
                  <SwitchRow
                    label="Линия сверху"
                    value={tplDivider}
                    onValueChange={setTplDivider}
                  />
                  <TextInput
                    value={tplGreeting}
                    onChangeText={setTplGreeting}
                    placeholder="С уважением,"
                    placeholderTextColor={colors.textDim}
                    style={s.input}
                  />
                  <TextInput
                    value={tplFullName}
                    onChangeText={setTplFullName}
                    placeholder="Имя и фамилия (Новиков Роман)"
                    placeholderTextColor={colors.textDim}
                    style={s.input}
                  />
                  <TextInput
                    value={tplJobTitle}
                    onChangeText={setTplJobTitle}
                    placeholder="Должность"
                    placeholderTextColor={colors.textDim}
                    style={s.input}
                  />
                  <TextInput
                    value={tplDepartment}
                    onChangeText={setTplDepartment}
                    placeholder="Отдел и компания"
                    placeholderTextColor={colors.textDim}
                    style={s.input}
                  />
                  <TextInput
                    value={tplEmail}
                    onChangeText={setTplEmail}
                    placeholder="Email"
                    placeholderTextColor={colors.textDim}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    style={s.input}
                  />
                  <View style={s.rowGap}>
                    <TextInput
                      value={tplPhoneLabel}
                      onChangeText={setTplPhoneLabel}
                      placeholder="моб."
                      placeholderTextColor={colors.textDim}
                      style={[s.input, s.phonePrefix]}
                    />
                    <TextInput
                      value={tplPhone}
                      onChangeText={setTplPhone}
                      placeholder="+7(906) 341-54-17"
                      placeholderTextColor={colors.textDim}
                      keyboardType="phone-pad"
                      style={[s.input, s.flex1]}
                    />
                  </View>
                  <TextInput
                    value={tplExtra}
                    onChangeText={setTplExtra}
                    placeholder="Доп. строка или сайт (необязательно)"
                    placeholderTextColor={colors.textDim}
                    style={s.input}
                  />
                  <Btn
                    label="Сформировать подпись"
                    icon="checkmark"
                    size="xs"
                    onPress={handleApplyBuilder}
                  />
                </View>
              ) : (
                <>
                  <SwitchRow
                    label="Подпись в формате HTML"
                    value={activeSig.isHtml}
                    onValueChange={(isHtml) => handlePatchActive({ isHtml })}
                  />
                  <TextInput
                    value={activeSig.html}
                    onChangeText={(html) => handlePatchActive({ html })}
                    placeholder="С уважением, ..."
                    placeholderTextColor={colors.textDim}
                    multiline
                    style={s.multiline}
                  />
                </>
              )}

              {activeSig.html.trim() ? (
                <View style={s.sigPreview}>
                  <Text style={s.fieldLabel}>Предпросмотр подписи</Text>
                  <EmailHtmlWebView
                    serverUrl={serverUrl}
                    token={token}
                    messageId={`sig-preview-${activeSig.id}`}
                    bodyHtml={activeSig.isHtml ? activeSig.html : null}
                    bodyText={activeSig.isHtml ? null : activeSig.html}
                    bodyPreview={null}
                    fromEmail={null}
                    autoLoadExternalImages
                    readerTheme={settings.readerTheme}
                    collapseQuotedText={false}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          <Btn
            label="Сохранить подписи"
            icon="save-outline"
            size="xs"
            loading={saving}
            onPress={handleSave}
          />
        </>
      ) : (
        <View style={s.emptyBox}>
          <Text style={s.emptyText}>
            Создайте подпись с логотипом компании — она будет подставляться автоматически и
            выбираться прямо в окне письма.
          </Text>
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 12,
    gap: 10,
  },
  headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 6 },
  flex1: { flex: 1 },
  sectionTitle: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  fieldLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  sigChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: 180,
  },
  sigChipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  sigChipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  sigChipTextActive: { color: colors.accent },
  defaultsWrap: { gap: 6 },
  editorBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 10,
    gap: 8,
  },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  delBtn: {
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    color: colors.text,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
  },
  phonePrefix: { width: 64 },
  builderWrap: { gap: 8 },
  logoThumb: {
    width: 48,
    height: 48,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
  },
  multiline: {
    minHeight: 84,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    color: colors.text,
    padding: 10,
    fontSize: 13,
    textAlignVertical: "top",
  },
  sigPreview: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    padding: 8,
    gap: 6,
  },
  emptyBox: {
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.borderStrong,
    padding: 10,
  },
  emptyText: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
}));
