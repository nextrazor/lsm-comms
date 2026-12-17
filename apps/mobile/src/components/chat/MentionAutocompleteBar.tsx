import { Ionicons } from "@expo/vector-icons";
import type { ConversationMemberDTO, UserRole } from "@lsm/shared/client";
import { memo, useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

export interface MentionSuggestionItem {
  id: string;
  kind: "all" | "ai" | "user";
  displayName: string;
  insertToken: string;
  subtitle?: string;
  avatarUrl?: string | null;
  isGuest?: boolean;
}

interface MentionAutocompleteBarProps {
  visible: boolean;
  query: string;
  serverUrl: string;
  members: ConversationMemberDTO[];
  currentUserId: string;
  currentUserRole: UserRole;
  isPlushkinDm: boolean;
  onSelect: (insertText: string) => void;
}

export const MentionAutocompleteBar = memo(function MentionAutocompleteBar({
  visible,
  query,
  serverUrl,
  members,
  currentUserId,
  currentUserRole,
  isPlushkinDm,
  onSelect,
}: MentionAutocompleteBarProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const items = useMemo<MentionSuggestionItem[]>(() => {
    if (!visible) return [];
    const q = query.trim().toLowerCase();
    const list: MentionSuggestionItem[] = [];

    if (!isPlushkinDm && ("all".includes(q) || "все".includes(q) || !q)) {
      list.push({
        id: "__all__",
        kind: "all",
        displayName: "@all",
        insertToken: "all",
        subtitle: "Упомянуть всех участников",
      });
    }

    const hasPlushkinMember = members.some(
      (m) =>
        m.userRole === "ai_agent" &&
        (m.displayName.toLowerCase().includes("плюшкин") ||
          (m.email ?? "").toLowerCase().startsWith("plushkin")),
    );

    if (
      !isPlushkinDm &&
      currentUserRole !== "guest" &&
      !hasPlushkinMember &&
      (!q ||
        "плюшкин".includes(q) ||
        "plushkin".includes(q) ||
        "ии".includes(q) ||
        "ai".includes(q))
    ) {
      list.push({
        id: "__ai__",
        kind: "ai",
        displayName: "Плюшкин",
        insertToken: "Плюшкин",
        subtitle: "ИИ-ассистент",
      });
    }

    for (const m of members) {
      if (m.userId === currentUserId) continue;
      if (currentUserRole === "guest" && m.userRole === "ai_agent") continue;
      const isAiMember = m.userRole === "ai_agent";
      if (
        !q ||
        m.displayName.toLowerCase().includes(q) ||
        (m.email ?? "").toLowerCase().includes(q) ||
        (isAiMember && ("ии".includes(q) || "ai".includes(q)))
      ) {
        list.push({
          id: m.userId,
          kind: isAiMember ? "ai" : "user",
          displayName: m.displayName,
          insertToken: m.displayName,
          subtitle: isAiMember ? "ИИ-ассистент" : (m.email ?? undefined),
          avatarUrl: m.avatarUrl,
          isGuest: m.isExternal || m.userRole === "guest",
        });
      }
    }

    return list.slice(0, 12);
  }, [currentUserId, currentUserRole, isPlushkinDm, members, query, visible]);

  if (!visible || items.length === 0) return null;

  return (
    <View style={s.wrap}>
      <ScrollView
        style={s.scroll}
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
      >
        {items.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            onPress={() => onSelect(`@${item.insertToken} `)}
            style={s.row}
          >
            {item.kind === "all" ? (
              <View style={[s.specialAvatar, { backgroundColor: colors.primarySurface }]}>
                <Ionicons name="people" size={16} color={colors.primary} />
              </View>
            ) : item.kind === "ai" ? (
              <View style={[s.specialAvatar, { backgroundColor: colors.accentSoft }]}>
                <Ionicons name="sparkles" size={16} color={colors.accent} />
              </View>
            ) : (
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={item.displayName}
                avatarUrl={item.avatarUrl}
                size={30}
              />
            )}

            <View style={s.meta}>
              <View style={s.nameRow}>
                <Text style={s.name} numberOfLines={1}>
                  {item.displayName}
                </Text>
                {item.isGuest ? (
                  <View style={s.guestPill}>
                    <Text style={s.guestTxt}>Внешний</Text>
                  </View>
                ) : null}
                {item.kind === "ai" ? (
                  <View style={s.aiPill}>
                    <Text style={s.aiTxt}>AI</Text>
                  </View>
                ) : null}
              </View>
              {item.subtitle ? (
                <Text style={s.sub} numberOfLines={1}>
                  {item.subtitle}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
});

const useStyles = createThemedStyles((c) => ({
  wrap: {
    maxHeight: 190,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  scroll: { maxHeight: 180 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 10,
  },
  specialAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  meta: { flex: 1, minWidth: 0 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { fontSize: 14, fontWeight: "600", color: c.text, flexShrink: 1 },
  sub: { fontSize: 11, color: c.textMuted, marginTop: 1 },
  guestPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: c.warnSurface,
  },
  guestTxt: { fontSize: 10, fontWeight: "700", color: c.warnText },
  aiPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: c.accentSoft,
  },
  aiTxt: { fontSize: 10, fontWeight: "700", color: c.accent },
}));
