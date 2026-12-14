import type { ExchangeContactDTO, ExchangeEmailAddressDTO, PublicUser } from "@lsm/shared/client";
import { Clock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ContactPickerModal, RecipientPickerInput } from "./RecipientPickerInput";

export function MailComposeScheduleTrigger({
  sending,
  onScheduleSend,
}: {
  sending: boolean;
  onScheduleSend: (scheduledAtIso: string) => void;
}) {
  const [schedOpen, setSchedOpen] = useState(false);
  const [customDt, setCustomDt] = useState("");
  const schedRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!schedOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!schedRef.current?.contains(e.target as Node)) setSchedOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSchedOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [schedOpen]);
  const pickPreset = (d: Date) => {
    setSchedOpen(false);
    onScheduleSend(d.toISOString());
  };
  const nextMorning = (daysAhead: number) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    d.setHours(9, 0, 0, 0);
    return d;
  };
  const daysToMonday = (8 - new Date().getDay()) % 7 || 7;
  return (
    <div ref={schedRef} className="relative flex">
      <button
        type="button"
        data-testid="mail-compose-schedule-btn"
        disabled={sending}
        onClick={() => setSchedOpen((v) => !v)}
        title="Отправить позже"
        aria-label="Отправить позже"
        className="inline-flex items-center justify-center rounded-r-xl border-l border-white/20 bg-accent px-2 py-1.5 text-white hover:bg-accent-hover disabled:opacity-50 transition"
      >
        <Clock className="h-3.5 w-3.5" />
      </button>
      {schedOpen && (
        <div
          data-testid="mail-compose-schedule-popover"
          className="absolute bottom-10 right-0 z-30 w-60 rounded-xl border border-white/10 bg-surface-elevated p-2 shadow-2xl space-y-1 text-xs"
        >
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Отложить отправку
          </div>
          <button
            type="button"
            onClick={() => pickPreset(new Date(Date.now() + 3600_000))}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
          >
            <span>Через 1 час</span>
          </button>
          <button
            type="button"
            onClick={() => pickPreset(nextMorning(1))}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
          >
            <span>Завтра утром</span>
            <span className="text-[11px] text-slate-400">09:00</span>
          </button>
          <button
            type="button"
            onClick={() => pickPreset(nextMorning(daysToMonday))}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
          >
            <span>В понедельник</span>
            <span className="text-[11px] text-slate-400">09:00</span>
          </button>
          <div className="border-t border-white/[0.08] pt-1.5 space-y-1.5">
            <input
              type="datetime-local"
              value={customDt}
              onChange={(e) => setCustomDt(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-canvas px-2 py-1 text-[11px] text-slate-100 focus:border-sky-500/60 focus:outline-none"
            />
            <button
              type="button"
              disabled={!customDt || Date.parse(customDt) <= Date.now() + 30_000}
              onClick={() => pickPreset(new Date(customDt))}
              className="w-full rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-40 transition"
            >
              Запланировать
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export interface MailComposeRecipientsProps {
  toList: string[];
  ccList: string[];
  bccList: string[];
  showCc: boolean;
  showBcc: boolean;
  contacts: PublicUser[];
  recentContacts: ExchangeEmailAddressDTO[];
  contactModalTarget: "to" | "cc" | "bcc" | null;
  onSearchGal?: (q: string) => Promise<ExchangeContactDTO[]>;
  onChangeTo: (next: string[]) => void;
  onChangeCc: (next: string[]) => void;
  onChangeBcc: (next: string[]) => void;
  onShowCc: () => void;
  onShowBcc: () => void;
  onOpenContactModal: (target: "to" | "cc" | "bcc") => void;
  onCloseContactModal: () => void;
  onConfirmContacts: (target: "to" | "cc" | "bcc", picked: string[]) => void;
}

export function MailComposeRecipients({
  toList,
  ccList,
  bccList,
  showCc,
  showBcc,
  contacts,
  recentContacts,
  contactModalTarget,
  onSearchGal,
  onChangeTo,
  onChangeCc,
  onChangeBcc,
  onShowCc,
  onShowBcc,
  onOpenContactModal,
  onCloseContactModal,
  onConfirmContacts,
}: MailComposeRecipientsProps) {
  return (
    <>
      <div className="space-y-2">
        <RecipientPickerInput
          label="Кому"
          emails={toList}
          onChange={onChangeTo}
          contacts={contacts}
          recentContacts={recentContacts}
          onSearchGal={onSearchGal}
          testId="mail-compose-to"
          pickerBtnTestId="mail-compose-to-contacts-btn"
          headerExtra={
            (!showCc || !showBcc) && (
              <div className="flex items-center gap-1 text-[11px]">
                {!showCc && (
                  <button
                    type="button"
                    data-testid="mail-compose-show-cc-btn"
                    onClick={onShowCc}
                    className="rounded-md px-1.5 py-0.5 font-medium text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
                  >
                    + Копия
                  </button>
                )}
                {!showBcc && (
                  <button
                    type="button"
                    data-testid="mail-compose-show-bcc-btn"
                    onClick={onShowBcc}
                    className="rounded-md px-1.5 py-0.5 font-medium text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
                  >
                    + Скрытая
                  </button>
                )}
              </div>
            )
          }
          onOpenContactModal={() => onOpenContactModal("to")}
        />

        {showCc && (
          <RecipientPickerInput
            label="Копия (CC)"
            emails={ccList}
            onChange={onChangeCc}
            contacts={contacts}
            recentContacts={recentContacts}
            onSearchGal={onSearchGal}
            testId="mail-compose-cc"
            pickerBtnTestId="mail-compose-cc-contacts-btn"
            onOpenContactModal={() => onOpenContactModal("cc")}
          />
        )}
        {showBcc && (
          <RecipientPickerInput
            label="Скрытая копия (BCC)"
            emails={bccList}
            onChange={onChangeBcc}
            contacts={contacts}
            recentContacts={recentContacts}
            onSearchGal={onSearchGal}
            testId="mail-compose-bcc"
            pickerBtnTestId="mail-compose-bcc-contacts-btn"
            onOpenContactModal={() => onOpenContactModal("bcc")}
          />
        )}
      </div>

      <ContactPickerModal
        open={contactModalTarget !== null}
        targetField={contactModalTarget ?? "to"}
        contacts={contacts}
        alreadySelected={
          contactModalTarget === "cc" ? ccList : contactModalTarget === "bcc" ? bccList : toList
        }
        alreadySelectedByTarget={{ to: toList, cc: ccList, bcc: bccList }}
        onClose={onCloseContactModal}
        onConfirm={onConfirmContacts}
      />
    </>
  );
}
