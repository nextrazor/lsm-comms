import Ionicons from "@expo/vector-icons/Ionicons";
import {
  canParticipantEnterRoom,
  computeEstimatedPerRoom,
  formatBreakoutCountdown,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileApi } from "../api";
import { useAppTheme } from "../theme";
import type {
  BreakoutAssignmentMode,
  BreakoutHelpRequestDTO,
  BreakoutParticipantDTO,
  BreakoutRoomDTO,
  BreakoutSessionStateDTO,
  UpdateBreakoutOptionsInput,
} from "../types";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  ChipGroup,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  SwitchRow,
} from "../ui";
import { BreakoutCountdownText } from "./MeetingSubModals";
import { MobileUserAvatar } from "./MobileUserAvatar";

function BreakoutCloseNowBtn({
  targetIso,
  loading,
  onPress,
}: {
  targetIso?: string | null;
  loading: boolean;
  onPress: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!targetIso) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [targetIso]);
  const cd = formatBreakoutCountdown(targetIso, nowMs, { allowHours: true });
  return (
    <Btn
      testID="mobile-breakout-close-now-btn"
      label={`Закрыть немедленно${cd ? ` (${cd})` : ""}`}
      icon="flash-outline"
      variant="danger"
      loading={loading}
      onPress={onPress}
    />
  );
}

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

