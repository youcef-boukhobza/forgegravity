import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArchiveRestore,
  CheckSquare,
  FolderTree,
  MessageSquare,
  PanelLeftClose,
  Plus,
  Search,
  Square,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, type BackendMessage, type ChatSummary } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { FileExplorer } from "@/components/ide/FileExplorer";
import { ChatActivityIndicator } from "@/components/chat/ChatActivityIndicator";
import { GlassButton } from "@/components/ui/GlassButton";
import { scaleIn } from "@/lib/motion";
import { useAppStore, type ChatMessageItem, type ToolCallEntry } from "@/store/appStore";

type DateGroupKey = "today" | "yesterday" | "last_7_days" | "older";

function classifyChatDate(iso: string): DateGroupKey {
  const date = new Date(iso);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const start7Days = startToday - 7 * 86_400_000;
  const ts = date.getTime();
  if (Number.isNaN(ts) || ts >= startToday) return "today";
  if (ts >= startYesterday) return "yesterday";
  if (ts >= start7Days) return "last_7_days";
  return "older";
}

export function hydrateMessages(rows: BackendMessage[]): ChatMessageItem[] {
  const items: ChatMessageItem[] = [];
  for (const row of rows) {
    if (row.role === "user") {
      items.push({
        id: `m_${row.id}`,
        role: "user",
        content: row.content,
      });
    } else if (row.role === "system") {
      items.push({
        id: `m_${row.id}`,
        role: "assistant",
        content: row.content,
        isStreaming: false,
      });
    } else if (row.role === "assistant") {
      let parsedTools: ToolCallEntry[] = [];
      if (row.tool_calls_json) {
        try {
          const raw = JSON.parse(row.tool_calls_json) as Array<{
            function?: { name?: string; arguments?: Record<string, unknown> };
          }>;
          parsedTools = raw.map((tc, idx) => ({
            callId: `hist_${row.id}_${idx}`,
            name: tc.function?.name ?? "tool",
            args: tc.function?.arguments ?? {},
            result: null,
            error: null,
            status: "success" as const,
          }));
        } catch {
          parsedTools = [];
        }
      }
      items.push({
        id: `m_${row.id}`,
        role: "assistant",
        content: row.content,
        toolCalls: parsedTools,
        isStreaming: false,
        snapshotSha: row.snapshot_sha ?? null,
        ...(row.thinking ? { thinking: row.thinking } : {}),
        ...(row.thinking_ms != null ? { thinkingMs: row.thinking_ms } : {}),
      });
    } else if (row.role === "tool") {
      const last = items[items.length - 1];
      if (last && last.role === "assistant" && last.toolCalls && last.toolCalls.length > 0) {
        const pending = last.toolCalls.find((tc) => tc.result === null && tc.error === null);
        if (pending) {
          if (row.content.startsWith("Error:") || row.content.startsWith("Rejected:")) {
            pending.error = row.content;
            pending.status = "error";
          } else {
            pending.result = row.content;
            pending.status = "success";
            if (pending.name === "edit_file") {
              try {
                const parsed = JSON.parse(row.content) as {
                  path?: string;
                  old_content?: string;
                  new_content?: string;
                  diff?: string;
                  applied?: boolean;
                };
                if (parsed.path && parsed.old_content !== undefined && parsed.new_content !== undefined) {
                  pending.diffApproval = {
                    path: parsed.path,
                    oldContent: parsed.old_content,
                    newContent: parsed.new_content,
                    diff: parsed.diff ?? "",
                    status: parsed.applied ? "applied" : "rejected",
                  };
                }
              } catch {
                // ignore non-JSON
              }
            }
          }
        }
      }
    }
  }
  return items;
}

