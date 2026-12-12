import { useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type RefObject, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronDown, ChevronUp, Loader2, RotateCcw, X } from "lucide-react";
import { useModalA11y } from "../../lib/useModalA11y";

export function useDismissible(open: boolean, onClose: () => void, refs: Array<RefObject<HTMLElement | null>>): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (target && refs.some((r) => r.current?.contains(target))) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("touchstart", onPointer);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("touchstart", onPointer); window.removeEventListener("keydown", onKey); };
  }, [open, refs]);
}

const MODAL_SIZES = { sm: "max-w-sm", md: "max-w-md", lg: "max-w-lg", xl: "max-w-2xl", "2xl": "max-w-3xl", "3xl": "max-w-4xl" } as const;

export interface ModalProps {
  open: boolean; onClose: () => void; title?: ReactNode; subtitle?: ReactNode; icon?: ReactNode;
  headerExtra?: ReactNode; footer?: ReactNode; children: ReactNode; size?: keyof typeof MODAL_SIZES;
  testId?: string; closeTestId?: string; ariaLabel?: string; zIndexClass?: string; cinemaDark?: boolean;
  disabled?: boolean; initialFocusRef?: RefObject<HTMLElement | null>; className?: string; bodyClassName?: string;
}

export function Modal({
  open, onClose, title, subtitle, icon, headerExtra, footer, children, size = "md", testId, closeTestId,
  ariaLabel, zIndexClass = "z-50", cinemaDark = false, disabled = false, initialFocusRef, className = "", bodyClassName = "p-5 overflow-y-auto lsm-scroll",
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, onClose, containerRef: dialogRef, initialFocusRef, disabled });
  if (!open) return null;
  return (
    <div data-testid={testId} role="dialog" aria-modal="true" aria-label={ariaLabel ?? (typeof title === "string" ? title : undefined)}
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-scrim p-4 backdrop-blur-sm animate-lsm-fade-in ${cinemaDark ? "lsm-cinema-dark" : ""}`}
      onClick={(e) => { if (e.target === e.currentTarget && !disabled) onClose(); }}>
      <div ref={dialogRef} className={`animate-lsm-pop flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-fg shadow-2xl ${MODAL_SIZES[size]} ${className}`}>
        {(title || headerExtra) && (
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5 shrink-0">
            <div className="flex min-w-0 items-center gap-2.5">
              {icon && <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">{icon}</div>}
              <div className="min-w-0">
                {title && <h2 className="truncate text-sm font-semibold text-fg">{title}</h2>}
                {subtitle && <p className="truncate text-[11px] text-fg-muted">{subtitle}</p>}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {headerExtra}
              <button type="button" data-testid={closeTestId} disabled={disabled} onClick={onClose} aria-label="Закрыть" className="rounded-lg p-1.5 text-fg-muted transition hover:bg-surface-hover hover:text-fg disabled:opacity-50"><X className="h-4 w-4" /></button>
            </div>
          </div>
        )}
        <div className={`flex-1 min-h-0 ${bodyClassName}`}>{children}</div>
        {footer && <div className="border-t border-line px-5 py-3.5 shrink-0">{footer}</div>}
      </div>
    </div>
  );
}

export interface DrawerProps {
  open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; icon?: ReactNode; headerExtra?: ReactNode;
  children: ReactNode; testId?: string; closeTestId?: string; widthClass?: string; zIndexClass?: string; cinemaDark?: boolean;
}

export function Drawer({ open, onClose, title, subtitle, icon, headerExtra, children, testId, closeTestId, widthClass = "w-full max-w-md", zIndexClass = "z-50", cinemaDark = false }: DrawerProps) {
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y({ open, onClose, containerRef: ref });
  if (!open) return null;
  return (
    <div data-testid={testId} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "Панель"}
      className={`fixed inset-0 ${zIndexClass} flex justify-end bg-scrim/60 backdrop-blur-[2px] ${cinemaDark ? "lsm-cinema-dark" : ""}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`animate-lsm-slide-in-right flex h-full ${widthClass} flex-col border-l border-line-strong bg-surface text-fg shadow-2xl`}>
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 shrink-0">
          <div className="flex min-w-0 items-center gap-2">
            {icon}
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-fg">{title}</h2>
              {subtitle && <p className="truncate text-[11px] text-fg-muted">{subtitle}</p>}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {headerExtra}
            <button type="button" data-testid={closeTestId} onClick={onClose} aria-label="Закрыть" className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg transition"><X className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
      </div>
    </div>
  );
}

const BTN_VARIANTS = {
  primary: "bg-accent hover:bg-accent-hover text-white border-transparent shadow-sm",
  secondary: "bg-surface-elevated hover:bg-surface-hover text-fg border-line-strong",
  ghost: "bg-transparent hover:bg-surface-hover text-fg-muted hover:text-fg border-transparent",
  danger: "bg-rose-600 hover:bg-rose-500 text-white border-transparent",
  success: "bg-emerald-600 hover:bg-emerald-500 text-white border-transparent",
} as const;
const BTN_SIZES = { xs: "px-2 py-1 text-[11px] rounded-lg gap-1", sm: "px-3 py-1.5 text-xs rounded-lg gap-1.5", md: "px-3.5 py-2 text-xs font-medium rounded-xl gap-2", lg: "px-4 py-2.5 text-sm font-medium rounded-xl gap-2" } as const;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BTN_VARIANTS; size?: keyof typeof BTN_SIZES; loading?: boolean; icon?: ReactNode; ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = "secondary", size = "sm", loading = false, icon, disabled, className = "", children, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} className={`inline-flex items-center justify-center border font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`} {...rest}>
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : icon}{children}
    </button>
  );
}

