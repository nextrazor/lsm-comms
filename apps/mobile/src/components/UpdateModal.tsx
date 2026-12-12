import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { ActivityIndicator, AppState, Modal, ScrollView, Text, View } from "react-native";
import type { ClientReleaseDTO } from "../types";
import { Btn, createThemedStyles, ErrorBanner } from "../ui";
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
}: UpdateModalProps) {
  const s = useStyles();
  const [phase, setPhase] = useState<ModalPhase>("available");
  const [progress, setProgress] = useState<DownloadProgress>({
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
  });
  const [downloadedPath, setDownloadedPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const releaseId = release?.id ?? null;

  useEffect(() => {
    if (!visible || !releaseId) return;
    setPhase("available");
    setErrorMsg(null);
    setProgress({ downloadedBytes: 0, totalBytes: release?.sizeBytes ?? 0, percent: 0 });
    setDownloadedPath(null);
  }, [visible, releaseId, release?.sizeBytes]);

  useEffect(() => {
    if (!visible || phase !== "permission_needed" || !downloadedPath) return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void canInstallPackages().then((ok) => {
          if (!ok) return;
          setPhase("ready");
          void installMobileApk(downloadedPath).catch((err) => {
            setPhase("error");
            setErrorMsg(err instanceof Error ? err.message : "Не удалось запустить установщик");
          });
        });
      }
    });
    return () => sub.remove();
  }, [visible, phase, downloadedPath]);

  if (!release) return null;

  const handleDownloadAndInstall = async () => {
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

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={() => {
        if (!mandatory) onDismiss();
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
            <View style={s.badge}>
              <Text style={s.badgeText}>{formatMb(release.sizeBytes)}</Text>
            </View>
            {mandatory ? (
              <View style={[s.badge, s.badgeWarn]}>
                <Text style={[s.badgeText, s.badgeWarnText]}>Обязательное</Text>
              </View>
            ) : null}
            {phase === "ready" || phase === "permission_needed" ? (
              <View style={[s.badge, s.badgeOk]}>
                <Text style={[s.badgeText, s.badgeOkText]}>SHA-256 подтверждён</Text>
              </View>
            ) : null}
          </View>
          {release.releaseNotes ? (
            <ScrollView style={s.notesBox}>
              <Text style={s.notesText}>{release.releaseNotes}</Text>
            </ScrollView>
          ) : null}
          {phase === "downloading" ? (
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
          {phase === "permission_needed" ? (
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
            {!mandatory && phase !== "downloading" ? (
              <Btn
                testID="update-later-btn"
                label="Позже"
                variant="secondary"
                onPress={onDismiss}
                style={{ flex: 1 }}
              />
            ) : null}
            {phase === "available" || phase === "error" ? (
              <Btn
                testID="update-download-btn"
                label={phase === "error" ? "Повторить загрузку" : "Скачать и установить"}
                onPress={() => void handleDownloadAndInstall()}
                style={{ flex: 1 }}
              />
            ) : null}
            {phase === "downloading" ? (
              <View style={s.loadingBtn}>
                <ActivityIndicator color="#fff" size="small" />
              </View>
            ) : null}
            {phase === "permission_needed" ? (
              <Btn
                testID="update-permission-btn"
                label="Открыть настройки Android"
                style={{ flex: 1 }}
                onPress={() =>
                  void openInstallPermissionSettings().catch((e) =>
                    setErrorMsg(
                      e instanceof Error ? e.message : "Не удалось открыть настройки Android",
                    ),
                  )
                }
              />
            ) : null}
            {phase === "ready" ? (
              <Btn
                testID="update-install-btn"
                label="Установить обновление"
                onPress={() => void handleInstallReady()}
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
  badge: {
    backgroundColor: colors.inputBg,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  badgeText: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
  badgeWarn: { backgroundColor: colors.warnSurface, borderColor: colors.warn },
  badgeWarnText: { color: colors.warnText },
  badgeOk: { backgroundColor: colors.successSurface, borderColor: colors.success },
  badgeOkText: { color: colors.successText },
  notesBox: {
    maxHeight: 130,
    backgroundColor: colors.inputBg,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 10,
  },
  notesText: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  progressWrap: { gap: 6 },
  progressHeader: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  progressLabel: { color: colors.textMuted, fontSize: 11.5 },
  bar: { height: 7, borderRadius: 4, backgroundColor: colors.surfaceHover, overflow: "hidden" },
  barFill: { height: "100%", backgroundColor: colors.primary },
  infoBox: {
    backgroundColor: colors.primarySurface,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  infoText: { color: colors.primaryText, fontSize: 12.5, lineHeight: 17 },
  actions: { flexDirection: "row", gap: 8, marginTop: 2 },
  loadingBtn: {
    flex: 1,
    height: 42,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    opacity: 0.75,
  },
  successBtn: { flex: 1, backgroundColor: colors.success },
}));
