import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Check,
  ChevronDown,
  Cpu,
  Flame,
  Folder,
  Monitor,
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
import { api } from "@/api/client";
import { GlassButton } from "@/components/ui/GlassButton";
import { type ApprovalMode, useAppStore } from "@/store/appStore";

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
    availableModels,
    smartForgeEnabled,
    approvalMode,
    sidebarOpen,
    wsConnected,
    hardwareProfile,
    isStreaming,
    setSidebarOpen,
    setSmartForgeEnabled,
    setApprovalMode,
    setConfig,
    setActiveChatModel,
    clearMessages,
    setChats,
  } = useAppStore();

  const [hwHover, setHwHover] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  const toolCapableModels = availableModels.filter((m) => m.supports_tools !== false);
  const displayModel = (activeChatId && activeChatModel) || selectedModel;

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
    setModelMenuOpen(false);
    try {
      await api.updateSettings({
        selected_model: modelName,
        context_length: suggestedCtx,
      });
      setConfig({ selectedModel: modelName, contextLength: suggestedCtx });

      if (activeChatId) {
        await api.updateChat(activeChatId, { model: modelName });
        setActiveChatModel(modelName);
        const list = await api.listChats(activeProject?.id);
        setChats(list);
      }
      toast.success(t("chat.model_switched", { model: modelName }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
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
    <header className="glass-surface sticky top-0 z-30 mx-3 mt-3 flex min-h-14 flex-wrap items-center justify-between gap-2 px-3 py-2 !rounded-2xl sm:px-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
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

        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#FF7A45_0%,#FFB088_100%)] text-[#08090F] shadow-[0_0_16px_rgba(255,122,69,0.4)]">
            <Flame className="h-4 w-4" />
          </span>
          <span className="font-semibold tracking-tight text-white">{t("app.name")}</span>
        </div>

        {activeProject && (
          <div
            title={activeProject.path}
            className="hidden items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[12.5px] text-[#D1D5DB] md:flex"
          >
            <Folder className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
            <span className="max-w-[140px] truncate font-mono">{activeProject.name}</span>
          </div>
        )}

        {/* Model switcher dropdown next to project name */}
        <Popover.Root open={modelMenuOpen} onOpenChange={setModelMenuOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="flex cursor-pointer items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#E8EAED] transition hover:border-[#FF7A45]/50 hover:bg-white/[0.08]"
              title={t("topbar.switch_model")}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  wsConnected ? "bg-[#4ADE80] shadow-[0_0_8px_#4ADE80]" : "bg-[#F87171]"
                }`}
                aria-label={wsConnected ? t("topbar.ws_connected") : t("topbar.ws_disconnected")}
              />
              <Cpu className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
              <span className="max-w-[150px] truncate font-mono">
                {displayModel || t("topbar.no_model")}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-[#9CA3AF]" />
            </button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="start"
              sideOffset={8}
              className="glass-elevated z-50 w-72 p-1.5 !rounded-2xl shadow-2xl outline-none"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                {t("topbar.select_model")}
              </div>

              {toolCapableModels.length === 0 ? (
                <div className="px-3 py-2 text-[12.5px] text-[#9CA3AF]">
                  {t("topbar.no_tool_models")}
                </div>
              ) : (
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {toolCapableModels.map((m) => {
                    const isSelected = displayModel === m.name;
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
                          <p className="truncate font-mono font-medium">{m.name}</p>
                          <p className="text-[11px] text-[#9CA3AF]">
                            {m.parameter_size ?? "?"} · {m.size_gb} GB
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
                  setModelMenuOpen(false);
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

        {/* Reset Context button */}
        <GlassButton
          variant="glass"
          size="sm"
          onClick={() => void handleResetContext()}
          disabled={isStreaming}
          title={t("topbar.reset_context")}
        >
          <RotateCcw className="h-3.5 w-3.5 text-[#FF9E6E]" />
          <span className="hidden lg:inline">{t("topbar.reset_context")}</span>
        </GlassButton>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Approval mode 3-way pill (ask / auto / yolo) */}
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

        {/* Hardware status indicator with hover/focus card */}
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
          variant="ghost"
          size="sm"
          onClick={onOpenSetup}
          title={t("topbar.setup")}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t("topbar.setup")}</span>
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
    </header>
  );
}
