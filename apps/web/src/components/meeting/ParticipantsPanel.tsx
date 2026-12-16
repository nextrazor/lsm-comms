import { ConnectionState } from "livekit-client";
import {
  Mic,
  MicOff,
  Monitor,
  PhoneCall,
  PhoneOff,
  Shield,
  UserPlus,
  UserX,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
} from "../../lib/mediaStudio";
import {
  clampScreenAudioVolumePercent,
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  SCREEN_AUDIO_VOLUME_MAX_PERCENT,
  SCREEN_AUDIO_VOLUME_MIN_PERCENT,
} from "../../lib/participantAudioVolume";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { useMeetingCtx } from "./MeetingContext";
import { MeetingVolumeRow } from "./MeetingVolumeRow";
import { parseParticipantMeta } from "./meetingTypes";
import { RemoteNoiseSuppressionControl } from "./RemoteNoiseSuppressionControl";

export function ParticipantsPanel() {
  const c = useMeetingCtx();
  const connected = c.connectionState === ConnectionState.Connected;
  const createdById = c.outerProps.session.meeting.createdById;

  return (
    <aside
      data-testid="participants-panel"
      className="fixed inset-0 z-40 pt-safe pb-safe sm:pt-0 sm:pb-0 sm:static sm:z-auto animate-lsm-slide-in-right flex w-full sm:max-w-xs shrink-0 flex-col border-l border-white/[0.08] bg-surface"
    >
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
        <span className="text-sm font-semibold text-white">
          Участники ({c.participants.length})
        </span>
        <button
          type="button"
          onClick={() => c.setRightPanel(null)}
          aria-label="Закрыть панель участников"
          className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="lsm-scroll flex-1 overflow-y-auto p-3 space-y-1.5">
        {c.isEmployee && c.userToken && (
          <button
            type="button"
            data-testid="participants-invite-call-btn"
            onClick={() => c.setInviteModalOpen(true)}
            className="mb-2 flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600/90 hover:bg-sky-500 px-3 py-2 text-xs font-semibold text-white transition cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Позвонить и добавить коллегу
          </button>
        )}

        {c.ringingInvites.length > 0 && (
          <div className="mb-2 space-y-1 rounded-xl border border-sky-500/25 bg-sky-500/[0.07] p-2">
            <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-sky-400">
              Дозвон ({c.ringingInvites.length})
            </div>
            {c.ringingInvites.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-2.5 py-1.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <PhoneCall className="h-3.5 w-3.5 shrink-0 text-sky-400 animate-pulse" />
                  <span className="truncate text-xs text-zinc-100">{inv.inviteeName}</span>
                </div>
                <button
                  type="button"
                  onClick={() => c.handleCancelCallInvite(inv.id)}
                  title="Отменить дозвон"
                  className="rounded-md p-1 text-rose-300 hover:bg-rose-500/20 transition cursor-pointer"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {c.participants.map((part) => {
          const name = part.name || part.identity;
          const raised = c.raisedHands.has(part.identity);
          const { isAiAgent, isExternal } = parseParticipantMeta(part.identity, part.metadata);
          const targetUserId = part.identity.startsWith("user:") ? part.identity.slice(5) : null;
          const dto = targetUserId
            ? c.meetingParticipants.find((mp) => mp.userId === targetUserId)
            : undefined;
          const targetIsOrg = Boolean(
            targetUserId &&
              ((createdById && targetUserId === createdById) || dto?.role === "organizer"),
          );
          const targetIsMod = Boolean(!targetIsOrg && dto?.role === "moderator");
          const showControls = Boolean(
            !part.isLocal && c.canModerateMeeting && c.userToken && !isAiAgent,
          );
          const canMute = showControls && (c.isHost || !targetIsOrg);
          const canKick = showControls && (c.isHost || (!targetIsOrg && !targetIsMod));
          const canToggleRole = Boolean(
            !part.isLocal &&
              c.isHost &&
              c.userToken &&
              targetUserId &&
              !isAiAgent &&
              !isExternal &&
              !targetIsOrg,
          );
          const localVol = clampAudioVolumePercent(
            c.localParticipantVolumes[part.identity],
            AUDIO_VOLUME_DEFAULT_PERCENT,
          );
          const hasScreen = c.participantHasScreenAudio(part);
          const localScreenVol = clampScreenAudioVolumePercent(
            c.localScreenShareVolumes[part.identity],
            SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
          );
          const remoteMicVol = clampAudioVolumePercent(
            c.remoteMicVolumes[part.identity]?.volumePercent,
            AUDIO_VOLUME_DEFAULT_PERCENT,
          );

          return (
            <div
              key={part.identity}
              data-testid={`meeting-participant-row-${part.identity}`}
              className="rounded-xl bg-white/[0.04] px-3 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(part.identity || name)}`}
                  >
                    {getInitials(name)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-white">
                        {part.isLocal ? `${name} (Вы)` : name}
                      </span>
                      {targetIsOrg && (
                        <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0 text-[9px] font-semibold text-amber-200">
                          Организатор
                        </span>
                      )}
                      {targetIsMod && (
                        <span
                          data-testid="meeting-participant-moderator-badge"
                          className="rounded border border-violet-500/35 bg-violet-500/20 px-1.5 py-0 text-[9px] font-semibold text-violet-200"
                        >
                          Модератор
                        </span>
                      )}
                      {isExternal && (
                        <span className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0 text-[9px] font-semibold text-amber-300">
                          Гость
                        </span>
                      )}
                      {isAiAgent && (
                        <span className="rounded border border-indigo-500/35 bg-indigo-500/20 px-1.5 py-0 text-[9px] font-semibold text-indigo-200">
                          ИИ
                        </span>
                      )}
                    </div>
                    {part.isSpeaking && <div className="text-[10px] text-emerald-400">Говорит</div>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-zinc-400">
                  {raised && <span title="Поднял(а) руку">✋</span>}
                  {part.isMicrophoneEnabled ? (
                    <Mic className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <MicOff className="h-3.5 w-3.5 text-zinc-500" />
                  )}
                  {part.isCameraEnabled ? (
                    <Video className="h-3.5 w-3.5 text-zinc-200" />
                  ) : (
                    <VideoOff className="h-3.5 w-3.5 text-zinc-500" />
                  )}
                </div>
              </div>

              {part.isLocal ? (
                <div className="space-y-1 border-t border-white/[0.06] pt-1.5">
                  <MeetingVolumeRow
                    icon={<Mic className="h-3 w-3 text-sky-400" />}
                    label="Мой микрофон (для всех)"
                    valueTestId="participants-self-mic-volume-value"
                    sliderTestId="participants-self-mic-volume-slider"
                    ariaLabel="Громкость моего микрофона для всех"
                    value={c.activeMicVolumePercent}
                    min={AUDIO_VOLUME_MIN_PERCENT}
                    max={AUDIO_VOLUME_MAX_PERCENT}
                    defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
                    onChange={(v) => c.updateAudioVolConfig("micVolumePercent", v)}
                  />
                  {c.isScreenShareEnabled && c.localScreenAudioTrack && (
                    <div className="pt-1">
                      <MeetingVolumeRow
                        icon={<Monitor className="h-3 w-3 text-sky-400" />}
                        label="Звук стрима (для всех)"
                        labelClassName="text-sky-300/90"
                        valueTestId="participants-self-screen-volume-value"
                        sliderTestId="participants-self-screen-volume-slider"
                        ariaLabel="Громкость звука моего стрима для всех"
                        value={c.activeScreenShareAudioVolumePercent}
                        min={SCREEN_AUDIO_VOLUME_MIN_PERCENT}
                        max={SCREEN_AUDIO_VOLUME_MAX_PERCENT}
                        defaultValue={SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT}
                        badgeClassName="bg-white/[0.06] text-sky-300"
                        onChange={(v) => c.updateAudioVolConfig("screenShareAudioVolumePercent", v)}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5 border-t border-white/[0.06] pt-1.5">
                  <MeetingVolumeRow
                    icon={<Volume2 className="h-3 w-3 text-sky-400" />}
                    label="Микрофон (для меня)"
                    valueTestId={`participants-remote-volume-value-${part.identity}`}
                    sliderTestId={`participants-remote-volume-slider-${part.identity}`}
                    ariaLabel={`Громкость ${name} для меня`}
                    value={localVol}
                    min={AUDIO_VOLUME_MIN_PERCENT}
                    max={AUDIO_VOLUME_MAX_PERCENT}
                    defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
                    onChange={(v) => c.onChangeLocalParticipantVolume(part.identity, v)}
                  />
                  {hasScreen && (
                    <MeetingVolumeRow
                      icon={<Monitor className="h-3 w-3 text-sky-400" />}
                      label="Звук стрима (для меня)"
                      labelClassName="text-sky-300/90"
                      valueTestId={`participants-screen-volume-value-${part.identity}`}
                      sliderTestId={`participants-screen-volume-slider-${part.identity}`}
                      ariaLabel={`Громкость звука стрима ${name}`}
                      value={localScreenVol}
                      min={SCREEN_AUDIO_VOLUME_MIN_PERCENT}
                      max={SCREEN_AUDIO_VOLUME_MAX_PERCENT}
                      defaultValue={SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT}
                      zeroDanger
                      onChange={(v) => c.onChangeLocalScreenShareVolume(part.identity, v)}
                    />
                  )}
                  {canMute && c.remoteHumanParticipantsCount >= 2 && (
                    <MeetingVolumeRow
                      icon={<Shield className="h-3 w-3 text-amber-400" />}
                      label="Микрофон для всех"
                      labelClassName="text-amber-200/90"
                      valueTestId={`participants-admin-mic-volume-value-${part.identity}`}
                      sliderTestId={`participants-admin-mic-volume-slider-${part.identity}`}
                      ariaLabel={`Громкость микрофона ${name} для всех`}
                      value={remoteMicVol}
                      min={AUDIO_VOLUME_MIN_PERCENT}
                      max={AUDIO_VOLUME_MAX_PERCENT}
                      defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
                      disabled={!connected}
                      accentClass="accent-amber-400"
                      badgeClassName="bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                      onChange={(v) =>
                        c.handleModerateParticipantMicVolume(part.identity, v, false)
                      }
                      onPointerUp={(v) =>
                        c.handleModerateParticipantMicVolume(part.identity, v, true)
                      }
                    />
                  )}
                  {canMute && (
                    <RemoteNoiseSuppressionControl
                      compact
                      disabled={!connected}
                      value={c.remoteNoiseSuppressions[part.identity]}
                      testIdPrefix={`participants-admin-ns-${part.identity}`}
                      participantName={name}
                      onChange={(next, imm) =>
                        c.handleModerateParticipantNoiseSuppression(part.identity, next, imm)
                      }
                    />
                  )}
                </div>
              )}

              {(canMute || canKick || canToggleRole) && (
                <div className="flex flex-wrap items-center gap-1 border-t border-white/[0.06] pt-1.5">
                  {canMute && (
                    <>
                      <button
                        type="button"
                        data-testid="moderate-mute-audio-btn"
                        disabled={Boolean(c.moderatingIdentity) || !connected}
                        onClick={() =>
                          c.handleModerateParticipant(part.identity, name, "mute_participant")
                        }
                        title="Выключить микрофон участнику"
                        aria-label={`Выключить микрофон ${name}`}
                        className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-zinc-200 hover:bg-white/[0.12] disabled:opacity-40 cursor-pointer transition"
                      >
                        <MicOff className="h-3 w-3 text-amber-300" />
                        <span>Микрофон</span>
                      </button>
                      <button
                        type="button"
                        data-testid="moderate-mute-video-btn"
                        disabled={Boolean(c.moderatingIdentity) || !connected}
                        onClick={() =>
                          c.handleModerateParticipant(part.identity, name, "mute_video")
                        }
                        title="Выключить камеру участнику"
                        aria-label={`Выключить камеру ${name}`}
                        className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-zinc-200 hover:bg-white/[0.12] disabled:opacity-40 cursor-pointer transition"
                      >
                        <VideoOff className="h-3 w-3 text-sky-300" />
                        <span>Камера</span>
                      </button>
                    </>
                  )}
                  {canToggleRole && targetUserId && (
                    <button
                      type="button"
                      data-testid="moderate-toggle-role-btn"
                      disabled={Boolean(c.moderatingIdentity)}
                      onClick={() =>
                        c.handleToggleParticipantRole(
                          targetUserId,
                          name,
                          targetIsMod ? "participant" : "moderator",
                        )
                      }
                      title={targetIsMod ? "Снять права модератора" : "Назначить модератором"}
                      aria-label={
                        targetIsMod
                          ? `Снять права модератора с ${name}`
                          : `Назначить модератором ${name}`
                      }
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-medium disabled:opacity-40 cursor-pointer transition ${targetIsMod ? "bg-violet-500/25 text-violet-200 hover:bg-violet-500/35" : "bg-white/[0.06] text-zinc-200 hover:bg-violet-500/20 hover:text-violet-200"}`}
                    >
                      <Shield className="h-3 w-3" />
                      <span>{targetIsMod ? "Снять мод." : "Модератор"}</span>
                    </button>
                  )}
                  {canKick && (
                    <button
                      type="button"
                      data-testid="moderate-kick-btn"
                      disabled={Boolean(c.moderatingIdentity) || !connected}
                      onClick={() =>
                        c.handleModerateParticipant(part.identity, name, "kick_participant")
                      }
                      title="Удалить участника из встречи"
                      aria-label={`Удалить ${name} из встречи`}
                      className="ml-auto inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-1 text-[10px] font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-40 cursor-pointer transition"
                    >
                      <UserX className="h-3 w-3" />
                      <span>Удалить</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {c.canModerateMeeting && c.userToken && (
        <div className="border-t border-white/[0.08] p-3 space-y-2.5">
          {c.remoteHumanParticipantsCount >= 2 && (
            <div
              data-testid="admin-all-mic-volume-section"
              className="rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-2.5 space-y-1.5"
            >
              <MeetingVolumeRow
                icon={<Shield className="h-3.5 w-3.5 text-amber-400" />}
                label="Микрофон всем"
                labelClassName="text-amber-200 text-[11px]"
                sliderTestId="admin-all-mic-volume-slider"
                ariaLabel="Установить громкость микрофона всем участникам"
                value={c.adminAllMicVolume}
                min={AUDIO_VOLUME_MIN_PERCENT}
                max={AUDIO_VOLUME_MAX_PERCENT}
                defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
                accentClass="accent-amber-400"
                badgeClassName="bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                onChange={c.setAdminAllMicVolume}
              />
              <button
                type="button"
                data-testid="admin-all-mic-volume-apply"
                disabled={c.adminAllMicVolumeBusy || !connected}
                onClick={() => c.handleModerateAllMicVolume(c.adminAllMicVolume)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-40 transition cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Применить всем ({c.adminAllMicVolume}%)
              </button>
            </div>
          )}
          <button
            type="button"
            data-testid="moderate-mute-all-btn"
            onClick={c.handleMuteAll}
            disabled={c.muteAllBusy || !connected}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.08] px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-white/[0.14] disabled:opacity-40 transition cursor-pointer"
          >
            <VolumeX className="h-4 w-4" />
            Выключить звук всем
          </button>
        </div>
      )}
    </aside>
  );
}
