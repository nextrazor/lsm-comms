import { Globe, Lock, MessagesSquare } from "lucide-react";
import { SwitchField } from "../ui/Switch";

export interface GroupCreateOptionsValue {
  isBroadcast: boolean;
  isPublic: boolean;
  commentsEnabled: boolean;
  topicsEnabled: boolean;
}

/** Groups start private (Telegram default: join by admin or invite link); channels start public. */
export function defaultGroupCreateOptions(mode: "group" | "channel"): GroupCreateOptionsValue {
  return {
    isBroadcast: true,
    isPublic: mode === "channel",
    commentsEnabled: false,
    topicsEnabled: false,
  };
}

export function toGroupCreatePayload(
  mode: "group" | "channel",
  v: GroupCreateOptionsValue,
): Partial<GroupCreateOptionsValue> {
  return mode === "channel"
    ? { isBroadcast: v.isBroadcast, isPublic: v.isPublic, commentsEnabled: v.commentsEnabled }
    : { isPublic: v.isPublic, topicsEnabled: v.topicsEnabled };
}

const BOX = "space-y-2 rounded-xl border border-line bg-canvas/70 p-3";

function CheckOption(o: {
  testId: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  hint: string;
}) {
  return (
    <SwitchField
      testId={o.testId}
      checked={o.checked}
      onChange={o.onChange}
      label={o.title}
      description={o.hint}
    />
  );
}

/** Privacy / broadcast / forum-topic switches of the "Новая группа" and "Новый канал" forms. */
export function GroupCreateOptions({
  mode,
  value,
  onChange,
}: {
  mode: "group" | "channel";
  value: GroupCreateOptionsValue;
  onChange: (patch: Partial<GroupCreateOptionsValue>) => void;
}) {
  if (mode === "channel") {
    return (
      <div className={BOX}>
        <CheckOption
          testId="channel-broadcast-checkbox"
          checked={value.isBroadcast}
          onChange={(isBroadcast) => onChange({ isBroadcast })}
          title="Режим трансляции (только администраторы пишут)"
          hint="Подписчики смогут читать посты и оставлять реакции"
        />
        <CheckOption
          testId="channel-public-checkbox"
          checked={value.isPublic}
          onChange={(isPublic) => onChange({ isPublic })}
          title="Публичный канал"
          hint="Отображается в каталоге каналов для всех сотрудников"
        />
        <CheckOption
          testId="channel-comments-checkbox"
          checked={value.commentsEnabled}
          onChange={(commentsEnabled) => onChange({ commentsEnabled })}
          title="Включить чаты-обсуждения под постами"
          hint="Подписчики смогут оставлять комментарии к каждому посту канала"
        />
      </div>
    );
  }

  const segments = [
    { id: "private", isPublic: false, label: "Частная", Icon: Lock },
    { id: "public", isPublic: true, label: "Публичная", Icon: Globe },
  ] as const;
  return (
    <div className={BOX} data-testid="group-create-options">
      <div className="text-xs font-medium text-fg">Тип группы</div>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-tint p-1">
        {segments.map(({ id, isPublic, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={value.isPublic === isPublic}
            data-testid={`group-privacy-${id}`}
            onClick={() => onChange({ isPublic })}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition ${value.isPublic === isPublic ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-fg-muted">
        {value.isPublic
          ? "Группу можно найти в каталоге и вступить без приглашения."
          : "Вступить можно только по приглашению администратора или по ссылке-приглашению."}
      </p>
      <div className="flex items-start gap-2 border-t border-line pt-2">
        <MessagesSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-muted" />
        <div className="min-w-0 flex-1">
          <CheckOption
            testId="group-topics-checkbox"
            checked={value.topicsEnabled}
            onChange={(topicsEnabled) => onChange({ topicsEnabled })}
            title="Темы (форум)"
            hint="Обсуждения делятся на отдельные темы, как в Telegram"
          />
        </div>
      </div>
    </div>
  );
}
