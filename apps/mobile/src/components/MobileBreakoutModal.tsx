import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { mobileApi } from "../api";
import {
  canParticipantEnterRoom,
  computeEstimatedPerRoom,
  formatBreakoutCountdown,
} from "../breakoutRooms";
import { MobileUserAvatar } from "./MobileUserAvatar";
import { useAppTheme, type ThemePalette } from "../theme";
import type {
  BreakoutAssignmentMode,
  BreakoutHelpRequestDTO,
  BreakoutParticipantDTO,
  BreakoutRoomDTO,
  BreakoutSessionStateDTO,
  UpdateBreakoutOptionsInput,
} from "../types";

export interface MobileBreakoutModalProps {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  token: string;
  meetingId: string;
  meetingTitle: string;
  canManage: boolean;
  myIdentity: string;
  breakoutState: BreakoutSessionStateDTO | null;
  activeBreakoutRoomId: string | null;
  liveParticipantCount: number;
  liveNonManagerCount: number;
  recordingActive: boolean;
  agentActive: boolean;
  switchingRoom?: boolean;
  onStateChange: (state: BreakoutSessionStateDTO) => void;
  onSwitchRoom: (targetRoomId: string | null, targetRoomName?: string) => Promise<void>;
  onHelpRequested?: (req: BreakoutHelpRequestDTO) => void;
}

const DURATION_PRESETS: Array<{ label: string; value: number | null }> = [
  { label: "Нет", value: null },
  { label: "5 мин", value: 5 },
  { label: "10 мин", value: 10 },
  { label: "15 мин", value: 15 },
  { label: "30 мин", value: 30 },
];

const COUNTDOWN_PRESETS = [0, 10, 30, 60] as const;

const MODE_LABELS: Array<{ id: BreakoutAssignmentMode; title: string; desc: string }> = [
  {
    id: "automatic",
    title: "Автоматически",
    desc: "Распределить участников поровну по залам",
  },
  {
    id: "manual",
    title: "Вручную",
    desc: "Назначить каждого участника перед открытием",
  },
  {
    id: "self_select",
    title: "Выбор участников",
    desc: "Участники сами выбирают нужный зал",
  },
];

