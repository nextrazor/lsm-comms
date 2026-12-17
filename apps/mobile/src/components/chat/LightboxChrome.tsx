import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";
import { type LightboxMediaItem, shouldShowLightboxBottomBar } from "../../lib/imageLightboxMath";
import { formatShortDateTime } from "../../theme";

export function LightboxErrorOverlay({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.errorOverlay}>
      <Ionicons name="image-outline" size={40} color="#94a3b8" />
      <Text style={styles.errorTxt}>Не удалось загрузить изображение</Text>
      <Pressable onPress={onRetry} style={styles.retryBtn}>
        <Text style={styles.retryTxt}>Повторить</Text>
      </Pressable>
    </View>
  );
}

export function LightboxChrome({
  insets,
  chromeVisible,
  activeItem,
  activeIndex,
  totalCount,
  zoomed,
  zoomScale,
  sharing,
  statusMsg,
  onClose,
  onToggleZoom,
  onStepZoom,
  onShare,
  onStepIndex,
}: {
  insets: EdgeInsets;
  chromeVisible: boolean;
  activeItem: LightboxMediaItem | null;
  activeIndex: number;
  totalCount: number;
  zoomed: boolean;
  zoomScale?: number;
  sharing: boolean;
  statusMsg: string | null;
  onClose: () => void;
  onToggleZoom: () => void;
  onStepZoom?: (delta: -1 | 1) => void;
  onShare: () => void;
  onStepIndex: (delta: -1 | 1) => void;
}) {
  const captionText =
    activeItem?.caption && activeItem.caption !== activeItem.title ? activeItem.caption : null;
  const hasBottomBar = shouldShowLightboxBottomBar({
    chromeVisible,
    zoomed,
    hasCaption: Boolean(captionText),
    totalCount,
  });

  return (
    <>
      {chromeVisible ? (
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Закрыть просмотр"
            onPress={onClose}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
          >
            <Ionicons name="close" size={23} color="#fff" />
          </Pressable>
          <View style={styles.titleCol}>
            <Text style={styles.fileName} numberOfLines={1}>
              {activeItem?.title || "Изображение"}
            </Text>
            {activeItem?.senderName || activeItem?.createdAt || totalCount > 1 ? (
              <Text style={styles.subMeta} numberOfLines={1}>
                {activeItem?.senderName
                  ? `${activeItem.senderName}${activeItem.createdAt ? ` · ${formatShortDateTime(activeItem.createdAt)}` : ""}`
                  : activeItem?.createdAt
                    ? formatShortDateTime(activeItem.createdAt)
                    : `${activeIndex + 1} / ${totalCount}`}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={zoomed ? "Обычный размер" : "Увеличить"}
            onPress={onToggleZoom}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
          >
            <Ionicons
              name={zoomed ? "contract-outline" : "expand-outline"}
              size={20}
              color="#fff"
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Сохранить или поделиться"
            onPress={onShare}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
          >
            {sharing ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Ionicons name="share-outline" size={21} color="#fff" />
            )}
          </Pressable>
        </View>
      ) : (
        <>
          {zoomed && insets.top > 0 ? (
            <View pointerEvents="none" style={[styles.zoomTopScrim, { height: insets.top + 8 }]} />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Закрыть просмотр"
            onPress={onClose}
            style={({ pressed }) => [
              styles.floatingCloseBtn,
              { top: insets.top + 8 },
              pressed && { opacity: 0.72 },
            ]}
            hitSlop={8}
          >
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
        </>
      )}

      {statusMsg ? (
        <View style={[styles.statusBanner, { top: insets.top + 64 }]}>
          <Text style={styles.statusText}>{statusMsg}</Text>
        </View>
      ) : null}

      {chromeVisible && zoomed && onStepZoom ? (
        <View
          style={[
            styles.zoomPill,
            { bottom: Math.max(insets.bottom, 12) + (hasBottomBar ? 74 : 12) },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Уменьшить масштаб"
            onPress={() => onStepZoom(-1)}
            style={styles.zoomStepBtn}
            hitSlop={6}
          >
            <Ionicons name="remove" size={16} color="#fff" />
          </Pressable>
          <Text style={styles.zoomScaleTxt}>{(zoomScale ?? 1).toFixed(1)}×</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Увеличить масштаб"
            onPress={() => onStepZoom(1)}
            style={styles.zoomStepBtn}
            hitSlop={6}
          >
            <Ionicons name="add" size={16} color="#fff" />
          </Pressable>
        </View>
      ) : null}

      {hasBottomBar ? (
        <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          {captionText ? (
            <Text style={styles.captionTxt} numberOfLines={3}>
              {captionText}
            </Text>
          ) : null}
          {totalCount > 1 ? (
            <View style={styles.pagerRow}>
              <Pressable
                disabled={activeIndex === 0}
                onPress={() => onStepIndex(-1)}
                style={[styles.pagerBtn, activeIndex === 0 && styles.pagerBtnDisabled]}
              >
                <Ionicons name="chevron-back" size={18} color="#fff" />
                <Text style={styles.pagerTxt}>Назад</Text>
              </Pressable>
              <Text style={styles.pagerCount}>
                {activeIndex + 1} / {totalCount}
              </Text>
              <Pressable
                disabled={activeIndex >= totalCount - 1}
                onPress={() => onStepIndex(1)}
                style={[styles.pagerBtn, activeIndex >= totalCount - 1 && styles.pagerBtnDisabled]}
              >
                <Text style={styles.pagerTxt}>Вперёд</Text>
                <Ionicons name="chevron-forward" size={18} color="#fff" />
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : zoomed && insets.bottom > 0 ? (
        <View pointerEvents="none" style={[styles.zoomNavScrim, { height: insets.bottom + 8 }]} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  errorOverlay: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 24,
  },
  errorTxt: { color: "#cbd5e1", fontSize: 14, textAlign: "center" },
  retryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(59, 130, 246, 0.9)",
  },
  retryTxt: { color: "#ffffff", fontSize: 13, fontWeight: "700" },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingBottom: 10,
    gap: 8,
    backgroundColor: "#020617",
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(30, 41, 59, 0.78)",
    alignItems: "center",
    justifyContent: "center",
  },
  floatingCloseBtn: {
    position: "absolute",
    left: 12,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(15, 23, 42, 0.52)",
    alignItems: "center",
    justifyContent: "center",
  },
  titleCol: { flex: 1, minWidth: 0, alignItems: "center" },
  fileName: { color: "#f8fafc", fontSize: 14, fontWeight: "600" },
  subMeta: { color: "#cbd5e1", fontSize: 11.5, marginTop: 1 },
  statusBanner: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: "rgba(239, 68, 68, 0.24)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  statusText: { color: "#fecaca", fontSize: 12.5, textAlign: "center" },
  bottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(2, 6, 23, 0.96)",
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 8,
  },
  zoomNavScrim: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(2, 6, 23, 0.56)",
  },
  zoomTopScrim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(2, 6, 23, 0.56)",
  },
  captionTxt: { color: "#f1f5f9", fontSize: 13.5, lineHeight: 19, textAlign: "center" },
  pagerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  pagerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: "rgba(30, 41, 59, 0.8)",
  },
  pagerBtnDisabled: { opacity: 0.35 },
  pagerTxt: { color: "#f8fafc", fontSize: 12.5, fontWeight: "600" },
  pagerCount: { color: "#cbd5e1", fontSize: 12.5, fontWeight: "600" },
  zoomPill: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(15, 23, 42, 0.84)",
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.35)",
  },
  zoomStepBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(51, 65, 85, 0.72)",
    alignItems: "center",
    justifyContent: "center",
  },
  zoomScaleTxt: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "700",
    minWidth: 34,
    textAlign: "center",
  },
});