const DURATIONS = [
  { id: "none", label: "Нет", value: null },
  { id: "5", label: "5 мин", value: 5 },
  { id: "10", label: "10 мин", value: 10 },
  { id: "15", label: "15 мин", value: 15 },
  { id: "30", label: "30 мин", value: 30 },
] as const;
const COUNTDOWNS = [0, 10, 30, 60] as const;
const MODES: Array<{ id: BreakoutAssignmentMode; title: string; desc: string }> = [
  { id: "automatic", title: "Автоматически", desc: "Распределить участников поровну по залам" },
  { id: "manual", title: "Вручную", desc: "Назначить каждого участника перед открытием" },
  { id: "self_select", title: "Выбор участников", desc: "Участники сами выбирают нужный зал" },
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
  const s = useStyles();
  const session = breakoutState?.session ?? null;
  const effectiveCanManage = canManage || Boolean(breakoutState?.canManage);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forceSetup, setForceSetup] = useState(false);
  const [roomCount, setRoomCount] = useState(2);
  const [assignmentMode, setAssignmentMode] = useState<BreakoutAssignmentMode>("automatic");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [allowSelfSelect, setAllowSelfSelect] = useState(false);
  const [allowReturnToMain, setAllowReturnToMain] = useState(true);
  const [autoMoveParticipants, setAutoMoveParticipants] = useState(true);
  const [durationMinutes, setDurationMinutes] = useState<number | null>(null);
  const [countdownSeconds, setCountdownSeconds] = useState(30);
  const [includeManagers, setIncludeManagers] = useState(false);
  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [liveOptionsOpen, setLiveOptionsOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<{
    participant: BreakoutParticipantDTO;
    mode: "draft" | "open";
  } | null>(null);
  const [broadcastText, setBroadcastText] = useState("");
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [helpSending, setHelpSending] = useState(false);
  const [helpSentNotice, setHelpSentNotice] = useState(false);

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
    if (
      !session ||
      session.status === "closed" ||
      session.status === "open" ||
      session.status === "closing"
    )
      setForceSetup(false);
  }, [session]);

  const effectiveMyIdentity = breakoutState?.myIdentity || myIdentity;
  const myAssignedRoomId =
    breakoutState?.myAssignedRoomId !== undefined
      ? breakoutState.myAssignedRoomId
      : (session?.participants.find((p) => p.identity === effectiveMyIdentity)?.assignedRoomId ??
        null);
  const setupEligible = session?.participants?.length
    ? includeManagers
      ? session.participants.length
      : session.participants.filter((p) => !p.isManager).length
    : includeManagers
      ? liveParticipantCount
      : liveNonManagerCount;
  const estimatedPerRoom = useMemo(
    () => computeEstimatedPerRoom(setupEligible, roomCount, "mobile"),
    [setupEligible, roomCount],
  );

  const runAction = useCallback(
    async (fn: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        await fn();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось выполнить действие");
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  const handleSaveRename = (roomId: string) => {
    const trimmed = renameText.trim();
    if (!trimmed) return setError("Введите название зала");
    void runAction(async () => {
      onStateChange(
        await mobileApi.renameBreakoutRoom(serverUrl, token, meetingId, roomId, trimmed),
      );
      setRenamingRoomId(null);
      setRenameText("");
    });
  };

  const handleDeleteRoom = (room: BreakoutRoomDTO) => {
    if (!session || session.rooms.length <= 1) return;
    const del = () =>
      void runAction(async () =>
        onStateChange(await mobileApi.deleteBreakoutRoom(serverUrl, token, meetingId, room.id)),
      );
    if (
      (session.status === "open" || session.status === "closing") &&
      room.connectedIdentities.length > 0
    ) {
      Alert.alert("Удалить зал?", `Участники из «${room.name}» будут возвращены в общий зал.`, [
        { text: "Отмена", style: "cancel" },
        { text: "Удалить", style: "destructive", onPress: del },
      ]);
    } else del();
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
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить объявление");
    } finally {
      setSendingBroadcast(false);
    }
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
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить запрос помощи");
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
  const isDraftView =
    effectiveCanManage && Boolean(session && session.status === "draft" && !forceSetup);
  const isOpenView =
    effectiveCanManage &&
    Boolean(session && (session.status === "open" || session.status === "closing") && !forceSetup);

  const openHelp = useMemo(
    () => (session?.helpRequests ?? []).filter((h) => h.status === "open"),
    [session?.helpRequests],
  );
  const unassigned = useMemo(
    () => (session?.participants ?? []).filter((p) => p.assignedRoomId === null),
    [session?.participants],
  );
  const mainRoomMembers = useMemo(
    () => (session?.participants ?? []).filter((p) => p.currentRoomId === null),
    [session?.participants],
  );
  const assignedRoomObj = myAssignedRoomId
    ? (session?.rooms.find((r) => r.id === myAssignedRoomId) ?? null)
    : null;
  const currentRoomObj = activeBreakoutRoomId
    ? (session?.rooms.find((r) => r.id === activeBreakoutRoomId) ?? null)
    : null;
  const myOpenHelp = Boolean(
    activeBreakoutRoomId && openHelp.some((h) => h.roomId === activeBreakoutRoomId),
  );

  const pickerItems = useMemo<ActionSheetItem[]>(() => {
    if (!pickerTarget || !session) return [];
    const { participant, mode } = pickerTarget;
    const isMainCur =
      mode === "draft" ? participant.assignedRoomId === null : participant.currentRoomId === null;
    const assign = (targetRoomId: string | null) =>
      void runAction(async () =>
        onStateChange(
          await mobileApi.assignBreakoutParticipants(serverUrl, token, meetingId, [
            { identity: participant.identity, roomId: targetRoomId },
          ]),
        ),
      );
    return [
      {
        key: "main",
        label: mode === "draft" ? "Без зала (Общий зал)" : "Общий зал",
        icon: "home-outline",
        tone: isMainCur ? "primary" : "default",
        onPress: () => assign(null),
      },
      ...session.rooms.map((r) => {
        const cur =
          mode === "draft"
            ? participant.assignedRoomId === r.id
            : participant.currentRoomId === r.id;
        return {
          key: r.id,
          label: r.name,
          subtitle: cur ? "Текущий" : undefined,
          icon: "grid-outline" as const,
          tone: (cur ? "primary" : "default") as "primary" | "default",
          onPress: () => assign(r.id),
        };
      }),
    ];
  }, [pickerTarget, session, serverUrl, token, meetingId, onStateChange, runAction]);

  const renderOptions = (isSetup: boolean) => {
    const aSelf = isSetup ? allowSelfSelect : session!.allowSelfSelect;
    const aRet = isSetup ? allowReturnToMain : session!.allowReturnToMain;
    const aMove = isSetup ? autoMoveParticipants : session!.autoMoveParticipants;
    const dur = isSetup ? durationMinutes : session!.durationMinutes;
    const cd = isSetup ? countdownSeconds : session!.countdownSeconds;
    const upd = (p: UpdateBreakoutOptionsInput) =>
      void runAction(async () =>
        onStateChange(await mobileApi.updateBreakoutOptions(serverUrl, token, meetingId, p)),
      );
    return (
      <View style={s.card}>
        <SwitchRow
          label="Разрешить выбор зала участниками"
          subtitle="Участники смогут сами входить и менять зал"
          value={aSelf}
          disabled={busy}
          onValueChange={(v) => (isSetup ? setAllowSelfSelect(v) : upd({ allowSelfSelect: v }))}
        />
        <SwitchRow
          label="Разрешить возврат в общий зал"
          subtitle="Участники смогут вернуться до закрытия залов"
          value={aRet}
          disabled={busy}
          onValueChange={(v) => (isSetup ? setAllowReturnToMain(v) : upd({ allowReturnToMain: v }))}
        />
        <SwitchRow
          label="Автоматически перемещать в залы"
          subtitle="Переключать сразу при открытии или показывать приглашение"
          value={aMove}
          disabled={busy}
          onValueChange={(v) =>
            isSetup ? setAutoMoveParticipants(v) : upd({ autoMoveParticipants: v })
          }
        />
        {isSetup ? (
          <SwitchRow
            label="Включать организаторов и модераторов"
            subtitle="Иначе ведущие остаются в общем зале"
            value={includeManagers}
            disabled={busy}
            onValueChange={setIncludeManagers}
          />
        ) : null}
        <Text style={s.label}>Длительность сессии</Text>
        <ChipGroup
          options={DURATIONS.map((d) => ({ id: d.id, label: d.label, disabled: busy }))}
          value={dur === null ? "none" : String(dur)}
          onChange={(id) => {
            const v = DURATIONS.find((d) => d.id === id)?.value ?? null;
            isSetup ? setDurationMinutes(v) : upd({ durationMinutes: v });
          }}
        />
        <Text style={s.label}>Обратный отсчёт при закрытии</Text>
        <ChipGroup
          options={COUNTDOWNS.map((c) => ({ id: String(c), label: `${c} с`, disabled: busy }))}
          value={String(cd)}
          onChange={(id) => {
            const c = Number(id);
            isSetup ? setCountdownSeconds(c) : upd({ countdownSeconds: c });
          }}
        />
      </View>
    );
  };

  const renderParticipant = (p: BreakoutParticipantDTO, mode: "draft" | "open", sub?: string) => (
    <View key={p.identity} style={[s.pRow, sub && { opacity: 0.72 }]}>
      <MobileUserAvatar
        serverUrl={serverUrl}
        displayName={p.displayName}
        avatarUrl={p.avatarUrl}
        size={28}
        fontSize={10}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.pName} numberOfLines={1}>
          {p.displayName}
          {p.identity === effectiveMyIdentity ? " (Вы)" : ""}
        </Text>
        {sub || p.isManager ? <Text style={s.pMeta}>{sub ?? "Организатор/модератор"}</Text> : null}
      </View>
      <Btn
        label={mode === "draft" ? "Назначить" : "Переместить"}
        size="sm"
        variant="secondary"
        disabled={busy}
        onPress={() => setPickerTarget({ participant: p, mode })}
      />
    </View>
  );

  const renderRoomCard = (room: BreakoutRoomDTO, mode: "draft" | "open") => {
    const members = session!.participants.filter((p) =>
      mode === "draft" ? p.assignedRoomId === room.id : p.currentRoomId === room.id,
    );
    const pending =
      mode === "open"
        ? session!.participants.filter(
            (p) => p.assignedRoomId === room.id && p.currentRoomId !== room.id,
          )
        : [];
    const isHere = mode === "open" && activeBreakoutRoomId === room.id;
    return (
      <View key={room.id} style={[s.card, isHere && s.cardActive]}>
        {renamingRoomId === room.id ? (
          <View style={s.rowGap}>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              style={s.renameInput}
              placeholder="Название зала"
              placeholderTextColor={colors.textDim}
              autoFocus
            />
            <Btn label="ОК" size="sm" disabled={busy} onPress={() => handleSaveRename(room.id)} />
            <Btn
              label="✕"
              size="sm"
              variant="secondary"
              onPress={() => {
                setRenamingRoomId(null);
                setRenameText("");
              }}
            />
          </View>
        ) : (
          <View style={s.rowBetween}>
            <View style={s.rowGap}>
              <Text style={s.cardTitle} numberOfLines={1}>
                {room.name}
              </Text>
              <View style={s.countPill}>
                <Text style={s.countText}>{members.length}</Text>
              </View>
              {mode === "open" && room.openHelpRequestCount > 0 ? (
                <View style={s.helpPill}>
                  <Ionicons name="hand-left" size={11} color={colors.warningText} />
                  <Text style={s.helpPillText}>{room.openHelpRequestCount}</Text>
                </View>
              ) : null}
            </View>
            <View style={s.rowGap}>
              <Pressable
                hitSlop={6}
                disabled={busy}
                style={s.iconBtn}
                onPress={() => {
                  setRenamingRoomId(room.id);
                  setRenameText(room.name);
                }}
              >
                <Ionicons name="pencil-outline" size={14} color={colors.textMuted} />
              </Pressable>
              {session!.rooms.length > 1 ? (
                <Pressable
                  hitSlop={6}
                  disabled={busy}
                  style={s.iconBtn}
                  onPress={() => handleDeleteRoom(room)}
                >
                  <Ionicons name="trash-outline" size={14} color={colors.dangerText} />
                </Pressable>
              ) : null}
              {mode === "open" ? (
                isHere ? (
                  <View style={s.hereBadge}>
                    <Text style={s.hereText}>Вы здесь</Text>
                  </View>
                ) : (
                  <Btn
                    label="Войти"
                    size="sm"
                    disabled={switchingRoom || busy}
                    onPress={() => void handleJoinFromModal(room.id, room.name)}
                  />
                )
              ) : null}
            </View>
          </View>
        )}
        {members.length === 0 && pending.length === 0 ? (
          <Text style={s.hint}>
            {mode === "draft" ? "Нет назначенных участников" : "Пока никого нет в зале"}
          </Text>
        ) : (
          <View style={{ gap: 6 }}>
            {members.map((p) => renderParticipant(p, mode))}
            {pending.map((p) => renderParticipant(p, "open", "В общем зале (приглашён)"))}
          </View>
        )}
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={s.container}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[s.header, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
          <View style={s.headerLeft}>
            <View style={s.headerIcon}>
              <Ionicons name="grid-outline" size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={s.rowGap}>
                <Text style={s.title} numberOfLines={1}>
                  Сессионные залы
                </Text>
                {session && session.status !== "closed" ? (
                  <View
                    style={[
                      s.statusBadge,
                      session.status === "closing"
                        ? { backgroundColor: colors.warningSurface }
                        : session.status === "open"
                          ? { backgroundColor: colors.successSurface }
                          : { backgroundColor: colors.chipBg },
                    ]}
                  >
                    {session.status === "draft" ? (
                      <Text style={[s.statusText, { color: colors.textMuted }]}>Черновик</Text>
                    ) : session.status === "closing" ? (
                      <BreakoutCountdownText
                        targetIso={session.closingEndsAt}
                        prefix="Закрытие "
                        fallback="Закрытие"
                        allowHours
                        style={[s.statusText, { color: colors.warningText }]}
                      />
                    ) : (
                      <BreakoutCountdownText
                        targetIso={session.autoCloseAt}
                        prefix="Открыты · "
                        fallback="Открыты"
                        allowHours
                        style={[s.statusText, { color: colors.successText }]}
                      />
                    )}
                  </View>
                ) : null}
              </View>
              <Text style={s.subtitle} numberOfLines={1}>
                {meetingTitle}
              </Text>
            </View>
          </View>
          <Pressable
            testID="mobile-breakout-close-btn"
            hitSlop={8}
            onPress={onClose}
            style={({ pressed }) => [s.closeBtn, pressed && { opacity: 0.72 }]}
            accessibilityLabel="Закрыть сессионные залы"
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </Pressable>
        </View>

        <ErrorBanner
          message={error}
          onDismiss={() => setError(null)}
          style={{ marginHorizontal: 14, marginTop: 10 }}
        />

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: 14,
            paddingBottom: Math.max(insets.bottom, 16) + 20,
            gap: 12,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {isSetupView ? (
            <>
              <View style={s.card}>
                <View style={s.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.cardTitle}>Количество залов</Text>
                    <Text style={s.hint}>{estimatedPerRoom}</Text>
                  </View>
                  <View style={s.rowGap}>
                    <Pressable
                      testID="mobile-breakout-count-minus"
                      hitSlop={8}
                      disabled={busy || roomCount <= 1}
                      style={[s.stepperBtn, roomCount <= 1 && { opacity: 0.4 }]}
                      onPress={() => setRoomCount((c) => Math.max(1, c - 1))}
                    >
                      <Ionicons name="remove" size={18} color={colors.text} />
                    </Pressable>
                    <Text style={s.stepperVal}>{roomCount}</Text>
                    <Pressable
                      testID="mobile-breakout-count-plus"
                      hitSlop={8}
                      disabled={busy || roomCount >= 20}
                      style={[s.stepperBtn, roomCount >= 20 && { opacity: 0.4 }]}
                      onPress={() => setRoomCount((c) => Math.min(20, c + 1))}
                    >
                      <Ionicons name="add" size={18} color={colors.text} />
                    </Pressable>
                  </View>
                </View>
              </View>

              <View style={s.card}>
                <Text style={s.cardTitle}>Способ распределения</Text>
                {MODES.map((m) => {
                  const sel = assignmentMode === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      testID={`mobile-breakout-mode-${m.id}`}
                      disabled={busy}
                      style={[s.modeOpt, sel && s.modeOptActive]}
                      onPress={() => {
                        setAssignmentMode(m.id);
                        setAllowSelfSelect(m.id === "self_select");
                      }}
                    >
                      <View style={[s.radioOuter, sel && { borderColor: colors.primary }]}>
                        {sel ? <View style={s.radioInner} /> : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.pName}>{m.title}</Text>
                        <Text style={s.hint}>{m.desc}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              <Pressable onPress={() => setOptionsOpen((p) => !p)} style={s.collapseHdr}>
                <View style={s.rowGap}>
                  <Ionicons name="options-outline" size={16} color={colors.primary} />
                  <Text style={s.cardTitle}>Параметры залов</Text>
                </View>
                <Ionicons
                  name={optionsOpen ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={colors.textMuted}
                />
              </Pressable>
              {optionsOpen ? renderOptions(true) : null}

              <Btn
                testID="mobile-breakout-create-btn"
                label="Создать залы"
                variant="secondary"
                loading={busy}
                onPress={() =>
                  void runAction(async () => {
                    const n = await mobileApi.createBreakoutSession(serverUrl, token, meetingId, {
                      roomCount,
                      assignmentMode,
                      allowSelfSelect,
                      allowReturnToMain,
                      autoMoveParticipants,
                      durationMinutes,
                      countdownSeconds,
                      includeManagersInAutoAssign: includeManagers,
                      openImmediately: false,
                    });
                    setForceSetup(false);
                    onStateChange(n);
                  })
                }
              />
              <Btn
                testID="mobile-breakout-create-open-btn"
                label="Создать и открыть сразу"
                loading={busy}
                onPress={() =>
                  void runAction(async () => {
                    const n = await mobileApi.createBreakoutSession(serverUrl, token, meetingId, {
                      roomCount,
                      assignmentMode,
                      allowSelfSelect,
                      allowReturnToMain,
                      autoMoveParticipants,
                      durationMinutes,
                      countdownSeconds,
                      includeManagersInAutoAssign: includeManagers,
                      openImmediately: true,
                    });
                    setForceSetup(false);
                    onStateChange(n);
                  })
                }
              />
            </>
          ) : null}

          {isDraftView && session ? (
            <>
              {unassigned.length > 0 ? (
                <View style={s.card}>
                  <View style={s.rowBetween}>
                    <Text style={s.cardTitle}>Нераспределённые ({unassigned.length})</Text>
                    <Btn
                      label="Автораспределить"
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onPress={() =>
                        void runAction(async () =>
                          onStateChange(
                            await mobileApi.autoAssignBreakout(serverUrl, token, meetingId, {
                              onlyUnassigned: false,
                              includeManagers,
                            }),
                          ),
                        )
                      }
                    />
                  </View>
                  {unassigned.map((p) => renderParticipant(p, "draft"))}
                </View>
              ) : null}
              {session.rooms.map((r) => renderRoomCard(r, "draft"))}
              <Pressable onPress={() => setLiveOptionsOpen((p) => !p)} style={s.collapseHdr}>
                <View style={s.rowGap}>
                  <Ionicons name="options-outline" size={16} color={colors.primary} />
                  <Text style={s.cardTitle}>Параметры залов</Text>
                </View>
                <Ionicons
                  name={liveOptionsOpen ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={colors.textMuted}
                />
              </Pressable>
              {liveOptionsOpen ? renderOptions(false) : null}
              <View style={s.rowGap}>
                <Btn
                  label="Зал"
                  icon="add"
                  variant="secondary"
                  disabled={busy || session.rooms.length >= 20}
                  onPress={() =>
                    void runAction(async () =>
                      onStateChange(await mobileApi.addBreakoutRoom(serverUrl, token, meetingId)),
                    )
                  }
                  style={{ flex: 1 }}
                />
                <Btn
                  label="Автораспределить"
                  icon="shuffle-outline"
                  variant="secondary"
                  disabled={busy}
                  onPress={() =>
                    void runAction(async () =>
                      onStateChange(
                        await mobileApi.autoAssignBreakout(serverUrl, token, meetingId, {
                          onlyUnassigned: false,
                          includeManagers,
                        }),
                      ),
                    )
                  }
                  style={{ flex: 1.3 }}
                />
              </View>
              <View style={s.rowGap}>
                <Btn
                  label="Пересоздать"
                  icon="refresh-outline"
                  variant="secondary"
                  onPress={() => {
                    setRoomCount(Math.max(1, Math.min(20, session.rooms.length || 2)));
                    setAssignmentMode(session.assignmentMode);
                    setAllowSelfSelect(session.allowSelfSelect);
                    setAllowReturnToMain(session.allowReturnToMain);
                    setAutoMoveParticipants(session.autoMoveParticipants);
                    setDurationMinutes(session.durationMinutes);
                    setCountdownSeconds(session.countdownSeconds);
                    setForceSetup(true);
                  }}
                  style={{ flex: 1 }}
                />
                <Btn
                  testID="mobile-breakout-open-all-btn"
                  label="Открыть все залы"
                  icon="play"
                  loading={busy}
                  onPress={() =>
                    void runAction(async () =>
                      onStateChange(
                        await mobileApi.openBreakoutSession(serverUrl, token, meetingId),
                      ),
                    )
                  }
                  style={{ flex: 1.5 }}
                />
              </View>
            </>
          ) : null}

          {isOpenView && session ? (
            <>
              {recordingActive || agentActive ? (
                <View style={s.boundaryBanner}>
                  <Ionicons
                    name="information-circle-outline"
                    size={17}
                    color={colors.warningText}
                  />
                  <Text style={s.boundaryText}>
                    Запись встречи и ИИ-агент «Плюшкин» работают только в общем зале и не
                    подключаются к сессионным залам.
                  </Text>
                </View>
              ) : null}
              {openHelp.length > 0 ? (
                <View style={{ gap: 8 }}>
                  <Text style={s.secHeading}>Запросы о помощи ({openHelp.length})</Text>
                  {openHelp.map((req) => (
                    <View key={req.id} style={s.helpCard}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.pName}>{req.roomName}</Text>
                        <Text style={s.pMeta}>{req.requesterName} позвал(а) ведущего</Text>
                      </View>
                      <Btn
                        label="Войти в зал"
                        size="sm"
                        disabled={switchingRoom || busy}
                        onPress={() => void handleJoinFromModal(req.roomId, req.roomName)}
                      />
                      <Btn
                        label="Скрыть"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onPress={() =>
                          void runAction(async () => {
                            await mobileApi.resolveBreakoutHelp(
                              serverUrl,
                              token,
                              meetingId,
                              req.id,
                            );
                            onStateChange(
                              await mobileApi.getBreakouts(serverUrl, token, meetingId),
                            );
                          })
                        }
                      />
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={s.card}>
                <View style={s.rowBetween}>
                  <View style={s.rowGap}>
                    <Ionicons name="home-outline" size={16} color={colors.textMuted} />
                    <Text style={s.cardTitle}>Общий зал</Text>
                    <View style={s.countPill}>
                      <Text style={s.countText}>{mainRoomMembers.length}</Text>
                    </View>
                  </View>
                  {activeBreakoutRoomId === null ? (
                    <View style={s.hereBadge}>
                      <Text style={s.hereText}>Вы здесь</Text>
                    </View>
                  ) : (
                    <Btn
                      label="Войти"
                      size="sm"
                      disabled={switchingRoom || busy}
                      onPress={() => void handleJoinFromModal(null, "Общий зал")}
                    />
                  )}
                </View>
                {mainRoomMembers.length === 0 ? (
                  <Text style={s.hint}>В общем зале сейчас никого нет</Text>
                ) : (
                  mainRoomMembers.map((p) =>
                    renderParticipant(
                      p,
                      "open",
                      p.assignedRoomId
                        ? `Назначен: ${session.rooms.find((r) => r.id === p.assignedRoomId)?.name ?? "Зал"}`
                        : undefined,
                    ),
                  )
                )}
              </View>

              {session.rooms.map((r) => renderRoomCard(r, "open"))}

              <View style={s.card}>
                <Text style={s.cardTitle}>Объявление во все залы</Text>
                {session.lastBroadcast ? (
                  <Text style={s.hint} numberOfLines={2}>
                    Последнее ({session.lastBroadcast.senderName}): {session.lastBroadcast.message}
                  </Text>
                ) : null}
                <View style={s.rowGap}>
                  <TextInput
                    testID="mobile-breakout-broadcast-input"
                    value={broadcastText}
                    onChangeText={setBroadcastText}
                    style={s.broadcastInput}
                    placeholder="Сообщение для всех залов..."
                    placeholderTextColor={colors.textDim}
                    maxLength={500}
                  />
                  <Btn
                    testID="mobile-breakout-broadcast-send"
                    label=""
                    icon="send"
                    loading={sendingBroadcast}
                    disabled={!broadcastText.trim()}
                    onPress={() => void handleSendBroadcast()}
                  />
                </View>
              </View>

              <View style={s.rowGap}>
                {session.status === "open" ? (
                  <Btn
                    label="+ Зал"
                    icon="add"
                    variant="secondary"
                    disabled={busy || session.rooms.length >= 20}
                    onPress={() =>
                      void runAction(async () =>
                        onStateChange(await mobileApi.addBreakoutRoom(serverUrl, token, meetingId)),
                      )
                    }
                    style={{ flex: 1 }}
                  />
                ) : null}
                <Btn
                  label="Параметры"
                  icon="options-outline"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => setLiveOptionsOpen((p) => !p)}
                  style={{ flex: 1 }}
                />
              </View>
              {liveOptionsOpen ? renderOptions(false) : null}

              {session.status === "open" ? (
                <Btn
                  testID="mobile-breakout-close-all-btn"
                  label={`Закрыть все залы${session.countdownSeconds > 0 ? ` (${session.countdownSeconds} с)` : ""}`}
                  icon="stop-circle-outline"
                  variant="danger"
                  loading={busy}
                  onPress={() =>
                    void runAction(async () =>
                      onStateChange(
                        await mobileApi.closeBreakoutSession(serverUrl, token, meetingId, {
                          immediate: false,
                        }),
                      ),
                    )
                  }
                />
              ) : (
                <BreakoutCloseNowBtn
                  targetIso={session.closingEndsAt}
                  loading={busy}
                  onPress={() =>
                    void runAction(async () =>
                      onStateChange(
                        await mobileApi.closeBreakoutSession(serverUrl, token, meetingId, {
                          immediate: true,
                        }),
                      ),
                    )
                  }
                />
              )}
            </>
          ) : null}

          {!effectiveCanManage ? (
            !session || session.status === "draft" || session.status === "closed" ? (
              <EmptyState
                icon="grid-outline"
                title="Сессионные залы ещё не открыты"
                subtitle="Когда организатор или модератор откроет залы, здесь появится ваш назначенный зал или список залов для выбора."
              />
            ) : (
              <>
                <View style={s.card}>
                  <Text style={s.label}>Текущее расположение</Text>
                  <Text style={s.curRoomTitle}>
                    {currentRoomObj ? currentRoomObj.name : "Общий зал"}
                  </Text>
                  {session.status === "closing" ? (
                    <BreakoutCountdownText
                      targetIso={session.closingEndsAt}
                      prefix="Залы закроются через "
                      allowHours
                      style={{ color: colors.warningText, fontSize: 12.5, fontWeight: "700" }}
                    />
                  ) : (
                    <BreakoutCountdownText
                      targetIso={session.autoCloseAt}
                      prefix="Осталось времени: "
                      allowHours
                      style={{ color: colors.successText, fontSize: 12.5, fontWeight: "600" }}
                    />
                  )}
                </View>

                {session.lastBroadcast ? (
                  <View style={s.broadcastCard}>
                    <Ionicons name="megaphone-outline" size={16} color={colors.infoText} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.infoText, fontSize: 11.5, fontWeight: "700" }}>
                        Объявление ({session.lastBroadcast.senderName})
                      </Text>
                      <Text style={s.pName}>{session.lastBroadcast.message}</Text>
                    </View>
                  </View>
                ) : null}

                {assignedRoomObj &&
                activeBreakoutRoomId !== assignedRoomObj.id &&
                canParticipantEnterRoom({
                  canManage: false,
                  session,
                  myAssignedRoomId,
                  targetRoomId: assignedRoomObj.id,
                }) ? (
                  <Btn
                    testID="mobile-breakout-join-assigned-btn"
                    label={`Перейти в назначенный зал (${assignedRoomObj.name})`}
                    icon="enter-outline"
                    disabled={switchingRoom || busy}
                    onPress={() =>
                      void handleJoinFromModal(assignedRoomObj.id, assignedRoomObj.name)
                    }
                  />
                ) : null}

                {session.allowSelfSelect ? (
                  <View style={{ gap: 8 }}>
                    <Text style={s.secHeading}>Выбор зала</Text>
                    {session.rooms.map((room) => {
                      const isHere = activeBreakoutRoomId === room.id;
                      const count = session.participants.filter(
                        (p) => p.currentRoomId === room.id,
                      ).length;
                      return (
                        <View key={room.id} style={[s.card, isHere && s.cardActive]}>
                          <View style={s.rowBetween}>
                            <View style={{ flex: 1 }}>
                              <Text style={s.cardTitle} numberOfLines={1}>
                                {room.name}
                              </Text>
                              <Text style={s.hint}>Участников: {count}</Text>
                            </View>
                            {isHere ? (
                              <View style={s.hereBadge}>
                                <Text style={s.hereText}>Вы здесь</Text>
                              </View>
                            ) : (
                              <Btn
                                label="Войти"
                                size="sm"
                                disabled={switchingRoom || busy}
                                onPress={() => void handleJoinFromModal(room.id, room.name)}
                              />
                            )}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {activeBreakoutRoomId !== null ? (
                  <View style={{ gap: 10 }}>
                    <Btn
                      testID="mobile-breakout-ask-help-btn"
                      label={myOpenHelp || helpSentNotice ? "Ведущий оповещён" : "Позвать ведущего"}
                      icon="hand-left-outline"
                      variant="secondary"
                      loading={helpSending}
                      disabled={myOpenHelp || helpSentNotice}
                      onPress={() => void handleRequestHelp()}
                    />
                    {canParticipantEnterRoom({
                      canManage: false,
                      session,
                      myAssignedRoomId,
                      targetRoomId: null,
                    }) ? (
                      <Btn
                        testID="mobile-breakout-return-main-btn"
                        label="Вернуться в общий зал"
                        icon="return-up-back-outline"
                        variant="secondary"
                        disabled={switchingRoom || busy}
                        onPress={() => void handleJoinFromModal(null, "Общий зал")}
                      />
                    ) : (
                      <Text style={s.hint}>
                        Возврат в общий зал временно отключён организатором.
                      </Text>
                    )}
                  </View>
                ) : null}
              </>
            )
          ) : null}
        </ScrollView>

        <ActionSheet
          visible={Boolean(pickerTarget)}
          onClose={() => setPickerTarget(null)}
          title="Переместить участника"
          subtitle={pickerTarget?.participant.displayName}
          items={pickerItems}
        />
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  headerIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: colors.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: colors.text, fontSize: 16, fontWeight: "700", flexShrink: 1 },
  subtitle: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  statusText: { fontSize: 11, fontWeight: "700" },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 12,
    gap: 10,
  },
  cardActive: { borderColor: colors.primary },
  cardTitle: { color: colors.text, fontSize: 14.5, fontWeight: "700", flexShrink: 1 },
  hint: { color: colors.textMuted, fontSize: 12 },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  stepperBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperVal: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "700",
    minWidth: 24,
    textAlign: "center",
  },
  modeOpt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.bg,
  },
  modeOptActive: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.textDim,
    alignItems: "center",
    justifyContent: "center",
  },
  radioInner: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary },
  collapseHdr: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  pRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  pName: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  pMeta: { color: colors.textMuted, fontSize: 11.5 },
  renameInput: {
    flex: 1,
    backgroundColor: colors.inputBg,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    color: colors.text,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13.5,
  },
  countPill: {
    backgroundColor: colors.chipBg,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  countText: { color: colors.textMuted, fontSize: 11, fontWeight: "700" },
  helpPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: colors.warningSurface,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  helpPillText: { color: colors.warningText, fontSize: 11, fontWeight: "700" },
  iconBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: colors.inputBg,
    alignItems: "center",
    justifyContent: "center",
  },
  hereBadge: {
    backgroundColor: colors.successSurface,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  hereText: { color: colors.successText, fontSize: 11.5, fontWeight: "700" },
  secHeading: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  boundaryBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warning,
  },
  boundaryText: { flex: 1, color: colors.warningText, fontSize: 12, lineHeight: 16 },
  helpCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.warning,
    padding: 10,
  },
  broadcastInput: {
    flex: 1,
    backgroundColor: colors.inputBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    color: colors.text,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  curRoomTitle: { color: colors.text, fontSize: 18, fontWeight: "800" },
  broadcastCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: colors.infoSurface,
    borderRadius: 12,
    padding: 11,
  },
}));
