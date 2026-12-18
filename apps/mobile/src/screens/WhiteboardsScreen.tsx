import {
  type ConversationSummaryDTO,
  type MeetingSummary,
  WHITEBOARD_TRASH_RETENTION_DAYS,
  type WhiteboardFolderColor,
  type WhiteboardFolderDTO,
  type WhiteboardListScope,
  type WhiteboardSummaryDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, FlatList, RefreshControl, View } from "react-native";
import { mobileApi } from "../api";
import type { WorkspaceTabToastInput } from "../components/WorkspaceTabBody";
import {
  MobileWhiteboardCard,
  MobileWhiteboardsToolbar,
} from "../components/whiteboard/MobileWhiteboardCards";
import { MobileWhiteboardCreateSheet } from "../components/whiteboard/MobileWhiteboardCreateSheet";
import { MobileWhiteboardModal } from "../components/whiteboard/MobileWhiteboardModal";
import {
  WhiteboardFolderEditSheet,
  WhiteboardFolderPickerSheet,
} from "../components/whiteboard/WhiteboardFolderModals";
import { usePendingWhiteboardSlug } from "../hooks/mobileWhiteboardNav";
import { SPACING, useAppTheme } from "../theme";
import { createThemedStyles, EmptyState, PERF_FLATLIST_PROPS } from "../ui";

export interface WhiteboardsScreenProps {
  serverUrl: string;
  token: string;
  conversations: ConversationSummaryDTO[];
  onJoinMeeting: (meeting: MeetingSummary) => void;
  onToast?: (toast: WorkspaceTabToastInput) => void;
}

