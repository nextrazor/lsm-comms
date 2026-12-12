import type { ReactNode } from "react";

function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`lsm-skeleton rounded-lg ${className}`} />;
}

function SkeletonRegion({ label, testId, className = "", children }: { label: string; testId?: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} data-testid={testId} className={className}>
      {children}
      <span className="sr-only">{label}</span>
    </div>
  );
}

const CHAT_ROWS = [
  { outgoing: false, w1: "w-48", w2: "w-32", avatar: true },
  { outgoing: false, w1: "w-64", w2: "w-44", avatar: false },
  { outgoing: true, w1: "w-52", w2: "w-28", avatar: false },
  { outgoing: false, w1: "w-40", w2: null, avatar: true },
  { outgoing: true, w1: "w-60", w2: "w-36", avatar: false },
  { outgoing: false, w1: "w-56", w2: "w-24", avatar: true },
];

export function ChatMessagesSkeleton({ className = "" }: { className?: string }) {
  return (
    <SkeletonRegion label="Загрузка сообщений..." testId="chat-messages-skeleton" className={`space-y-3 py-3 ${className}`}>
      <div className="flex justify-center pb-1"><SkeletonBlock className="h-5 w-24 rounded-full" /></div>
      {CHAT_ROWS.map((row, idx) => (
        <div key={idx} className={`flex items-end gap-2 ${row.outgoing ? "justify-end" : "justify-start"}`}>
          {!row.outgoing && (row.avatar ? <SkeletonBlock className="h-8 w-8 shrink-0 rounded-full" /> : <div className="w-8 shrink-0" />)}
          <div className={`space-y-1.5 rounded-2xl border px-3.5 py-2.5 ${row.outgoing ? "rounded-br-xs border-sky-500/20 bg-sky-500/10" : "rounded-bl-xs border-white/[0.06] bg-surface/85"}`}>
            <SkeletonBlock className={`h-3 ${row.w1}`} />
            {row.w2 && <SkeletonBlock className={`h-3 ${row.w2}`} />}
            <div className="flex justify-end pt-0.5"><SkeletonBlock className="h-2 w-8 rounded" /></div>
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function ContactsListSkeleton({ count = 6, className = "" }: { count?: number; className?: string }) {
  return (
    <SkeletonRegion label="Загрузка контактов..." testId="contacts-list-skeleton" className={`grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 ${className}`}>
      {Array.from({ length: Math.max(1, count) }, (_, i) => (
        <div key={i} className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface/80 p-4">
          <div className="flex items-center gap-3">
            <SkeletonBlock className="h-11 w-11 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2"><SkeletonBlock className="h-3.5 w-32 rounded" /><SkeletonBlock className="h-2.5 w-40 rounded" /></div>
          </div>
          <div className="flex flex-wrap gap-1.5"><SkeletonBlock className="h-5 w-16 rounded-full" /><SkeletonBlock className="h-5 w-20 rounded-full" /></div>
          <div className="flex items-center gap-2 pt-1"><SkeletonBlock className="h-8 flex-1 rounded-xl" /><SkeletonBlock className="h-8 w-9 rounded-xl" /></div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

const MAIL_SUBJECT_WIDTHS = ["w-3/4", "w-2/3", "w-4/5", "w-1/2", "w-5/6"];
export function MailListSkeleton({ count = 6, className = "" }: { count?: number; className?: string }) {
  return (
    <SkeletonRegion label="Загрузка писем..." testId="mail-list-skeleton" className={`divide-y divide-white/[0.06] ${className}`}>
      {Array.from({ length: Math.max(1, count) }, (_, i) => (
        <div key={i} className="flex items-start gap-3 px-4 py-3.5">
          <SkeletonBlock className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-3"><SkeletonBlock className="h-3.5 w-36 rounded" /><SkeletonBlock className="h-2.5 w-12 shrink-0 rounded" /></div>
            <SkeletonBlock className={`h-3.5 rounded ${MAIL_SUBJECT_WIDTHS[i % MAIL_SUBJECT_WIDTHS.length]!}`} />
            <SkeletonBlock className="h-2.5 w-11/12 rounded" />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

const TABLE_CELL_WIDTHS = ["w-24", "w-32", "w-20", "w-16", "w-28"];
export function AdminTableSkeleton({ rows = 6, cols = 5, className = "" }: { rows?: number; cols?: number; className?: string }) {
  const colCount = Math.max(2, cols);
  return (
    <SkeletonRegion label="Загрузка таблицы..." testId="admin-table-skeleton" className={`overflow-hidden rounded-2xl border border-line bg-surface/80 ${className}`}>
      <div className="flex items-center gap-4 border-b border-line bg-surface-subtle/80 px-4 py-3">
        {Array.from({ length: colCount }, (_, c) => <SkeletonBlock key={c} className={`h-3 rounded ${c === 0 ? "w-36" : "flex-1 max-w-[120px]"}`} />)}
      </div>
      <div className="divide-y divide-white/[0.05]">
        {Array.from({ length: Math.max(1, rows) }, (_, r) => (
          <div key={r} className="flex items-center gap-4 px-4 py-3.5">
            <div className="flex w-44 shrink-0 items-center gap-2.5">
              <SkeletonBlock className="h-8 w-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-1.5"><SkeletonBlock className="h-3 w-28 rounded" /><SkeletonBlock className="h-2.5 w-20 rounded" /></div>
            </div>
            {Array.from({ length: colCount - 1 }, (_, c) => <div key={c} className="flex-1"><SkeletonBlock className={`h-3 rounded ${TABLE_CELL_WIDTHS[(r + c) % TABLE_CELL_WIDTHS.length]!}`} /></div>)}
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}
