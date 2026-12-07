import { useEffect, useState } from "react";
import { Command } from "cmdk";
import {
  Cpu,
  FileCode2,
  FolderOpen,
  Flame,
  MessageSquare,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SunMoon,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/api/client";
import { hydrateMessages } from "@/components/chat/ChatSidebar";
import { fuzzyFilter } from "@/lib/fuzzy";
import { useAppStore } from "@/store/appStore";

interface CommandPaletteProps {
  onOpenSettings: (tab?: "models" | "agent" | "appearance") => void;
  onOpenSetup: () => void;
}

export function CommandPalette({ onOpenSettings, onOpenSetup }: CommandPaletteProps) {
  const { t } = useTranslation();
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    chats,
    projectFiles,
    activeProject,
    selectedModel,
    smartForgeEnabled,
    theme,
    mascotEnabled,
    setActiveChatId,
    setActiveChatModel,
    setMessages,
    setPinnedFiles,
    addPinnedFile,
    clearMessages,
    setChats,
    setOpenProjectModalOpen,
    setModelDropdownOpen,
    setSmartForgeEnabled,
    setTheme,
    setMascotEnabled,
  } = useAppStore();

  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!commandPaletteOpen) {
      setQuery("");
    }
  }, [commandPaletteOpen]);

  const filteredChats = fuzzyFilter(chats, query, (c) => c.title, 8);
  const filteredFiles = activeProject ? fuzzyFilter(projectFiles, query, (f) => f, 10) : [];

  const closeAndRun = (fn: () => void | Promise<void>) => {
    setCommandPaletteOpen(false);
    void fn();
  };

  if (!commandPaletteOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[14vh] backdrop-blur-md"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="glass-elevated w-full max-w-xl overflow-hidden !rounded-2xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <Command shouldFilter={false} className="flex flex-col">
          <div className="flex items-center gap-2.5 border-b border-white/10 px-4 py-3">
            <Search className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              autoFocus
              placeholder={t("palette.placeholder")}
              className="w-full bg-transparent text-[14px] text-[#E8EAED] placeholder:text-[#6B7280] focus:outline-none"
            />
            <kbd className="rounded-md border border-white/15 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-[#9CA3AF]">
              Esc
            </kbd>
          </div>

          <Command.List className="max-h-96 space-y-2 overflow-y-auto p-2">
            <Command.Empty className="py-6 text-center text-[13px] text-[#9CA3AF]">
              {t("palette.no_results")}
            </Command.Empty>

            {/* Commands */}
            <Command.Group
              heading={t("palette.commands_group")}
              className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
            >
              {[
                {
                  id: "new-chat",
                  label: t("palette.cmd_new_chat"),
                  icon: Plus,
                  run: async () => {
                    const created = await api.createChat(
                      activeProject?.id ?? null,
                      t("sidebar.untitled"),
                      selectedModel || undefined
                    );
                    setActiveChatId(created.id);
                    setActiveChatModel(created.model);
                    setPinnedFiles([]);
                    clearMessages();
                    const list = await api.listChats(activeProject?.id ?? null);
                    setChats(list);
                  },
                },
                {
                  id: "open-project",
                  label: t("palette.cmd_open_project"),
                  icon: FolderOpen,
                  run: () => setOpenProjectModalOpen(true),
                },
                {
                  id: "switch-model",
                  label: t("palette.cmd_switch_model"),
                  icon: Cpu,
                  run: () => setModelDropdownOpen(true),
                },
                {
                  id: "toggle-smart-forge",
                  label: t("palette.cmd_toggle_smart_forge"),
                  icon: Zap,
                  run: async () => {
                    const next = !smartForgeEnabled;
                    setSmartForgeEnabled(next);
                    await api.updateSettings({ smart_forge_enabled: next }).catch(() => {});
                  },
                },
                {
                  id: "toggle-theme",
                  label: t("palette.cmd_toggle_theme"),
                  icon: SunMoon,
                  run: async () => {
                    const next = theme === "light" ? "dark" : "light";
                    setTheme(next);
                    await api.updateSettings({ theme: next }).catch(() => {});
                  },
                },
                {
                  id: "toggle-mascot",
                  label: t("palette.cmd_toggle_mascot"),
                  icon: Flame,
                  run: () => setMascotEnabled(!mascotEnabled),
                },
                {
                  id: "open-settings",
                  label: t("palette.cmd_open_settings"),
                  icon: Settings,
                  run: () => onOpenSettings("models"),
                },
                {
                  id: "rerun-setup",
                  label: t("palette.cmd_rerun_setup"),
                  icon: RefreshCw,
                  run: () => onOpenSetup(),
                },
              ]
                .filter((cmd) => !query.trim() || cmd.label.toLowerCase().includes(query.trim().toLowerCase()))
                .map((cmd) => {
                  const Icon = cmd.icon;
                  return (
                    <Command.Item
                      key={cmd.id}
                      value={cmd.label}
                      onSelect={() => closeAndRun(cmd.run)}
                      className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-[#E8EAED] transition aria-selected:bg-[#FF7A45]/20 aria-selected:text-white hover:bg-white/[0.06]"
                    >
                      <Icon className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
                      <span>{cmd.label}</span>
                    </Command.Item>
                  );
                })}
            </Command.Group>

            {/* Chats */}
            {filteredChats.length > 0 && (
              <Command.Group
                heading={t("palette.chats_group")}
                className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
              >
                {filteredChats.map((chat) => (
                  <Command.Item
                    key={`chat-${chat.id}`}
                    value={`chat ${chat.title}`}
                    onSelect={() =>
                      closeAndRun(async () => {
                        const [rows, files] = await Promise.all([
                          api.getChatMessages(chat.id),
                          api.listChatFiles(chat.id).catch(() => []),
                        ]);
                        setActiveChatId(chat.id);
                        setActiveChatModel(chat.model);
                        setMessages(hydrateMessages(rows));
                        setPinnedFiles(files.filter((f) => f.pinned).map((f) => f.path));
                      })
                    }
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-[#E8EAED] transition aria-selected:bg-[#FF7A45]/20 hover:bg-white/[0.06]"
                  >
                    <MessageSquare className="h-4 w-4 shrink-0 text-[#60A5FA]" />
                    <span className="truncate">{chat.title}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {/* Files */}
            {filteredFiles.length > 0 && (
              <Command.Group
                heading={t("palette.files_group")}
                className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
              >
                {filteredFiles.map((filePath) => (
                  <Command.Item
                    key={`file-${filePath}`}
                    value={`file ${filePath}`}
                    onSelect={() =>
                      closeAndRun(async () => {
                        addPinnedFile(filePath);
                        const cid = useAppStore.getState().activeChatId;
                        if (cid) {
                          await api.pinChatFile(cid, filePath, true).catch(() => {});
                        }
                        toast.info(`@${filePath}`);
                      })
                    }
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-[#E8EAED] transition aria-selected:bg-[#FF7A45]/20 hover:bg-white/[0.06]"
                  >
                    <FileCode2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
                    <span dir="ltr" className="truncate font-mono text-[12px]">
                      {filePath}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {/* Settings */}
            <Command.Group
              heading={t("palette.settings_group")}
              className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
            >
              <Command.Item
                value={t("palette.cmd_appearance")}
                onSelect={() => closeAndRun(() => onOpenSettings("appearance"))}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-[#E8EAED] transition aria-selected:bg-[#FF7A45]/20 hover:bg-white/[0.06]"
              >
                <Palette className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
                <span>{t("palette.cmd_appearance")}</span>
              </Command.Item>
              <Command.Item
                value={t("palette.cmd_language")}
                onSelect={() => closeAndRun(() => onOpenSettings("models"))}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-[#E8EAED] transition aria-selected:bg-[#FF7A45]/20 hover:bg-white/[0.06]"
              >
                <Settings className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                <span>{t("palette.cmd_language")}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
