import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { useAppTheme } from "../../theme";

/** Subtle, zero-overhead atmospheric wallpaper backdrop behind message feeds. */
export const ChatCanvasWallpaper = memo(function ChatCanvasWallpaper() {
  const { isDark } = useAppTheme();
  const primaryOrb = isDark ? "rgba(96, 165, 250, 0.05)" : "rgba(37, 99, 235, 0.04)";
  const accentOrb = isDark ? "rgba(139, 92, 246, 0.045)" : "rgba(14, 165, 233, 0.035)";
  const ringBorder = isDark ? "rgba(255, 255, 255, 0.025)" : "rgba(15, 23, 42, 0.03)";

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[st.orbTop, { backgroundColor: primaryOrb }]} />
      <View style={[st.orbMid, { backgroundColor: accentOrb }]} />
      <View style={[st.orbBottom, { backgroundColor: primaryOrb }]} />
      <View style={[st.ringTop, { borderColor: ringBorder }]} />
      <View style={[st.ringBottom, { borderColor: ringBorder }]} />
    </View>
  );
});

const st = StyleSheet.create({
  orbTop: {
    position: "absolute",
    top: -60,
    right: -70,
    width: 260,
    height: 260,
    borderRadius: 130,
  },
  orbMid: {
    position: "absolute",
    top: "38%",
    left: -90,
    width: 240,
    height: 240,
    borderRadius: 120,
  },
  orbBottom: {
    position: "absolute",
    bottom: -40,
    right: -40,
    width: 220,
    height: 220,
    borderRadius: 110,
  },
  ringTop: {
    position: "absolute",
    top: 84,
    left: 28,
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 1,
  },
  ringBottom: {
    position: "absolute",
    bottom: 92,
    right: 36,
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 1,
  },
});
