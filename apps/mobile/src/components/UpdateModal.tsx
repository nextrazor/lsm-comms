import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useAppTheme } from "../theme";
import type { ClientReleaseDTO } from "../types";
import { Badge, Btn, copyText, createThemedStyles, ErrorBanner } from "../ui";
import {
  canInstallPackages,
  type DownloadProgress,
  downloadMobileUpdate,
  installMobileApk,
  openInstallPermissionSettings,
} from "../updater";

interface UpdateModalProps {
  visible: boolean;
  serverUrl: string;
  currentVersion: string;
  currentBuild: number;
  release: ClientReleaseDTO | null;
  mandatory: boolean;
  onDismiss: () => void;
  onStartBackgroundDownload?: () => void;
}
type ModalPhase = "available" | "downloading" | "permission_needed" | "ready" | "error";
const formatMb = (bytes: number) =>
  !bytes || bytes <= 0 ? "0 МБ" : `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;

export function UpdateModal({
  visible,
  serverUrl,
  currentVersion,
  currentBuild,
  release,
  mandatory,
  onDismiss,
  onStartBackgroundDownload,
}: UpdateModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [phase, setPhase] = useState<ModalPhase>("available");
  const [progress, setProgress] = useState<DownloadProgress>({
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
  });
  const [downloadedPath, setDownloadedPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shaCopied, setShaCopied] = useState(false);

  const releaseId = release?.id ?? null;
  const isIos = Platform.OS === "ios";

  useEffect(() => {
    if (!visible || !releaseId) return;
    setPhase("available");
    setErrorMsg(null);
    setShaCopied(false);
    setProgress({ downloadedBytes: 0, totalBytes: release?.sizeBytes ?? 0, percent: 0 });
    setDownloadedPath(null);
  }, [visible, releaseId, release?.sizeBytes]);

  useEffect(() => {
    if (!visible || phase !== "permission_needed" || !downloadedPath) return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      void canInstallPackages().then((ok) => {
        if (!ok) return;
        setPhase("ready");
        void installMobileApk(downloadedPath).catch((err) => {
          setPhase("error");
          setErrorMsg(err instanceof Error ? err.message : "Не удалось запустить установщик");
        });
      });
    });
    return () => sub.remove();
  }, [visible, phase, downloadedPath]);

  if (!release) return null;

  const handleDownloadAndInstall = async () => {
    if (onStartBackgroundDownload && Platform.OS === "android") {
      onDismiss();
      onStartBackgroundDownload();
      return;
    }
    setPhase("downloading");
    setErrorMsg(null);
    setProgress({ downloadedBytes: 0, totalBytes: release.sizeBytes, percent: 0 });
    try {
      const res = await downloadMobileUpdate(serverUrl, release, setProgress);
      setDownloadedPath(res.filePath);
      if (!(await canInstallPackages())) return setPhase("permission_needed");
      setPhase("ready");
      await installMobileApk(res.filePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось скачать обновление";
      if (msg.includes("INSTALL_PERMISSION_REQUIRED")) return setPhase("permission_needed");
      setPhase("error");
      setErrorMsg(msg);
    }
  };

  const handleInstallReady = async () => {
    if (!downloadedPath) return;
    try {
      if (!(await canInstallPackages())) return setPhase("permission_needed");
      await installMobileApk(downloadedPath);
    } catch (err) {
      setPhase("error");
      setErrorMsg(err instanceof Error ? err.message : "Не удалось запустить установку");
    }
  };

  const handleCopySha = () => {
    if (!release.sha256) return;
    void copyText(release.sha256).then((ok) => {
      if (!ok) return;
      setShaCopied(true);
      setTimeout(() => setShaCopied(false), 1800);
    });
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={() => {
        if (!mandatory && phase !== "downloading") onDismiss();
      }}
    >
      <View style={s.backdrop}>
        <View style={s.card}>
          <View style={s.header}>
            <View style={s.iconWrap}>
              <Ionicons name="cloud-download-outline" size={24} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>Обновление LSM.Comms</Text>
              <Text style={s.subtitle}>
                v{currentVersion} (build {currentBuild}) → v{release.version} (build{" "}
                {release.versionCode})
              </Text>
            </View>
          </View>

          <View style={s.badges}>
            <Badge label={formatMb(release.sizeBytes)} tone="neutral" />
            {mandatory ? <Badge label="Обязательное" tone="warning" /> : null}
            {phase === "ready" || phase === "permission_needed" ? (
              <Badge label="SHA-256 подтверждён" tone="success" />
            ) : null}
          </View>

          {release.sha256 ? (
            <View style={s.shaBox}>
              <View style={s.shaCol}>
                <Text style={s.shaLabel}>SHA-256</Text>
                <Text style={s.shaVal} numberOfLines={1} ellipsizeMode="middle">
                  {release.sha256}
                </Text>
              </View>
              <Pressable onPress={handleCopySha} style={s.copyBtn}>
                <Ionicons
                  name={shaCopied ? "checkmark" : "copy-outline"}
                  size={14}
                  color={shaCopied ? colors.success : colors.primary}
                />
                <Text style={[s.copyTxt, shaCopied && { color: colors.success }]}>
                  {shaCopied ? "Скопировано" : "Копировать"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {release.releaseNotes ? (
            <ScrollView style={s.notesBox}>
              <Text style={s.notesText}>{release.releaseNotes}</Text>
            </ScrollView>
          ) : null}

          {isIos ? (
            <View style={s.infoBox}>
              <Text style={s.infoText}>
                На iOS прямая установка APK не поддерживается системой. Обновите приложение через
                App Store, TestFlight или корпоративный MDM до версии v{release.version}.
              </Text>
            </View>
          ) : null}

          {!isIos && phase === "downloading" ? (
            <View style={s.progressWrap}>
              <View style={s.progressHeader}>
                <Text style={s.progressLabel}>Загрузка и проверка SHA-256...</Text>
                <Text style={s.progressLabel}>
                  {formatMb(progress.downloadedBytes)} /{" "}
                  {formatMb(progress.totalBytes || release.sizeBytes)} ({progress.percent}%)
                </Text>
              </View>
              <View style={s.bar}>
                <View style={[s.barFill, { width: `${progress.percent}%` }]} />
              </View>
            </View>
          ) : null}

          {!isIos && phase === "permission_needed" ? (
            <View style={s.infoBox}>
              <Text style={s.infoText}>
                Файл APK скачан и проверен по SHA-256. Разрешите «Установку неизвестных приложений»
                для LSM.Comms в настройках Android, затем вернитесь — установка начнётся
                автоматически.
              </Text>
            </View>
          ) : null}

          {phase === "error" ? <ErrorBanner message={errorMsg} /> : null}

          <View style={s.actions}>
            {phase !== "downloading" ? (
              <Btn
                testID="update-later-btn"
                label={isIos ? "Понятно" : "Позже"}
                variant="secondary"
                onPress={onDismiss}
                style={{ flex: 1 }}
              />
            ) : null}
            {!isIos && (phase === "available" || phase === "error") ? (
              <Btn
                testID="update-download-btn"
                label={
                  phase === "error"
                    ? "Повторить загрузку"
                    : onStartBackgroundDownload
                      ? "Скачать"
                      : "Скачать и установить"
                }
                onPress={() => {
                  void handleDownloadAndInstall();
                }}
                style={{ flex: 1 }}
              />
            ) : null}
            {!isIos && phase === "downloading" ? (
              <View style={s.loadingBtn}>
                <ActivityIndicator color="#fff" size="small" />
              </View>
            ) : null}
            {!isIos && phase === "permission_needed" ? (
              <Btn
                testID="update-permission-btn"
                label="Открыть настройки Android"
                style={{ flex: 1 }}
                onPress={() => {
                  void openInstallPermissionSettings().catch((e) =>
                    setErrorMsg(
                      e instanceof Error ? e.message : "Не удалось открыть настройки Android",
                    ),
                  );
                }}
              />
            ) : null}
            {!isIos && phase === "ready" ? (
              <Btn
                testID="update-install-btn"
                label="Установить обновление"
                onPress={() => {
                  void handleInstallReady();
                }}
                style={s.successBtn}
              />
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.surfaceBorderStrong,
    padding: 18,
    gap: 12,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconWrap: {
    width: 46,
    height: 46,
    borderRadius: 13,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: colors.text, fontSize: 17, fontWeight: "700" },
  subtitle: { color: colors.textMuted, fontSize: 12.5, marginTop: 2 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  shaBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 8,
  },
  shaCol: { flex: 1, minWidth: 0 },
  shaLabel: { color: colors.textDim, fontSize: 10, fontWeight: "700" },
  shaVal: { color: colors.text, fontSize: 11.5, fontFamily: "monospace" },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.primarySurface,
  },
  copyTxt: { color: colors.primary, fontSize: 11, fontWeight: "700" },
  notesBox: { maxHeight: 130, backgroundColor: colors.inputBg, borderRadius: 12, padding: 10 },
  notesText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  progressWrap: { gap: 6 },
  progressHeader: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  progressLabel: { color: colors.textMuted, fontSize: 11.5 },
  bar: { height: 7, borderRadius: 4, backgroundColor: colors.inputBg, overflow: "hidden" },
  barFill: { height: 7, backgroundColor: colors.primary, borderRadius: 4 },
  infoBox: { backgroundColor: colors.infoSurface, borderRadius: 12, padding: 10 },
  infoText: { color: colors.infoText, fontSize: 12.5, lineHeight: 18 },
  actions: { flexDirection: "row", gap: 10, marginTop: 2 },
  loadingBtn: {
    flex: 1,
    height: 42,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    opacity: 0.7,
  },
  successBtn: { flex: 1, backgroundColor: colors.success },
}));
