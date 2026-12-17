import type {
  ConversationMemberDTO,
  MemberRole,
  MuteConversationMemberInput,
} from "@lsm/shared/client";
import type { IoniconName } from "../ui";

export interface MemberActionSheetSpecItem {
  label: string;
  subtitle?: string;
  icon: IoniconName;
  tone?: "default" | "primary" | "danger";
  onPress: () => void;
}

const ASSIGNABLE_ROLES: ReadonlyArray<{ role: MemberRole; label: string }> = [
  { role: "admin", label: "Администратор" },
  { role: "moderator", label: "Модератор" },
  { role: "member", label: "Участник" },
  { role: "readonly", label: "Только чтение" },
];

export function buildMemberActionSheetItems(params: {
  member: ConversationMemberDTO;
  activeMuteLabel: string | null;
  canManageMembers: boolean;
  onProfile: () => void;
  onOpenRoles: () => void;
  onOpenMute: () => void;
  onRemove: () => void;
}): MemberActionSheetSpecItem[] {
  const { member, activeMuteLabel, canManageMembers } = params;
  return [
    {
      label: "Профиль",
      subtitle: member.email || undefined,
      icon: "person-outline",
      onPress: params.onProfile,
    },
    ...(canManageMembers
      ? [{ label: "Изменить роль…", icon: "shield-outline" as const, onPress: params.onOpenRoles }]
      : []),
    {
      label: activeMuteLabel ? "Мут (активен)…" : "Замутить в чате…",
      subtitle: activeMuteLabel ?? undefined,
      icon: "notifications-off-outline",
      onPress: params.onOpenMute,
    },
    ...(canManageMembers
      ? [
          {
            label: "Удалить из чата",
            icon: "person-remove-outline" as const,
            tone: "danger" as const,
            onPress: params.onRemove,
          },
        ]
      : []),
  ];
}

export function buildRoleActionSheetItems(
  currentRole: MemberRole,
  onSelectRole: (role: MemberRole) => void,
): MemberActionSheetSpecItem[] {
  return ASSIGNABLE_ROLES.filter((r) => r.role !== currentRole).map((r) => ({
    label: r.label,
    icon: "shield-checkmark-outline",
    onPress: () => onSelectRole(r.role),
  }));
}

export function buildMuteActionSheetItems(
  activeMuteLabel: string | null,
  onApplyMute: (payload: MuteConversationMemberInput) => void,
): MemberActionSheetSpecItem[] {
  return [
    ...(activeMuteLabel
      ? [
          {
            label: "Снять мут",
            icon: "notifications-outline" as const,
            tone: "primary" as const,
            onPress: () => onApplyMute({ unmute: true }),
          },
        ]
      : []),
    {
      label: "На 15 минут",
      icon: "time-outline",
      onPress: () => onApplyMute({ durationMinutes: 15 }),
    },
    {
      label: "На 1 час",
      icon: "time-outline",
      onPress: () => onApplyMute({ durationMinutes: 60 }),
    },
    {
      label: "На 24 часа",
      icon: "calendar-outline",
      onPress: () => onApplyMute({ durationMinutes: 1440 }),
    },
    {
      label: "Навсегда",
      icon: "ban-outline",
      tone: "danger",
      onPress: () => onApplyMute({ forever: true }),
    },
  ];
}
