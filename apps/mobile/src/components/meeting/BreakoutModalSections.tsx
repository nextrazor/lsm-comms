import Ionicons from "@expo/vector-icons/Ionicons";
import { canParticipantEnterRoom, computeEstimatedPerRoom } from "@lsm/shared/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import type {
  BreakoutAssignmentMode,
  BreakoutParticipantDTO,
  BreakoutRoomDTO,
  BreakoutSessionPublicDTO,
} from "../../types";
import { Badge, Btn, ChipGroup, createThemedStyles, FormField, SwitchRow } from "../../ui";

const DURATIONS = [
  { id: "none", label: "Без лимита" },
  { id: "5", label: "5 м" },
  { id: "10", label: "10 м" },
  { id: "15", label: "15 м" },
  { id: "30", label: "30 м" },
] as const;
const COUNTDOWNS = [0, 10, 15, 30, 60, 120] as const;
const MODES: ReadonlyArray<{ id: BreakoutAssignmentMode; label: string }> = [
  { id: "automatic", label: "Авто" },
  { id: "manual", label: "Вручную" },
  { id: "self_select", label: "Сами" },
];

export function BreakoutSetupCard({
  roomCount,
  onChangeRoomCount,
  liveNonManagerCount,
  mode,
  onChangeMode,
  durationStr,
  parsedDuration,
  onChangeDurationStr,
  countdownSec,
  onChangeCountdownSec,
  allowSelfSelect,
  onChangeAllowSelfSelect,
  allowReturnToMain,
  onChangeAllowReturnToMain,
  autoMove,
  onChangeAutoMove,
  showBack,
  onBack,
  busy,
  onCreate,
}: {
  roomCount: number;
  onChangeRoomCount: (fn: (prev: number) => number) => void;
  liveNonManagerCount: number;
  mode: BreakoutAssignmentMode;
  onChangeMode: (m: BreakoutAssignmentMode) => void;
  durationStr: string;
  parsedDuration: number | null;
  onChangeDurationStr: (v: string) => void;
  countdownSec: number;
  onChangeCountdownSec: (sec: number) => void;
  allowSelfSelect: boolean;
  onChangeAllowSelfSelect: (v: boolean) => void;
  allowReturnToMain: boolean;
  onChangeAllowReturnToMain: (v: boolean) => void;
  autoMove: boolean;
  onChangeAutoMove: (v: boolean) => void;
  showBack: boolean;
  onBack: () => void;
  busy: boolean;
  onCreate: () => void;
}) {
  const s = useStyles();
  const perRoom = computeEstimatedPerRoom(liveNonManagerCount, roomCount);

  return (
    <View style={s.setupCard}>
      <View style={s.rowBetween}>
        <Text style={s.setupTitle}>Число залов: {roomCount}</Text>
        <View style={s.stepRow}>
          <Btn
            size="xs"
            variant="secondary"
            label="-"
            disabled={roomCount <= 1}
            onPress={() => onChangeRoomCount((c) => Math.max(1, c - 1))}
          />
          <Btn
            size="xs"
            variant="secondary"
            label="+"
            disabled={roomCount >= 50}
            onPress={() => onChangeRoomCount((c) => Math.min(50, c + 1))}
          />
        </View>
      </View>
      <Text style={s.mutedText}>Примерно {perRoom} участников в каждом зале</Text>

      <Text style={s.subLabel}>Распределение</Text>
      <ChipGroup
        value={mode}
        onChange={onChangeMode}
        options={MODES.map((m) => ({ id: m.id, label: m.label }))}
      />

      <Text style={s.subLabel}>Таймер автозакрытия (1–240 мин)</Text>
      <ChipGroup
        scrollable
        value={parsedDuration ? String(parsedDuration) : "none"}
        onChange={(id) => onChangeDurationStr(id === "none" ? "" : id)}
        options={DURATIONS.map((d) => ({ id: d.id, label: d.label }))}
      />
      <FormField
        value={durationStr}
        onChangeText={onChangeDurationStr}
        keyboardType="number-pad"
        placeholder="Своё время (мин, 1–240) или пусто"
      />

      <Text style={s.subLabel}>Обратный отсчёт перед закрытием (сек)</Text>
      <ChipGroup
        scrollable
        value={String(countdownSec)}
        onChange={(v) => onChangeCountdownSec(Number(v) || 0)}
        options={COUNTDOWNS.map((sec) => ({ id: String(sec), label: `${sec} с` }))}
      />

      <SwitchRow
        label="Разрешить самостоятельный выбор"
        value={mode === "self_select" || allowSelfSelect}
        onValueChange={onChangeAllowSelfSelect}
      />
      <SwitchRow
        label="Возврат в общий зал"
        value={allowReturnToMain}
        onValueChange={onChangeAllowReturnToMain}
      />
      <SwitchRow label="Автоперенос при старте" value={autoMove} onValueChange={onChangeAutoMove} />

      <View style={s.stepRow}>
        {showBack ? (
          <Btn variant="secondary" label="Назад" onPress={onBack} style={{ flex: 1 }} />
        ) : null}
        <Btn
          variant="primary"
          label="Создать залы"
          icon="grid-outline"
          loading={busy}
          onPress={onCreate}
          style={{ flex: 2 }}
        />
      </View>
    </View>
  );
}

