import Ionicons from "@expo/vector-icons/Ionicons";
import type { ContactTagMatchMode } from "@lsm/shared/client";
import { Fragment, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ModalSheet, SearchBar } from "../../ui";

interface MobileContactsTagFilterProps {
  allTags: string[];
  tagCounts: Map<string, number>;
  selectedTags: string[];
  tagMode: ContactTagMatchMode;
  onToggleTag: (tag: string) => void;
  onClearTags: () => void;
  onTagModeChange: (mode: ContactTagMatchMode) => void;
}

export function MobileContactsTagFilter({
  allTags,
  tagCounts,
  selectedTags,
  tagMode,
  onToggleTag,
  onClearTags,
  onTagModeChange,
}: MobileContactsTagFilterProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState("");

  const selectedKeySet = useMemo(
    () => new Set(selectedTags.map((t) => t.toLowerCase())),
    [selectedTags],
  );

  const unselectedTags = useMemo(
    () => allTags.filter((tag) => !selectedKeySet.has(tag.toLowerCase())),
    [allTags, selectedKeySet],
  );

  const filteredSheetTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    const list = q ? allTags.filter((tag) => tag.toLowerCase().includes(q)) : allTags;
    return [...list].sort((a, b) => {
      const aSel = selectedKeySet.has(a.toLowerCase()) ? 0 : 1;
      const bSel = selectedKeySet.has(b.toLowerCase()) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return a.localeCompare(b, "ru");
    });
  }, [allTags, selectedKeySet, tagQuery]);

  if (allTags.length === 0 && selectedTags.length === 0) return null;

  const modeConnector = tagMode === "and" ? "И" : "ИЛИ";

  const renderModeSwitch = (testIdPrefix: string) => (
    <View testID={`${testIdPrefix}-toggle`} style={s.modeTrack}>
      <Pressable
        testID={`${testIdPrefix}-or`}
        accessibilityRole="button"
        accessibilityState={{ selected: tagMode === "or" }}
        onPress={() => onTagModeChange("or")}
        style={[s.modeBtn, tagMode === "or" && s.modeBtnActive]}
      >
        <Text style={[s.modeTxt, tagMode === "or" && s.modeTxtActive]}>ИЛИ</Text>
      </Pressable>
      <Pressable
        testID={`${testIdPrefix}-and`}
        accessibilityRole="button"
        accessibilityState={{ selected: tagMode === "and" }}
        onPress={() => onTagModeChange("and")}
        style={[s.modeBtn, tagMode === "and" && s.modeBtnActive]}
      >
        <Text style={[s.modeTxt, tagMode === "and" && s.modeTxtActive]}>И</Text>
      </Pressable>
    </View>
  );

  return (
    <>
      <View testID="contacts-tag-filter-tool" style={s.row}>
        <Pressable
          testID="contacts-tag-picker-btn"
          onPress={() => {
            setTagQuery("");
            setSheetOpen(true);
          }}
          style={({ pressed }) => [
            s.pickerBtn,
            selectedTags.length > 0 && s.pickerBtnActive,
            pressed && { opacity: 0.78 },
          ]}
        >
          <Ionicons
            name="pricetag-outline"
            size={13}
            color={selectedTags.length > 0 ? colors.accent : colors.textSecondary}
          />
          <Text style={[s.pickerTxt, selectedTags.length > 0 && { color: colors.accent }]}>
            Теги{selectedTags.length > 0 ? ` (${selectedTags.length})` : ""}
          </Text>
          <Ionicons
            name="chevron-down"
            size={12}
            color={selectedTags.length > 0 ? colors.accent : colors.textMuted}
          />
        </Pressable>

        {renderModeSwitch("contacts-tag-mode")}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.chipsRow}
          style={s.chipsScroll}
        >
          {selectedTags.map((tag, index) => {
            const cnt = tagCounts.get(tag);
            return (
              <Fragment key={tag}>
                {index > 0 ? <Text style={s.connector}>{modeConnector}</Text> : null}
                <Pressable
                  testID={`contacts-tag-filter-${tag}`}
                  onPress={() => onToggleTag(tag)}
                  style={({ pressed }) => [s.chipSelected, pressed && { opacity: 0.8 }]}
                >
                  <Text style={s.chipSelectedTxt}>
                    #{tag}
                    {cnt !== undefined ? ` (${cnt})` : ""}
                  </Text>
                  <Ionicons name="close" size={12} color="#ffffff" />
                </Pressable>
              </Fragment>
            );
          })}
          {unselectedTags.map((tag) => {
            const cnt = tagCounts.get(tag) ?? 0;
            const dimmed = tagMode === "and" && selectedTags.length > 0 && cnt === 0;
            return (
              <Pressable
                key={tag}
                testID={`contacts-tag-filter-${tag}`}
                onPress={() => onToggleTag(tag)}
                style={({ pressed }) => [
                  s.chip,
                  dimmed && { opacity: 0.45 },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text style={s.chipTxt}>
                  #{tag} ({cnt})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ModalSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Поиск по тегам"
        subtitle={
          selectedTags.length > 0
            ? `Выбрано: ${selectedTags.length} · условие «${modeConnector}»`
            : "Выберите один или несколько тегов"
        }
        scrollable
        maxHeight="80%"
        testID="contacts-tag-sheet"
        footer={({ requestClose }) => (
          <View style={s.sheetFooter}>
            {selectedTags.length > 0 ? (
              <Btn label="Очистить" variant="outline" size="sm" onPress={onClearTags} />
            ) : (
              <View />
            )}
            <Btn label="Готово" variant="primary" size="sm" onPress={requestClose} />
          </View>
        )}
      >
        <View style={s.sheetBody}>
          <View style={s.sheetControls}>
            <SearchBar
              testID="contacts-tag-search-input"
              value={tagQuery}
              onChangeText={setTagQuery}
              placeholder="Найти тег или отдел..."
              style={s.flex1}
            />
            {renderModeSwitch("contacts-sheet-tag-mode")}
          </View>

          <Text style={s.modeHint}>
            {tagMode === "and"
              ? "И: показаны сотрудники, у которых есть все выбранные теги"
              : "ИЛИ: показаны сотрудники с любым из выбранных тегов"}
          </Text>

          {filteredSheetTags.length === 0 ? (
            <Text style={s.emptyTxt}>Теги не найдены</Text>
          ) : (
            <View style={s.optionList}>
              {filteredSheetTags.map((tag) => {
                const active = selectedKeySet.has(tag.toLowerCase());
                const cnt = tagCounts.get(tag) ?? 0;
                const dimmed = !active && tagMode === "and" && selectedTags.length > 0 && cnt === 0;
                return (
                  <Pressable
                    key={tag}
                    testID={`contacts-tag-option-${tag}`}
                    onPress={() => onToggleTag(tag)}
                    style={({ pressed }) => [
                      s.optionRow,
                      active && s.optionRowActive,
                      dimmed && { opacity: 0.45 },
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <View style={s.optionLeft}>
                      <View style={[s.checkbox, active && s.checkboxActive]}>
                        {active ? <Ionicons name="checkmark" size={12} color="#ffffff" /> : null}
                      </View>
                      <Text style={[s.optionLabel, active && s.optionLabelActive]}>#{tag}</Text>
                    </View>
                    <Text style={s.optionCount}>{cnt}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </ModalSheet>
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  pickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  pickerBtnActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  pickerTxt: { fontSize: 12, fontWeight: "600", color: colors.textSecondary },
  modeTrack: {
    flexDirection: "row",
    alignItems: "center",
    height: 30,
    padding: 2,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  modeBtn: {
    height: 24,
    paddingHorizontal: 7,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  modeBtnActive: { backgroundColor: colors.accent },
  modeTxt: { fontSize: 11, fontWeight: "700", color: colors.textMuted },
  modeTxtActive: { color: "#ffffff" },
  chipsScroll: { flex: 1 },
  chipsRow: { alignItems: "center", gap: 6, paddingRight: 4 },
  connector: { fontSize: 10, fontWeight: "700", color: colors.textMuted },
  chipSelected: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 14,
    backgroundColor: colors.accent,
  },
  chipSelectedTxt: { fontSize: 11.5, fontWeight: "600", color: "#ffffff" },
  chip: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    justifyContent: "center",
  },
  chipTxt: { fontSize: 11.5, fontWeight: "500", color: colors.textSecondary },
  sheetBody: { gap: 10, paddingBottom: 8 },
  sheetControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex1: { flex: 1 },
  modeHint: { fontSize: 12, color: colors.textMuted },
  emptyTxt: { textAlign: "center", paddingVertical: 16, fontSize: 13, color: colors.textMuted },
  optionList: { gap: 6 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionRowActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  optionLeft: { flexDirection: "row", alignItems: "center", gap: 9, flex: 1, minWidth: 0 },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  optionLabel: { fontSize: 13.5, color: colors.text, flexShrink: 1 },
  optionLabelActive: { fontWeight: "700" },
  optionCount: { fontSize: 12, fontWeight: "600", color: colors.textMuted },
  sheetFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
}));