export function MobileBreakoutModal({
  visible,
  onClose,
  serverUrl,
  token,
  meetingId,
  meetingTitle,
  canManage,
  myIdentity,
  breakoutState,
  activeBreakoutRoomId,
  liveParticipantCount,
  liveNonManagerCount,
  recordingActive,
  agentActive,
  switchingRoom = false,
  onStateChange,
  onSwitchRoom,
  onHelpRequested,
}: MobileBreakoutModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const session = breakoutState?.session ?? null;
  const effectiveCanManage = canManage || Boolean(breakoutState?.canManage);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forceSetup, setForceSetup] = useState(false);

  // Setup state
  const [roomCount, setRoomCount] = useState(2);
  const [assignmentMode, setAssignmentMode] = useState<BreakoutAssignmentMode>("automatic");
  const [optionsExpanded, setOptionsExpanded] = useState(false);
  const [allowSelfSelect, setAllowSelfSelect] = useState(false);
  const [allowReturnToMain, setAllowReturnToMain] = useState(true);
  const [autoMoveParticipants, setAutoMoveParticipants] = useState(true);
  const [durationMinutes, setDurationMinutes] = useState<number | null>(null);
  const [countdownSeconds, setCountdownSeconds] = useState(30);
  const [includeManagersInAutoAssign, setIncludeManagersInAutoAssign] = useState(false);

  // Draft / Open management state
  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [liveOptionsExpanded, setLiveOptionsExpanded] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<{
    participant: BreakoutParticipantDTO;
    mode: "draft" | "open";
  } | null>(null);
  const [broadcastText, setBroadcastText] = useState("");
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [helpSending, setHelpSending] = useState(false);
  const [helpSentNotice, setHelpSentNotice] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!visible) {
      setError(null);
      setRenamingRoomId(null);
      setPickerTarget(null);
      setForceSetup(false);
      return;
    }
    setHelpSentNotice(false);
  }, [visible]);

  useEffect(() => {
    if (!session || session.status === "closed") {
      setForceSetup(false);
    } else if (session.status === "open" || session.status === "closing") {
      setForceSetup(false);
    }
  }, [session]);

  useEffect(() => {
    if (
      !visible ||
      !session ||
      (session.status !== "open" && session.status !== "closing") ||
      (!session.closingEndsAt && !session.autoCloseAt)
    ) {
      return;
    }
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [visible, session]);

  const effectiveMyIdentity = breakoutState?.myIdentity || myIdentity;
  const myAssignedRoomId = useMemo(() => {
    if (breakoutState?.myAssignedRoomId !== undefined) {
      return breakoutState.myAssignedRoomId;
    }
    return (
      session?.participants.find((p) => p.identity === effectiveMyIdentity)?.assignedRoomId ?? null
    );
  }, [breakoutState?.myAssignedRoomId, session?.participants, effectiveMyIdentity]);

  const countdownTargetIso =
    session?.status === "closing" ? session.closingEndsAt : session?.autoCloseAt ?? null;
  const countdownText = formatBreakoutCountdown(countdownTargetIso, nowMs);

  const setupEligibleCount = useMemo(() => {
    if (session?.participants && session.participants.length > 0) {
      return includeManagersInAutoAssign
        ? session.participants.length
        : session.participants.filter((p) => !p.isManager).length;
    }
    return includeManagersInAutoAssign ? liveParticipantCount : liveNonManagerCount;
  }, [
    session?.participants,
    includeManagersInAutoAssign,
    liveParticipantCount,
    liveNonManagerCount,
  ]);

  const estimatedPerRoom = useMemo(
    () => computeEstimatedPerRoom(setupEligibleCount, roomCount),
    [setupEligibleCount, roomCount],
  );

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выполнить действие");
    } finally {
      setBusy(false);
    }
  };

  const handleSelectSetupMode = (mode: BreakoutAssignmentMode) => {
    setAssignmentMode(mode);
    setAllowSelfSelect(mode === "self_select");
  };

  const handleCreateSession = async (openImmediately: boolean) => {
    await runAction(async () => {
      const next = await mobileApi.createBreakoutSession(serverUrl, token, meetingId, {
        roomCount,
        assignmentMode,
        allowSelfSelect,
        allowReturnToMain,
        autoMoveParticipants,
        durationMinutes,
        countdownSeconds,
        includeManagersInAutoAssign,
        openImmediately,
      });
      setForceSetup(false);
      onStateChange(next);
    });
  };

  const handleUpdateLiveOptions = async (patch: UpdateBreakoutOptionsInput) => {
    await runAction(async () => {
      const next = await mobileApi.updateBreakoutOptions(serverUrl, token, meetingId, patch);
      onStateChange(next);
    });
  };

  const handleAddRoom = async () => {
    await runAction(async () => {
      const next = await mobileApi.addBreakoutRoom(serverUrl, token, meetingId);
      onStateChange(next);
    });
  };

  const handleSaveRename = async (roomId: string) => {
    const trimmed = renameText.trim();
    if (!trimmed) {
      setError("Введите название зала");
      return;
    }
    await runAction(async () => {
      const next = await mobileApi.renameBreakoutRoom(serverUrl, token, meetingId, roomId, trimmed);
      setRenamingRoomId(null);
      setRenameText("");
      onStateChange(next);
    });
  };

  const handleDeleteRoom = (room: BreakoutRoomDTO) => {
    if (!session || session.rooms.length <= 1) return;
    const isRunning = session.status === "open" || session.status === "closing";
    if (isRunning && room.connectedIdentities.length > 0) {
      Alert.alert(
        "Удалить зал?",
        `Участники из «${room.name}» будут возвращены в общий зал.`,
        [
          { text: "Отмена", style: "cancel" },
          {
            text: "Удалить",
            style: "destructive",
            onPress: () => {
              void runAction(async () => {
                const next = await mobileApi.deleteBreakoutRoom(serverUrl, token, meetingId, room.id);
                onStateChange(next);
              });
            },
          },
        ],
      );
      return;
    }
    void runAction(async () => {
      const next = await mobileApi.deleteBreakoutRoom(serverUrl, token, meetingId, room.id);
      onStateChange(next);
    });
  };

  const handleAssignParticipant = async (identity: string, targetRoomId: string | null) => {
    setPickerTarget(null);
    await runAction(async () => {
      const next = await mobileApi.assignBreakoutParticipants(serverUrl, token, meetingId, [
        { identity, roomId: targetRoomId },
      ]);
      onStateChange(next);
    });
  };

  const handleAutoAssign = async () => {
    await runAction(async () => {
      const next = await mobileApi.autoAssignBreakout(serverUrl, token, meetingId, {
        onlyUnassigned: false,
        includeManagers: includeManagersInAutoAssign,
      });
      onStateChange(next);
    });
  };

  const handleOpenAllRooms = async () => {
    await runAction(async () => {
      const next = await mobileApi.openBreakoutSession(serverUrl, token, meetingId);
      onStateChange(next);
    });
  };

  const handleCloseRooms = async (immediate: boolean) => {
    await runAction(async () => {
      const next = await mobileApi.closeBreakoutSession(serverUrl, token, meetingId, { immediate });
      onStateChange(next);
    });
  };

  const handleRecreateFromDraft = () => {
    if (session) {
      setRoomCount(Math.max(1, Math.min(20, session.rooms.length || 2)));
      setAssignmentMode(session.assignmentMode);
      setAllowSelfSelect(session.allowSelfSelect);
      setAllowReturnToMain(session.allowReturnToMain);
      setAutoMoveParticipants(session.autoMoveParticipants);
      setDurationMinutes(session.durationMinutes);
      setCountdownSeconds(session.countdownSeconds);
    }
    setForceSetup(true);
  };

  const handleSendBroadcast = async () => {
    const msg = broadcastText.trim();
    if (!msg || sendingBroadcast) return;
    setSendingBroadcast(true);
    setError(null);
    try {
      const res = await mobileApi.broadcastBreakout(serverUrl, token, meetingId, msg);
      setBroadcastText("");
      onStateChange(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить объявление");
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleResolveHelp = async (requestId: string) => {
    await runAction(async () => {
      await mobileApi.resolveBreakoutHelp(serverUrl, token, meetingId, requestId);
      const refreshed = await mobileApi.getBreakouts(serverUrl, token, meetingId);
      onStateChange(refreshed);
    });
  };

  const handleRequestHelp = async () => {
    if (helpSending || !activeBreakoutRoomId) return;
    setHelpSending(true);
    setError(null);
    try {
      const res = await mobileApi.requestBreakoutHelp(
        serverUrl,
        token,
        meetingId,
        activeBreakoutRoomId,
      );
      setHelpSentNotice(true);
      onHelpRequested?.(res.request);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить запрос помощи");
    } finally {
      setHelpSending(false);
    }
  };

  const handleJoinFromModal = async (targetRoomId: string | null, targetRoomName?: string) => {
    if (switchingRoom || busy) return;
    onClose();
    await onSwitchRoom(targetRoomId, targetRoomName);
  };

  const isSetupView = effectiveCanManage && (!session || session.status === "closed" || forceSetup);
  const isDraftView = effectiveCanManage && Boolean(session && session.status === "draft" && !forceSetup);
  const isOpenView =
    effectiveCanManage &&
    Boolean(session && (session.status === "open" || session.status === "closing") && !forceSetup);

  const openHelpRequests = useMemo(
    () => (session?.helpRequests ?? []).filter((h) => h.status === "open"),
    [session?.helpRequests],
  );

  const unassignedDraftParticipants = useMemo(
    () => (session?.participants ?? []).filter((p) => p.assignedRoomId === null),
    [session?.participants],
  );

  const mainRoomParticipants = useMemo(
    () => (session?.participants ?? []).filter((p) => p.currentRoomId === null),
    [session?.participants],
  );

  const assignedRoomObj = useMemo(
    () => (myAssignedRoomId ? session?.rooms.find((r) => r.id === myAssignedRoomId) ?? null : null),
    [myAssignedRoomId, session?.rooms],
  );

  const currentRoomObj = useMemo(
    () =>
      activeBreakoutRoomId
        ? session?.rooms.find((r) => r.id === activeBreakoutRoomId) ?? null
        : null,
    [activeBreakoutRoomId, session?.rooms],
  );

  const myOpenHelpExists = useMemo(
    () =>
      Boolean(
        activeBreakoutRoomId &&
          openHelpRequests.some((h) => h.roomId === activeBreakoutRoomId),
      ),
    [activeBreakoutRoomId, openHelpRequests],
  );

  const renderOptionsEditor = (options: {
    allowSelfSelectVal: boolean;
    allowReturnVal: boolean;
    autoMoveVal: boolean;
    durationVal: number | null;
    countdownVal: number;
    includeManagersVal?: boolean;
    isSetup: boolean;
  }) => (
    <View style={styles.optionsCard}>
      <View style={styles.switchRow}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={styles.switchLabel}>Разрешить выбор зала участниками</Text>
          <Text style={styles.switchHint}>Участники смогут сами входить и менять зал</Text>
        </View>
        <Switch
          value={options.allowSelfSelectVal}
          disabled={busy}
          onValueChange={(val) => {
            if (options.isSetup) {
              setAllowSelfSelect(val);
            } else {
              void handleUpdateLiveOptions({ allowSelfSelect: val });
            }
          }}
        />
      </View>

      <View style={styles.switchRow}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={styles.switchLabel}>Разрешить возврат в общий зал</Text>
          <Text style={styles.switchHint}>Участники смогут вернуться до закрытия залов</Text>
        </View>
        <Switch
          value={options.allowReturnVal}
          disabled={busy}
          onValueChange={(val) => {
            if (options.isSetup) {
              setAllowReturnToMain(val);
            } else {
              void handleUpdateLiveOptions({ allowReturnToMain: val });
            }
          }}
        />
      </View>

      <View style={styles.switchRow}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={styles.switchLabel}>Автоматически перемещать в залы</Text>
          <Text style={styles.switchHint}>
            Переключать сразу при открытии или показывать приглашение
          </Text>
        </View>
        <Switch
          value={options.autoMoveVal}
          disabled={busy}
          onValueChange={(val) => {
            if (options.isSetup) {
              setAutoMoveParticipants(val);
            } else {
              void handleUpdateLiveOptions({ autoMoveParticipants: val });
            }
          }}
        />
      </View>

      {options.isSetup && (
        <View style={styles.switchRow}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={styles.switchLabel}>Включать организаторов и модераторов</Text>
            <Text style={styles.switchHint}>Иначе ведущие остаются в общем зале</Text>
          </View>
          <Switch
            value={Boolean(options.includeManagersVal)}
            disabled={busy}
            onValueChange={setIncludeManagersInAutoAssign}
          />
        </View>
      )}

      <View style={{ gap: 6 }}>
        <Text style={styles.fieldLabel}>Длительность сессии</Text>
        <View style={styles.chipsRow}>
          {DURATION_PRESETS.map((preset) => {
            const active = options.durationVal === preset.value;
            return (
              <Pressable
                key={preset.label}
                disabled={busy}
                style={({ pressed }) => [
                  styles.chipBtn,
                  active && styles.chipBtnActive,
                  pressed && { opacity: 0.72 },
                ]}
                onPress={() => {
                  if (options.isSetup) {
                    setDurationMinutes(preset.value);
                  } else {
                    void handleUpdateLiveOptions({ durationMinutes: preset.value });
                  }
                }}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <Text style={styles.fieldLabel}>Обратный отсчёт при закрытии</Text>
        <View style={styles.chipsRow}>
          {COUNTDOWN_PRESETS.map((sec) => {
            const active = options.countdownVal === sec;
            return (
              <Pressable
                key={sec}
                disabled={busy}
                style={({ pressed }) => [
                  styles.chipBtn,
                  active && styles.chipBtnActive,
                  pressed && { opacity: 0.72 },
                ]}
                onPress={() => {
                  if (options.isSetup) {
                    setCountdownSeconds(sec);
                  } else {
                    void handleUpdateLiveOptions({ countdownSeconds: sec });
                  }
                }}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{sec} с</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
          <View style={styles.headerLeft}>
            <View style={styles.headerIconCircle}>
              <Ionicons name="grid-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.headerTitleRow}>
                <Text style={styles.title} numberOfLines={1}>
                  Сессионные залы
                </Text>
                {session && session.status !== "closed" && (
                  <View
                    style={[
                      styles.statusBadge,
                      session.status === "closing"
                        ? { backgroundColor: colors.warningSurface }
                        : session.status === "open"
                          ? { backgroundColor: colors.successSurface }
                          : { backgroundColor: colors.chipBg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        session.status === "closing"
                          ? { color: colors.warningText }
                          : session.status === "open"
                            ? { color: colors.successText }
                            : { color: colors.textMuted },
                      ]}
                    >
                      {session.status === "draft"
                        ? "Черновик"
                        : session.status === "closing"
                          ? countdownText
                            ? `Закрытие ${countdownText}`
                            : "Закрытие"
                          : countdownText
                            ? `Открыты · ${countdownText}`
                            : "Открыты"}
                    </Text>
                  </View>
                )}
              </View>
              <Text style={styles.subtitle} numberOfLines={1}>
                {meetingTitle}
              </Text>
            </View>
          </View>
          <Pressable
            testID="mobile-breakout-close-btn"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.72 }]}
            hitSlop={8}
            onPress={onClose}
            accessibilityLabel="Закрыть сессионные залы"
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </Pressable>
        </View>

        {error && (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={16} color={colors.dangerText} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Body */}
        <ScrollView
          style={styles.body}
          contentContainerStyle={{
            padding: 14,
            paddingBottom: Math.max(insets.bottom, 16) + 20,
            gap: 12,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {/* MANAGER: SETUP VIEW */}
          {isSetupView && (
            <>
              <View style={styles.card}>
                <View style={styles.stepperRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>Количество залов</Text>
                    <Text style={styles.cardHint}>{estimatedPerRoom}</Text>
                  </View>
                  <View style={styles.stepperControls}>
                    <Pressable
                      testID="mobile-breakout-count-minus"
                      hitSlop={8}
                      disabled={busy || roomCount <= 1}
                      style={({ pressed }) => [
                        styles.stepperBtn,
                        roomCount <= 1 && { opacity: 0.4 },
                        pressed && { opacity: 0.72 },
                      ]}
                      onPress={() => setRoomCount((c) => Math.max(1, c - 1))}
                    >
                      <Ionicons name="remove" size={18} color={colors.text} />
                    </Pressable>
                    <Text style={styles.stepperValue}>{roomCount}</Text>
                    <Pressable
                      testID="mobile-breakout-count-plus"
                      hitSlop={8}
                      disabled={busy || roomCount >= 20}
                      style={({ pressed }) => [
                        styles.stepperBtn,
                        roomCount >= 20 && { opacity: 0.4 },
                        pressed && { opacity: 0.72 },
                      ]}
                      onPress={() => setRoomCount((c) => Math.min(20, c + 1))}
                    >
                      <Ionicons name="add" size={18} color={colors.text} />
                    </Pressable>
                  </View>
                </View>
              </View>

              <View style={styles.card}>
                <Text style={styles.cardTitle}>Способ распределения</Text>
                <View style={{ gap: 8 }}>
                  {MODE_LABELS.map((mode) => {
                    const selected = assignmentMode === mode.id;
                    return (
                      <Pressable
                        key={mode.id}
                        testID={`mobile-breakout-mode-${mode.id}`}
                        disabled={busy}
                        style={({ pressed }) => [
                          styles.modeOption,
                          selected && styles.modeOptionActive,
                          pressed && { opacity: 0.75 },
                        ]}
                        onPress={() => handleSelectSetupMode(mode.id)}
                      >
                        <View
                          style={[
                            styles.radioOuter,
                            selected && { borderColor: colors.primary },
                          ]}
                        >
                          {selected && <View style={styles.radioInner} />}
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.modeTitle}>{mode.title}</Text>
                          <Text style={styles.modeDesc}>{mode.desc}</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <Pressable
                style={({ pressed }) => [styles.collapseHeader, pressed && { opacity: 0.72 }]}
                onPress={() => setOptionsExpanded((prev) => !prev)}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Ionicons name="options-outline" size={16} color={colors.primary} />
                  <Text style={styles.collapseTitle}>Параметры залов</Text>
                </View>
                <Ionicons
                  name={optionsExpanded ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={colors.textMuted}
                />
              </Pressable>

              {optionsExpanded &&
                renderOptionsEditor({
                  allowSelfSelectVal: allowSelfSelect,
                  allowReturnVal: allowReturnToMain,
                  autoMoveVal: autoMoveParticipants,
                  durationVal: durationMinutes,
                  countdownVal: countdownSeconds,
                  includeManagersVal: includeManagersInAutoAssign,
                  isSetup: true,
                })}

              <View style={styles.actionStack}>
                <Pressable
                  testID="mobile-breakout-create-btn"
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.secondaryActionBtn,
                    busy && { opacity: 0.55 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => void handleCreateSession(false)}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={colors.text} />
                  ) : (
                    <Text style={styles.secondaryActionText}>Создать залы</Text>
                  )}
                </Pressable>
                <Pressable
                  testID="mobile-breakout-create-open-btn"
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.primaryActionBtn,
                    busy && { opacity: 0.55 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => void handleCreateSession(true)}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="play" size={16} color="#fff" />
                      <Text style={styles.primaryActionText}>Создать и открыть</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </>
          )}

          {/* MANAGER: DRAFT VIEW */}
          {isDraftView && session && (
            <>
              {unassignedDraftParticipants.length > 0 && (
                <View style={styles.card}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={styles.cardTitle}>
                      Нераспределённые ({unassignedDraftParticipants.length})
                    </Text>
                    <Pressable
                      disabled={busy}
                      style={({ pressed }) => [styles.smallPillBtn, pressed && { opacity: 0.72 }]}
                      onPress={() => void handleAutoAssign()}
                    >
                      <Text style={styles.smallPillBtnText}>Автораспределить</Text>
                    </Pressable>
                  </View>
                  <View style={{ gap: 8 }}>
                    {unassignedDraftParticipants.map((p) => (
                      <View key={p.identity} style={styles.participantRow}>
                        <MobileUserAvatar
                          serverUrl={serverUrl}
                          displayName={p.displayName}
                          avatarUrl={p.avatarUrl}
                          size={30}
                          fontSize={11}
                        />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.participantName} numberOfLines={1}>
                            {p.displayName}
                          </Text>
                          {p.isManager && (
                            <Text style={styles.participantMeta}>Организатор/модератор</Text>
                          )}
                        </View>
                        <Pressable
                          hitSlop={6}
                          disabled={busy}
                          style={({ pressed }) => [
                            styles.assignChipBtn,
                            pressed && { opacity: 0.72 },
                          ]}
                          onPress={() => setPickerTarget({ participant: p, mode: "draft" })}
                        >
                          <Text style={styles.assignChipBtnText}>Назначить</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {session.rooms.map((room) => {
                const roomMembers = session.participants.filter((p) => p.assignedRoomId === room.id);
                const isRenaming = renamingRoomId === room.id;
                return (
                  <View key={room.id} style={styles.card}>
                    {isRenaming ? (
                      <View style={styles.renameRow}>
                        <TextInput
                          value={renameText}
                          onChangeText={setRenameText}
                          style={styles.renameInput}
                          placeholder="Название зала"
                          placeholderTextColor={colors.textDim}
                          autoFocus
                        />
                        <Pressable
                          disabled={busy}
                          style={styles.smallPrimaryBtn}
                          onPress={() => void handleSaveRename(room.id)}
                        >
                          <Ionicons name="checkmark" size={16} color="#fff" />
                        </Pressable>
                        <Pressable
                          style={styles.smallGhostBtn}
                          onPress={() => {
                            setRenamingRoomId(null);
                            setRenameText("");
                          }}
                        >
                          <Ionicons name="close" size={16} color={colors.textMuted} />
                        </Pressable>
                      </View>
                    ) : (
                      <View style={styles.cardHeaderRow}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                          <Text style={styles.cardTitle} numberOfLines={1}>
                            {room.name}
                          </Text>
                          <View style={styles.countPill}>
                            <Text style={styles.countPillText}>{roomMembers.length}</Text>
                          </View>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Pressable
                            hitSlop={6}
                            disabled={busy}
                            style={styles.iconGhostBtn}
                            onPress={() => {
                              setRenamingRoomId(room.id);
                              setRenameText(room.name);
                            }}
                          >
                            <Ionicons name="pencil-outline" size={15} color={colors.textMuted} />
                          </Pressable>
                          {session.rooms.length > 1 && (
                            <Pressable
                              hitSlop={6}
                              disabled={busy}
                              style={styles.iconGhostBtn}
                              onPress={() => handleDeleteRoom(room)}
                            >
                              <Ionicons name="trash-outline" size={15} color={colors.dangerText} />
                            </Pressable>
                          )}
                        </View>
                      </View>
                    )}

                    {roomMembers.length === 0 ? (
                      <Text style={styles.emptyRoomText}>Нет назначенных участников</Text>
                    ) : (
                      <View style={{ gap: 6 }}>
                        {roomMembers.map((p) => (
                          <View key={p.identity} style={styles.participantRow}>
                            <MobileUserAvatar
                              serverUrl={serverUrl}
                              displayName={p.displayName}
                              avatarUrl={p.avatarUrl}
                              size={28}
                              fontSize={10}
                            />
                            <Text style={[styles.participantName, { flex: 1 }]} numberOfLines={1}>
                              {p.displayName}
                            </Text>
                            <Pressable
                              hitSlop={6}
                              disabled={busy}
                              style={({ pressed }) => [
                                styles.assignChipBtn,
                                pressed && { opacity: 0.72 },
                              ]}
                              onPress={() => setPickerTarget({ participant: p, mode: "draft" })}
                            >
                              <Text style={styles.assignChipBtnText}>Переместить</Text>
                            </Pressable>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })}

              <Pressable
                style={({ pressed }) => [styles.collapseHeader, pressed && { opacity: 0.72 }]}
                onPress={() => setLiveOptionsExpanded((prev) => !prev)}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Ionicons name="options-outline" size={16} color={colors.primary} />
                  <Text style={styles.collapseTitle}>Параметры залов</Text>
                </View>
                <Ionicons
                  name={liveOptionsExpanded ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={colors.textMuted}
                />
              </Pressable>

              {liveOptionsExpanded &&
                renderOptionsEditor({
                  allowSelfSelectVal: session.allowSelfSelect,
                  allowReturnVal: session.allowReturnToMain,
                  autoMoveVal: session.autoMoveParticipants,
                  durationVal: session.durationMinutes,
                  countdownVal: session.countdownSeconds,
                  isSetup: false,
                })}

              <View style={styles.actionRow}>
                <Pressable
                  disabled={busy || session.rooms.length >= 20}
                  style={({ pressed }) => [
                    styles.secondaryActionBtn,
                    { flex: 1 },
                    (busy || session.rooms.length >= 20) && { opacity: 0.5 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => void handleAddRoom()}
                >
                  <Ionicons name="add" size={16} color={colors.text} />
                  <Text style={styles.secondaryActionText}>Зал</Text>
                </Pressable>
                <Pressable
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.secondaryActionBtn,
                    { flex: 1.3 },
                    busy && { opacity: 0.5 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => void handleAutoAssign()}
                >
                  <Ionicons name="shuffle-outline" size={16} color={colors.text} />
                  <Text style={styles.secondaryActionText}>Автораспределить</Text>
                </Pressable>
              </View>

              <View style={styles.actionRow}>
                <Pressable
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.secondaryActionBtn,
                    { flex: 1 },
                    busy && { opacity: 0.5 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={handleRecreateFromDraft}
                >
                  <Ionicons name="refresh-outline" size={16} color={colors.text} />
                  <Text style={styles.secondaryActionText}>Пересоздать</Text>
                </Pressable>
                <Pressable
                  testID="mobile-breakout-open-all-btn"
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.primaryActionBtn,
                    { flex: 1.5 },
                    busy && { opacity: 0.55 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => void handleOpenAllRooms()}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="play" size={16} color="#fff" />
                      <Text style={styles.primaryActionText}>Открыть все залы</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </>
          )}

          {/* MANAGER: OPEN / CLOSING VIEW */}
          {isOpenView && session && (
            <>
              {(recordingActive || agentActive) && (
                <View style={styles.boundaryBanner}>
                  <Ionicons name="information-circle-outline" size={17} color={colors.warningText} />
                  <Text style={styles.boundaryText}>
                    Запись встречи и ИИ-агент «Плюшкин» работают только в общем зале и не
                    подключаются к сессионным залам.
                  </Text>
                </View>
              )}

              {openHelpRequests.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text style={styles.sectionHeading}>
                    Запросы о помощи ({openHelpRequests.length})
                  </Text>
                  {openHelpRequests.map((req) => (
                    <View key={req.id} style={styles.helpCard}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.helpTitle}>{req.roomName}</Text>
                        <Text style={styles.helpSub}>
                          {req.requesterName} позвал(а) ведущего
                        </Text>
                      </View>
                      <Pressable
                        disabled={switchingRoom || busy}
                        style={({ pressed }) => [
                          styles.helpJoinBtn,
                          pressed && { opacity: 0.75 },
                        ]}
                        onPress={() => void handleJoinFromModal(req.roomId, req.roomName)}
                      >
                        <Text style={styles.helpJoinBtnText}>Войти в зал</Text>
                      </Pressable>
                      <Pressable
                        disabled={busy}
                        style={({ pressed }) => [
                          styles.helpDismissBtn,
                          pressed && { opacity: 0.75 },
                        ]}
                        onPress={() => void handleResolveHelp(req.id)}
                      >
                        <Text style={styles.helpDismissBtnText}>Скрыть</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}

              {/* Общий зал */}
              <View style={styles.card}>
                <View style={styles.cardHeaderRow}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                    <Ionicons name="home-outline" size={16} color={colors.textMuted} />
                    <Text style={styles.cardTitle}>Общий зал</Text>
                    <View style={styles.countPill}>
                      <Text style={styles.countPillText}>{mainRoomParticipants.length}</Text>
                    </View>
                  </View>
                  {activeBreakoutRoomId === null ? (
                    <View style={styles.hereBadge}>
                      <Text style={styles.hereBadgeText}>Вы здесь</Text>
                    </View>
                  ) : (
                    <Pressable
                      disabled={switchingRoom || busy}
                      style={({ pressed }) => [
                        styles.enterRoomBtn,
                        pressed && { opacity: 0.75 },
                      ]}
                      onPress={() => void handleJoinFromModal(null, "Общий зал")}
                    >
                      <Text style={styles.enterRoomBtnText}>Войти</Text>
                    </Pressable>
                  )}
                </View>
                {mainRoomParticipants.length === 0 ? (
                  <Text style={styles.emptyRoomText}>В общем зале сейчас никого нет</Text>
                ) : (
                  <View style={{ gap: 6 }}>
                    {mainRoomParticipants.map((p) => (
                      <View key={p.identity} style={styles.participantRow}>
                        <MobileUserAvatar
                          serverUrl={serverUrl}
                          displayName={p.displayName}
                          avatarUrl={p.avatarUrl}
                          size={28}
                          fontSize={10}
                        />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.participantName} numberOfLines={1}>
                            {p.displayName}
                            {p.identity === effectiveMyIdentity ? " (Вы)" : ""}
                          </Text>
                          {p.assignedRoomId && (
                            <Text style={styles.participantMeta}>
                              Назначен:{" "}
                              {session.rooms.find((r) => r.id === p.assignedRoomId)?.name ?? "Зал"}
                            </Text>
                          )}
                        </View>
                        <Pressable
                          hitSlop={6}
                          disabled={busy}
                          style={({ pressed }) => [
                            styles.assignChipBtn,
                            pressed && { opacity: 0.72 },
                          ]}
                          onPress={() => setPickerTarget({ participant: p, mode: "open" })}
                        >
                          <Text style={styles.assignChipBtnText}>Переместить</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
              </View>

              {/* Breakout rooms */}
              {session.rooms.map((room) => {
                const connectedInRoom = session.participants.filter(
                  (p) => p.currentRoomId === room.id,
                );
                const pendingAssigned = session.participants.filter(
                  (p) => p.assignedRoomId === room.id && p.currentRoomId !== room.id,
                );
                const isHere = activeBreakoutRoomId === room.id;
                const isRenaming = renamingRoomId === room.id;
                return (
                  <View key={room.id} style={[styles.card, isHere && styles.cardActiveRoom]}>
                    {isRenaming ? (
                      <View style={styles.renameRow}>
                        <TextInput
                          value={renameText}
                          onChangeText={setRenameText}
                          style={styles.renameInput}
                          placeholder="Название зала"
                          placeholderTextColor={colors.textDim}
                          autoFocus
                        />
                        <Pressable
                          disabled={busy}
                          style={styles.smallPrimaryBtn}
                          onPress={() => void handleSaveRename(room.id)}
                        >
                          <Ionicons name="checkmark" size={16} color="#fff" />
                        </Pressable>
                        <Pressable
                          style={styles.smallGhostBtn}
                          onPress={() => {
                            setRenamingRoomId(null);
                            setRenameText("");
                          }}
                        >
                          <Ionicons name="close" size={16} color={colors.textMuted} />
                        </Pressable>
                      </View>
                    ) : (
                      <View style={styles.cardHeaderRow}>
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          <Text style={styles.cardTitle} numberOfLines={1}>
                            {room.name}
                          </Text>
                          <View style={styles.countPill}>
                            <Text style={styles.countPillText}>{connectedInRoom.length}</Text>
                          </View>
                          {room.openHelpRequestCount > 0 && (
                            <View style={styles.helpCountPill}>
                              <Ionicons name="hand-left" size={11} color={colors.warningText} />
                              <Text style={styles.helpCountText}>
                                {room.openHelpRequestCount}
                              </Text>
                            </View>
                          )}
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Pressable
                            hitSlop={6}
                            disabled={busy}
                            style={styles.iconGhostBtn}
                            onPress={() => {
                              setRenamingRoomId(room.id);
                              setRenameText(room.name);
                            }}
                          >
                            <Ionicons name="pencil-outline" size={14} color={colors.textMuted} />
                          </Pressable>
                          {session.rooms.length > 1 && (
                            <Pressable
                              hitSlop={6}
                              disabled={busy}
                              style={styles.iconGhostBtn}
                              onPress={() => handleDeleteRoom(room)}
                            >
                              <Ionicons name="trash-outline" size={14} color={colors.dangerText} />
                            </Pressable>
                          )}
                          {isHere ? (
                            <View style={styles.hereBadge}>
                              <Text style={styles.hereBadgeText}>Вы здесь</Text>
                            </View>
                          ) : (
                            <Pressable
                              disabled={switchingRoom || busy}
                              style={({ pressed }) => [
                                styles.enterRoomBtn,
                                pressed && { opacity: 0.75 },
                              ]}
                              onPress={() => void handleJoinFromModal(room.id, room.name)}
                            >
                              <Text style={styles.enterRoomBtnText}>Войти</Text>
                            </Pressable>
                          )}
                        </View>
                      </View>
                    )}

                    {connectedInRoom.length === 0 && pendingAssigned.length === 0 ? (
                      <Text style={styles.emptyRoomText}>Пока никого нет в зале</Text>
                    ) : (
                      <View style={{ gap: 6 }}>
                        {connectedInRoom.map((p) => (
                          <View key={p.identity} style={styles.participantRow}>
                            <MobileUserAvatar
                              serverUrl={serverUrl}
                              displayName={p.displayName}
                              avatarUrl={p.avatarUrl}
                              size={28}
                              fontSize={10}
                            />
                            <Text style={[styles.participantName, { flex: 1 }]} numberOfLines={1}>
                              {p.displayName}
                              {p.identity === effectiveMyIdentity ? " (Вы)" : ""}
                            </Text>
                            <Pressable
                              hitSlop={6}
                              disabled={busy}
                              style={({ pressed }) => [
                                styles.assignChipBtn,
                                pressed && { opacity: 0.72 },
                              ]}
                              onPress={() => setPickerTarget({ participant: p, mode: "open" })}
                            >
                              <Text style={styles.assignChipBtnText}>Переместить</Text>
                            </Pressable>
                          </View>
                        ))}
                        {pendingAssigned.map((p) => (
                          <View key={p.identity} style={[styles.participantRow, { opacity: 0.72 }]}>
                            <MobileUserAvatar
                              serverUrl={serverUrl}
                              displayName={p.displayName}
                              avatarUrl={p.avatarUrl}
                              size={28}
                              fontSize={10}
                            />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={styles.participantName} numberOfLines={1}>
                                {p.displayName}
                              </Text>
                              <Text style={styles.participantMeta}>В общем зале (приглашён)</Text>
                            </View>
                            <Pressable
                              hitSlop={6}
                              disabled={busy}
                              style={({ pressed }) => [
                                styles.assignChipBtn,
                                pressed && { opacity: 0.72 },
                              ]}
                              onPress={() => setPickerTarget({ participant: p, mode: "open" })}
                            >
                              <Text style={styles.assignChipBtnText}>Переместить</Text>
                            </Pressable>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })}

              {/* Broadcast */}
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Объявление во все залы</Text>
                {session.lastBroadcast && (
                  <Text style={styles.lastBroadcastPreview} numberOfLines={2}>
                    Последнее ({session.lastBroadcast.senderName}): {session.lastBroadcast.message}
                  </Text>
                )}
                <View style={styles.broadcastRow}>
                  <TextInput
                    testID="mobile-breakout-broadcast-input"
                    value={broadcastText}
                    onChangeText={setBroadcastText}
                    style={styles.broadcastInput}
                    placeholder="Сообщение для всех залов..."
                    placeholderTextColor={colors.textDim}
                    maxLength={500}
                  />
                  <Pressable
                    testID="mobile-breakout-broadcast-send"
                    disabled={sendingBroadcast || !broadcastText.trim()}
                    style={({ pressed }) => [
                      styles.broadcastSendBtn,
                      (sendingBroadcast || !broadcastText.trim()) && { opacity: 0.45 },
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => void handleSendBroadcast()}
                  >
                    {sendingBroadcast ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Ionicons name="send" size={16} color="#fff" />
                    )}
                  </Pressable>
                </View>
              </View>

              {/* Footer controls */}
              <View style={styles.actionRow}>
                {session.status === "open" && (
                  <Pressable
                    disabled={busy || session.rooms.length >= 20}
                    style={({ pressed }) => [
                      styles.secondaryActionBtn,
                      { flex: 1 },
                      (busy || session.rooms.length >= 20) && { opacity: 0.5 },
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => void handleAddRoom()}
                  >
                    <Ionicons name="add" size={16} color={colors.text} />
                    <Text style={styles.secondaryActionText}>+ Зал</Text>
                  </Pressable>
                )}
                <Pressable
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.secondaryActionBtn,
                    { flex: 1 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => setLiveOptionsExpanded((prev) => !prev)}
                >
                  <Ionicons name="options-outline" size={16} color={colors.text} />
                  <Text style={styles.secondaryActionText}>Параметры</Text>
                </Pressable>
              </View>

              {liveOptionsExpanded &&
                renderOptionsEditor({
                  allowSelfSelectVal: session.allowSelfSelect,
                  allowReturnVal: session.allowReturnToMain,
                  autoMoveVal: session.autoMoveParticipants,
                  durationVal: session.durationMinutes,
                  countdownVal: session.countdownSeconds,
                  isSetup: false,
                })}

              {session.status === "open" ? (
                <Pressable
                  testID="mobile-breakout-close-all-btn"
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.dangerActionBtn,
                    busy && { opacity: 0.55 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => void handleCloseRooms(false)}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="stop-circle-outline" size={17} color="#fff" />
                      <Text style={styles.primaryActionText}>
                        Закрыть все залы
                        {session.countdownSeconds > 0 ? ` (${session.countdownSeconds} с)` : ""}
                      </Text>
                    </>
                  )}
                </Pressable>
              ) : (
                <Pressable
                  testID="mobile-breakout-close-now-btn"
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.dangerActionBtn,
                    busy && { opacity: 0.55 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => void handleCloseRooms(true)}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="flash-outline" size={17} color="#fff" />
                      <Text style={styles.primaryActionText}>
                        Закрыть немедленно{countdownText ? ` (${countdownText})` : ""}
                      </Text>
                    </>
                  )}
                </Pressable>
              )}
            </>
          )}

          {/* PARTICIPANT VIEW */}
          {!effectiveCanManage && (
            <>
              {!session || session.status === "draft" || session.status === "closed" ? (
                <View style={styles.emptyStateCard}>
                  <Ionicons name="grid-outline" size={30} color={colors.textMuted} />
                  <Text style={styles.emptyStateTitle}>Сессионные залы ещё не открыты</Text>
                  <Text style={styles.emptyStateDesc}>
                    Когда организатор или модератор откроет залы, здесь появится ваш назначенный зал
                    или список залов для выбора.
                  </Text>
                </View>
              ) : (
                <>
                  {/* Current location + countdown */}
                  <View style={styles.card}>
                    <Text style={styles.fieldLabel}>Текущее расположение</Text>
                    <Text style={styles.currentRoomTitle}>
                      {currentRoomObj ? currentRoomObj.name : "Общий зал"}
                    </Text>
                    {session.status === "closing" && countdownText ? (
                      <Text style={styles.closingCountdownLabel}>
                        Залы закроются через {countdownText}
                      </Text>
                    ) : countdownText ? (
                      <Text style={styles.openCountdownLabel}>Осталось времени: {countdownText}</Text>
                    ) : null}
                  </View>

                  {session.lastBroadcast && (
                    <View style={styles.broadcastCard}>
                      <Ionicons name="megaphone-outline" size={16} color={colors.infoText} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.broadcastSender}>
                          Объявление ({session.lastBroadcast.senderName})
                        </Text>
                        <Text style={styles.broadcastBody}>{session.lastBroadcast.message}</Text>
                      </View>
                    </View>
                  )}

                  {/* CTA to assigned room if currently in main room */}
                  {assignedRoomObj &&
                    activeBreakoutRoomId !== assignedRoomObj.id &&
                    canParticipantEnterRoom({
                      canManage: false,
                      session,
                      myAssignedRoomId,
                      targetRoomId: assignedRoomObj.id,
                    }) && (
                      <Pressable
                        testID="mobile-breakout-join-assigned-btn"
                        disabled={switchingRoom || busy}
                        style={({ pressed }) => [
                          styles.primaryActionBtn,
                          (switchingRoom || busy) && { opacity: 0.55 },
                          pressed && { opacity: 0.75 },
                        ]}
                        onPress={() =>
                          void handleJoinFromModal(assignedRoomObj.id, assignedRoomObj.name)
                        }
                      >
                        <Ionicons name="enter-outline" size={18} color="#fff" />
                        <Text style={styles.primaryActionText}>
                          Перейти в назначенный зал ({assignedRoomObj.name})
                        </Text>
                      </Pressable>
                    )}

                  {/* Self-select rooms */}
                  {session.allowSelfSelect && (
                    <View style={{ gap: 8 }}>
                      <Text style={styles.sectionHeading}>Выбор зала</Text>
                      {session.rooms.map((room) => {
                        const isHere = activeBreakoutRoomId === room.id;
                        const count = session.participants.filter(
                          (p) => p.currentRoomId === room.id,
                        ).length;
                        return (
                          <View
                            key={room.id}
                            style={[styles.card, isHere && styles.cardActiveRoom]}
                          >
                            <View style={styles.cardHeaderRow}>
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={styles.cardTitle} numberOfLines={1}>
                                  {room.name}
                                </Text>
                                <Text style={styles.cardHint}>Участников: {count}</Text>
                              </View>
                              {isHere ? (
                                <View style={styles.hereBadge}>
                                  <Text style={styles.hereBadgeText}>Вы здесь</Text>
                                </View>
                              ) : (
                                <Pressable
                                  disabled={switchingRoom || busy}
                                  style={({ pressed }) => [
                                    styles.enterRoomBtn,
                                    pressed && { opacity: 0.75 },
                                  ]}
                                  onPress={() => void handleJoinFromModal(room.id, room.name)}
                                >
                                  <Text style={styles.enterRoomBtnText}>Войти</Text>
                                </Pressable>
                              )}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  )}

                  {/* Help & Return controls when inside a breakout room */}
                  {activeBreakoutRoomId !== null && (
                    <View style={{ gap: 10 }}>
                      <Pressable
                        testID="mobile-breakout-ask-help-btn"
                        disabled={helpSending || myOpenHelpExists || helpSentNotice}
                        style={({ pressed }) => [
                          styles.secondaryActionBtn,
                          (myOpenHelpExists || helpSentNotice) && {
                            borderColor: colors.warning,
                            backgroundColor: colors.warningSurface,
                          },
                          pressed && { opacity: 0.75 },
                        ]}
                        onPress={() => void handleRequestHelp()}
                      >
                        {helpSending ? (
                          <ActivityIndicator size="small" color={colors.text} />
                        ) : (
                          <>
                            <Ionicons
                              name="hand-left-outline"
                              size={17}
                              color={
                                myOpenHelpExists || helpSentNotice ? colors.warningText : colors.text
                              }
                            />
                            <Text
                              style={[
                                styles.secondaryActionText,
                                (myOpenHelpExists || helpSentNotice) && {
                                  color: colors.warningText,
                                },
                              ]}
                            >
                              {myOpenHelpExists || helpSentNotice
                                ? "Ведущий оповещён"
                                : "Позвать ведущего"}
                            </Text>
                          </>
                        )}
                      </Pressable>

                      {canParticipantEnterRoom({
                        canManage: false,
                        session,
                        myAssignedRoomId,
                        targetRoomId: null,
                      }) ? (
                        <Pressable
                          testID="mobile-breakout-return-main-btn"
                          disabled={switchingRoom || busy}
                          style={({ pressed }) => [
                            styles.secondaryActionBtn,
                            pressed && { opacity: 0.75 },
                          ]}
                          onPress={() => void handleJoinFromModal(null, "Общий зал")}
                        >
                          <Ionicons name="return-up-back-outline" size={17} color={colors.text} />
                          <Text style={styles.secondaryActionText}>Вернуться в общий зал</Text>
                        </Pressable>
                      ) : (
                        <Text style={styles.returnLockedHint}>
                          Возврат в общий зал временно отключён организатором.
                        </Text>
                      )}
                    </View>
                  )}
                </>
              )}
            </>
          )}
        </ScrollView>

        {/* In-tree room picker sheet (avoids nested RN <Modal> on iOS) */}
        {pickerTarget && session && (
          <Pressable style={styles.pickerOverlay} onPress={() => setPickerTarget(null)}>
            <Pressable
              style={[
                styles.pickerSheet,
                { paddingBottom: Math.max(insets.bottom, 16) + 8 },
              ]}
              onPress={() => {}}
            >
              <View style={styles.pickerHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickerTitle}>Переместить участника</Text>
                  <Text style={styles.pickerSub} numberOfLines={1}>
                    {pickerTarget.participant.displayName}
                  </Text>
                </View>
                <Pressable hitSlop={8} onPress={() => setPickerTarget(null)}>
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </Pressable>
              </View>

              <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 8 }}>
                <Pressable
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.pickerOption,
                    (pickerTarget.mode === "draft"
                      ? pickerTarget.participant.assignedRoomId === null
                      : pickerTarget.participant.currentRoomId === null) &&
                      styles.pickerOptionActive,
                    pressed && { opacity: 0.72 },
                  ]}
                  onPress={() => void handleAssignParticipant(pickerTarget.participant.identity, null)}
                >
                  <Ionicons name="home-outline" size={16} color={colors.textMuted} />
                  <Text style={styles.pickerOptionText}>
                    {pickerTarget.mode === "draft" ? "Без зала (Общий зал)" : "Общий зал"}
                  </Text>
                </Pressable>

                {session.rooms.map((room) => {
                  const isCurrent =
                    pickerTarget.mode === "draft"
                      ? pickerTarget.participant.assignedRoomId === room.id
                      : pickerTarget.participant.currentRoomId === room.id;
                  return (
                    <Pressable
                      key={room.id}
                      disabled={busy}
                      style={({ pressed }) => [
                        styles.pickerOption,
                        isCurrent && styles.pickerOptionActive,
                        pressed && { opacity: 0.72 },
                      ]}
                      onPress={() =>
                        void handleAssignParticipant(pickerTarget.participant.identity, room.id)
                      }
                    >
                      <Ionicons name="grid-outline" size={16} color={colors.primary} />
                      <Text style={[styles.pickerOptionText, { flex: 1 }]} numberOfLines={1}>
                        {room.name}
                      </Text>
                      {isCurrent && (
                        <Text style={{ color: colors.primary, fontSize: 11, fontWeight: "700" }}>
                          Текущий
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </Pressable>
          </Pressable>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingBottom: 12,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
      gap: 10,
    },
    headerLeft: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
    headerIconCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.primarySurface,
      alignItems: "center",
      justifyContent: "center",
    },
    headerTitleRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
    title: { color: colors.text, fontSize: 16, fontWeight: "700" },
    subtitle: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
    statusBadge: {
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    statusBadgeText: { fontSize: 10.5, fontWeight: "700" },
    closeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.dangerSurface,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderBottomWidth: 1,
      borderBottomColor: colors.dangerBorder,
    },
    errorText: { color: colors.dangerText, fontSize: 12.5, flex: 1 },
    body: { flex: 1 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 13,
      gap: 10,
    },
    cardActiveRoom: {
      borderColor: colors.infoBorder,
      backgroundColor: colors.surfaceElevated,
    },
    cardHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    cardTitle: { color: colors.text, fontSize: 14.5, fontWeight: "700" },
    cardHint: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    stepperRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    stepperControls: { flexDirection: "row", alignItems: "center", gap: 10 },
    stepperBtn: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      alignItems: "center",
      justifyContent: "center",
    },
    stepperValue: {
      color: colors.text,
      fontSize: 16,
      fontWeight: "700",
      minWidth: 26,
      textAlign: "center",
    },
    modeOption: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      padding: 11,
      borderRadius: 12,
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    modeOptionActive: {
      borderColor: colors.primary,
      backgroundColor: colors.primarySurface,
    },
    radioOuter: {
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 2,
      borderColor: colors.textMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    radioInner: {
      width: 9,
      height: 9,
      borderRadius: 4.5,
      backgroundColor: colors.primary,
    },
    modeTitle: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
    modeDesc: { color: colors.textMuted, fontSize: 11.5, marginTop: 1 },
    collapseHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    collapseTitle: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
    optionsCard: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 13,
      gap: 12,
    },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    switchLabel: { color: colors.text, fontSize: 13, fontWeight: "600" },
    switchHint: { color: colors.textMuted, fontSize: 11, marginTop: 1 },
    fieldLabel: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
    chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
    chipBtn: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    chipBtnActive: {
      backgroundColor: colors.primarySurface,
      borderColor: colors.primary,
    },
    chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
    chipTextActive: { color: colors.primary },
    actionStack: { gap: 10 },
    actionRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    primaryActionBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
    },
    primaryActionText: { color: "#fff", fontSize: 13.5, fontWeight: "700" },
    secondaryActionBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      backgroundColor: colors.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      paddingVertical: 11,
      paddingHorizontal: 12,
    },
    secondaryActionText: { color: colors.text, fontSize: 13, fontWeight: "600" },
    dangerActionBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      backgroundColor: colors.danger,
      borderRadius: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
    },
    countPill: {
      backgroundColor: colors.chipBg,
      borderRadius: 999,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    countPillText: { color: colors.textMuted, fontSize: 11, fontWeight: "700" },
    helpCountPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      backgroundColor: colors.warningSurface,
      borderRadius: 999,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    helpCountText: { color: colors.warningText, fontSize: 11, fontWeight: "700" },
    iconGhostBtn: {
      width: 28,
      height: 28,
      borderRadius: 8,
      backgroundColor: colors.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    renameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    renameInput: {
      flex: 1,
      backgroundColor: colors.bg,
      color: colors.text,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: colors.primary,
      paddingHorizontal: 10,
      paddingVertical: 6,
      fontSize: 13,
    },
    smallPrimaryBtn: {
      width: 32,
      height: 32,
      borderRadius: 9,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    smallGhostBtn: {
      width: 32,
      height: 32,
      borderRadius: 9,
      backgroundColor: colors.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    smallPillBtn: {
      backgroundColor: colors.primarySurface,
      borderRadius: 8,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    smallPillBtnText: { color: colors.primary, fontSize: 11.5, fontWeight: "700" },
    participantRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 9,
      paddingVertical: 3,
    },
    participantName: { color: colors.text, fontSize: 13, fontWeight: "600" },
    participantMeta: { color: colors.textMuted, fontSize: 11, marginTop: 1 },
    assignChipBtn: {
      backgroundColor: colors.surfaceAlt,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    assignChipBtnText: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
    emptyRoomText: { color: colors.textDim, fontSize: 12 },
    boundaryBanner: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      backgroundColor: colors.warningSurface,
      borderRadius: 12,
      padding: 11,
    },
    boundaryText: { color: colors.warningText, fontSize: 12, flex: 1, lineHeight: 17 },
    sectionHeading: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
    helpCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.warningSurface,
      borderRadius: 12,
      padding: 11,
    },
    helpTitle: { color: colors.warningText, fontSize: 13.5, fontWeight: "700" },
    helpSub: { color: colors.text, fontSize: 11.5, marginTop: 1 },
    helpJoinBtn: {
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    helpJoinBtnText: { color: "#fff", fontSize: 11.5, fontWeight: "700" },
    helpDismissBtn: {
      backgroundColor: colors.surfaceAlt,
      borderRadius: 8,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    helpDismissBtnText: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
    hereBadge: {
      backgroundColor: colors.successSurface,
      borderRadius: 8,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    hereBadgeText: { color: colors.successText, fontSize: 11.5, fontWeight: "700" },
    enterRoomBtn: {
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    enterRoomBtnText: { color: "#fff", fontSize: 12, fontWeight: "700" },
    lastBroadcastPreview: { color: colors.textMuted, fontSize: 11.5 },
    broadcastRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    broadcastInput: {
      flex: 1,
      backgroundColor: colors.bg,
      color: colors.text,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      paddingHorizontal: 11,
      paddingVertical: 8,
      fontSize: 13,
    },
    broadcastSendBtn: {
      width: 38,
      height: 38,
      borderRadius: 10,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    emptyStateCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 24,
      alignItems: "center",
      gap: 8,
      marginTop: 16,
    },
    emptyStateTitle: { color: colors.text, fontSize: 15, fontWeight: "700", textAlign: "center" },
    emptyStateDesc: {
      color: colors.textMuted,
      fontSize: 12.5,
      textAlign: "center",
      lineHeight: 18,
    },
    currentRoomTitle: { color: colors.text, fontSize: 17, fontWeight: "700" },
    closingCountdownLabel: { color: colors.warningText, fontSize: 13, fontWeight: "700" },
    openCountdownLabel: { color: colors.infoText, fontSize: 12.5, fontWeight: "600" },
    broadcastCard: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 9,
      backgroundColor: colors.infoSurface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.infoBorder,
      padding: 12,
    },
    broadcastSender: { color: colors.infoText, fontSize: 11.5, fontWeight: "700" },
    broadcastBody: { color: colors.text, fontSize: 13, marginTop: 2 },
    returnLockedHint: {
      color: colors.textMuted,
      fontSize: 12,
      textAlign: "center",
      paddingVertical: 4,
    },
    pickerOverlay: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: colors.backdrop,
      justifyContent: "flex-end",
    },
    pickerSheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 16,
      gap: 12,
    },
    pickerHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    pickerTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
    pickerSub: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    pickerOption: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      padding: 12,
      borderRadius: 12,
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    pickerOptionActive: {
      borderColor: colors.primary,
      backgroundColor: colors.primarySurface,
    },
    pickerOptionText: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  });
