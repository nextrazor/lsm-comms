import type { ChatMessageDTO, PollDTO } from "@lsm/shared/client";

export const mergeFetched = (fetched: ChatMessageDTO[], prev: ChatMessageDTO[]) => {
  if (!prev.length) return fetched;
  const byId = new Map(prev.map((m) => [m.id, m]));
  for (const m of fetched) byId.set(m.id, m);
  return Array.from(byId.values()).sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
};

export const normPoll = (inc: PollDTO, uid: string, prev?: PollDTO | null): PollDTO => ({
  ...inc,
  options: inc.options.map((o) => ({
    ...o,
    votedByMe: Array.isArray(o.voterIds)
      ? o.voterIds.includes(uid)
      : (prev?.options.find((x) => x.id === o.id)?.votedByMe ?? o.votedByMe),
  })),
});

export const applyDeletedPatch = (m: ChatMessageDTO, deletedAt: string): ChatMessageDTO => ({
  ...m,
  content: "",
  deletedAt,
  attachments: [],
  linkPreviews: [],
  poll: null,
  pinnedAt: null,
  personalPinnedAt: null,
});
