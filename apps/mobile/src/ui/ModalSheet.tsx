import Ionicons from "@expo/vector-icons/Ionicons";
import type { ReactNode } from "react";
import {
  type DimensionValue,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "./styles";

interface ModalSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  scrollable?: boolean;
  keyboardAvoiding?: boolean;
  maxHeight?: DimensionValue;
  sheetStyle?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
  closeTestID?: string;
  dismissOnBackdrop?: boolean;
  overlay?: ReactNode;
}

export function ModalSheet({
  visible,
  onClose,
  title,
  subtitle,
  headerLeft,
  headerRight,
  children,
  footer,
  scrollable = false,
  keyboardAvoiding = true,
  maxHeight = "88%",
  sheetStyle,
  contentStyle,
  testID,
  closeTestID,
  dismissOnBackdrop = true,
  overlay,
}: ModalSheetProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const bottomInset = Math.max(insets.bottom, 12);
  const hasFooter = footer !== undefined && footer !== null && footer !== false;
  const sheet = (
    <View
      testID={testID}
      style={[
        styles.sheet,
        { maxHeight },
        !hasFooter && { paddingBottom: bottomInset },
        sheetStyle,
      ]}
    >
      <View style={styles.grabber} />
      {(title || headerLeft || headerRight) && (
        <View style={styles.header}>
          {headerLeft}
          <View style={styles.titleWrap}>
            {title ? (
              <Text style={styles.title} numberOfLines={1}>
                {title}
              </Text>
            ) : null}
            {subtitle ? (
              <Text style={styles.subtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          {headerRight}
          <Pressable
            testID={closeTestID}
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="close" size={18} color={colors.textMuted} />
          </Pressable>
        </View>
      )}
      {scrollable ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.bodyPad, contentStyle]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.body, contentStyle]}>{children}</View>
      )}
      {hasFooter ? (
        <View style={[styles.footer, { paddingBottom: bottomInset }]}>{footer}</View>
      ) : null}
    </View>
  );
  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={dismissOnBackdrop ? onClose : undefined}
        />
        {keyboardAvoiding ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            style={styles.kav}
            pointerEvents="box-none"
          >
            {sheet}
          </KeyboardAvoidingView>
        ) : (
          sheet
        )}
        {overlay}
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" },
  kav: { width: "100%", justifyContent: "flex-end" },
  sheet: {
    width: "100%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: colors.surfaceBorder,
    overflow: "hidden",
  },
  grabber: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceBorderStrong,
    marginTop: 8,
    marginBottom: 2,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  titleWrap: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  subtitle: { color: colors.textMuted, fontSize: 12 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: { flexGrow: 0 },
  body: { paddingHorizontal: 16, paddingVertical: 14 },
  bodyPad: { paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  footer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    backgroundColor: colors.surface,
  },
}));