export function BreakoutRoomCard({
  room,
  members,
  session,
  canManage,
  canDelete,
  myIdentity,
  myAssignedRoomId,
  activeBreakoutRoomId,
  switchingRoom,
  onRename,
  onDelete,
  onSwitch,
  onToggleAssign,
}: {
  room: BreakoutRoomDTO;
  members: BreakoutParticipantDTO[];
  session: BreakoutSessionPublicDTO;
  canManage: boolean;
  canDelete: boolean;
  myIdentity: string;
  myAssignedRoomId: string | null;
  activeBreakoutRoomId: string | null;
  switchingRoom: boolean;
  onRename: (roomId: string, name: string) => void;
  onDelete: (roomId: string) => void;
  onSwitch: (roomId: string, name: string) => void;
  onToggleAssign: (identity: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState(room.name);
  const isHere = activeBreakoutRoomId === room.id;
  const canEnter = canParticipantEnterRoom({
    canManage,
    session,
    myAssignedRoomId,
    targetRoomId: room.id,
  });

  return (
    <View style={[s.roomCard, isHere && s.roomCardActive]}>
      <View style={s.rowBetween}>
        {renaming ? (
          <FormField
            value={renameVal}
            onChangeText={setRenameVal}
            containerStyle={{ flex: 1 }}
            right={
              <Btn
                size="xs"
                variant="primary"
                label="Ок"
                onPress={() => {
                  onRename(room.id, renameVal.trim() || room.name);
                  setRenaming(false);
                }}
              />
            }
          />
        ) : (
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.setupTitle} numberOfLines={1}>
              {room.name} ({room.connectedIdentities.length}/
              {Math.max(room.assignedIdentities.length, members.length)})
            </Text>
          </View>
        )}

        <View style={s.stepRow}>
          {canManage && !renaming ? (
            <>
              <Pressable
                onPress={() => {
                  setRenameVal(room.name);
                  setRenaming(true);
                }}
                style={s.miniIconBtn}
              >
                <Ionicons name="pencil" size={14} color={colors.textSecondary} />
              </Pressable>
              {canDelete ? (
                <Pressable onPress={() => onDelete(room.id)} style={s.miniIconBtn}>
                  <Ionicons name="trash-outline" size={14} color={colors.dangerText} />
                </Pressable>
              ) : null}
            </>
          ) : null}
          {!isHere && canEnter && (session.status === "open" || session.status === "closing") ? (
            <Btn
              size="xs"
              variant="primary"
              label="Войти"
              disabled={switchingRoom}
              onPress={() => onSwitch(room.id, room.name)}
            />
          ) : isHere ? (
            <Badge size="xs" tone="success" label="Вы здесь" />
          ) : null}
        </View>
      </View>

      {members.map((part) => {
        const liveInRoom = part.isConnected && part.currentRoomId === room.id;
        return (
          <View key={part.identity} style={s.partRow}>
            <View
              style={[s.liveDot, { backgroundColor: liveInRoom ? colors.success : colors.textDim }]}
            />
            <Text style={s.partName} numberOfLines={1}>
              {part.displayName}
              {part.identity === myIdentity ? " (Вы)" : ""}
            </Text>
            {part.isExternal ? <Badge size="xs" tone="warning" label="Внешн." /> : null}
            {canManage ? (
              <Pressable onPress={() => onToggleAssign(part.identity)} style={s.miniIconBtn}>
                <Ionicons name="swap-horizontal" size={13} color={colors.accent} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {members.length === 0 ? <Text style={s.mutedText}>Пока никого нет</Text> : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  setupCard: {
    gap: 10,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  roomCard: {
    gap: 8,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  roomCardActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  stepRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  setupTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  mutedText: { color: colors.textDim, fontSize: 12 },
  partRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 3 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  partName: { color: colors.text, fontSize: 13, flex: 1 },
  miniIconBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
}));
