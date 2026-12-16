import type { MeetingAccessPolicy } from "@lsm/shared/client";

export const ACCESS_POLICY_OPTIONS: Array<{
  value: MeetingAccessPolicy;
  label: string;
  hint: string;
}> = [
  {
    value: "organizer_only",
    label: "Только организатор",
    hint: "Организатор и администраторы",
  },
  {
    value: "participants",
    label: "Участники встречи",
    hint: "Приглашённые и подключившиеся",
  },
  { value: "all_employees", label: "Все сотрудники", hint: "Любой сотрудник компании" },
  {
    value: "selected_users",
    label: "Выбранные сотрудники",
    hint: "Организатор и список ниже",
  },
];
