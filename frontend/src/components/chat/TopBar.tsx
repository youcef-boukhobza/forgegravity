import * as Popover from "@radix-ui/react-popover";
import {
  Check,
  ChevronDown,
  Code2,
  Cpu,
  Flame,
  PanelLeft,
  Settings,
  SquarePen,
  Terminal,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, cancelAllRequests } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { ProjectSwitcher } from "@/components/chat/ProjectSwitcher";
import { GlassButton } from "@/components/ui/GlassButton";
import { useAppStore } from "@/store/appStore";

interface TopBarProps {
  onOpenSetup: () => void;
  onOpenModelSettings: () => void;
}

export function TopBar({ onOpenModelSettings }: TopBarProps) {
  const { t } = useTranslation();
  const {
    activeProject,
    activeChatId,
    activeChatModel,
    selectedModel,
    availableModels,
    sidebarOpen,
    editorOpen,
    terminalOpen,
    wsConnected,
    isStreaming,
    messages,
    mascotEnabled,
    modelDropdownOpen,
    setSidebarOpen,
    setEditorOpen,
    setTerminalOpen,
    setModelDropdownOpen,
    setMascotEnabled,
    setConfig,
    setActiveChatId,
    setActiveChatModel,
    setActiveToolMode,
    setPinnedFiles,
    setIsStreaming,
    clearMessages,
    setChats,
  } = useAppStore();

  const displayModel = (activeChatId && activeChatModel) || selectedModel;
  const activeModelMeta = availableModels.find((m) => m.name === displayModel);
  const isTextBased = Boolean(
    activeProject &&
      activeModelMeta &&
      (activeModelMeta.tool_mode === "text_based" ||
        activeModelMeta.supports_native_tools === false ||
        activeModelMeta.supports_tools === false)
  );

  const handleNewChat = async () => {
    if (isStreaming || activeChatId) {
      forgeWs.send({ type: "cancel", chat_id: activeChatId ?? 0 });
    }
    cancelAllRequests();
    setIsStreaming(false);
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
      const list = await api.listChats(activeProject?.id ?? null);
      setChats(list);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        toast.error(err instanceof Error ? err.message : t("errors.generic"));
      }
    }
  };

  const handleToggleForge = async () => {
    const next = !mascotEnabled;
    setMascotEnabled(next);
    try {
      await api.updateSettings({ mascot_enabled: next });
    } catch {
      // local state already updated
    }
  };

  const handleSelectModelFromDropdown = async (modelName: string, suggestedCtx: number) => {
    setModelDropdownOpen(false);
    const meta = availableModels.find((m) => m.name === modelName);
    const isText = Boolean(
      meta &&
        (meta.tool_mode === "text_based" ||
          meta.supports_native_tools === false ||
          meta.supports_tools === false)
    );

    if (isStreaming || activeChatId) {
      forgeWs.send({ type: "cancel", chat_id: activeChatId ?? 0 });
    }
    cancelAllRequests();
    setIsStreaming(false);

    const hadMessages = messages.length > 0;
    if (hadMessages) {
      clearMessages();
    }

    try {
      await api.updateSettings({
        selected_model: modelName,
        context_length: suggestedCtx,
      });
      setConfig({ selectedModel: modelName, contextLength: suggestedCtx });
      setActiveToolMode(isText ? "text_based" : "native");

      if (hadMessages) {
        const created = await api.createChat(
          activeProject?.id ?? null,
          t("sidebar.untitled"),
          modelName
        );
        setActiveChatId(created.id);
        setActiveChatModel(created.model);
        setPinnedFiles([]);
        const list = await api.listChats(activeProject?.id ?? null);
        setChats(list);
      } else if (activeChatId) {
        await api.updateChat(activeChatId, { model: modelName });
        setActiveChatModel(modelName);
        const list = await api.listChats(activeProject?.id ?? null);
        setChats(list);
      }

      if (isText && activeProject) {
        toast.info(t("models.text_based_selected_toast"));
      } else {
        toast.success(t("chat.model_switched", { model: modelName }));
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
      }
    }
  };

  return (
    <header className="glass-surface sticky top-0 z-30 mx-2 mt-2 flex min-h-13 shrink-0 items-center justify-between gap-2 px-3 py-2 !rounded-2xl sm:mx-3 sm:mt-3 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {!sidebarOpen && (
          <GlassButton
            variant="icon"
            onClick={() => setSidebarOpen(true)}
            aria-label={t("sidebar.expand")}
            title={t("sidebar.expand")}
          >
            <PanelLeft className="h-4 w-4" />
          </GlassButton>
        )}

        {/* 1. Project Switcher (includes X close-project button) */}
        <ProjectSwitcher />

        {/* 2. New Chat button */}
        <GlassButton
          variant="glass"
          size="sm"
          data-testid="topbar-new-chat"
          onClick={() => void handleNewChat()}
          aria-label={t("topbar.new_chat")}
          title={t("topbar.new_chat")}
          className="shrink-0"
        >
          <SquarePen className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
          <span className="forge-btn-label hidden whitespace-nowrap sm:inline">
            {t("topbar.new_chat")}
          </span>
        </GlassButton>

        {/* 3. Model Selector */}
        <Popover.Root open={modelDropdownOpen} onOpenChange={setModelDropdownOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="inline-flex h-8 min-w-0 max-w-[200px] cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.04] px-2.5 text-[12px] leading-none text-[#E8EAED] transition hover:border-[#FF7A45]/50 hover:bg-white/[0.08] sm:max-w-[280px] sm:px-3"
              title={t("topbar.switch_model")}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  wsConnected ? "bg-[#4ADE80] shadow-[0_0_8px_#4ADE80]" : "bg-[#F87171]"
                }`}
                aria-label={wsConnected ? t("topbar.ws_connected") : t("topbar.ws_disconnected")}
              />
              <Cpu className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
              <span className="forge-btn-label min-w-0 truncate font-mono">
                {displayModel || t("topbar.no_model")}
              </span>
              {displayModel && isTextBased && (
                <span
                  title={t("topbar.text_based_tooltip")}
                  className="hidden shrink-0 items-center gap-1 rounded-full border border-[#FBBF24]/40 bg-[#FBBF24]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#FCD34D] md:inline-flex"
                >
                  <Zap className="h-3 w-3 shrink-0 text-[#FF7A45]" />
                  <span className="forge-btn-label">{t("topbar.text_based_badge")}</span>
                </span>
              )}
              <ChevronDown className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
            </button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="start"
              sideOffset={8}
              className="glass-elevated z-50 w-76 p-1.5 !rounded-2xl shadow-2xl outline-none"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                {t("topbar.select_model")}
              </div>

              {availableModels.length === 0 ? (
                <div className="px-3 py-2 text-[12.5px] text-[#9CA3AF]">
                  {t("topbar.no_tool_models")}
                </div>
              ) : (
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {availableModels.map((m) => {
                    const isSelected = displayModel === m.name;
                    const textMode =
                      m.tool_mode === "text_based" ||
                      m.supports_native_tools === false ||
                      m.supports_tools === false;
                    return (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() => void handleSelectModelFromDropdown(m.name, m.suggested_context)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] transition ${
                          isSelected
                            ? "bg-[#FF7A45]/15 text-white"
                            : "text-[#E8EAED] hover:bg-white/[0.07]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                textMode ? "bg-[#FBBF24]" : "bg-[#4ADE80]"
                              }`}
                            />
                            <p className="truncate font-mono font-medium">{m.name}</p>
                          </div>
                          <p className="text-[11px] text-[#9CA3AF]">
                            {m.parameter_size ?? "?"} · {m.size_gb} GB ·{" "}
                            {textMode ? t("topbar.text_based_badge") : t("models.native_badge")}
                          </p>
                        </div>
                        {isSelected && <Check className="h-4 w-4 shrink-0 text-[#FF7A45]" />}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="my-1.5 h-px bg-white/10" />

              <button
                type="button"
                onClick={() => {
                  setModelDropdownOpen(false);
                  onOpenModelSettings();
                }}
                className="inline-flex w-full cursor-pointer items-center justify-start gap-2 whitespace-nowrap rounded-xl px-2.5 py-2 text-start text-[12.5px] leading-none text-[#FF9E6E] transition hover:bg-white/[0.07]"
              >
                <Settings className="h-4 w-4 shrink-0" />
                <span className="forge-btn-label whitespace-nowrap">{t("topbar.manage_models")}</span>
              </button>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>

      {/* Right actions: Code Viewer, Terminal, Settings icon & Forge toggle */}
      <div className="flex shrink-0 items-center gap-1.5">
        {/* IDE Code Viewer toggle */}
        <GlassButton
          variant="icon"
          data-testid="topbar-editor-toggle"
          onClick={() => setEditorOpen(!editorOpen)}
          aria-pressed={editorOpen}
          aria-label={t("ide.toggle_editor")}
          title={t("ide.toggle_editor")}
          className={
            editorOpen
              ? "hidden border-[#60A5FA]/45 bg-[#60A5FA]/15 text-[#93C5FD] lg:inline-flex"
              : "hidden text-[#9CA3AF] lg:inline-flex"
          }
        >
          <Code2 className="h-4 w-4" />
        </GlassButton>

        {/* IDE Terminal toggle */}
        <GlassButton
          variant="icon"
          data-testid="topbar-terminal-toggle"
          onClick={() => setTerminalOpen(!terminalOpen)}
          aria-pressed={terminalOpen}
          aria-label={t("ide.toggle_terminal")}
          title={t("ide.toggle_terminal")}
          className={
            terminalOpen
              ? "border-[#FF7A45]/45 bg-[#FF7A45]/15 text-[#FF9E6E]"
              : "text-[#9CA3AF]"
          }
        >
          <Terminal className="h-4 w-4" />
        </GlassButton>

        {/* 4. Settings icon */}
        <GlassButton
          variant="icon"
          data-testid="topbar-settings"
          onClick={onOpenModelSettings}
          aria-label={t("topbar.settings")}
          title={t("topbar.settings")}
        >
          <Settings className="h-4 w-4" />
        </GlassButton>

        {/* 5. Forge Mascot toggle */}
        <GlassButton
          variant="icon"
          data-testid="topbar-forge-toggle"
          onClick={() => void handleToggleForge()}
          aria-pressed={mascotEnabled}
          aria-label={t("topbar.toggle_forge")}
          title={t("topbar.toggle_forge")}
          className={
            mascotEnabled
              ? "border-[#FF7A45]/45 bg-[#FF7A45]/15 text-[#FF9E6E]"
              : "text-[#9CA3AF]"
          }
        >
          <Flame className="h-4 w-4" />
        </GlassButton>
      </div>
    </header>
  );
}
