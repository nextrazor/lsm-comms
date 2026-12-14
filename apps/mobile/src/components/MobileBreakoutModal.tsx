import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { mobileApi } from "../api";
import { RADII, SPACING } from "../theme";
import type {
  BreakoutAssignmentMode,
  BreakoutHelpRequestDTO,
  BreakoutSessionStateDTO,
} from "../types";
import { Badge, Btn, createThemedStyles, ErrorBanner, FormField, ModalSheet } from "../ui";
import { BreakoutCountdownText } from "./MeetingSubModals";
import { BreakoutRoomCard, BreakoutSetupCard } from "./meeting/BreakoutModalSections";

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

export function MobileBreakoutModal({
  visible,
  onClose,
  serverUrl,
  token,
  meetingId,
  canManage,
  myIdentity,
  breakoutState,
  activeBreakoutRoomId,
  liveNonManagerCount,
  recordingActive,
  switchingRoom = false,
  onStateChange,
  onSwitchRoom,
  onHelpRequested,
}: MobileBreakoutModalProps) {
  const s = useStyles();
  const session = breakoutState?.session ?? null;
  const effectiveManage = canManage || Boolean(breakoutState?.canManage);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forceSetup, setForceSetup] = useState(false);
  const [roomCount, setRoomCount] = useState(2);
  const [mode, setMode] = useState<BreakoutAssignmentMode>("automatic");
  const [allowSelfSelect, setAllowSelfSelect] = useState(false);
  const [allowReturnToMain, setAllowReturnToMain] = useState(true);
  const [autoMove, setAutoMove] = useState(true);
  const [durationStr, setDurationStr] = useState("");
  const [countdownSec, setCountdownSec] = useState(30);
  const [broadcastText, setBroadcastText] = useState("");
  const [assigningIdentity, setAssigningIdentity] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setForceSetup(false);
    setAssigningIdentity(null);
  }, [visible]);

  const parsedDuration = useMemo(() => {
    const trimmed = durationStr.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 1 && n <= 240 ? Math.round(n) : null;
  }, [durationStr]);

  const runAction = async (fn: () => Promise<BreakoutSessionStateDTO | undefined>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      if (next) onStateChange(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка управления залами");
    } finally {
      setBusy(false);
    }
  };

  const handleDisableBreakouts = () =>
    void runAction(async () => {
      const res = await mobileApi.setBreakoutRoomsEnabled(serverUrl, token, meetingId, false);
      onStateChange(res.state);
      onClose();
      return undefined;
    });

  const handleCreateSession = () =>
    void runAction(async () => {
      if (durationStr.trim() && parsedDuration === null) {
        setError("Таймер должен быть от 1 до 240 минут");
        return undefined;
      }
      const next = await mobileApi.createBreakoutSession(serverUrl, token, meetingId, {
        roomCount,
        assignmentMode: mode,
        allowSelfSelect: mode === "self_select" ? true : allowSelfSelect,
        allowReturnToMain,
        autoMoveParticipants: autoMove,
        durationMinutes: parsedDuration,
        countdownSeconds: countdownSec,
      });
      setForceSetup(false);
      return next;
    });

  const handleSwitch = (roomId: string | null, roomName?: string) => {
    void onSwitchRoom(roomId, roomName)
      .then(onClose)
      .catch((e) => setError(e instanceof Error ? e.message : "Не удалось переключиться"));
  };

  const showSetup = effectiveManage && (!session || session.status === "closed" || forceSetup);
  const rooms = session?.rooms ?? [];
  const participants = session?.participants ?? [];
  const activeHelpRequests = (session?.helpRequests ?? []).filter((h) => h.status === "open");

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      scrollable
      title="Сессионные залы"
      subtitle={
        session && session.status !== "closed"
          ? `${session.status === "open" ? "Идут" : session.status === "closing" ? "Завершение" : "Черновик"} · ${rooms.length} залов`
          : "Деление на рабочие группы"
      }
      headerRight={
        effectiveManage && !activeBreakoutRoomId ? (
          <Btn
            size="xs"
            variant="danger"
            label="Отключить"
            disabled={busy}
            onPress={handleDisableBreakouts}
          />
        ) : undefined
      }
    >
      <View style={s.wrap}>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
        {recordingActive ? (
          <ErrorBanner tone="info" message="Общая запись фиксирует только общий зал." />
        ) : null}

        {showSetup ? (
          <BreakoutSetupCard
            roomCount={roomCount}
            onChangeRoomCount={setRoomCount}
            liveNonManagerCount={liveNonManagerCount}
            mode={mode}
            onChangeMode={setMode}
            durationStr={durationStr}
            parsedDuration={parsedDuration}
            onChangeDurationStr={setDurationStr}
            countdownSec={countdownSec}
            onChangeCountdownSec={setCountdownSec}
            allowSelfSelect={allowSelfSelect}
            onChangeAllowSelfSelect={setAllowSelfSelect}
            allowReturnToMain={allowReturnToMain}
            onChangeAllowReturnToMain={setAllowReturnToMain}
            autoMove={autoMove}
            onChangeAutoMove={setAutoMove}
            showBack={forceSetup}
            onBack={() => setForceSetup(false)}
            busy={busy}
            onCreate={handleCreateSession}
          />
        ) : session ? (
          <View style={s.wrap}>
            <View style={s.statusCard}>
              <View style={s.rowBetween}>
                <Badge
                  tone={
                    session.status === "open"
                      ? "success"
                      : session.status === "closing"
                        ? "warning"
                        : "neutral"
                  }
                  label={
                    session.status === "open"
                      ? "Открыты"
                      : session.status === "closing"
                        ? "Закрываются"
                        : "Черновик"
                  }
                />
                {session.closingEndsAt ? (
                  <BreakoutCountdownText
                    targetIso={session.closingEndsAt}
                    prefix="Закрытие: "
                    style={s.countdown}
                  />
                ) : session.autoCloseAt ? (
                  <BreakoutCountdownText
                    targetIso={session.autoCloseAt}
                    prefix="Осталось: "
                    style={s.countdown}
                  />
                ) : null}
              </View>

              {effectiveManage ? (
                <View style={s.rowWrap}>
                  {session.status === "draft" ? (
                    <>
                      <Btn
                        size="sm"
                        variant="primary"
                        icon="play"
                        label="Открыть залы"
                        loading={busy}
                        onPress={() =>
                          void runAction(() =>
                            mobileApi.openBreakoutSession(serverUrl, token, meetingId),
                          )
                        }
                      />
                      <Btn
                        size="sm"
                        variant="secondary"
                        icon="shuffle"
                        label="Авто"
                        loading={busy}
                        onPress={() =>
                          void runAction(() =>
                            mobileApi.autoAssignBreakout(serverUrl, token, meetingId),
                          )
                        }
                      />
                      <Btn
                        size="sm"
                        variant="secondary"
                        icon="add"
                        label="Зал"
                        loading={busy}
                        onPress={() =>
                          void runAction(() =>
                            mobileApi.addBreakoutRoom(serverUrl, token, meetingId),
                          )
                        }
                      />
                      <Btn
                        size="sm"
                        variant="ghost"
                        label="Пересоздать"
                        onPress={() => setForceSetup(true)}
                      />
                    </>
                  ) : (
                    <>
                      <Btn
                        size="sm"
                        variant="secondary"
                        icon="add"
                        label="Зал"
                        loading={busy}
                        onPress={() =>
                          void runAction(() =>
                            mobileApi.addBreakoutRoom(serverUrl, token, meetingId),
                          )
                        }
                      />
                      <Btn
                        size="sm"
                        variant="danger"
                        icon="stop"
                        label="Закрыть все"
                        loading={busy}
                        onPress={() =>
                          void runAction(() =>
                            mobileApi.closeBreakoutSession(serverUrl, token, meetingId),
                          )
                        }
                      />
                    </>
                  )}
                </View>
              ) : null}

              {activeBreakoutRoomId ? (
                <View style={s.rowWrap}>
                  <Btn
                    size="sm"
                    variant="secondary"
                    icon="exit-outline"
                    label="В общий зал"
                    disabled={switchingRoom}
                    onPress={() => handleSwitch(null, "Общий зал")}
                  />
                  {!effectiveManage ? (
                    <Btn
                      size="sm"
                      variant="secondary"
                      icon="hand-left-outline"
                      label="Позвать ведущего"
                      loading={busy}
                      onPress={() =>
                        void runAction(async () => {
                          const r = await mobileApi.requestBreakoutHelp(
                            serverUrl,
                            token,
                            meetingId,
                            activeBreakoutRoomId,
                          );
                          onHelpRequested?.(r.request);
                          return undefined;
                        })
                      }
                    />
                  ) : null}
                </View>
              ) : null}
            </View>

            {effectiveManage && activeHelpRequests.length > 0 ? (
              <View style={s.helpCard}>
                <Text style={s.secTitle}>Запросы помощи ({activeHelpRequests.length})</Text>
                {activeHelpRequests.map((req) => (
                  <View key={req.id} style={s.rowBetween}>
                    <Text style={s.partName} numberOfLines={1}>
                      {req.requesterName} · {req.roomName}
                    </Text>
                    <View style={s.stepRow}>
                      <Btn
                        size="xs"
                        variant="primary"
                        label="Войти"
                        onPress={() => handleSwitch(req.roomId, req.roomName)}
                      />
                      <Btn
                        size="xs"
                        variant="secondary"
                        label="Ок"
                        onPress={() =>
                          void runAction(async () => {
                            await mobileApi.resolveBreakoutHelp(
                              serverUrl,
                              token,
                              meetingId,
                              req.id,
                            );
                            return mobileApi.getBreakouts(serverUrl, token, meetingId);
                          })
                        }
                      />
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {effectiveManage && (session.status === "open" || session.status === "closing") ? (
              <FormField
                value={broadcastText}
                onChangeText={setBroadcastText}
                placeholder="Объявление во все залы..."
                right={
                  <Btn
                    size="xs"
                    variant="primary"
                    icon="megaphone-outline"
                    label=""
                    loading={busy}
                    onPress={() => {
                      const msg = broadcastText.trim();
                      if (!msg) return;
                      void runAction(async () => {
                        const r = await mobileApi.broadcastBreakout(
                          serverUrl,
                          token,
                          meetingId,
                          msg,
                        );
                        setBroadcastText("");
                        return r.state;
                      });
                    }}
                  />
                }
              />
            ) : null}

            {rooms.map((room) => (
              <BreakoutRoomCard
                key={room.id}
                room={room}
                members={participants.filter(
                  (p) => (p.currentRoomId ?? p.assignedRoomId) === room.id,
                )}
                session={session}
                canManage={effectiveManage}
                canDelete={rooms.length > 1}
                myIdentity={myIdentity}
                myAssignedRoomId={breakoutState?.myAssignedRoomId ?? null}
                activeBreakoutRoomId={activeBreakoutRoomId}
                switchingRoom={switchingRoom}
                onRename={(id, name) =>
                  void runAction(() =>
                    mobileApi.renameBreakoutRoom(serverUrl, token, meetingId, id, name),
                  )
                }
                onDelete={(id) =>
                  void runAction(() =>
                    mobileApi.deleteBreakoutRoom(serverUrl, token, meetingId, id),
                  )
                }
                onSwitch={handleSwitch}
                onToggleAssign={(ident) =>
                  setAssigningIdentity((cur) => (cur === ident ? null : ident))
                }
              />
            ))}

            {assigningIdentity && effectiveManage ? (
              <View style={s.card}>
                <Text style={s.secTitle}>Переместить участника в зал:</Text>
                <View style={s.rowWrap}>
                  {rooms.map((r) => (
                    <Btn
                      key={r.id}
                      size="xs"
                      variant="secondary"
                      label={r.name}
                      onPress={() =>
                        void runAction(async () => {
                          const res = await mobileApi.assignBreakoutParticipants(
                            serverUrl,
                            token,
                            meetingId,
                            [{ identity: assigningIdentity, roomId: r.id }],
                          );
                          setAssigningIdentity(null);
                          return res;
                        })
                      }
                    />
                  ))}
                  <Btn
                    size="xs"
                    variant="ghost"
                    label="Убрать из зала"
                    onPress={() =>
                      void runAction(async () => {
                        const res = await mobileApi.assignBreakoutParticipants(
                          serverUrl,
                          token,
                          meetingId,
                          [{ identity: assigningIdentity, roomId: null }],
                        );
                        setAssigningIdentity(null);
                        return res;
                      })
                    }
                  />
                </View>
              </View>
            ) : null}
          </View>
        ) : (
          <Text style={s.mutedText}>Организатор ещё не запустил сессионные залы</Text>
        )}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: SPACING.md },
  card: {
    gap: 10,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statusCard: {
    gap: 10,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  helpCard: {
    gap: 8,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  stepRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  secTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  mutedText: { color: colors.textDim, fontSize: 12 },
  countdown: { color: colors.warningText, fontSize: 12, fontWeight: "700" },
  partName: { color: colors.text, fontSize: 13, flex: 1 },
}));
