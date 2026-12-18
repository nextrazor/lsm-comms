import Ionicons from "@expo/vector-icons/Ionicons";
import { WHITEBOARD_TRASH_RETENTION_DAYS, type WhiteboardSummaryDTO } from "@lsm/shared/client";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RADII, useAppTheme } from "../../theme";
import { MobileWhiteboardWebView } from "./MobileWhiteboardWebView";

export interface MobileMeetingWhiteboardOverlayProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  meetingId: string;
  breakoutRoomId: string | null;
  breakoutRoomName: string | null;
  boards: WhiteboardSummaryDTO[];
  activeBoardId: string | null;
  canModerate: boolean;
  onSelectTab: (boardId: string) => void;
  onCreateBoard: () => void;
  onDeleteBoard: (boardId: string) => void;
  onHideStage: () => void;
  onCloseStageForAll: () => void;
  onToast?: (msg: string) => void;
}

export function MobileMeetingWhiteboardOverlay({
  visible,
  serverUrl,
  token,
  meetingId,
  breakoutRoomId,
  breakoutRoomName,
  boards,
  activeBoardId,
  canModerate,
  onSelectTab,
  onCreateBoard,
  onDeleteBoard,
  onHideStage,
  onCloseStageForAll,
  onToast,
}: MobileMeetingWhiteboardOverlayProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();

  if (!visible || !activeBoardId) return null;

  return (
    <View
      style={[
        styles.overlay,
        { backgroundColor: colors.bg, paddingTop: insets.top, paddingBottom: insets.bottom },
      ]}
      testID="mobile-meeting-whiteboard-overlay"
    >
      <View
        style={[
          styles.header,
          { backgroundColor: colors.surfaceSubtle, borderBottomColor: colors.border },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsRow}
        >
          {breakoutRoomName ? (
            <View style={[styles.roomBadge, { borderColor: colors.border }]}>
              <Text style={[styles.roomBadgeTxt, { color: colors.textSecondary }]}>
                Зал: {breakoutRoomName}
              </Text>
            </View>
          ) : null}
          {boards.map((b) => {
            const active = b.id === activeBoardId;
            return (
              <View
                key={b.id}
                style={[
                  styles.tab,
                  {
                    backgroundColor: active ? colors.primarySurface : colors.surfaceHover,
                    borderColor: active ? colors.primary : colors.border,
                  },
                ]}
              >
                <Pressable onPress={() => onSelectTab(b.id)} style={styles.tabPress}>
                  <Text
                    numberOfLines={1}
                    style={[styles.tabTxt, { color: active ? colors.primary : colors.text }]}
                  >
                    {b.title}
                  </Text>
                </Pressable>
                {canModerate && boards.length > 1 ? (
                  <Pressable
                    onPress={() => {
                      const isStandalone = b.scope === "standalone";
                      Alert.alert(
                        isStandalone ? "Убрать доску со встречи?" : "Удалить доску?",
                        isStandalone
                          ? `«${b.title}» будет откреплена от встречи и сохранится в разделе «Доски».`
                          : b.scope === "meeting"
                            ? `«${b.title}» будет перемещена в корзину на ${WHITEBOARD_TRASH_RETENTION_DAYS} дней.`
                            : `«${b.title}» будет удалена.`,
                        [
                          { text: "Отмена", style: "cancel" },
                          {
                            text: isStandalone ? "Убрать" : "Удалить",
                            style: "destructive",
                            onPress: () => onDeleteBoard(b.id),
                          },
                        ],
                      );
                    }}
                    hitSlop={8}
                  >
                    <Ionicons name="close" size={14} color={colors.textDim} />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {canModerate ? (
            <Pressable
              onPress={onCreateBoard}
              accessibilityLabel="Добавить доску"
              style={[styles.addBtn, { backgroundColor: colors.surfaceHover }]}
            >
              <Ionicons name="add" size={18} color={colors.text} />
            </Pressable>
          ) : null}
        </ScrollView>

        <View style={styles.headerActions}>
          <Pressable
            onPress={onHideStage}
            accessibilityLabel="Свернуть доску"
            style={[styles.actionBtn, { backgroundColor: colors.surfaceHover }]}
          >
            <Ionicons name="chevron-down" size={18} color={colors.text} />
          </Pressable>
          {canModerate ? (
            <Pressable
              onPress={onCloseStageForAll}
              accessibilityLabel="Закрыть доску для всех"
              style={[styles.actionBtn, { backgroundColor: colors.dangerSurface }]}
            >
              <Ionicons name="close" size={18} color={colors.dangerText} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <MobileWhiteboardWebView
        serverUrl={serverUrl}
        token={token}
        boardId={activeBoardId}
        meetingId={meetingId}
        breakoutRoomId={breakoutRoomId}
        canModerate={canModerate}
        onClose={onHideStage}
        onToast={onToast}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 40,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  tabsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  roomBadge: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  roomBadgeTxt: { fontSize: 11, fontWeight: "600" },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 160,
  },
  tabPress: { flexShrink: 1 },
  tabTxt: { fontSize: 12, fontWeight: "600" },
  addBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  actionBtn: {
    width: 32,
    height: 32,
    borderRadius: RADII.md,
    alignItems: "center",
    justifyContent: "center",
  },
});
