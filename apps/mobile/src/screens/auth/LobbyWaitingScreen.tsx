import Ionicons from "@expo/vector-icons/Ionicons";
import { useContext, useEffect, useRef } from "react";
import { Animated, Easing, Text, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { cardShadow, RADII, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, LsmLogoMark } from "../../ui";

export interface LobbyWaitingScreenProps {
  meetingTitle: string;
  rejectedReason?: string | null;
  retrying?: boolean;
  onCancel: () => void;
  onRetry?: () => void;
}

export function LobbyWaitingScreen({
  meetingTitle,
  rejectedReason = null,
  retrying = false,
  onCancel,
  onRetry,
}: LobbyWaitingScreenProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const insets = useContext(SafeAreaInsetsContext);
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const isRejected = Boolean(rejectedReason);

  useEffect(() => {
    if (isRejected) {
      pulseAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [isRejected, pulseAnim]);

  const haloScale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.24] });
  const haloOpacity = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.65, 0.15] });

  return (
    <View
      testID="guest-waiting-room"
      style={[
        s.container,
        {
          paddingTop: Math.max(24, insets?.top ?? 0),
          paddingBottom: Math.max(24, insets?.bottom ?? 0),
        },
      ]}
    >
      <View style={[s.card, cardShadow(isDark)]}>
        <View style={s.brandRow}>
          <LsmLogoMark size={28} iconSize={15} />
          <Text style={s.brandText}>LSM.Comms</Text>
        </View>

        <View style={s.iconArea}>
          {!isRejected ? (
            <Animated.View
              style={[
                s.halo,
                {
                  backgroundColor: colors.accentSoft,
                  transform: [{ scale: haloScale }],
                  opacity: haloOpacity,
                },
              ]}
            />
          ) : null}
          <View
            style={[
              s.iconRing,
              {
                backgroundColor: isRejected ? colors.dangerSurface : colors.accentSoft,
                borderColor: isRejected ? colors.dangerBorder : colors.infoBorder,
              },
            ]}
          >
            <Ionicons
              name={isRejected ? "close-circle-outline" : "hourglass-outline"}
              size={28}
              color={isRejected ? colors.dangerText : colors.accent}
            />
          </View>
        </View>

        <View style={s.textBlock}>
          <Text style={s.title} numberOfLines={2}>
            {meetingTitle}
          </Text>
          {isRejected ? (
            <View style={s.rejectBox}>
              <Text testID="lobby-rejected-reason" style={s.rejectText}>
                {rejectedReason}
              </Text>
            </View>
          ) : (
            <>
              <Text style={s.statusText}>Ожидаем допуска организатором...</Text>
              <Text style={s.hintText}>
                Как только организатор примет запрос, вы автоматически подключитесь к встрече с
                выбранными настройками камеры и микрофона.
              </Text>
            </>
          )}
        </View>

        <View style={s.actions}>
          {isRejected && onRetry ? (
            <Btn
              testID="lobby-retry-btn"
              label="Повторить"
              icon="refresh-outline"
              variant="primary"
              size="lg"
              fullWidth
              loading={retrying}
              onPress={onRetry}
            />
          ) : null}
          <Btn
            testID="lobby-cancel-btn"
            label="Отмена"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={onCancel}
          />
        </View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    justifyContent: "center",
    paddingHorizontal: 18,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: RADII.xxl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
    alignItems: "center",
    gap: 18,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  brandText: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: "600",
  },
  iconArea: {
    width: 80,
    height: 80,
    alignItems: "center",
    justifyContent: "center",
  },
  halo: {
    position: "absolute",
    width: 76,
    height: 76,
    borderRadius: 38,
  },
  iconRing: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  textBlock: {
    alignItems: "center",
    gap: 8,
    width: "100%",
  },
  title: {
    color: colors.text,
    fontSize: 19,
    fontWeight: "700",
    textAlign: "center",
    letterSpacing: -0.2,
  },
  statusText: {
    color: colors.textSecondary,
    fontSize: 14.5,
    fontWeight: "600",
    textAlign: "center",
  },
  hintText: {
    color: colors.textMuted,
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: "center",
  },
  rejectBox: {
    marginTop: 4,
    width: "100%",
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: RADII.lg,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  rejectText: {
    color: colors.dangerText,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
  actions: {
    width: "100%",
    gap: 10,
    marginTop: 2,
  },
}));