export function WhiteboardsScreen({
  serverUrl,
  token,
  conversations,
  onJoinMeeting,
  onToast,
}: WhiteboardsScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [boards, setBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const [folders, setFolders] = useState<WhiteboardFolderDTO[]>([]);
  const [trashCount, setTrashCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<WhiteboardListScope>("all");
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [activeBoard, setActiveBoard] = useState<WhiteboardSummaryDTO | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [folderSheetOpen, setFolderSheetOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<WhiteboardFolderDTO | null>(null);
  const [pendingMoveBoardId, setPendingMoveBoardId] = useState<string | null>(null);
  const [savingFolder, setSavingFolder] = useState(false);
  const [movePickerBoard, setMovePickerBoard] = useState<WhiteboardSummaryDTO | null>(null);
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const loadRequestIdRef = useRef(0);

  const isTrash = scope === "trash";
  const activeRealFolderId =
    selectedFolderId && selectedFolderId !== "unfiled" ? selectedFolderId : null;

  const loadFolders = useCallback(async () => {
    if (!token) return;
    try {
      const res = await mobileApi.listWhiteboardFolders(serverUrl, token);
      setFolders(res.folders);
      setTrashCount(res.trashCount);
    } catch {
      /* keep existing folders on transient error */
    }
  }, [serverUrl, token]);

  const loadBoards = useCallback(
    async (silent = false) => {
      if (!token) return;
      const requestId = ++loadRequestIdRef.current;
      if (!silent) setLoading(true);
      try {
        const res = await mobileApi.listWhiteboards(serverUrl, token, {
          scope,
          folderId: scope === "trash" ? undefined : selectedFolderId,
          q: search.trim() || undefined,
        });
        if (requestId !== loadRequestIdRef.current) return;
        setBoards(res.whiteboards);
        if (typeof res.trashCount === "number") setTrashCount(res.trashCount);
      } catch (e) {
        if (requestId !== loadRequestIdRef.current) return;
        onToastRef.current?.(e instanceof Error ? e.message : "Не удалось загрузить доски");
      } finally {
        if (requestId === loadRequestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [serverUrl, token, scope, selectedFolderId, search],
  );

  const refreshAll = useCallback(
    async (silent = true) => {
      await Promise.all([loadBoards(silent), loadFolders()]);
    },
    [loadBoards, loadFolders],
  );

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);

  const handleOpenSlug = useCallback(
    (slug: string) => {
      if (!token) return;
      void mobileApi
        .getWhiteboardBySlug(serverUrl, token, slug)
        .then((res) => {
          setActiveBoard(res.whiteboard);
          void refreshAll(true);
        })
        .catch((e) => {
          onToastRef.current?.(e instanceof Error ? e.message : "Доска не найдена");
        });
    },
    [serverUrl, token, refreshAll],
  );

  usePendingWhiteboardSlug(handleOpenSlug);

  const handleCreate = async (input: {
    title?: string;
    templateId: WhiteboardTemplateId;
    folderId: string | null;
  }) => {
    if (creating) return;
    setCreating(true);
    try {
      const res = await mobileApi.createWhiteboard(serverUrl, token, input);
      setActiveBoard(res.whiteboard);
      setCreateOpen(false);
      void refreshAll(true);
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : "Не удалось создать доску");
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = useCallback(
    async (boardId: string, boardTitle: string) => {
      try {
        await mobileApi.restoreWhiteboard(serverUrl, token, boardId);
        await refreshAll(true);
        onToastRef.current?.({ title: `Доска «${boardTitle}» восстановлена`, kind: "success" });
      } catch (e) {
        onToastRef.current?.(e instanceof Error ? e.message : "Не удалось восстановить доску");
      }
    },
    [refreshAll, serverUrl, token],
  );

  const handleDelete = (b: WhiteboardSummaryDTO) => {
    Alert.alert(
      "Переместить доску в корзину?",
      `«${b.title}» будет храниться в корзине ${WHITEBOARD_TRASH_RETENTION_DAYS} дней, затем удалится навсегда.`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "В корзину",
          style: "destructive",
          onPress: () => {
            void mobileApi
              .deleteWhiteboard(serverUrl, token, b.id)
              .then(async () => {
                await refreshAll(true);
                onToastRef.current?.({
                  title: `Доска «${b.title}» перемещена в корзину`,
                  body: `Автоудаление через ${WHITEBOARD_TRASH_RETENTION_DAYS} дней`,
                  kind: "info",
                  durationMs: 10_000,
                  actionLabel: "Отменить",
                  onAction: () => {
                    void handleRestore(b.id, b.title);
                  },
                });
              })
              .catch((e) => {
                onToastRef.current?.(e instanceof Error ? e.message : "Не удалось удалить доску");
              });
          },
        },
      ],
    );
  };

  const handlePermanentDelete = (b: WhiteboardSummaryDTO) => {
    Alert.alert(
      "Удалить доску навсегда?",
      `«${b.title}» и все её файлы будут удалены безвозвратно.`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить навсегда",
          style: "destructive",
          onPress: () => {
            void mobileApi
              .permanentlyDeleteWhiteboard(serverUrl, token, b.id)
              .then(async () => {
                await refreshAll(true);
                onToastRef.current?.({
                  title: `Доска «${b.title}» удалена навсегда`,
                  kind: "success",
                });
              })
              .catch((e) => {
                onToastRef.current?.(e instanceof Error ? e.message : "Не удалось удалить доску");
              });
          },
        },
      ],
    );
  };

  const handleEmptyTrash = () => {
    Alert.alert("Очистить корзину?", "Все доски в корзине будут удалены безвозвратно.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Очистить",
        style: "destructive",
        onPress: () => {
          void mobileApi
            .emptyWhiteboardTrash(serverUrl, token)
            .then(async (res) => {
              await refreshAll(true);
              onToastRef.current?.({
                title:
                  res.deletedCount > 0 ? `Корзина очищена (${res.deletedCount})` : "Корзина пуста",
                kind: "success",
              });
            })
            .catch((e) => {
              onToastRef.current?.(e instanceof Error ? e.message : "Не удалось очистить корзину");
            });
        },
      },
    ]);
  };

  const handleMoveToFolder = async (boardId: string, folderId: string | null) => {
    try {
      await mobileApi.moveWhiteboardToFolder(serverUrl, token, boardId, { folderId });
      await refreshAll(true);
      const target = folderId ? folders.find((f) => f.id === folderId)?.name : null;
      onToastRef.current?.({
        title: target ? `Доска перемещена в «${target}»` : "Доска убрана из папки",
        kind: "success",
      });
    } catch (e) {
      onToastRef.current?.(e instanceof Error ? e.message : "Не удалось переместить доску");
    }
  };

  const handleSaveFolder = async (input: { name: string; color: WhiteboardFolderColor }) => {
    setSavingFolder(true);
    try {
      if (editingFolder) {
        const res = await mobileApi.updateWhiteboardFolder(
          serverUrl,
          token,
          editingFolder.id,
          input,
        );
        setFolders(res.folders);
        setFolderSheetOpen(false);
        setEditingFolder(null);
        await loadBoards(true);
      } else {
        const res = await mobileApi.createWhiteboardFolder(serverUrl, token, input);
        setFolders(res.folders);
        setFolderSheetOpen(false);
        if (pendingMoveBoardId) {
          const targetBoardId = pendingMoveBoardId;
          setPendingMoveBoardId(null);
          await mobileApi.moveWhiteboardToFolder(serverUrl, token, targetBoardId, {
            folderId: res.folder.id,
          });
          await refreshAll(true);
        }
      }
    } catch (e) {
      onToastRef.current?.(e instanceof Error ? e.message : "Не удалось сохранить папку");
    } finally {
      setSavingFolder(false);
    }
  };

  const handleDeleteFolder = (folder: WhiteboardFolderDTO) => {
    Alert.alert(
      `Удалить папку «${folder.name}»?`,
      "Сами доски не удалятся — они останутся в разделе «Все».",
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить",
          style: "destructive",
          onPress: () => {
            void mobileApi
              .deleteWhiteboardFolder(serverUrl, token, folder.id)
              .then(async (res) => {
                setFolders(res.folders);
                setFolderSheetOpen(false);
                setEditingFolder(null);
                if (selectedFolderId === folder.id) setSelectedFolderId(null);
                await loadBoards(true);
                onToastRef.current?.({ title: `Папка «${folder.name}» удалена`, kind: "success" });
              })
              .catch((e) => {
                onToastRef.current?.(e instanceof Error ? e.message : "Не удалось удалить папку");
              });
          },
        },
      ],
    );
  };

  return (
    <View style={s.root} testID="mobile-whiteboards-screen">
      <MobileWhiteboardsToolbar
        isTrash={isTrash}
        boardsCount={boards.length}
        trashCount={trashCount}
        search={search}
        scope={scope}
        folders={folders}
        selectedFolderId={selectedFolderId}
        onSearchChange={setSearch}
        onScopeChange={setScope}
        onSelectFolder={setSelectedFolderId}
        onEditFolder={(folder) => {
          setEditingFolder(folder);
          setPendingMoveBoardId(null);
          setFolderSheetOpen(true);
        }}
        onCreateFolder={() => {
          setEditingFolder(null);
          setPendingMoveBoardId(null);
          setFolderSheetOpen(true);
        }}
        onOpenCreateBoard={() => setCreateOpen(true)}
        onQuickCreateTemplate={(templateId, title) =>
          void handleCreate({ title, templateId, folderId: activeRealFolderId })
        }
        onEmptyTrash={handleEmptyTrash}
      />

      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={boards}
        keyExtractor={(b) => b.id}
        contentContainerStyle={s.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void refreshAll(true);
            }}
            tintColor={colors.accent}
          />
        }
        ListEmptyComponent={
          loading ? null : isTrash ? (
            <EmptyState
              icon="trash-outline"
              tone="slate"
              title="Корзина пуста"
              description={`Удалённые доски хранятся ${WHITEBOARD_TRASH_RETENTION_DAYS} дней, затем удаляются навсегда.`}
            />
          ) : (
            <EmptyState
              icon="easel-outline"
              tone="emerald"
              title="Досок пока нет"
              description="Создайте новую доску или выберите шаблон выше."
              primaryAction={{
                label: "Создать доску",
                icon: "add",
                onPress: () => setCreateOpen(true),
              }}
            />
          )
        }
        renderItem={({ item }) => (
          <MobileWhiteboardCard
            item={item}
            isTrash={isTrash}
            onOpen={setActiveBoard}
            onMoveFolder={setMovePickerBoard}
            onDelete={handleDelete}
            onRestore={(board) => void handleRestore(board.id, board.title)}
            onPermanentDelete={handlePermanentDelete}
          />
        )}
      />

      <MobileWhiteboardCreateSheet
        visible={createOpen}
        folders={folders}
        defaultFolderId={activeRealFolderId}
        creating={creating}
        onClose={() => setCreateOpen(false)}
        onSubmit={(input) => void handleCreate(input)}
      />

      <WhiteboardFolderEditSheet
        visible={folderSheetOpen}
        folder={editingFolder}
        saving={savingFolder}
        onClose={() => {
          setFolderSheetOpen(false);
          setEditingFolder(null);
          setPendingMoveBoardId(null);
        }}
        onSave={(input) => void handleSaveFolder(input)}
        onDelete={handleDeleteFolder}
      />

      <WhiteboardFolderPickerSheet
        visible={Boolean(movePickerBoard)}
        board={movePickerBoard}
        folders={folders}
        onClose={() => setMovePickerBoard(null)}
        onPickFolder={(boardId, folderId) => void handleMoveToFolder(boardId, folderId)}
        onCreateFolder={(boardId) => {
          setEditingFolder(null);
          setPendingMoveBoardId(boardId);
          setFolderSheetOpen(true);
        }}
      />

      <MobileWhiteboardModal
        visible={Boolean(activeBoard)}
        serverUrl={serverUrl}
        token={token}
        board={activeBoard}
        conversations={conversations}
        onClose={() => {
          setActiveBoard(null);
          void refreshAll(true);
        }}
        onJoinMeeting={onJoinMeeting}
        onToast={(msg) => onToast?.(msg)}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  list: { padding: SPACING.md, gap: SPACING.xs, flexGrow: 1 },
}));
