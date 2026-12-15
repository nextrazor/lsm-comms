import { BellRing, Server, SlidersHorizontal, User } from "lucide-react";

export type SettingsHubSection = "profile" | "media" | "notifications" | "exchange";

export function SettingsTabBar({
  active,
  onSelect,
  showExchange = true,
}: {
  active: SettingsHubSection;
  onSelect?: (section: SettingsHubSection) => void;
  showExchange?: boolean;
}) {
  if (!onSelect) return null;
  const items: Array<{ id: SettingsHubSection; label: string; Icon: typeof User }> = [
    { id: "profile", label: "Профиль", Icon: User },
    { id: "media", label: "Аудио и видео", Icon: SlidersHorizontal },
    { id: "notifications", label: "Уведомления", Icon: BellRing },
    ...(showExchange ? [{ id: "exchange" as const, label: "Exchange", Icon: Server }] : []),
  ];
  return (
    <div
      data-testid="settings-hub-tabs"
      className="border-b border-line bg-surface-subtle/50 px-3 sm:px-5 py-2 shrink-0 overflow-x-auto lsm-scroll"
    >
      <div className="lsm-segment-track flex w-max min-w-full sm:w-full items-center gap-1 rounded-xl p-1">
        {items.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            data-testid={`settings-hub-tab-${id}`}
            onClick={() => onSelect(id)}
            className={`flex shrink-0 sm:flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold transition ${active === id ? "lsm-segment-active" : "text-fg-muted hover:text-fg"}`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
