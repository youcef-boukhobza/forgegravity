import { useMemo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Check,
  ChevronDown,
  Command,
  Cpu,
  Flame,
  Keyboard,
  Minimize2,
  Monitor,
  MoreHorizontal,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, cancelAllRequests } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { hydrateMessages } from "@/components/chat/ChatSidebar";
import { ProjectSwitcher } from "@/components/chat/ProjectSwitcher";
import { GlassButton } from "@/components/ui/GlassButton";
import { type ApprovalMode, useAppStore } from "@/store/appStore";

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1)}K`;
  }
  return String(tokens);
}

interface TopBarProps {
  onOpenSetup: () => void;
  onOpenModelSettings: () => void;
}

export function TopBar({ onOpenSetup, onOpenModelSettings }: TopBarProps) {
  const { t } = useTranslation();
  const {
    activeProject,
    activeChatId,
    activeChatModel,
    selectedModel,
    contextLength,
    availableModels,
    smartForgeEnabled,
    approvalMode,
    sidebarOpen,
    wsConnected,
    hardwareProfile,
    isStreaming,
    messages,
    modelDropdownOpen,
    setSidebarOpen,
    setSmartForgeEnabled,
    setApprovalMode,
    setModelDropdownOpen,
    setCommandPaletteOpen,
    setShortcutsOpen,
    setConfig,
    setActiveChatId,
    setActiveChatModel,
    setActiveToolMode,
    setPinnedFiles,
    setIsStreaming,
    setMessages,
    clearMessages,
    setChats,
  } = useAppStore();

  const [hwHover, setHwHover] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const displayModel = (activeChatId && activeChatModel) || selectedModel;
  const activeModelMeta = availableModels.find((m) => m.name === displayModel);
  const isTextBased = Boolean(
    activeModelMeta &&
      (activeModelMeta.tool_mode === "text_based" ||
        activeModelMeta.supports_native_tools === false ||
        activeModelMeta.supports_tools === false)
  );

  const estimatedTokens = useMemo(() => {
    let chars = 0;
    for (const m of messages) {
      chars += (m.content || "").length;
      if (m.toolCalls) {
        for (const tc of m.toolCalls) {
          chars += tc.name.length + JSON.stringify(tc.args || {}).length;
          if (tc.result) chars += tc.result.length;
          if (tc.error) chars += tc.error.length;
        }
      }
    }
    return Math.ceil(chars / 4);
  }, [messages]);

  const tokenRatio = contextLength > 0 ? estimatedTokens / contextLength : 0;
  const showCompressButton = Boolean(activeChatId) && messages.length > 3 && tokenRatio >= 0.95;

  const handleCompressContext = async () => {
    if (!activeChatId || compressing || isStreaming) return;
    setCompressing(true);
    try {
      const res = await api.compressChat(activeChatId);
      const rows = await api.getChatMessages(activeChatId);
      setMessages(hydrateMessages(rows));
      toast.success(t("topbar.compress_success", { count: res.message_count }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setCompressing(false);
    }
  };

  const gpuSummary = hardwareProfile
    ? hardwareProfile.gpu_name
      ? t("topbar.gpu_summary", {
          gpu: hardwareProfile.gpu_name,
          vram: hardwareProfile.vram_total_gb ?? "?",
          free: hardwareProfile.vram_free_gb ?? "?",
        })
      : t("topbar.cpu_only", { ram: hardwareProfile.ram_total_gb })
    : t("topbar.checking_hardware");

  const handleSelectModelFromDropdown = async (modelName: string, suggestedCtx: number) => {
    setModelDropdownOpen(false);
    const meta = availableModels.find((m) => m.name === modelName);
    const isText = Boolean(
      meta &&
        (meta.tool_mode === "text_based" ||
          meta.supports_native_tools === false ||
          meta.supports_tools === false)
    );

    // Cancel any active agent generation & in-flight HTTP requests before switching models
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
        // Start a brand-new chat using the new model so previous messages stay isolated
        const created = await api.createChat(
          activeProject?.id,
          t("sidebar.untitled"),
          modelName
        );
        setActiveChatId(created.id);
        setActiveChatModel(created.model);
        setPinnedFiles([]);
        const list = await api.listChats(activeProject?.id);
        setChats(list);
      } else if (activeChatId) {
        await api.updateChat(activeChatId, { model: modelName });
        setActiveChatModel(modelName);
        const list = await api.listChats(activeProject?.id);
        setChats(list);
      }

      if (isText) {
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

  const handleResetContext = async () => {
    if (isStreaming) return;
    try {
      clearMessages();
      if (activeChatId) {
        await api.resetChatContext(activeChatId);
        const list = await api.listChats(activeProject?.id);
        setChats(list);
      }
      toast.success(t("chat.reset_success"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    }
  };

  const handleToggleSmartForge = async (next: boolean) => {
    setSmartForgeEnabled(next);
    try {
      await api.updateSettings({ smart_forge_enabled: next });
    } catch {
      // local state already updated
    }
  };

  const handleApprovalModeChange = async (mode: ApprovalMode) => {
    if (mode === approvalMode) return;
    setApprovalMode(mode);
    try {
      await api.updateSettings({ approval_mode: mode });
      toast.success(t("topbar.approval_updated", { mode: t(`topbar.approval_${mode}`) }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const approvalOptions: Array<{ mode: ApprovalMode; labelKey: string; tipKey: string }> = [
    { mode: "ask", labelKey: "topbar.approval_ask", tipKey: "topbar.approval_ask_tooltip" },
    { mode: "auto", labelKey: "topbar.approval_auto", tipKey: "topbar.approval_auto_tooltip" },
    { mode: "yolo", labelKey: "topbar.approval_yolo", tipKey: "topbar.approval_yolo_tooltip" },
  ];

  return (
    <header className="glass-surface sticky top-0 z-30 mx-2 mt-2 flex min-h-14 flex-wrap items-center justify-between gap-2 px-2.5 py-2 !rounded-2xl sm:mx-3 sm:mt-3 sm:px-4">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-2.5">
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

        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#FF7A45_0%,#FFB088_100%)] text-[#08090F] shadow-[0_0_16px_rgba(255,122,69,0.4)]">
            <Flame className="h-4 w-4" />
          </span>
          <span className="hidden truncate font-semibold tracking-tight text-white sm:inline">
            {t("app.name")}
          </span>
        </div>

        <ProjectSwitcher />

        {/* Model switcher dropdown */}
        <Popover.Root open={modelDropdownOpen} onOpenChange={setModelDropdownOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="flex min-w-0 max-w-[190px] cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[12px] text-[#E8EAED] transition hover:border-[#FF7A45]/50 hover:bg-white/[0.08] sm:max-w-[260px] sm:gap-2 sm:px-3"
              title={t("topbar.switch_model")}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  wsConnected ? "bg-[#4ADE80] shadow-[0_0_8px_#4ADE80]" : "bg-[#F87171]"
                }`}
                aria-label={wsConnected ? t("topbar.ws_connected") : t("topbar.ws_disconnected")}
              />
              <Cpu className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
              <span className="min-w-0 truncate font-mono">
                {displayModel || t("topbar.no_model")}
              </span>
              {displayModel && isTextBased && (
                <span
                  title={t("topbar.text_based_tooltip")}
                  className="hidden items-center gap-1 rounded-full border border-[#FBBF24]/40 bg-[#FBBF24]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#FCD34D] sm:inline-flex"
                >
                  <Zap className="h-2.5 w-2.5 text-[#FF7A45]" />
                  <span>{t("topbar.text_based_badge")}</span>
                </span>
              )}
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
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
                className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-[#FF9E6E] transition hover:bg-white/[0.07]"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>{t("topbar.manage_models")}</span>
              </button>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        {/* Desktop-only Context Token Counter + Reset */}
        <div className="hidden items-center gap-1.5 md:flex">
          <span
            data-testid="context-token-counter"
            className={`rounded-full border px-2.5 py-1 font-mono text-[11px] transition ${
              tokenRatio >= 0.95
                ? "border-[#F87171]/45 bg-[#F87171]/15 text-[#FCA5A5]"
                : tokenRatio >= 0.8
                  ? "border-[#FBBF24]/45 bg-[#FBBF24]/15 text-[#FCD34D]"
                  : "border-white/10 bg-white/[0.03] text-[#9CA3AF]"
            }`}
          >
            {t("topbar.context_tokens", {
              used: formatCompactTokens(estimatedTokens),
              max: formatCompactTokens(contextLength),
            })}
          </span>

          {showCompressButton && (
            <GlassButton
              variant="glass"
              size="sm"
              disabled={compressing || isStreaming}
              onClick={() => void handleCompressContext()}
              className="border-[#F87171]/40 text-[#FCA5A5] hover:bg-[#F87171]/15"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>{compressing ? t("topbar.compressing") : t("topbar.compress")}</span>
            </GlassButton>
          )}

          <GlassButton
            variant="glass"
            size="sm"
            onClick={() => void handleResetContext()}
            disabled={isStreaming}
            title={t("topbar.reset_context")}
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#FF9E6E]" />
            <span className="hidden xl:inline">{t("topbar.reset_context")}</span>
          </GlassButton>
        </div>
      </div>

      {/* Desktop secondary actions (>= 768px) */}
      <div className="hidden flex-wrap items-center gap-2 md:flex">
        {/* Approval mode 3-way pill */}
        <div
          role="group"
          aria-label={t("topbar.approval_mode_label")}
          className="flex items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.04] p-0.5 text-[11.5px]"
        >
          <ShieldCheck className="ms-2 me-1 h-3.5 w-3.5 text-[#FF9E6E]" />
          {approvalOptions.map((opt) => {
            const active = approvalMode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                title={t(opt.tipKey)}
                aria-pressed={active}
                onClick={() => void handleApprovalModeChange(opt.mode)}
                className={`cursor-pointer rounded-full px-2.5 py-1 font-medium transition ${
                  active
                    ? opt.mode === "yolo"
                      ? "bg-[#F87171]/25 text-[#FCA5A5] shadow-[0_0_10px_rgba(248,113,113,0.3)]"
                      : "bg-[#FF7A45] text-[#08090F] shadow-[0_0_10px_rgba(255,122,69,0.4)]"
                    : "text-[#9CA3AF] hover:text-white"
                }`}
              >
                {t(opt.labelKey)}
              </button>
            );
          })}
        </div>

        {/* Smart Forge toggle switch */}
        <label
          title={t("topbar.smart_forge_tooltip")}
          className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-[12px] transition select-none ${
            smartForgeEnabled
              ? "border-[#FF7A45]/50 bg-[#FF7A45]/15 text-[#FFB088]"
              : "border-white/10 bg-white/[0.04] text-[#9CA3AF]"
          }`}
        >
          <Zap className={`h-3.5 w-3.5 ${smartForgeEnabled ? "text-[#FF7A45]" : "text-[#9CA3AF]"}`} />
          <span className="font-medium">{t("topbar.smart_forge")}</span>
          <span className="relative inline-flex h-4 w-7 shrink-0 items-center">
            <input
              type="checkbox"
              role="switch"
              checked={smartForgeEnabled}
              onChange={(e) => void handleToggleSmartForge(e.target.checked)}
              aria-label={t("topbar.smart_forge")}
              className="peer sr-only"
            />
            <span className="h-4 w-7 rounded-full bg-white/15 transition peer-checked:bg-[#FF7A45]" />
            <span className="absolute start-0.5 h-3 w-3 rounded-full bg-white transition-transform peer-checked:translate-x-3 rtl:peer-checked:-translate-x-3" />
          </span>
        </label>

        {/* Hardware status indicator */}
        <div
          className="relative"
          onMouseEnter={() => setHwHover(true)}
          onMouseLeave={() => setHwHover(false)}
        >
          <GlassButton
            variant="icon"
            aria-label={t("topbar.hardware_label", { summary: gpuSummary })}
            onFocus={() => setHwHover(true)}
            onBlur={() => setHwHover(false)}
            onClick={onOpenModelSettings}
          >
            <Monitor
              className={`h-4 w-4 ${
                hardwareProfile?.backend === "cpu" ? "text-[#F87171]" : "text-[#4ADE80]"
              }`}
            />
          </GlassButton>

          {hwHover && (
            <div
              role="tooltip"
              className="glass-elevated absolute top-11 end-0 z-50 w-64 p-3 text-[12px] text-[#E8EAED] !rounded-xl shadow-2xl"
            >
              <p className="font-semibold text-white">
                {hardwareProfile?.gpu_name ?? t("topbar.no_gpu")}
              </p>
              {hardwareProfile && (
                <p className="mt-1 font-mono text-[11.5px] text-[#D1D5DB]">
                  {hardwareProfile.vram_total_gb !== null
                    ? t("topbar.vram_status", {
                        total: hardwareProfile.vram_total_gb,
                        free: hardwareProfile.vram_free_gb ?? "?",
                      })
                    : t("topbar.ram_status", {
                        total: hardwareProfile.ram_total_gb,
                        free: hardwareProfile.ram_free_gb,
                      })}
                </p>
              )}
              <p className="mt-1 text-[11px] text-[#9CA3AF]">{t("topbar.hardware_hint")}</p>
            </div>
          )}
        </div>

        <GlassButton
          variant="icon"
          aria-label={t("topbar.command_palette")}
          onClick={() => setCommandPaletteOpen(true)}
          title={t("topbar.command_palette")}
        >
          <Command className="h-4 w-4" />
        </GlassButton>

        <GlassButton
          variant="icon"
          aria-label={t("topbar.shortcuts")}
          onClick={() => setShortcutsOpen(true)}
          title={t("topbar.shortcuts")}
        >
          <Keyboard className="h-4 w-4" />
        </GlassButton>

        <GlassButton
          variant="ghost"
          size="sm"
          onClick={onOpenSetup}
          title={t("topbar.setup")}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">{t("topbar.setup")}</span>
        </GlassButton>

        <GlassButton
          variant="icon"
          aria-label={t("topbar.replay_welcome")}
          onClick={() => useAppStore.getState().replayWelcomeTour()}
          title={t("topbar.replay_welcome")}
        >
          <Sparkles className="h-4 w-4 text-[#FF9E6E]" />
        </GlassButton>
      </div>

      {/* Mobile overflow "..." dropdown (< 768px) */}
      <div className="flex items-center gap-1 md:hidden">
        <Popover.Root open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <Popover.Trigger asChild>
            <GlassButton
              variant="icon"
              aria-label={t("topbar.more_actions")}
              title={t("topbar.more_actions")}
            >
              <MoreHorizontal className="h-4 w-4" />
            </GlassButton>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="end"
              sideOffset={8}
              className="glass-elevated z-50 w-72 space-y-2 p-3 !rounded-2xl shadow-2xl outline-none"
            >
              {/* Smart Forge toggle */}
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[12.5px] text-[#E8EAED]">
                <span className="inline-flex items-center gap-2">
                  <Zap className="h-4 w-4 text-[#FF7A45]" />
                  <span>{t("topbar.smart_forge")}</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={smartForgeEnabled}
                  onChange={(e) => void handleToggleSmartForge(e.target.checked)}
                  className="h-4 w-4 accent-[#FF7A45]"
                />
              </label>

              {/* Approval mode selector */}
              <div className="flex items-center justify-between gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1 text-[11.5px]">
                {approvalOptions.map((opt) => (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => void handleApprovalModeChange(opt.mode)}
                    className={`flex-1 cursor-pointer rounded-lg py-1 font-medium transition ${
                      approvalMode === opt.mode
                        ? "bg-[#FF7A45] text-[#08090F]"
                        : "text-[#9CA3AF]"
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                ))}
              </div>

              {/* Token counter + Reset */}
              <div className="flex items-center justify-between gap-2 px-1 text-[12px] text-[#9CA3AF]">
                <span className="font-mono">
                  {t("topbar.context_tokens", {
                    used: formatCompactTokens(estimatedTokens),
                    max: formatCompactTokens(contextLength),
                  })}
                </span>
                {showCompressButton && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      void handleCompressContext();
                    }}
                    className="text-[#FCA5A5] underline"
                  >
                    {t("topbar.compress")}
                  </button>
                )}
              </div>

              <div className="h-px bg-white/10" />

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleResetContext();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-[#E8EAED] hover:bg-white/[0.06]"
              >
                <RotateCcw className="h-4 w-4 text-[#FF9E6E]" />
                <span>{t("topbar.reset_context")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setCommandPaletteOpen(true);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-[#E8EAED] hover:bg-white/[0.06]"
              >
                <Command className="h-4 w-4 text-[#FF9E6E]" />
                <span>{t("topbar.command_palette")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenModelSettings();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-[#E8EAED] hover:bg-white/[0.06]"
              >
                <Settings className="h-4 w-4 text-[#FF9E6E]" />
                <span>{t("topbar.manage_models")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenSetup();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] text-[#E8EAED] hover:bg-white/[0.06]"
              >
                <RefreshCw className="h-4 w-4 text-[#9CA3AF]" />
                <span>{t("topbar.setup")}</span>
              </button>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </header>
  );
}
