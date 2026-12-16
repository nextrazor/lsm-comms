import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import type { ClientReleaseDTO } from "../types";
import { createThemedStyles } from "../ui";

export function UpdateBanner({
  visible,
  release,
  mandatory = false,
  onOpenModal,
  onDismiss,
}: {
  visible: boolean;
  release: ClientReleaseDTO | null;
  mandatory?: boolean;
  onOpenModal: () => void;
  onDismiss?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const releaseId = release?.id ?? null;
  const [collapsedReleaseId, setCollapsedReleaseId] = useState<string | null>(null);
  const [dismissedReleaseId, setDismissedReleaseId] = useState<string | null>(null);
  const collapsed = Boolean(releaseId && collapsedReleaseId === releaseId);
  const localDismissed = Boolean(releaseId && dismissedReleaseId === releaseId);

  if (!visible || !release || localDismissed) return null;

  const handleClose = () => {
    if (onDismiss) onDismiss();
    else setDismissedReleaseId(releaseId);
  };

  return (
    <View testID="mobile-update-banner" style={[s.banner, collapsed && s.bannerCollapsed]}>
      <View style={[s.iconWrap, collapsed && s.iconWrapCompact]}>
        <Ionicons name="cloud-download-outline" size={collapsed ? 15 : 18} color="#fff" />
      </View>
      {collapsed ? (
        <Pressable onPress={() => setCollapsedReleaseId(null)} style={s.collapsedTitleTouch}>
          <Text style={s.title} numberOfLines={1}>
            Доступна v{release.version}
          </Text>
        </Pressable>
      ) : (
        <>
          <View style={s.textCol}>
            <View style={s.titleRow}>
              <Text style={s.title} numberOfLines={1}>
                Доступна v{release.version}
              </Text>
              {mandatory ? (
                <View style={s.reqPill}>
                  <Text style={s.reqTxt}>Обязательно</Text>
                </View>
              ) : null}
            </View>
            <Text style={s.sub} numberOfLines={1}>
              {release.releaseNotes?.trim() || "Нажмите, чтобы просмотреть и установить обновление"}
            </Text>
          </View>
          <Pressable
            testID="mobile-update-banner-open"
            onPress={onOpenModal}
            style={({ pressed }) => [s.btn, pressed && { opacity: 0.78 }]}
          >
            <Text style={s.btnTxt}>Обновить</Text>
          </Pressable>
        </>
      )}
      <Pressable
        testID="mobile-update-banner-collapse"
        hitSlop={8}
        onPress={() => setCollapsedReleaseId((prev) => (prev === releaseId ? null : releaseId))}
        accessibilityLabel={collapsed ? "Развернуть уведомление" : "Свернуть уведомление"}
        style={s.iconBtn}
      >
        <Ionicons
          name={collapsed ? "chevron-down" : "chevron-up"}
          size={16}
          color={colors.textMuted}
        />
      </Pressable>
      <Pressable
        testID="mobile-update-banner-dismiss"
        hitSlop={8}
        onPress={handleClose}
        accessibilityLabel="Закрыть уведомление об обновлении"
        style={s.iconBtn}
      >
        <Ionicons name="close" size={16} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surfaceElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  bannerCollapsed: {
    paddingVertical: 7,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  iconWrapCompact: {
    width: 26,
    height: 26,
    borderRadius: 8,
  },
  collapsedTitleTouch: { flex: 1, minWidth: 0, justifyContent: "center" },
  textCol: { flex: 1, minWidth: 0, gap: 2 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { color: colors.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  reqPill: {
    backgroundColor: colors.warningSurface,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  reqTxt: { color: colors.warningText, fontSize: 10, fontWeight: "700" },
  sub: { color: colors.textMuted, fontSize: 11.5 },
  btn: {
    backgroundColor: colors.primary,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  btnTxt: { color: "#fff", fontSize: 12, fontWeight: "700" },
  iconBtn: { padding: 4 },
}));
