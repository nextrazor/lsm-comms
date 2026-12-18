import {
  WHITEBOARD_TEMPLATES_META,
  type WhiteboardFolderDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, FormField, ModalSheet } from "../../ui";

export function MobileWhiteboardCreateSheet({
  visible,
  folders,
  defaultFolderId,
  creating,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  folders: WhiteboardFolderDTO[];
  defaultFolderId: string | null;
  creating: boolean;
  onClose: () => void;
  onSubmit: (input: {
    title?: string;
    templateId: WhiteboardTemplateId;
    folderId: string | null;
  }) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [title, setTitle] = useState("");
  const [templateId, setTemplateId] = useState<WhiteboardTemplateId>("blank");
  const [folderId, setFolderId] = useState<string | null>(defaultFolderId);

  useEffect(() => {
    if (!visible) return;
    setTitle("");
    setTemplateId("blank");
    setFolderId(defaultFolderId);
  }, [visible, defaultFolderId]);

  return (
    <ModalSheet visible={visible} onClose={onClose} title="Новая доска" maxHeight="75%">
      <View style={s.modalBody}>
        <FormField
          label="Название"
          value={title}
          onChangeText={setTitle}
          placeholder="Например: Архитектура релиза"
        />
        {folders.length > 0 ? (
          <View style={s.folderGroup}>
            <Text style={s.label}>Папка</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={s.folderRow}
            >
              <Pressable
                onPress={() => setFolderId(null)}
                style={[
                  s.folderChip,
                  {
                    borderColor: folderId === null ? colors.primary : colors.border,
                    backgroundColor:
                      folderId === null ? colors.primarySurface : colors.surfaceSubtle,
                  },
                ]}
              >
                <Text style={s.chipTxt}>Без папки</Text>
              </Pressable>
              {folders.map((f) => {
                const sel = folderId === f.id;
                return (
                  <Pressable
                    key={f.id}
                    onPress={() => setFolderId(f.id)}
                    style={[
                      s.folderChip,
                      {
                        borderColor: sel ? colors.primary : colors.border,
                        backgroundColor: sel ? colors.primarySurface : colors.surfaceSubtle,
                      },
                    ]}
                  >
                    <Text style={s.chipTxt}>{f.name}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
        <Text style={s.label}>Шаблон</Text>
        <View style={s.tplGrid}>
          {WHITEBOARD_TEMPLATES_META.map((tpl) => {
            const sel = templateId === tpl.id;
            return (
              <Pressable
                key={tpl.id}
                onPress={() => setTemplateId(tpl.id)}
                style={[
                  s.tplOption,
                  {
                    borderColor: sel ? colors.primary : colors.border,
                    backgroundColor: sel ? colors.primarySurface : colors.surfaceSubtle,
                  },
                ]}
              >
                <Text style={[s.tplOptionTitle, { color: sel ? colors.primary : colors.text }]}>
                  {tpl.title}
                </Text>
                <Text style={s.metaTxt}>{tpl.description}</Text>
              </Pressable>
            );
          })}
        </View>
        <Btn
          variant="primary"
          label="Создать доску"
          loading={creating}
          onPress={() => onSubmit({ title: title.trim() || undefined, templateId, folderId })}
        />
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  modalBody: { gap: 12, paddingBottom: 16 },
  folderGroup: { gap: 6 },
  folderRow: { flexDirection: "row", gap: 6 },
  folderChip: {
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipTxt: { fontSize: 12, fontWeight: "600", color: colors.textSecondary },
  label: { fontSize: 13, fontWeight: "600", color: colors.text },
  tplGrid: { gap: 8 },
  tplOption: { borderWidth: 1, borderRadius: RADII.md, padding: 10, gap: 2 },
  tplOptionTitle: { fontSize: 13, fontWeight: "600" },
  metaTxt: { fontSize: 12, color: colors.textMuted },
}));
