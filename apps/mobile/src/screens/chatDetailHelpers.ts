import {
  type ChatFolderDTO,
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  isPlushkinDm,
  type PollDTO,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import { Linking } from "react-native";
import { mobileApi } from "../api";

export interface StagedMediaFile {
  id: string;
  uri: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  kind: "image" | "video" | "file";
}

export const mergeFetched = (
  fetched: ChatMessageDTO[],
  prev: ChatMessageDTO[],
): ChatMessageDTO[] => {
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

export function sortConversationsForList(list: ConversationSummaryDTO[]): ConversationSummaryDTO[] {
  return [...list].sort((a, b) => {
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    if (a.isPinned && b.isPinned) {
      const aOrder = typeof a.pinOrder === "number" ? a.pinOrder : Number.MAX_SAFE_INTEGER;
      const bOrder = typeof b.pinOrder === "number" ? b.pinOrder : Number.MAX_SAFE_INTEGER;
      if (aOrder !== bOrder) return aOrder - bOrder;
    }
    const aTs = Date.parse(a.lastMessage?.createdAt ?? a.createdAt);
    const bTs = Date.parse(b.lastMessage?.createdAt ?? b.createdAt);
    return bTs - aTs;
  });
}

export function doesConversationMatchFolder(
  conv: ConversationSummaryDTO,
  folder: ChatFolderDTO,
): boolean {
  if (folder.conversationIds.includes(conv.id)) return true;
  if (conv.type !== "meeting" && folder.includeTypes?.includes(conv.type)) return true;
  return false;
}

export function formatTypingSummary(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0] ?? "Кто-то"} печатает...`;
  return `${names[0] ?? "Кто-то"} и ещё ${names.length - 1} печатают...`;
}

export function extractReplyDeletedAt(
  replyTo: ChatMessageDTO["replyTo"],
  allById?: ReadonlyMap<string, ChatMessageDTO>,
): string | null {
  if (!replyTo) return null;
  if ("deletedAt" in replyTo && typeof replyTo.deletedAt === "string" && replyTo.deletedAt) {
    return replyTo.deletedAt;
  }
  const live = allById?.get(replyTo.id);
  if (live?.deletedAt) return live.deletedAt;
  if (replyTo.type === "text" && !replyTo.content.trim()) return "deleted";
  return null;
}

/** Own message counts as read once the peer's read marker reaches its timestamp (DM ticks). */
export function isMessageReadByPeer(
  msg: Pick<ChatMessageDTO, "senderId" | "createdAt">,
  currentUserId: string,
  peerLastReadAt: string | null,
): boolean {
  if (msg.senderId !== currentUserId || !peerLastReadAt) return false;
  return Date.parse(peerLastReadAt) >= Date.parse(msg.createdAt);
}

export function hasAiMentionTrigger(content: string): boolean {
  return /(?:^|\s)@(?:плюшкин|plushkin)\b/i.test(content);
}

export function getConversationDisplayTitle(conv: ConversationSummaryDTO): string {
  if (isPlushkinDm(conv)) return "Плюшкин — ИИ-ассистент";
  return conv.title?.trim() || conv.peerUser?.displayName || "Беседа";
}

function classifyMediaKind(
  mime: string,
  name: string,
  explicitType?: string,
): StagedMediaFile["kind"] {
  if (explicitType === "image" || mime.startsWith("image/")) return "image";
  if (explicitType === "video" || mime.startsWith("video/")) return "video";
  const lower = name.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|heic|avif)$/i.test(lower)) return "image";
  if (/\.(mp4|mov|webm|m4v|mkv)$/i.test(lower)) return "video";
  return "file";
}

function mapPickerAssets(assets: ImagePicker.ImagePickerAsset[]): StagedMediaFile[] {
  return assets.map((asset, idx) => {
    const fallbackName =
      asset.type === "video" ? `video-${Date.now()}-${idx}.mp4` : `photo-${Date.now()}-${idx}.jpg`;
    const name = asset.fileName?.trim() || asset.uri.split("/").pop() || fallbackName;
    const mimeType =
      asset.mimeType?.trim() || (asset.type === "video" ? "video/mp4" : "image/jpeg");
    return {
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      uri: asset.uri,
      name,
      mimeType,
      sizeBytes: typeof asset.fileSize === "number" ? asset.fileSize : undefined,
      kind: classifyMediaKind(mimeType, name, asset.type ?? undefined),
    };
  });
}

export async function pickGalleryMedia(compressImages: boolean): Promise<StagedMediaFile[]> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    throw new Error("Нет доступа к галерее устройства");
  }
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    selectionLimit: 10,
    quality: compressImages ? 0.72 : 1,
  });
  if (res.canceled || !res.assets?.length) return [];
  return mapPickerAssets(res.assets);
}

export async function captureCameraMedia(compressImages: boolean): Promise<StagedMediaFile[]> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) {
    throw new Error("Нет доступа к камере устройства");
  }
  const res = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images", "videos"],
    quality: compressImages ? 0.75 : 1,
  });
  if (res.canceled || !res.assets?.length) return [];
  return mapPickerAssets(res.assets);
}

export async function pickDocumentFiles(): Promise<StagedMediaFile[]> {
  try {
    const picked = await File.pickFileAsync(undefined, undefined);
    const items = Array.isArray(picked) ? picked : [picked];
    return items.slice(0, 10).map((f, idx) => {
      const name = f.name || `file-${Date.now()}-${idx}`;
      const mimeType = f.type || "application/octet-stream";
      return {
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        uri: f.uri,
        name,
        mimeType,
        sizeBytes: typeof f.size === "number" ? f.size : undefined,
        kind: classifyMediaKind(mimeType, name),
      };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/cancel/i.test(msg)) return [];
    throw err;
  }
}

export async function shareOrDownloadRemoteFile(url: string, fileName: string): Promise<void> {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, "_") || `file-${Date.now()}`;
  try {
    const target = new File(Paths.cache, `${Date.now()}-${safeName}`);
    const downloaded = await File.downloadFileAsync(url, target, { idempotent: true });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(downloaded.uri, { dialogTitle: fileName });
      return;
    }
  } catch {
    // Fallback to opening authenticated URL in system handler
  }
  await Linking.openURL(url);
}

export async function createGroupOrChannelWithAvatar(params: {
  serverUrl: string;
  token: string;
  mode: "group" | "channel";
  title: string;
  description?: string;
  tags?: string[];
  memberIds: string[];
  isPublic?: boolean;
  topicsEnabled?: boolean;
  isBroadcast?: boolean;
  commentsEnabled?: boolean;
  avatarFile?: StagedMediaFile | null;
}): Promise<ConversationSummaryDTO> {
  const { serverUrl, token, mode, avatarFile } = params;
  const res =
    mode === "group"
      ? await mobileApi.createGroup(serverUrl, token, {
          title: params.title,
          description: params.description,
          tags: params.tags,
          memberIds: params.memberIds,
          isPublic: params.isPublic ?? false,
          topicsEnabled: params.topicsEnabled ?? false,
        })
      : await mobileApi.createChannel(serverUrl, token, {
          title: params.title,
          description: params.description,
          tags: params.tags,
          isPublic: params.isPublic,
          isBroadcast: params.isBroadcast,
          commentsEnabled: params.commentsEnabled,
          memberIds: params.memberIds,
        });
  if (!avatarFile) return res.conversation;
  try {
    const up = await mobileApi.uploadConversationAvatar(serverUrl, token, res.conversation.id, {
      uri: avatarFile.uri,
      name: avatarFile.name,
      type: avatarFile.mimeType,
    });
    return up.conversation;
  } catch {
    return res.conversation;
  }
}

export function deriveChatFeedMetadata(
  messages: ChatMessageDTO[],
  serverPinned: ChatMessageDTO[],
): {
  pinnedMessages: ChatMessageDTO[];
  allMessagesById: Map<string, ChatMessageDTO>;
  latestAiId: string | null;
} {
  const byPinId = new Map<string, ChatMessageDTO>();
  for (const m of serverPinned) byPinId.set(m.id, m);
  const allMessagesById = new Map<string, ChatMessageDTO>();
  let latestAiId: string | null = null;
  for (const m of messages) {
    allMessagesById.set(m.id, m);
    if ((m.pinnedAt || m.personalPinnedAt) && !m.deletedAt) byPinId.set(m.id, m);
    if ((m.senderRole === "ai_agent" || m.type === "ai_summary") && !m.deletedAt) {
      latestAiId = m.id;
    }
  }
  const pinnedMessages = Array.from(byPinId.values()).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  return { pinnedMessages, allMessagesById, latestAiId };
}