const CONTROL_CLS = "w-full rounded-lg border border-line-strong bg-surface-elevated px-3 py-1.5 text-sm text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none transition disabled:opacity-50";
export function Input({ className = "", ref, ...rest }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) { return <input ref={ref} className={`${CONTROL_CLS} h-9 ${className}`} {...rest} />; }
export function Textarea({ className = "", ref, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) { return <textarea ref={ref} className={`${CONTROL_CLS} py-2 ${className}`} {...rest} />; }
export function Select({ className = "", ref, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> }) { return <select ref={ref} className={`${CONTROL_CLS} h-9 ${className}`} {...rest} />; }

export function Field({ label, hint, error, htmlFor, right, className = "", children }: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; htmlFor?: string; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={`space-y-1 ${className}`}>
      {(label || right) && <div className="flex items-center justify-between gap-2">{label && <label htmlFor={htmlFor} className="block text-xs font-medium text-fg-muted">{label}</label>}{right}</div>}
      {children}
      {hint && !error && <p className="text-[11px] text-fg-dim">{hint}</p>}
      {error && <p className="text-[11px] text-rose-400">{error}</p>}
    </div>
  );
}

const BADGE_TONES = {
  neutral: "border-line bg-tint text-fg-secondary", accent: "border-accent/35 bg-accent-soft text-sky-300", info: "border-cyan-500/35 bg-cyan-500/15 text-cyan-200",
  success: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300", warning: "border-amber-500/35 bg-amber-500/15 text-amber-300", danger: "border-rose-500/35 bg-rose-500/15 text-rose-300", violet: "border-violet-500/35 bg-violet-500/15 text-violet-300",
} as const;
export function Badge({ tone = "neutral", className = "", children }: { tone?: keyof typeof BADGE_TONES; className?: string; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${BADGE_TONES[tone]} ${className}`}>{children}</span>;
}
export function SectionCard({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`rounded-xl border border-line bg-surface-subtle p-3.5 ${className}`}>{children}</div>;
}

export function VolumeSlider({ value, min = 10, max = 150, step = 5, defaultValue = 100, onChange, label, icon, ariaLabel, hint, sliderTestId, valueTestId, compact = false }: {
  value: number; min?: number; max?: number; step?: number; defaultValue?: number; onChange: (next: number) => void;
  label: ReactNode; icon?: ReactNode; ariaLabel?: string; hint?: ReactNode; sliderTestId?: string; valueTestId?: string; compact?: boolean;
}) {
  const tone = value > 100 ? "bg-amber-500/20 text-amber-300" : value < 100 ? "bg-sky-500/20 text-sky-300" : "bg-tint text-fg-secondary";
  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <div className="flex items-center justify-between gap-2 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5 font-medium">{icon}{label}</span>
        <div className="flex items-center gap-1">
          {value !== defaultValue && <button type="button" onClick={() => onChange(defaultValue)} title={`Сбросить на ${defaultValue}%`} className="rounded p-0.5 text-fg-muted hover:text-fg"><RotateCcw className="h-3 w-3" /></button>}
          <button type="button" data-testid={valueTestId} onClick={() => onChange(defaultValue)} title={`Нажмите, чтобы сбросить на ${defaultValue}%`} className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold transition ${tone}`}>{value}%</button>
        </div>
      </div>
      <input type="range" data-testid={sliderTestId} aria-label={ariaLabel ?? (typeof label === "string" ? label : "Громкость")} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-tint-strong accent-sky-400" />
      <div className="flex items-center justify-between text-[10px] text-fg-dim"><span>{min}%</span><span>{hint ?? `${defaultValue}% норма`}</span><span>{max}%</span></div>
    </div>
  );
}

export function MediaSplitButton({ active, disabled, onToggle, onOpenMenu, icon, label, title, testId, menuTestId, menuTitle, menuOpen, dangerWhenInactive = true, direction = "up", children }: {
  active: boolean; disabled?: boolean; onToggle: () => void; onOpenMenu: () => void; icon: ReactNode; label?: string;
  title: string; testId: string; menuTestId: string; menuTitle: string; menuOpen: boolean; dangerWhenInactive?: boolean; direction?: "up" | "down"; children?: ReactNode;
}) {
  const baseCls = active ? "border-line-strong bg-surface-elevated text-fg hover:bg-surface-hover" : dangerWhenInactive ? "border-rose-500/60 bg-rose-600 text-white hover:bg-rose-500" : "border-line-strong bg-surface-elevated text-fg-muted hover:bg-surface-hover";
  return (
    <div className="relative inline-flex items-stretch">
      <button type="button" data-testid={testId} disabled={disabled} onClick={onToggle} title={title} className={`inline-flex h-10 items-center gap-1.5 rounded-l-xl border px-3 text-xs font-medium transition disabled:opacity-50 ${baseCls}`}>
        {icon}{label && <span className="hidden sm:inline">{label}</span>}
      </button>
      <button type="button" data-testid={menuTestId} onClick={onOpenMenu} title={menuTitle} aria-label={menuTitle} aria-expanded={menuOpen} className={`inline-flex h-10 items-center justify-center rounded-r-xl border border-l-0 px-1.5 transition ${baseCls}`}>
        {direction === "up" ? (menuOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />) : <ChevronDown className="h-3.5 w-3.5" />}
      </button>
      {children}
    </div>
  );
}
