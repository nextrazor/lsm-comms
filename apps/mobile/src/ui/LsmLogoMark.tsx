import { type StyleProp, View, type ViewStyle } from "react-native";
import { useAppTheme } from "../theme";

export interface LsmLogoMarkProps {
  size?: number;
  iconSize?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Brand mark matching web's LsmLogoMark: rounded accent tile with crisp white camera geometry.
 */
export function LsmLogoMark({ size = 32, iconSize, style, testID }: LsmLogoMarkProps) {
  const { colors } = useAppTheme();
  const radius = Math.max(6, Math.round(size * 0.25));
  const markScale = iconSize ? iconSize / 16 : size / 32;
  const stroke = Math.max(1.6, Math.round(2 * markScale * 10) / 10);
  const bodyWidth = Math.round(14 * markScale);
  const bodyHeight = Math.round(13 * markScale);
  const bodyRadius = Math.max(2, Math.round(3 * markScale));
  const lensHeight = Math.round(8.5 * markScale);
  const lensWidth = Math.round(5.5 * markScale);

  return (
    <View
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel="LSM.Comms"
      style={[
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: colors.accent,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: Math.max(1.5, Math.round(1.5 * markScale)),
        },
        style,
      ]}
    >
      <View
        style={{
          width: bodyWidth,
          height: bodyHeight,
          borderRadius: bodyRadius,
          borderWidth: stroke,
          borderColor: "#ffffff",
        }}
      />
      <View
        style={{
          width: lensWidth,
          height: lensHeight,
          borderTopRightRadius: Math.max(2, Math.round(2.2 * markScale)),
          borderBottomRightRadius: Math.max(2, Math.round(2.2 * markScale)),
          borderTopLeftRadius: Math.max(1, Math.round(1 * markScale)),
          borderBottomLeftRadius: Math.max(1, Math.round(1 * markScale)),
          borderWidth: stroke,
          borderColor: "#ffffff",
        }}
      />
    </View>
  );
}
