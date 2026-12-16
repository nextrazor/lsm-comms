import type {
  MeetingAccessPolicy,
  PublicUser,
  RecordingLayout,
  RecordingMode,
} from "@lsm/shared/client";
import {
  CircleDot,
  FileText,
  Film,
  LayoutGrid,
  Mail,
  Mic,
  Sparkles,
  Users,
  Video,
} from "lucide-react";
import type { ReactNode } from "react";
import { ACCESS_POLICY_OPTIONS } from "./meetingModalOptions";

function SettingToggleRow({
  icon,
  title,
  description,
  checked,
  onChange,
  testId,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  testId: string;
}) {
  return (
    <label className="flex items-start justify-between gap-3 rounded-xl bg-surface/70 px-3 py-2 cursor-pointer">
      <div className="space-y-0.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
          {icon}
          {title}
        </div>
        <div className="text-[11px] text-fg-muted">{description}</div>
      </div>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input
          type="checkbox"
          data-testid={testId}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent ${checked ? "bg-accent justify-end" : "border border-line-strong bg-tint-strong justify-start"}`}
        >
          <span
            className={`h-4 w-4 rounded-full shadow-xs ${checked ? "bg-white" : "bg-white dark:bg-slate-400"}`}
          />
        </span>
      </span>
    </label>
  );
}

export interface MeetingRecordingSettingsSectionProps {
  recordingMode: RecordingMode;
  setRecordingMode: (v: RecordingMode) => void;
  recordingLayout: RecordingLayout;
  setRecordingLayout: (v: RecordingLayout) => void;
  autoStartRecording: boolean;
  setAutoStartRecording: (v: boolean) => void;
  autoGenerateSummary: boolean;
  setAutoGenerateSummary: (v: boolean) => void;
  sendSummaryByEmail: boolean;
  setSendSummaryByEmail: (v: boolean) => void;
  exchangeConnected: boolean;
  recordingAccess: MeetingAccessPolicy;
  setRecordingAccess: (v: MeetingAccessPolicy) => void;
  recordingAccessUserIds: string[];
  setRecordingAccessUserIds: (v: string[]) => void;
  transcriptAccess: MeetingAccessPolicy;
  setTranscriptAccess: (v: MeetingAccessPolicy) => void;
  transcriptAccessUserIds: string[];
  setTranscriptAccessUserIds: (v: string[]) => void;
  users: PublicUser[];
  currentUserId: string;
  renderSelectedUsersPicker: (props: {
    itemTestIdPrefix: string;
    selectedIds: string[];
    onChange: (ids: string[]) => void;
  }) => ReactNode;
}

export function MeetingRecordingSettingsSection(p: MeetingRecordingSettingsSectionProps) {
  return (
    <div className="px-4 pb-2.5 pt-0.5 space-y-2.5">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-fg">Формат серверной записи по умолчанию</span>
          <span className="text-[11px] text-fg-muted">Можно изменить при старте</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="meeting-modal-recording-mode-audio-video"
            onClick={() => p.setRecordingMode("audio_video")}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${p.recordingMode === "audio_video" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
          >
            <Video className="h-4 w-4 shrink-0 text-accent" />
            <div className="min-w-0">
              <div className="text-xs font-semibold">Видео + звук</div>
              <div className="text-[10px] text-fg-muted">MP4 • камеры, экран, аудио</div>
            </div>
          </button>
          <button
            type="button"
            data-testid="meeting-modal-recording-mode-audio-only"
            onClick={() => p.setRecordingMode("audio_only")}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${p.recordingMode === "audio_only" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
          >
            <Mic className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="min-w-0">
              <div className="text-xs font-semibold">Только звук</div>
              <div className="text-[10px] text-fg-muted">MP3 • лёгкая аудиозапись</div>
            </div>
          </button>
        </div>
        {p.recordingMode === "audio_video" && (
          <div className="pt-1.5 border-t border-white/[0.06] space-y-1.5">
            <div className="text-xs font-medium text-fg">Раскладка видеозаписи</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="meeting-modal-recording-layout-smart"
                onClick={() => p.setRecordingLayout("smart")}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition cursor-pointer ${p.recordingLayout === "smart" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
              >
                <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-accent" />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold">Сетка + экран</div>
                  <div className="text-[10px] text-fg-muted">Плитки, при шаре — фокус</div>
                </div>
              </button>
              <button
                type="button"
                data-testid="meeting-modal-recording-layout-speaker"
                onClick={() => p.setRecordingLayout("speaker")}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition cursor-pointer ${p.recordingLayout === "speaker" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
              >
                <Users className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold">Активный докладчик</div>
                  <div className="text-[10px] text-fg-muted">Крупно говорящий + экран</div>
                </div>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-t border-line pt-2.5">
        <div className="text-xs font-medium text-fg">Автоматизация записи и саммари</div>
        <SettingToggleRow
          icon={<CircleDot className="h-3.5 w-3.5 text-rose-400" />}
          title="Автозапуск записи"
          description="Начинать серверную запись автоматически при входе первого участника"
          checked={p.autoStartRecording}
          onChange={p.setAutoStartRecording}
          testId="meeting-modal-auto-start-recording"
        />
        <SettingToggleRow
          icon={<Sparkles className="h-3.5 w-3.5 text-violet-400" />}
          title="Автогенерация саммари"
          description="Автоматически формировать ИИ-итоги встречи по записи или транскрипту"
          checked={p.autoGenerateSummary}
          onChange={p.setAutoGenerateSummary}
          testId="meeting-modal-auto-generate-summary"
        />
        <SettingToggleRow
          icon={<Mail className="h-3.5 w-3.5 text-sky-400" />}
          title="Отправка саммари участникам в почту"
          description={
            p.exchangeConnected
              ? "Отправлять готовые ИИ-итоги участникам на e-mail через Exchange"
              : "Отправлять готовые ИИ-итоги на e-mail участников (требуется подключённый Exchange)"
          }
          checked={p.sendSummaryByEmail}
          onChange={(next) => {
            p.setSendSummaryByEmail(next);
            if (next && !p.autoGenerateSummary) p.setAutoGenerateSummary(true);
          }}
          testId="meeting-modal-send-summary-email"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
        {(
          [
            [
              "Доступ к записи встречи",
              <Film key="f" className="h-3.5 w-3.5 text-sky-400" />,
              "meeting-modal-recording-access",
              "recording-access-user",
              p.recordingAccess,
              p.setRecordingAccess,
              p.recordingAccessUserIds,
              p.setRecordingAccessUserIds,
            ],
            [
              "Доступ к транскрибации и ИИ-итогам",
              <FileText key="t" className="h-3.5 w-3.5 text-violet-400" />,
              "meeting-modal-transcript-access",
              "transcript-access-user",
              p.transcriptAccess,
              p.setTranscriptAccess,
              p.transcriptAccessUserIds,
              p.setTranscriptAccessUserIds,
            ],
          ] as const
        ).map(([lbl, icon, tid, pfx, val, setVal, ids, setIds]) => (
          <div key={tid} className="space-y-1.5">
            <label htmlFor={tid} className="flex items-center gap-1.5 text-xs font-medium text-fg">
              {icon}
              {lbl}
            </label>
            <select
              id={tid}
              data-testid={tid}
              value={val}
              onChange={(e) => setVal(e.target.value as MeetingAccessPolicy)}
              className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-2 text-xs text-fg focus:border-accent focus:outline-none"
            >
              {ACCESS_POLICY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-fg-muted">
              {ACCESS_POLICY_OPTIONS.find((o) => o.value === val)?.hint}
            </p>
            {val === "selected_users" &&
              p.renderSelectedUsersPicker({
                itemTestIdPrefix: pfx,
                selectedIds: ids,
                onChange: setIds,
              })}
          </div>
        ))}
      </div>
    </div>
  );
}
