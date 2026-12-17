import Ionicons from "@expo/vector-icons/Ionicons";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  type DimensionValue,
  Modal,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackScopeProvider, useBackScopeModalClose } from "../hooks/useBackHandler";
import { cardShadow, useAppTheme } from "../theme";
import { KeyboardAvoidView } from "./KeyboardAvoidView";
import { createThemedStyles } from "./styles";

interface ModalSheetFooterHelpers {
  requestClose: () => void;
}

interface ModalSheetProps {
  visible: boolean;
  onClose: () => void;
  dirty?: boolean;
  confirmCloseTitle?: string;
  confirmCloseMessage?: string;
  title?: string;
  subtitle?: string;
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  children: ReactNode;
  footer?: ReactNode | ((helpers: ModalSheetFooterHelpers) => ReactNode);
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
  dirty = false,
  confirmCloseTitle = "Точно закрыть?",
  confirmCloseMessage = "Есть несохранённые изменения или введённые данные. При закрытии они будут потеряны.",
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
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const confirmingRef = useRef(false);
  useEffect(() => {
    if (!visible || !dirty) confirmingRef.current = false;
  }, [visible, dirty]);
  const requestClose = useCallback(() => {
    if (!dirty) {
      onClose();
      return;
    }
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    Alert.alert(
      confirmCloseTitle,
      confirmCloseMessage,
      [
        {
          text: "Остаться",
          style: "cancel",
          onPress: () => {
            confirmingRef.current = false;
          },
        },
        {
          text: "Закрыть",
          style: "destructive",
          onPress: () => {
            confirmingRef.current = false;
            onClose();
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          confirmingRef.current = false;
        },
      },
    );
  }, [dirty, onClose, confirmCloseTitle, confirmCloseMessage]);
  const { scopeId, handleRequestClose } = useBackScopeModalClose(requestClose);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const bottomInset = keyboardVisible ? 8 : Math.max(insets.bottom, 12) + 8;
  const resolvedFooter = typeof footer === "function" ? footer({ requestClose }) : footer;
  const hasFooter =
    resolvedFooter !== undefined && resolvedFooter !== null && resolvedFooter !== false;

  const hasOverlay = Boolean(overlay);
  const sheet = (
    <View
      testID={testID}
      accessibilityViewIsModal
      pointerEvents={hasOverlay ? "none" : "auto"}
      importantForAccessibility={hasOverlay ? "no-hide-descendants" : "auto"}
      accessibilityElementsHidden={hasOverlay}
      aria-hidden={hasOverlay}
      style={[
        styles.sheet,
        cardShadow(isDark),
        { maxHeight },
        !hasFooter && { paddingBottom: bottomInset },
        sheetStyle,
        hasOverlay && styles.hidden,
      ]}
    >
      <View style={styles.grabber} />
      {(title || headerLeft || headerRight) && (
        <View style={styles.header}>
          {headerLeft}
          {title || subtitle ? (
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
          ) : null}
          {headerRight}
          <Pressable
            testID={closeTestID}
            accessibilityRole="button"
            accessibilityLabel="Закрыть"
            onPress={requestClose}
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
        <View style={[styles.footer, { paddingBottom: bottomInset }]}>{resolvedFooter}</View>
      ) : null}
    </View>
  );

  return (
    <Modal
      key={isDark ? "modal-dark" : "modal-light"}
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={handleRequestClose}
    >
      <BackScopeProvider value={scopeId}>
        <View style={styles.overlay}>
          <Pressable
            accessible={false}
            importantForAccessibility="no"
            pointerEvents={hasOverlay ? "none" : "auto"}
            style={StyleSheet.absoluteFill}
            onPress={dismissOnBackdrop ? requestClose : undefined}
          />
          {keyboardAvoiding ? (
            <KeyboardAvoidView
              style={styles.kav}
              pointerEvents="box-none"
              onKeyboardVisibilityChange={setKeyboardVisible}
            >
              {sheet}
            </KeyboardAvoidView>
          ) : (
            sheet
          )}
          {overlay}
        </View>
      </BackScopeProvider>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  overlay: { flex: 1, backgroundColor: colors.scrim, justifyContent: "flex-end" },
  hidden: { display: "none" },
  kav: { flex: 1, width: "100%", justifyContent: "flex-end" },
  sheet: {
    width: "100%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: colors.borderStrong,
    overflow: "hidden",
  },
  grabber: {
    flexShrink: 0,
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderStrong,
    marginTop: 8,
    marginBottom: 2,
  },
  header: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  titleWrap: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  subtitle: { color: colors.textSecondary, fontSize: 12 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { flexShrink: 1, paddingHorizontal: 16, paddingVertical: 14 },
  bodyPad: { paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  footer: {
    flexShrink: 0,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
}));
