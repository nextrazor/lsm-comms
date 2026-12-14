import Ionicons from "@expo/vector-icons/Ionicons";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

interface MobileImageLightboxProps {
  visible: boolean;
  imageUrl: string | null;
  fileName?: string | null;
  onClose: () => void;
}

function cleanupShareCacheFiles(): void {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && entry.name.startsWith("share-") && entry.exists) entry.delete();
    }
  } catch {
    /* ignore */
  }
}

export function MobileImageLightbox({
  visible,
  imageUrl,
  fileName,
  onClose,
}: MobileImageLightboxProps) {
  const insets = useSafeAreaInsets();
  const [zoomed, setZoomed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const lastTapRef = useRef(0);
  const { width, height } = Dimensions.get("window");

  useEffect(() => {
    if (!visible) {
      setZoomed(false);
      setStatusMsg(null);
      setSharing(false);
      cleanupShareCacheFiles();
    }
  }, [visible]);
  useEffect(() => () => cleanupShareCacheFiles(), []);

  const handleImagePress = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      setZoomed((p) => !p);
      lastTapRef.current = 0;
    } else lastTapRef.current = now;
  };

  const handleShareOrSave = async () => {
    if (!imageUrl || sharing) return;
    setSharing(true);
    setStatusMsg(null);
    try {
      const cleanName = (fileName || "image.jpg").replace(/[^a-zA-Z0-9._-]+/g, "_");
      const target = new File(Paths.cache, `share-${Date.now()}-${cleanName}`);
      const downloaded = await File.downloadFileAsync(imageUrl, target, { idempotent: true });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(downloaded.uri, {
          dialogTitle: fileName || "Изображение",
        });
      } else {
        await Share.share(
          Platform.OS === "ios"
            ? { url: downloaded.uri, message: fileName || undefined }
            : { message: fileName ? `${fileName}: ${imageUrl}` : imageUrl, url: downloaded.uri },
        );
      }
    } catch {
      try {
        await Linking.openURL(imageUrl);
      } catch {
        setStatusMsg("Не удалось сохранить или поделиться изображением");
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.topBar}>
          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
          >
            <Ionicons name="close" size={24} color="#fff" />
          </Pressable>
          <Text style={styles.fileName} numberOfLines={1}>
            {fileName || "Изображение"}
          </Text>
          <Pressable
            onPress={() => void handleShareOrSave()}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
          >
            {sharing ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Ionicons name="share-outline" size={22} color="#fff" />
            )}
          </Pressable>
        </View>
        {statusMsg ? (
          <View style={styles.statusBanner}>
            <Text style={styles.statusText}>{statusMsg}</Text>
          </View>
        ) : null}
        {imageUrl ? (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={zoomed ? undefined : styles.centerContent}
            maximumZoomScale={3.5}
            minimumZoomScale={1}
            horizontal={zoomed}
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
          >
            <Pressable onPress={handleImagePress}>
              <Image
                source={{ uri: imageUrl }}
                style={{
                  width: zoomed ? width * 1.85 : width,
                  height: zoomed ? height * 1.45 : height * 0.76,
                }}
                resizeMode="contain"
              />
            </Pressable>
          </ScrollView>
        ) : null}
        <View style={styles.bottomHint}>
          <Pressable
            onPress={() => setZoomed((p) => !p)}
            style={({ pressed }) => [styles.zoomToggleBtn, pressed && { opacity: 0.72 }]}
          >
            <Ionicons
              name={zoomed ? "contract-outline" : "expand-outline"}
              size={15}
              color="#e2e8f0"
            />
            <Text style={styles.zoomToggleText}>
              {zoomed ? "Обычный размер" : "Увеличить (двойной тап)"}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "rgba(2, 6, 23, 0.97)" },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(30, 41, 59, 0.85)",
    alignItems: "center",
    justifyContent: "center",
  },
  fileName: { flex: 1, color: "#f8fafc", fontSize: 14, fontWeight: "600", textAlign: "center" },
  statusBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: "rgba(239, 68, 68, 0.18)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  statusText: { color: "#fecaca", fontSize: 12.5, textAlign: "center" },
  centerContent: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
  bottomHint: { alignItems: "center", paddingVertical: 10 },
  zoomToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(30, 41, 59, 0.85)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
  },
  zoomToggleText: { color: "#e2e8f0", fontSize: 12.5, fontWeight: "600" },
});
