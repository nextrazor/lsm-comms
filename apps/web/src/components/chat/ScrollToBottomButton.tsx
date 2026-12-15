import { ChevronDown } from "lucide-react";

interface ScrollToBottomButtonProps {
  visible: boolean;
  unreadCount?: number;
  testId?: string;
  onClick: () => void;
}

export function ScrollToBottomButton({
  visible,
  unreadCount = 0,
  testId = "chat-scroll-to-bottom-btn",
  onClick,
}: ScrollToBottomButtonProps) {
  if (!visible) return null;
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      title="Прокрутить вниз"
      aria-label="Прокрутить вниз"
      className="absolute bottom-4 right-4 z-20 inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface/95 text-fg shadow-lg backdrop-blur-sm transition-all hover:bg-surface-elevated"
    >
      {unreadCount > 0 && (
        <span className="absolute -right-1 -top-2 inline-flex min-w-[20px] items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
      <ChevronDown className="h-5 w-5" />
    </button>
  );
}
