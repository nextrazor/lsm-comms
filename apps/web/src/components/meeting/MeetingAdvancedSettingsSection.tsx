import {
  formatRecurrenceSummary,
  ISO_WEEKDAY_SHORT_RU,
  type MeetingAccessPolicy,
  type MeetingRecurrenceRule,
  type PublicUser,
  type RecordingLayout,
  type RecordingMode,
  type RecurrenceEndType,
} from "@lsm/shared/client";
import {
  ChevronDown,
  Film,
  Globe,
  Layers,
  Lock,
  Repeat,
  Shield,
  SlidersHorizontal,
} from "lucide-react";
import type { ReactNode } from "react";
import { getIsoDowFromDateStr } from "../../lib/dateTime";
import { SelectedUsersPicker } from "../ui/ContactChipPicker";
import { MeetingRecordingSettingsSection } from "./MeetingRecordingSettingsSection";
import { MeetingSettingToggleRow } from "./MeetingSettingToggleRow";

export type UiRecurrencePreset = "none" | "daily" | "weekdays" | "weekly" | "biweekly" | "monthly";

export interface MeetingAdvancedAccordionState {
  adv: boolean;
  rec: boolean;
  sec: boolean;
  recSet: boolean;
  spec: boolean;
}

function SubSectionHeader({
  testId,
  expanded,
  onToggle,
  icon,
  title,
  collapsedStatus,
}: {
  testId: string;
  expanded: boolean;
  onToggle: () => void;
  icon: ReactNode;
  title: string;
  collapsedStatus?: string | null;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-expanded={expanded}
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition hover:bg-tint/60 cursor-pointer"
    >
      <div className="flex shrink-0 items-center gap-2 text-xs font-medium text-fg-secondary">
        {icon}
        <span>{title}</span>
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
        {!expanded && collapsedStatus && (
          <span className="truncate text-[11px] text-fg-muted" title={collapsedStatus}>
            {collapsedStatus}
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </div>
    </button>
  );
}

export interface MeetingAdvancedSettingsSectionProps {
  isScheduled: boolean;
  dateStr: string;
  timezone: string;
  scheduledIsoPreview: string | null;
  exp: MeetingAdvancedAccordionState;
  onToggleSection: (key: keyof MeetingAdvancedAccordionState) => void;
  advChips: string[];
  builtRecurrence: MeetingRecurrenceRule | null;
  recurrencePreset: UiRecurrencePreset;
  setRecurrencePreset: (v: UiRecurrencePreset) => void;
  recurrenceInterval: number;
  setRecurrenceInterval: (v: number) => void;
  recurrenceWeekdays: number[];
  setRecurrenceWeekdays: (fn: (prev: number[]) => number[]) => void;
  recurrenceEndType: RecurrenceEndType;
  setRecurrenceEndType: (v: RecurrenceEndType) => void;
  recurrenceUntilDate: string;
  setRecurrenceUntilDate: (v: string) => void;
  recurrenceCount: number;
  setRecurrenceCount: (v: number) => void;
  allowExternalGuests: boolean;
  setAllowExternalGuests: (v: boolean) => void;
  lobbyEnabled: boolean;
  setLobbyEnabled: (v: boolean) => void;
  breakoutRoomsEnabled: boolean;
  setBreakoutRoomsEnabled: (v: boolean) => void;
  moderatorUserIds: string[];
  onChangeModeratorIds: (nextIds: string[]) => void;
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
}

export function MeetingAdvancedSettingsSection(p: MeetingAdvancedSettingsSectionProps) {
  const securitySummary = !p.allowExternalGuests
    ? "Только сотрудники"
    : p.lobbyEnabled
      ? "Гости через лобби"
      : "Гости по ссылке";
  const recordingSummaryParts = [
    p.recordingMode === "audio_only" ? "Только звук" : "Видео + звук",
    ...(p.autoStartRecording ? ["Автозапись"] : []),
    ...(p.autoGenerateSummary ? ["ИИ-саммари"] : []),
    ...(p.sendSummaryByEmail ? ["Саммари на почту"] : []),
    ...(p.recordingAccess !== "participants" || p.transcriptAccess !== "participants"
      ? ["Доступ огр."]
      : []),
  ];
  const recordingSummary = recordingSummaryParts.join(" · ");
  const specialSummaryParts = [
    ...(p.breakoutRoomsEnabled ? ["Залы вкл"] : []),
    ...(p.moderatorUserIds.length > 0 ? [`Модераторы: ${p.moderatorUserIds.length}`] : []),
  ];
  const specialSummary = specialSummaryParts.length > 0 ? specialSummaryParts.join(" · ") : null;

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface-subtle/75">
      <button
        type="button"
        data-testid="meeting-modal-advanced-toggle"
        aria-expanded={p.exp.adv}
        onClick={() => p.onToggleSection("adv")}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-tint cursor-pointer"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-accent" />
            <span>Дополнительные настройки</span>
          </div>
          {!p.exp.adv &&
            (p.advChips.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {p.advChips.map((chip) => (
                  <span
                    key={chip}
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-fg-secondary"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-accent/80" />
                    <span>{chip}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="truncate text-xs text-fg-muted">
                Повторение, доступ гостей, запись, сессионные залы и модераторы
              </p>
            ))}
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${p.exp.adv ? "rotate-180" : ""}`}
        />
      </button>

      {p.exp.adv && (
        <div className="divide-y divide-line/70 border-t border-line bg-surface/40">
          {p.isScheduled && (
            <div>
              <SubSectionHeader
                testId="meeting-modal-section-recurrence-toggle"
                expanded={p.exp.rec}
                onToggle={() => p.onToggleSection("rec")}
                icon={<Repeat className="h-3.5 w-3.5 shrink-0 text-accent" />}
                title="Повторение"
                collapsedStatus={
                  p.builtRecurrence
                    ? formatRecurrenceSummary(p.builtRecurrence, p.scheduledIsoPreview, p.timezone)
                    : "Однократно"
                }
              />
              {p.exp.rec && (
                <div className="space-y-3 px-4 pb-4 pt-1">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <select
                      data-testid="meeting-modal-recurrence-freq"
                      aria-label="Частота повторения"
                      value={p.recurrencePreset}
                      onChange={(e) => {
                        const n = e.target.value as UiRecurrencePreset;
                        p.setRecurrencePreset(n);
                        if (n === "biweekly") p.setRecurrenceInterval(2);
                        else if (n === "weekly" || n === "daily" || n === "monthly") {
                          p.setRecurrenceInterval(1);
                        }
                        if (
                          (n === "weekly" || n === "biweekly") &&
                          p.recurrenceWeekdays.length === 0
                        ) {
                          p.setRecurrenceWeekdays(() => [getIsoDowFromDateStr(p.dateStr)]);
                        }
                      }}
                      className={`h-9 w-full rounded-xl border border-line-strong bg-surface pl-3 pr-8 text-xs font-medium text-fg focus:border-accent focus:outline-none ${
                        p.recurrencePreset === "none" ||
                        p.recurrencePreset === "weekdays" ||
                        p.recurrencePreset === "biweekly"
                          ? "sm:col-span-2"
                          : ""
                      }`}
                    >
                      <option value="none">Не повторять (однократно)</option>
                      <option value="daily">Ежедневно</option>
                      <option value="weekdays">По будням (Пн–Пт)</option>
                      <option value="weekly">Еженедельно</option>
                      <option value="biweekly">Раз в 2 недели</option>
                      <option value="monthly">Ежемесячно</option>
                    </select>
                    {p.recurrencePreset !== "none" &&
                      p.recurrencePreset !== "weekdays" &&
                      p.recurrencePreset !== "biweekly" && (
                        <div className="flex h-9 items-center justify-between gap-2 rounded-xl border border-line-strong bg-surface px-3 text-xs text-fg-secondary">
                          <span className="shrink-0 text-fg-muted">Интервал</span>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              max={52}
                              data-testid="meeting-modal-recurrence-interval"
                              aria-label="Интервал повторения"
                              value={p.recurrenceInterval}
                              onChange={(e) =>
                                p.setRecurrenceInterval(Math.max(1, Number(e.target.value) || 1))
                              }
                              className="w-12 rounded-lg border border-line bg-surface-subtle px-2 py-0.5 text-center text-xs font-medium text-fg tabular-nums focus:border-accent focus:outline-none"
                            />
                            <span className="text-fg-muted">
                              {p.recurrencePreset === "daily"
                                ? "дн."
                                : p.recurrencePreset === "weekly"
                                  ? "нед."
                                  : "мес."}
                            </span>
                          </div>
                        </div>
                      )}
                  </div>
                  {(p.recurrencePreset === "weekly" || p.recurrencePreset === "biweekly") && (
                    <div className="space-y-1.5">
                      <span className="block text-[11px] font-medium text-fg-muted">
                        Дни недели
                      </span>
                      <div className="grid grid-cols-7 gap-1.5">
                        {[1, 2, 3, 4, 5, 6, 7].map((dow) => {
                          const active = p.recurrenceWeekdays.includes(dow);
                          return (
                            <button
                              key={dow}
                              type="button"
                              aria-pressed={active}
                              data-testid={`meeting-modal-weekday-${dow}`}
                              onClick={() =>
                                p.setRecurrenceWeekdays((prev) =>
                                  prev.includes(dow)
                                    ? prev.length === 1
                                      ? prev
                                      : prev.filter((d) => d !== dow)
                                    : [...prev, dow].sort((a, b) => a - b),
                                )
                              }
                              className={`h-9 rounded-lg text-xs font-medium transition cursor-pointer ${
                                active
                                  ? "bg-accent text-white shadow-xs"
                                  : "border border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover hover:text-fg"
                              }`}
                            >
                              {ISO_WEEKDAY_SHORT_RU[dow]}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {p.recurrencePreset !== "none" && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <select
                        data-testid="meeting-modal-recurrence-end"
                        aria-label="Условие окончания повторений"
                        value={p.recurrenceEndType}
                        onChange={(e) =>
                          p.setRecurrenceEndType(e.target.value as RecurrenceEndType)
                        }
                        className={`h-9 w-full rounded-xl border border-line-strong bg-surface pl-3 pr-8 text-xs font-medium text-fg focus:border-accent focus:outline-none ${
                          p.recurrenceEndType === "never" ? "sm:col-span-2" : ""
                        }`}
                      >
                        <option value="never">Повторять бессрочно</option>
                        <option value="until">Повторять до даты</option>
                        <option value="count">Ограничить числом повторений</option>
                      </select>
                      {p.recurrenceEndType === "until" && (
                        <input
                          type="date"
                          data-testid="meeting-modal-recurrence-until"
                          aria-label="Дата окончания повторений"
                          value={p.recurrenceUntilDate}
                          min={p.dateStr}
                          onChange={(e) => p.setRecurrenceUntilDate(e.target.value)}
                          className="h-9 w-full rounded-xl border border-line-strong bg-surface px-3 text-xs text-fg focus:border-accent focus:outline-none"
                        />
                      )}
                      {p.recurrenceEndType === "count" && (
                        <div className="flex h-9 items-center justify-between gap-2 rounded-xl border border-line-strong bg-surface px-3 text-xs text-fg-secondary">
                          <input
                            type="number"
                            min={1}
                            max={365}
                            data-testid="meeting-modal-recurrence-count"
                            aria-label="Количество встреч в серии"
                            value={p.recurrenceCount}
                            onChange={(e) =>
                              p.setRecurrenceCount(Math.max(1, Number(e.target.value) || 1))
                            }
                            className="w-16 rounded-lg border border-line bg-surface-subtle px-2 py-0.5 text-center text-xs font-medium text-fg tabular-nums focus:border-accent focus:outline-none"
                          />
                          <span className="text-fg-muted">встреч в серии</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <SubSectionHeader
              testId="meeting-modal-section-security-toggle"
              expanded={p.exp.sec}
              onToggle={() => p.onToggleSection("sec")}
              icon={<Globe className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />}
              title="Безопасность и доступ"
              collapsedStatus={securitySummary}
            />
            {p.exp.sec && (
              <div className="space-y-2 px-4 pb-3.5 pt-1">
                <MeetingSettingToggleRow
                  testId="meeting-modal-allow-external"
                  checked={p.allowExternalGuests}
                  onChange={(checked) => {
                    p.setAllowExternalGuests(checked);
                    if (!checked) p.setLobbyEnabled(false);
                  }}
                  title="Разрешить подключение внешних участников по ссылке"
                  description={
                    p.allowExternalGuests
                      ? "Клиенты и подрядчики смогут войти в браузере по ссылке без корпоративного аккаунта"
                      : "Доступ только для авторизованных сотрудников компании"
                  }
                />
                {p.allowExternalGuests ? (
                  <MeetingSettingToggleRow
                    testId="meeting-modal-lobby"
                    checked={p.lobbyEnabled}
                    onChange={p.setLobbyEnabled}
                    activeTrackClass="bg-amber-500"
                    focusRingClass="peer-focus-visible:ring-amber-400"
                    icon={<Shield className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />}
                    title="Комната ожидания (лобби)"
                    description="Внешние гости ждут ручного подтверждения от организатора перед входом в комнату"
                  />
                ) : (
                  <div className="flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                    <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                    <span>
                      Внешние гости при переходе по ссылке получат отказ — потребуется вход в
                      корпоративный аккаунт.
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <SubSectionHeader
              testId="meeting-modal-section-recording-toggle"
              expanded={p.exp.recSet}
              onToggle={() => p.onToggleSection("recSet")}
              icon={
                <Film className="h-3.5 w-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" />
              }
              title="Запись и доступ к материалам"
              collapsedStatus={recordingSummary}
            />
            {p.exp.recSet && (
              <MeetingRecordingSettingsSection
                recordingMode={p.recordingMode}
                setRecordingMode={p.setRecordingMode}
                recordingLayout={p.recordingLayout}
                setRecordingLayout={p.setRecordingLayout}
                autoStartRecording={p.autoStartRecording}
                setAutoStartRecording={p.setAutoStartRecording}
                autoGenerateSummary={p.autoGenerateSummary}
                setAutoGenerateSummary={p.setAutoGenerateSummary}
                sendSummaryByEmail={p.sendSummaryByEmail}
                setSendSummaryByEmail={p.setSendSummaryByEmail}
                exchangeConnected={p.exchangeConnected}
                recordingAccess={p.recordingAccess}
                setRecordingAccess={p.setRecordingAccess}
                recordingAccessUserIds={p.recordingAccessUserIds}
                setRecordingAccessUserIds={p.setRecordingAccessUserIds}
                transcriptAccess={p.transcriptAccess}
                setTranscriptAccess={p.setTranscriptAccess}
                transcriptAccessUserIds={p.transcriptAccessUserIds}
                setTranscriptAccessUserIds={p.setTranscriptAccessUserIds}
                users={p.users}
                currentUserId={p.currentUserId}
                renderSelectedUsersPicker={({ itemTestIdPrefix, selectedIds, onChange }) => (
                  <SelectedUsersPicker
                    itemTestIdPrefix={itemTestIdPrefix}
                    users={p.users}
                    excludeIds={[p.currentUserId]}
                    selectedIds={selectedIds}
                    onChange={onChange}
                    maxHeightClass="max-h-28"
                  />
                )}
              />
            )}
          </div>

          <div>
            <SubSectionHeader
              testId="meeting-modal-special-settings-toggle"
              expanded={p.exp.spec}
              onToggle={() => p.onToggleSection("spec")}
              icon={<Layers className="h-3.5 w-3.5 shrink-0 text-sky-500 dark:text-sky-400" />}
              title="Сессионные залы и модераторы"
              collapsedStatus={specialSummary}
            />
            {p.exp.spec && (
              <div className="space-y-2.5 px-4 pb-3.5 pt-1">
                <MeetingSettingToggleRow
                  testId="meeting-modal-breakout-enabled"
                  checked={p.breakoutRoomsEnabled}
                  onChange={p.setBreakoutRoomsEnabled}
                  icon={<Layers className="h-3.5 w-3.5 text-sky-500 dark:text-sky-400" />}
                  title="Сессионные залы (разбиение по комнатам)"
                  description="Позволяет ведущим и модераторам делить участников на отдельные комнаты во время встречи"
                />
                <div className="space-y-2 rounded-xl border border-line/70 bg-surface px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-fg">
                      <Shield className="h-3.5 w-3.5 text-violet-500 dark:text-violet-400" />
                      Модераторы встречи
                    </span>
                    <span className="text-[11px] text-fg-muted">
                      {p.moderatorUserIds.length > 0
                        ? p.users
                            .filter((u) => p.moderatorUserIds.includes(u.id))
                            .map((u) => u.displayName)
                            .slice(0, 2)
                            .join(", ") +
                          (p.moderatorUserIds.length > 2
                            ? ` +${p.moderatorUserIds.length - 2}`
                            : "")
                        : "Только организатор"}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-muted">
                    Модераторы могут управлять микрофонами, лобби, записью и сессионными залами.
                  </p>
                  <SelectedUsersPicker
                    itemTestIdPrefix="special-moderators-user"
                    users={p.users}
                    excludeIds={[p.currentUserId]}
                    selectedIds={p.moderatorUserIds}
                    maxHeightClass="max-h-28"
                    onChange={p.onChangeModeratorIds}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
