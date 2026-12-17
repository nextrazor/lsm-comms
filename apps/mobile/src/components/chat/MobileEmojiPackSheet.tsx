import { Ionicons } from "@expo/vector-icons";
import { buildAuthAssetUrl, type EmojiPackDTO } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { mobileApi } from "../../api";
import { emitEmojiPacksChanged } from "../../lib/emojiPackEvents";
import { pickGalleryMedia } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { Btn, copyText, createThemedStyles, ErrorBanner, ModalSheet } from "../../ui";

export interface MobileEmojiPackSheetProps {
  visible: boolean;
  mode: "view" | "create";
  serverUrl: string;
  token: string;
  slug?: string;
  itemId?: string;
  onClose: () => void;
}

export function MobileEmojiPackSheet({
  visible,
  mode,
  serverUrl,
  token,
  slug,
  itemId,
  onClose,
}: MobileEmojiPackSheetProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [pack, setPack] = useState<EmojiPackDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [pickedFiles, setPickedFiles] = useState<
    Array<{ id: string; uri: string; name: string; mimeType: string }>
  >([]);

  useEffect(() => {
    if (!visible) {
      setPack(null);
      setErr(null);
      setTitle("");
      setDescription("");
      setPickedFiles([]);
      return;
    }
    if (mode !== "view" || (!slug && !itemId)) return;
    let active = true;
    setLoading(true);
    setErr(null);
    const req = slug
      ? mobileApi.getEmojiPackBySlug(serverUrl, token, slug)
      : mobileApi.getEmojiPackByItem(serverUrl, token, itemId!);
    void req
      .then((res) => {
        if (active) setPack(res.pack);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : "Не удалось загрузить пак эмодзи");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [itemId, mode, serverUrl, slug, token, visible]);

  const handlePickFiles = async () => {
    try {
      const files = await pickGalleryMedia(true);
      if (files.length > 0) {
        setPickedFiles((prev) =>
          [
            ...prev,
            ...files.map((f, idx) => ({
              id: `${Date.now()}-${idx}-${f.uri}`,
              uri: f.uri,
              name: f.name,
              mimeType: f.mimeType,
            })),
          ].slice(0, 30),
        );
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось выбрать файлы");
    }
  };

  const handleCreate = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErr("Укажите название пака");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const { pack: created } = await mobileApi.createEmojiPack(serverUrl, token, {
        title: cleanTitle,
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      let finalPack = created;
      if (pickedFiles.length > 0) {
        const uploaded = await mobileApi.uploadEmojiPackItems(
          serverUrl,
          token,
          created.id,
          pickedFiles.map((f) => ({ file: { uri: f.uri, name: f.name, type: f.mimeType } })),
        );
        finalPack = uploaded.pack;
      }
      setPack(finalPack);
      setPickedFiles([]);
      emitEmojiPacksChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось создать пак");
    } finally {
      setBusy(false);
    }
  };

  const handleAddMoreItems = async () => {
    if (!pack) return;
    setErr(null);
    try {
      const files = await pickGalleryMedia(true);
      if (files.length === 0) return;
      setBusy(true);
      const uploaded = await mobileApi.uploadEmojiPackItems(
        serverUrl,
        token,
        pack.id,
        files.map((f) => ({ file: { uri: f.uri, name: f.name, type: f.mimeType } })),
      );
      setPack(uploaded.pack);
      emitEmojiPacksChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось добавить эмодзи");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleInstall = async () => {
    if (!pack) return;
    setBusy(true);
    setErr(null);
    try {
      if (pack.isInstalled) {
        await mobileApi.uninstallEmojiPack(serverUrl, token, pack.id);
        setPack({ ...pack, isInstalled: false });
      } else {
        const res = await mobileApi.installEmojiPack(serverUrl, token, pack.id);
        setPack(res.pack);
      }
      emitEmojiPacksChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось обновить пак");
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePack = () => {
    if (!pack) return;
    const packId = pack.id;
    Alert.alert("Удалить пак?", `Пак «${pack.title}» будет удалён с сервера.`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          void mobileApi
            .deleteEmojiPack(serverUrl, token, packId)
            .then(() => {
              emitEmojiPacksChanged();
              onClose();
            })
            .catch((e) => setErr(e instanceof Error ? e.message : "Ошибка удаления"))
            .finally(() => setBusy(false));
        },
      },
    ]);
  };

  const handleCopyLink = async () => {
    if (!pack) return;
    const shareUrl = `${serverUrl.replace(/\/+$/, "")}/emoji-pack/${encodeURIComponent(pack.slug)}`;
    await copyText(shareUrl);
    Alert.alert("Ссылка скопирована", shareUrl);
  };

  const sheetTitle = pack ? pack.title : mode === "create" ? "Создать пак эмодзи" : "Пак эмодзи";
  const isDirty =
    !pack &&
    mode === "create" &&
    (title.trim().length > 0 || description.trim().length > 0 || pickedFiles.length > 0);

  const handleDeleteItem = (emojiItemId: string) => {
    if (!pack || busy) return;
    Alert.alert("Удалить эмодзи из пака?", undefined, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setBusy(true);
            setErr(null);
            try {
              await mobileApi.deleteEmojiPackItem(serverUrl, token, pack.id, emojiItemId);
              setPack((prev) =>
                prev
                  ? {
                      ...prev,
                      items: prev.items.filter((it) => it.id !== emojiItemId),
                      itemCount: Math.max(0, prev.itemCount - 1),
                    }
                  : prev,
              );
              emitEmojiPacksChanged();
            } catch (e) {
              setErr(e instanceof Error ? e.message : "Не удалось удалить эмодзи");
            } finally {
              setBusy(false);
            }
          })();
        },
      },
    ]);
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      title={sheetTitle}
      maxHeight="84%"
    >
      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      {loading ? (
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !pack && mode === "create" ? (
        <ScrollView contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
          <Text style={s.hint}>
            Пак сохраняется на сервере без общего каталога — другие пользователи смогут добавить его
            только по вашей ссылке или нажав на эмодзи в чате.
          </Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Название пака"
            placeholderTextColor={colors.textMuted}
            maxLength={60}
            style={s.input}
          />
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Описание (необязательно)"
            placeholderTextColor={colors.textMuted}
            maxLength={240}
            style={s.input}
          />
          <Btn
            label={
              pickedFiles.length > 0
                ? `Выбрано файлов: ${pickedFiles.length} (добавить ещё)`
                : "Выбрать изображения эмодзи"
            }
            variant="secondary"
            onPress={() => void handlePickFiles()}
          />
          {pickedFiles.length > 0 ? (
            <View style={s.pickedWrap}>
              {pickedFiles.map((f) => (
                <View key={f.id} style={s.pickedChip}>
                  <Image source={{ uri: f.uri }} style={s.pickedThumb} resizeMode="contain" />
                  <Text style={s.pickedName} numberOfLines={1}>
                    {f.name}
                  </Text>
                  <Pressable
                    hitSlop={6}
                    onPress={() =>
                      setPickedFiles((prev) => prev.filter((item) => item.id !== f.id))
                    }
                    style={s.pickedRemove}
                  >
                    <Ionicons name="close-circle" size={16} color={colors.dangerText} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          <Btn
            label="Создать пак"
            loading={busy}
            disabled={!title.trim()}
            onPress={() => void handleCreate()}
          />
        </ScrollView>
      ) : pack ? (
        <View style={s.body}>
          <View style={s.metaRow}>
            <Text style={s.metaTxt}>
              {pack.createdByName} · {pack.itemCount} эмодзи
            </Text>
            <Pressable onPress={() => void handleCopyLink()} style={s.linkBtn}>
              <Ionicons name="link-outline" size={14} color={colors.primary} />
              <Text style={s.linkBtnTxt}>Ссылка</Text>
            </Pressable>
          </View>
          {pack.description ? <Text style={s.desc}>{pack.description}</Text> : null}

          <ScrollView contentContainerStyle={s.grid} showsVerticalScrollIndicator={false}>
            {pack.items.length === 0 ? (
              <Text style={s.emptyTxt}>В паке пока нет эмодзи</Text>
            ) : (
              pack.items.map((item) => (
                <View key={item.id} style={s.tile}>
                  <Image
                    source={{ uri: buildAuthAssetUrl(serverUrl, item.url, token) }}
                    style={s.tileImg}
                    resizeMode="contain"
                  />
                  {pack.isOwner ? (
                    <Pressable
                      hitSlop={6}
                      onPress={() => handleDeleteItem(item.id)}
                      style={s.tileDelBtn}
                    >
                      <Ionicons name="close" size={11} color="#ffffff" />
                    </Pressable>
                  ) : null}
                </View>
              ))
            )}
          </ScrollView>

          <View style={s.actions}>
            {pack.isOwner ? (
              <View style={s.ownerRow}>
                <Btn
                  label="Добавить файлы"
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  onPress={() => void handleAddMoreItems()}
                />
                <Btn
                  label="Удалить пак"
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onPress={handleDeletePack}
                />
              </View>
            ) : null}
            {!pack.isOwner || !pack.isInstalled ? (
              <Btn
                label={pack.isInstalled ? "Убрать из моих паков" : "Добавить пак"}
                variant={pack.isInstalled ? "secondary" : "primary"}
                loading={busy}
                onPress={() => void handleToggleInstall()}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  center: { height: 180, alignItems: "center", justifyContent: "center" },
  form: { gap: 10, paddingBottom: 16 },
  hint: { fontSize: 12, color: c.textMuted, lineHeight: 17 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
    color: c.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  body: { maxHeight: 460, gap: 10 },
  metaRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  metaTxt: { fontSize: 12, color: c.textMuted },
  linkBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
  },
  linkBtnTxt: { fontSize: 12, fontWeight: "600", color: c.primary },
  desc: { fontSize: 13, color: c.textSecondary },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingVertical: 6,
  },
  tile: {
    position: "relative",
    width: 52,
    height: 52,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  tileImg: { width: 40, height: 40 },
  tileDelBtn: {
    position: "absolute",
    top: -4,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: c.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  pickedWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pickedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "48%",
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  pickedThumb: { width: 20, height: 20, borderRadius: 4 },
  pickedName: { flex: 1, fontSize: 11.5, color: c.text },
  pickedRemove: { padding: 1 },
  emptyTxt: { color: c.textMuted, textAlign: "center", width: "100%", paddingVertical: 24 },
  actions: { gap: 8, paddingTop: 6 },
  ownerRow: { flexDirection: "row", gap: 8, justifyContent: "space-between" },
}));
