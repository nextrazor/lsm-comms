import { Loader2, RotateCcw, X } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { markOverlayDismissed, useGuardedModal } from "../../lib/modalDismiss";
import { ModalCloseConfirmDialog } from "./ModalCloseConfirmDialog";

export function useDismissible(
  open: boolean,
  onClose: () => void,
  refs: Array<RefObject<HTMLElement | null>>,
): void {
  const onCloseRef = useRef(onClose);
  const refsRef = useRef(refs);
  onCloseRef.current = onClose;
  refsRef.current = refs;
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent | TouchEvent) => {
      if (
        !(
          e.target instanceof Node &&
          refsRef.current.some((r) => r.current?.contains(e.target as Node))
        )
      ) {
        markOverlayDismissed(e.timeStamp);
        onCloseRef.current();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("touchstart", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("touchstart", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
}

const MODAL_SIZES = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-2xl",
  "2xl": "max-w-3xl",
  "3xl": "max-w-4xl",
} as const;

interface ModalFooterRenderHelpers {
  requestClose: () => void;
}

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  dirty?: boolean;
  confirmCloseTitle?: string;
  confirmCloseMessage?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  headerExtra?: ReactNode;
  footer?: ReactNode | ((helpers: ModalFooterRenderHelpers) => ReactNode);
  children: ReactNode;
  size?: keyof typeof MODAL_SIZES;
  testId?: string;
  closeTestId?: string;
  ariaLabel?: string;
  zIndexClass?: string;
  cinemaDark?: boolean;
  disabled?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  requestCloseRef?: RefObject<(() => void) | null>;
  className?: string;
  bodyClassName?: string;
}

export function Modal({
  open,
  onClose,
  dirty = false,
  confirmCloseTitle,
  confirmCloseMessage,
  title,
  subtitle,
  icon,
  headerExtra,
  footer,
  children,
  size = "md",
  testId,
  closeTestId,
  ariaLabel,
  zIndexClass = "z-50",
  cinemaDark = false,
  disabled = false,
  initialFocusRef,
  requestCloseRef,
  className = "",
  bodyClassName = "p-5 overflow-y-auto lsm-scroll",
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const { confirmOpen, requestClose, cancelClose, confirmDiscard, backdropHandlers } =
    useGuardedModal({
      open,
      dirty,
      disabled,
      onClose,
      containerRef: dialogRef,
      initialFocusRef,
    });

  useEffect(() => {
    if (!requestCloseRef) return;
    requestCloseRef.current = requestClose;
    return () => {
      requestCloseRef.current = null;
    };
  }, [requestClose, requestCloseRef]);

  const syncScrollFade = useCallback(() => {
    const el = bodyRef.current;
    if (!el) return;
    setHasMoreBelow(el.scrollHeight - el.clientHeight - el.scrollTop > 10);
  }, []);

  useEffect(() => {
    if (!open) return;
    const body = bodyRef.current;
    const content = contentRef.current;
    if (!body) return;
    syncScrollFade();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncScrollFade) : null;
    ro?.observe(body);
    if (content) ro?.observe(content);
    const mo =
      typeof MutationObserver !== "undefined" ? new MutationObserver(syncScrollFade) : null;
    mo?.observe(body, { childList: true, subtree: true });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [open, syncScrollFade]);

  if (!open) return null;
  const resolvedFooter = typeof footer === "function" ? footer({ requestClose }) : footer;
  const isFlexContainer = /\b(?:overflow-hidden|flex-col)\b/.test(bodyClassName);
  const innerBodyClass = isFlexContainer
    ? `flex-1 min-h-0 ${bodyClassName}`
    : `${/\bflex\b/.test(bodyClassName) ? "min-h-full " : ""}${bodyClassName.replace(/\b(?:overflow-y-auto|lsm-scroll|flex-1|min-h-0)\b/g, "").trim()}`;
  return (
    <>
      <div
        data-testid={testId}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={ariaLabel ?? (typeof title === "string" ? title : undefined)}
        className={`fixed inset-x-0 top-0 h-[var(--lsm-vh,100dvh)] ${zIndexClass} flex items-center justify-center bg-scrim p-2 sm:p-4 backdrop-blur-sm animate-lsm-fade-in ${cinemaDark ? "lsm-cinema-dark" : ""}`}
        {...backdropHandlers}
      >
        <div
          ref={dialogRef}
          tabIndex={-1}
          className={`animate-lsm-pop flex max-h-[calc(var(--lsm-vh,100dvh)-1rem)] sm:max-h-[min(calc(var(--lsm-vh,100dvh)-2rem),90vh)] w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-fg shadow-2xl focus:outline-none ${MODAL_SIZES[size]} ${className}`}
        >
          {(title || headerExtra) && (
            <div className="flex items-center justify-between gap-2 sm:gap-3 border-b border-line bg-surface-subtle/60 px-3.5 sm:px-5 py-3 sm:py-3.5 shrink-0">
              <div className="flex min-w-0 items-center gap-3">
                {icon && (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-accent-soft text-accent">
                    {icon}
                  </div>
                )}
                <div className="min-w-0">
                  {title && (
                    <h2 className="truncate text-[15px] font-semibold tracking-tight text-fg">
                      {title}
                    </h2>
                  )}
                  {subtitle && (
                    <p className="mt-0.5 truncate text-xs text-fg-secondary">{subtitle}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {headerExtra}
                <button
                  type="button"
                  data-testid={closeTestId}
                  disabled={disabled}
                  onClick={requestClose}
                  aria-label="Закрыть"
                  className="rounded-lg p-1.5 text-fg-muted transition hover:bg-surface-hover hover:text-fg disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
          <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
            <div
              ref={bodyRef}
              onScroll={syncScrollFade}
              className={
                isFlexContainer
                  ? "flex-1 min-h-0 flex flex-col overflow-hidden"
                  : "flex-1 min-h-0 overflow-y-auto lsm-scroll"
              }
            >
              <div ref={contentRef} className={innerBodyClass}>
                {children}
              </div>
            </div>
            {hasMoreBelow && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-surface via-surface/75 to-transparent"
              />
            )}
          </div>
          {resolvedFooter && (
            <div className="border-t border-line bg-surface-subtle/60 px-3.5 sm:px-5 py-3 sm:py-3.5 shrink-0">
              {resolvedFooter}
            </div>
          )}
        </div>
      </div>
      <ModalCloseConfirmDialog
        open={confirmOpen}
        onStay={cancelClose}
        onDiscard={confirmDiscard}
        title={confirmCloseTitle}
        message={confirmCloseMessage}
        cinemaDark={cinemaDark}
      />
    </>
  );
}

const BTN_VARIANTS = {
  primary: "bg-accent hover:bg-accent-hover text-white border-transparent shadow-sm",
  secondary: "bg-surface-elevated hover:bg-surface-hover text-fg border-line-strong",
  ghost: "bg-transparent hover:bg-surface-hover text-fg-muted hover:text-fg border-transparent",
  ghostDanger: "bg-transparent hover:bg-danger/10 text-danger border-transparent",
  danger: "bg-rose-600 hover:bg-rose-500 text-white border-transparent",
  success: "bg-emerald-600 hover:bg-emerald-500 text-white border-transparent",
  /** WCAG AA solid fills (CHAT_THEME_TOKENS.accentFill / liveFill) for chat CTAs on dark surfaces. */
  fill: "bg-accent-fill hover:bg-accent-hover text-white border-transparent shadow-sm",
  live: "bg-live-fill hover:bg-emerald-600 text-white border-transparent shadow-sm",
  /** Secondary pill CTA (e.g. "Подключить") that fills with the accent on hover. */
  soft: "bg-accent-soft hover:bg-accent text-accent hover:text-white border-accent/40",
} as const;
const BTN_SIZES = {
  xs: "px-2 py-1 text-[11px] rounded-lg gap-1",
  sm: "px-3 py-1.5 text-xs rounded-lg gap-1.5",
  md: "px-3.5 py-2 text-xs font-medium rounded-xl gap-2",
  lg: "px-4 py-2.5 text-sm font-medium rounded-xl gap-2",
} as const;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BTN_VARIANTS;
  size?: keyof typeof BTN_SIZES;
  loading?: boolean;
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "secondary",
  size = "sm",
  loading = false,
  icon,
  disabled,
  className = "",
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center border font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : icon}
      {children}
    </button>
  );
}

const CONTROL_CLS =
  "w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm text-fg placeholder:text-fg-muted focus:border-accent focus:outline-none transition disabled:opacity-50";
export function Input({
  className = "",
  ref,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input ref={ref} className={`${CONTROL_CLS} h-9 ${className}`} {...rest} />;
}
export function Textarea({
  className = "",
  ref,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} className={`${CONTROL_CLS} py-2 ${className}`} {...rest} />;
}
export function Select({
  className = "",
  ref,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> }) {
  return (
    <select
      ref={ref}
      className={`${CONTROL_CLS} h-9 min-w-0 max-w-full truncate ${className}`}
      {...rest}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  htmlFor,
  right,
  className = "",
  children,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  right?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`space-y-1 ${className}`}>
      {(label || right) && (
        <div className="flex items-center justify-between gap-2">
          {label && (
            <label htmlFor={htmlFor} className="block text-xs font-medium text-fg-secondary">
              {label}
            </label>
          )}
          {right}
        </div>
      )}
      {children}
      {hint && !error && <p className="text-[11px] text-fg-dim">{hint}</p>}
      {error && <p className="text-[11px] text-rose-400">{error}</p>}
    </div>
  );
}

const BADGE_TONES = {
  neutral: "border-line bg-tint text-fg-secondary",
  accent: "border-accent/35 bg-accent-soft text-sky-300",
  info: "border-cyan-500/35 bg-cyan-500/15 text-cyan-200",
  success: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
  warning: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  danger: "border-rose-500/35 bg-rose-500/15 text-rose-300",
  violet: "border-violet-500/35 bg-violet-500/15 text-violet-300",
} as const;
export function Badge({
  tone = "neutral",
  className = "",
  children,
}: {
  tone?: keyof typeof BADGE_TONES;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${BADGE_TONES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
export function SectionCard({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`rounded-xl border border-line bg-surface-subtle p-3.5 ${className}`}>
      {children}
    </div>
  );
}

export function VolumeSlider({
  value,
  min = 10,
  max = 150,
  step = 5,
  defaultValue = 100,
  onChange,
  label,
  icon,
  ariaLabel,
  hint,
  sliderTestId,
  valueTestId,
  compact = false,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: number;
  onChange: (next: number) => void;
  label: ReactNode;
  icon?: ReactNode;
  ariaLabel?: string;
  hint?: ReactNode;
  sliderTestId?: string;
  valueTestId?: string;
  compact?: boolean;
}) {
  const tone =
    value > 100
      ? "bg-amber-500/20 text-amber-300"
      : value < 100
        ? "bg-sky-500/20 text-sky-300"
        : "bg-tint text-fg-secondary";
  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <div className="flex items-center justify-between gap-2 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5 font-medium">
          {icon}
          {label}
        </span>
        <div className="flex items-center gap-1">
          {value !== defaultValue && (
            <button
              type="button"
              onClick={() => onChange(defaultValue)}
              title={`Сбросить на ${defaultValue}%`}
              className="rounded p-0.5 text-fg-muted hover:text-fg"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            data-testid={valueTestId}
            onClick={() => onChange(defaultValue)}
            title={`Нажмите, чтобы сбросить на ${defaultValue}%`}
            className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold transition ${tone}`}
          >
            {value}%
          </button>
        </div>
      </div>
      <div className="relative flex items-center">
        <span
          aria-hidden="true"
          style={{ left: `${max > min ? ((defaultValue - min) / (max - min)) * 100 : 50}%` }}
          className="pointer-events-none absolute top-1/2 h-2.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg-dim/60"
        />
        <input
          type="range"
          data-testid={sliderTestId}
          aria-label={ariaLabel ?? (typeof label === "string" ? label : "Громкость")}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="relative z-10 h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-tint-strong accent-sky-400"
        />
      </div>
      <div className="relative flex items-center justify-between text-[10px] text-fg-dim tabular-nums">
        <span>{min}%</span>
        {hint ? (
          <span>{hint}</span>
        ) : (
          <span
            style={{ left: `${max > min ? ((defaultValue - min) / (max - min)) * 100 : 50}%` }}
            className="absolute -translate-x-1/2 whitespace-nowrap text-fg-muted"
          >
            {defaultValue}% норма
          </span>
        )}
        <span>{max}%</span>
      </div>
    </div>
  );
}
