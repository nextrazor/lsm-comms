export function LsmLogoMark({
  className = "h-8 w-8",
  iconClassName = "h-4 w-4",
}: {
  className?: string;
  iconClassName?: string;
}) {
  return (
    <div
      className={`inline-flex shrink-0 items-center justify-center rounded-lg bg-[var(--lsm-accent)] text-white ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={iconClassName}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect x="3" y="5.5" width="12.5" height="13" rx="3" stroke="currentColor" strokeWidth="2" />
        <path
          d="M15.5 10.2L20.1 7.6C20.8 7.2 21.5 7.7 21.5 8.5V15.5C21.5 16.3 20.8 16.8 20.1 16.4L15.5 13.8"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
