import { Bot, Megaphone } from "lucide-react";
import { useState } from "react";
import { AdminAiConfigTab } from "./AdminAiConfigTab";
import { AdminReleaseChannelsSection } from "./AdminReleaseChannelsSection";

interface AdminAiTabWrapperProps {
  token: string;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

export function AdminAiTabWrapper({ token, onNotice, onError }: AdminAiTabWrapperProps) {
  const [section, setSection] = useState<"config" | "channels">("config");

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-xl border border-white/[0.08] bg-surface p-1">
        <button
          type="button"
          onClick={() => setSection("config")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            section === "config"
              ? "bg-violet-600 text-white"
              : "text-slate-300 hover:bg-white/[0.06]"
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          Настройки Плюшкина
        </button>
        <button
          type="button"
          onClick={() => setSection("channels")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            section === "channels"
              ? "bg-violet-600 text-white"
              : "text-slate-300 hover:bg-white/[0.06]"
          }`}
        >
          <Megaphone className="h-3.5 w-3.5" />
          Автоканалы обновлений
        </button>
      </div>

      {section === "config" ? (
        <AdminAiConfigTab token={token} onNotice={onNotice} onError={onError} />
      ) : (
        <AdminReleaseChannelsSection token={token} onNotice={onNotice} onError={onError} />
      )}
    </div>
  );
}