export function ChatSidebar() {
  const { t, i18n } = useTranslation();
  const {
    chats,
    activeChatId,
    activeProject,
    selectedModel,
    sidebarOpen,
    setSidebarOpen,
    setChats,
    setActiveChatId,
    setActiveChatModel,
    setMessages,
    setIsStreaming,
    setAgentStatus,
    setPinnedFiles,
    clearMessages,
  } = useAppStore();
  const chatStates = useAppStore((s) => s.chatStates);

  const [sidebarTab, setSidebarTab] = useState<"chats" | "files">("chats");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [confirmTarget, setConfirmTarget] = useState<
    | { type: "single"; chat: ChatSummary }
    | { type: "multi"; ids: number[] }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  // Auto-collapse sidebar on viewports < 1024px and expand when >= 1024px
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    setSidebarOpen(!mq.matches);
    const onChange = (evt: MediaQueryListEvent) => {
      setSidebarOpen(!evt.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [setSidebarOpen]);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (confirmTarget) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [confirmTarget]);

  const refreshChats = async () => {
    try {
      const list = await api.listChats(activeProject?.id ?? null);
      setChats(list);
    } catch {
      // ignore background refresh error
    }
  };

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter((c) => c.title.toLowerCase().includes(q));
  }, [chats, searchQuery]);

  const groupedChats = useMemo(() => {
    const groups: Record<DateGroupKey, ChatSummary[]> = {
      today: [],
      yesterday: [],
      last_7_days: [],
      older: [],
    };
    for (const chat of filteredChats) {
      groups[classifyChatDate(chat.updated_at || chat.created_at)].push(chat);
    }
    return groups;
  }, [filteredChats]);

  const handleNewChat = async () => {
    const state = useAppStore.getState();
    if (state.isStreaming) {
      forgeWs.send({ type: "cancel", chat_id: state.activeChatId ?? 0 });
    }
    try {
      const created = await api.createChat(
        activeProject?.id ?? null,
        t("sidebar.untitled"),
        selectedModel || undefined
      );
      setActiveChatId(created.id);
      setActiveChatModel(created.model);
      setPinnedFiles([]);
      clearMessages();
      await refreshChats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    }
  };

  const handleSelectChat = async (chat: ChatSummary) => {
    const state = useAppStore.getState();
    if (state.isStreaming) {
      forgeWs.send({ type: "cancel", chat_id: state.activeChatId ?? 0 });
    }
    try {
      const [rows, files] = await Promise.all([
        api.getChatMessages(chat.id),
        api.listChatFiles(chat.id).catch(() => []),
      ]);
      const runtime = useAppStore.getState().chatStates[chat.id];
      const hydrated = hydrateMessages(rows);
      const liveAssistant = runtime?.messages.at(-1);
      if (runtime?.isStreaming && liveAssistant?.role === "assistant") {
        const existingIndex = hydrated.findIndex((message) => message.id === liveAssistant.id);
        if (existingIndex < 0) hydrated.push(liveAssistant);
        else hydrated[existingIndex] = liveAssistant;
      }
      setActiveChatId(chat.id);
      setActiveChatModel(chat.model);
      setMessages(hydrated);
      setIsStreaming(runtime?.isStreaming ?? false);
      setAgentStatus(runtime?.agentStatus ?? "idle", runtime?.agentStatusDetail);
      setPinnedFiles(files.filter((f) => f.pinned).map((f) => f.path));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    }
  };

  const toggleSelectId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allFilteredSelected =
    filteredChats.length > 0 && filteredChats.every((c) => selectedIds.includes(c.id));

  const handleToggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredChats.map((c) => c.id));
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmTarget) return;
    setDeleting(true);
    try {
      if (confirmTarget.type === "single") {
        const deletedId = confirmTarget.chat.id;
        await api.deleteChat(deletedId);
        if (activeChatId === deletedId) {
          setActiveChatId(null);
          setActiveChatModel(null);
          clearMessages();
        }
        setSelectedIds((prev) => prev.filter((id) => id !== deletedId));
        toast.success(t("sidebar.deleted_toast"));
      } else {
        const ids = confirmTarget.ids;
        await api.bulkDeleteChats(ids);
        if (activeChatId && ids.includes(activeChatId)) {
          setActiveChatId(null);
          setActiveChatModel(null);
          clearMessages();
        }
        setSelectedIds([]);
        toast.success(t("sidebar.deleted_multi_toast", { count: ids.length }));
      }
      setConfirmTarget(null);
      await refreshChats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setDeleting(false);
    }
  };

  const formatChatTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return new Intl.DateTimeFormat(i18n.language, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
    } catch {
      return "";
    }
  };

  if (!sidebarOpen) return null;

  const groupOrder: DateGroupKey[] = ["today", "yesterday", "last_7_days", "older"];

  return (
    <>
      <div
        aria-hidden="true"
        onClick={() => setSidebarOpen(false)}
        className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
      />
      <aside
        aria-label={t("sidebar.title")}
        className="glass-surface fixed top-3 bottom-3 start-3 z-50 flex w-72 shrink-0 flex-col overflow-y-auto p-3 !rounded-2xl lg:sticky lg:top-0 lg:bottom-auto lg:z-20 lg:ms-3 lg:mb-3 lg:h-full"
      >
        {/* Top New Chat + Collapse */}
        <div className="flex items-center gap-2">
          <GlassButton
            variant="primary"
            size="sm"
            onClick={() => void handleNewChat()}
            className="flex-1 justify-center"
          >
            <Plus className="h-4 w-4" />
            <span>{t("sidebar.new_chat")}</span>
          </GlassButton>
          <GlassButton
            variant="ghost"
            size="icon"
            onClick={() => setSidebarOpen(false)}
            aria-label={t("sidebar.collapse")}
            title={t("sidebar.collapse")}
            className="h-8 w-8 shrink-0"
          >
            <PanelLeftClose className="h-4 w-4" />
          </GlassButton>
        </div>

        {/* IDE Sidebar Tabs: Chats | File Explorer */}
        <div
          role="tablist"
          aria-label={t("sidebar.title")}
          className="mt-2.5 grid grid-cols-2 border-b border-white/10"
        >
          <button
            type="button"
            role="tab"
            data-testid="sidebar-tab-chats"
            aria-selected={sidebarTab === "chats"}
            onClick={() => setSidebarTab("chats")}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 py-2 text-[12px] font-medium whitespace-nowrap transition ${
              sidebarTab === "chats" ? "text-white" : "text-[#9CA3AF] hover:text-[#E8EAED]"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
            <span className="forge-btn-label">{t("ide.tab_chats")}</span>
          </button>
          <button
            type="button"
            role="tab"
            data-testid="sidebar-tab-files"
            aria-selected={sidebarTab === "files"}
            onClick={() => setSidebarTab("files")}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 py-2 text-[12px] font-medium whitespace-nowrap transition ${
              sidebarTab === "files" ? "text-white" : "text-[#9CA3AF] hover:text-[#E8EAED]"
            }`}
          >
            <FolderTree className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
            <span className="forge-btn-label">{t("ide.tab_files")}</span>
          </button>
        </div>

        {sidebarTab === "files" ? (
          <div className="mt-3 flex min-h-0 flex-1 flex-col">
            <FileExplorer />
          </div>
        ) : (
          <>
            {/* Search input */}
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute top-1/2 start-3 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("sidebar.search_placeholder")}
                aria-label={t("sidebar.search_placeholder")}
                className="h-9 w-full rounded-xl border border-white/10 bg-white/[0.04] ps-8 pe-3 text-[12.5px] text-[#E8EAED] placeholder:text-[#6B7280] outline-none transition focus:border-[#FF7A45]/60"
              />
            </div>

        {/* Multi-select controls */}
        {filteredChats.length > 0 && (
          <div className="mt-2.5 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2 text-[11.5px]">
            <button
              type="button"
              onClick={handleToggleSelectAll}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[#9CA3AF] transition hover:bg-white/[0.06] hover:text-white"
            >
              {allFilteredSelected ? (
                <CheckSquare className="h-3.5 w-3.5 text-[#FF7A45]" />
              ) : (
                <Square className="h-3.5 w-3.5" />
              )}
              <span>
                {allFilteredSelected ? t("sidebar.deselect_all") : t("sidebar.select_all")}
              </span>
            </button>

            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmTarget({ type: "multi", ids: selectedIds })}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#F87171]/15 px-2 py-1 font-medium text-[#FCA5A5] transition hover:bg-[#F87171]/25"
              >
                <Trash2 className="h-3 w-3" />
                <span>{t("sidebar.delete_selected", { count: selectedIds.length })}</span>
              </button>
            )}
          </div>
        )}

        {/* Chat groups */}
        <div className="mt-2 flex-1 space-y-4 overflow-y-auto pe-1">
          {filteredChats.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-[#6B7280]">
              {chats.length === 0 ? t("sidebar.no_chats") : t("sidebar.no_matches")}
            </div>
          ) : (
            groupOrder.map((groupKey) => {
              const items = groupedChats[groupKey];
              if (items.length === 0) return null;
              return (
                <div key={groupKey} className="space-y-1">
                  <h3 className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                    {t(`sidebar.groups.${groupKey}`)}
                  </h3>
                  <ul className="space-y-1">
                    {items.map((chat) => {
                      const isActive = activeChatId === chat.id;
                      const isChecked = selectedIds.includes(chat.id);
                      const displayTitle = (chat.title || t("sidebar.untitled")).slice(0, 40);

                      return (
                        <li
                          key={chat.id}
                          className={`group flex items-center gap-1.5 rounded-xl border px-2 py-1.5 transition ${
                            isActive
                              ? "border-[#FF7A45]/45 bg-[#FF7A45]/12"
                              : "border-transparent hover:border-white/10 hover:bg-white/[0.05]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectId(chat.id)}
                            aria-label={displayTitle}
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-white/20 accent-[#FF7A45]"
                          />

                          <button
                            type="button"
                            onClick={() => void handleSelectChat(chat)}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-start"
                          >
                            <MessageSquare
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isActive ? "text-[#FF7A45]" : "text-[#9CA3AF]"
                              }`}
                            />
                            <ChatActivityIndicator
                              isRunning={chatStates[chat.id]?.isStreaming ?? false}
                              pendingApprovals={chatStates[chat.id]?.pendingApprovals.length ?? 0}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[12.5px] font-medium text-[#E8EAED]">
                                {displayTitle}
                              </p>
                              <p className="font-mono text-[10.5px] text-[#6B7280]">
                                {formatChatTime(chat.updated_at || chat.created_at)}
                              </p>
                            </div>
                          </button>

                          {chat.compressed_backup && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await api.uncompressChat(chat.id);
                                  const refreshed = await api.listChats(activeProject?.id ?? null);
                                  setChats(refreshed);
                                  if (activeChatId === chat.id) {
                                    const msgs = await api.getChatMessages(chat.id);
                                    setMessages(hydrateMessages(msgs));
                                  }
                                } catch (err) {
                                  toast.error(err instanceof Error ? err.message : t("errors.generic"));
                                }
                              }}
                              aria-label="Restore compressed messages"
                              title="Restore compressed messages"
                              className="shrink-0 cursor-pointer rounded-lg p-1 text-[#60A5FA] transition hover:bg-[#60A5FA]/15"
                            >
                              <ArchiveRestore className="h-3.5 w-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setConfirmTarget({ type: "single", chat })}
                            aria-label={t("sidebar.delete_chat")}
                            title={t("sidebar.delete_chat")}
                            className="shrink-0 cursor-pointer rounded-lg p-1 text-[#9CA3AF] opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-[#F87171]/15 hover:text-[#F87171]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })
          )}
        </div>
          </>
        )}
      </aside>

      {/* Delete confirmation modal using native <dialog> */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="confirm-delete-title"
        onCancel={(e) => {
          e.preventDefault();
          setConfirmTarget(null);
        }}
        className="m-auto w-full max-w-md border-none bg-transparent p-4 text-[#E8EAED] outline-none"
      >
        {confirmTarget && (
          <motion.div
            {...scaleIn}
            className="glass-elevated border-[#F87171]/35 p-6 !rounded-2xl"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F87171]/20 text-[#F87171]">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div>
                <h1 id="confirm-delete-title" className="text-[16px] font-semibold text-white">
                  {t("sidebar.confirm_delete_title")}
                </h1>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#D1D5DB]">
                  {confirmTarget.type === "single"
                    ? t("sidebar.confirm_delete_single", {
                        title: confirmTarget.chat.title.slice(0, 40),
                      })
                    : t("sidebar.confirm_delete_multi", { count: confirmTarget.ids.length })}
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2.5">
              <GlassButton
                variant="glass"
                autoFocus
                onClick={() => setConfirmTarget(null)}
              >
                {t("common.cancel")}
              </GlassButton>
              <GlassButton
                variant="primary"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="!bg-none !bg-[#EF4444] !text-white hover:!shadow-[0_0_20px_rgba(239,68,68,0.5)]"
              >
                {t("common.delete")}
              </GlassButton>
            </div>
          </motion.div>
        )}
      </dialog>
    </>
  );
}
