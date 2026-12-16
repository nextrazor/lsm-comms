import type { ConversationSummaryDTO } from "@lsm/shared/client";
import { MessagesSquare } from "lucide-react";
import { useState } from "react";
import { api } from "../../api";
import { InlineConfirm } from "../ui/InlineConfirm";
import { SwitchField } from "../ui/Switch";

export interface GroupTopicsSettingProps {
  token: string;
  conversation: ConversationSummaryDTO;
  canManage: boolean;
  onUpdated: (conversation: ConversationSummaryDTO) => void;
}

/** Group settings: forum-topics toggle that asks for an inline confirmation before applying. */
export function GroupTopicsSetting({
  token,
  conversation,
  canManage,
  onUpdated,
}: GroupTopicsSettingProps) {
  const enabled = Boolean(conversation.topicsEnabled);
  const [pending, setPending] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = async (topicsEnabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.updateConversation(token, conversation.id, { topicsEnabled });
      onUpdated(res.conversation);
      setPending(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройки");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="space-y-2 rounded-xl border border-line bg-surface-subtle p-3"
      data-testid="conv-info-topics-setting"
    >
      <SwitchField
        testId="invite-topics-toggle"
        checked={pending ?? enabled}
        disabled={!canManage || busy}
        onChange={(next) => setPending(next === enabled ? null : next)}
        label={
          <span className="inline-flex items-center gap-1.5">
            <MessagesSquare className="h-3.5 w-3.5 text-fg-muted" /> Темы в группе
          </span>
        }
        description="Сообщения группируются по темам; «Общий чат» хранит прежнюю историю"
      />
      {pending !== null && (
        <div className="flex justify-end border-t border-line pt-2">
          <InlineConfirm
            testId="conv-info-topics-confirm"
            tone={pending ? "accent" : "danger"}
            prompt={pending ? "Включить темы?" : "Выключить темы?"}
            confirmLabel={pending ? "Включить" : "Выключить"}
            busy={busy}
            onConfirm={() => void apply(pending)}
            onCancel={() => setPending(null)}
          />
        </div>
      )}
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </div>
  );
}
