import { Ionicons } from "@expo/vector-icons";
import { type ActiveGroupVideoChatDTO, formatVideoChatBanner } from "@lsm/shared/client";
import { Alert, Pressable, Text, View } from "react-native";
import { buildEndVideoChatConfirm } from "../../lib/mobileChatTelegramHelpers";
import { createThemedStyles } from "../../ui";

interface MobileGroupVideoChatBannerProps {
  videoChat: ActiveGroupVideoChatDTO;
  /** Current user is already inside this call (disables the join button). */
  isJoined: boolean;
  canEnd: boolean;
  busy?: boolean;
  onJoin: () => void;
  onEnd: () => void;
}

/** Sticky Telegram-like live banner shown under the chat header while a group video chat is active. */
export function MobileGroupVideoChatBanner({
  videoChat,
  isJoined,
  canEnd,
  busy = false,
  onJoin,
  onEnd,
}: MobileGroupVideoChatBannerProps) {
  const s = useStyles();
  const banner = formatVideoChatBanner(videoChat);
  const confirmEnd = () => {
    const confirm = buildEndVideoChatConfirm(onEnd);
    Alert.alert(confirm.title, confirm.message, confirm.buttons);
  };
  return (
    <View style={s.wrap} accessibilityRole="summary">
      <View style={s.livePulse}>
        <Ionicons name={videoChat.withVideo ? "videocam" : "mic"} size={16} color="#ffffff" />
      </View>
      <View style={s.textCol}>
        <View style={s.titleRow}>
          <View style={s.liveBadge}>
            <View style={s.liveDot} />
            <Text style={s.liveBadgeTxt}>{banner.liveLabel}</Text>
          </View>
          <Text style={s.title} numberOfLines={1}>
            {banner.title}
          </Text>
        </View>
        <Text style={s.sub} numberOfLines={1}>
          {banner.subtitle}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isJoined ? "Вы в эфире" : "Присоединиться к видеочату"}
        disabled={busy || isJoined}
        onPress={onJoin}
        style={({ pressed }) => [
          s.joinBtn,
          isJoined && s.joinedBtn,
          busy && !isJoined && s.disabled,
          pressed && !isJoined && s.pressed,
        ]}
      >
        <Text style={[s.btnTxt, isJoined ? s.joinedTxt : s.joinTxt]}>
          {isJoined ? "Вы в эфире" : "Присоединиться"}
        </Text>
      </Pressable>
      {canEnd ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Завершить видеочат"
          hitSlop={6}
          disabled={busy}
          onPress={confirmEnd}
          style={({ pressed }) => [s.endBtn, busy && s.disabled, pressed && s.pressed]}
        >
          <Ionicons name="call-outline" size={16} color="#ffffff" style={s.hangupIcon} />
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: c.successSurface,
    borderBottomWidth: 1,
    borderBottomColor: c.successBorder,
  },
  livePulse: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.liveFill,
  },
  textCol: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flexShrink: 1, fontSize: 14, fontWeight: "700", color: c.text },
  liveBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    backgroundColor: c.liveFill,
  },
  liveDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: "#ffffff" },
  liveBadgeTxt: { fontSize: 10, fontWeight: "700", color: "#ffffff" },
  sub: { fontSize: 11, color: c.textSecondary, marginTop: 1 },
  joinBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: c.liveFill,
  },
  joinedBtn: {
    backgroundColor: c.successSurface,
    borderWidth: 1,
    borderColor: c.liveFill,
  },
  endBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.danger,
  },
  hangupIcon: { transform: [{ rotate: "135deg" }] },
  btnTxt: { fontSize: 12, fontWeight: "700" },
  joinTxt: { color: "#ffffff" },
  joinedTxt: { color: c.successText },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.75 },
}));
