import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Cpu,
  Globe,
  Palette,
  RefreshCw,
  ShieldCheck,
  Type,
  Volume2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, cancelAllRequests } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { hydrateMessages } from "@/components/chat/ChatSidebar";
import { ModelPickerPanel } from "@/components/models/ModelPickerPanel";
import { GlassButton } from "@/components/ui/GlassButton";
import type { SupportedLanguage } from "@/i18n";
import { scaleIn } from "@/lib/motion";
import {
  type ApprovalMode,
  type FontSizeOption,
  type ThemeMode,
  useAppStore,
} from "@/store/appStore";

interface ModelSettingsDialogProps {
  open: boolean;
  initialTab?: "models" | "agent" | "appearance";
  onClose: () => void;
  onOpenSetup?: () => void;
}

const LANGUAGES: Array<{ code: SupportedLanguage; labelKey: string }> = [
  { code: "ar", labelKey: "settings.language_ar" },
  { code: "en", labelKey: "settings.language_en" },
  { code: "fr", labelKey: "settings.language_fr" },
];

export function ModelSettingsDialog({
  open,
  initialTab = "models",
  onClose,
  onOpenSetup,
}: ModelSettingsDialogProps) {
  const { t, i18n } = useTranslation();
  const {
    ollamaUrl,
    selectedModel,
    contextLength,
    language,
    theme,
    fontSize,
    mascotSounds,
    approvalMode,
    smartForgeEnabled,
    smartApproval,
    activeChatId,
    activeProject,
    messages,
    isStreaming,
    setConfig,
    setLanguage,
    setTheme,
    setFontSize,
    setMascotSounds,
    setApprovalMode,
    setSmartForgeEnabled,
    setSmartApproval,
    setActiveChatId,
    setActiveChatModel,
    setPinnedFiles,
    setIsStreaming,
    setMessages,
    clearMessages,
    setChats,
  } = useAppStore();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [tab, setTab] = useState<"models" | "agent" | "appearance">(initialTab);
  const [draftModel, setDraftModel] = useState(selectedModel);
  const [draftCtx, setDraftCtx] = useState(contextLength);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setDraftModel(selectedModel);
      setDraftCtx(contextLength);
    }
  }, [open, initialTab, selectedModel, contextLength]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleLanguageChange = async (lang: SupportedLanguage) => {
    await i18n.changeLanguage(lang);
    setLanguage(lang);
    try {
      await api.updateSettings({ language: lang });
      toast.success(t("settings.language_updated_toast"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const handleThemeChange = async (next: ThemeMode) => {
    setTheme(next);
    try {
      await api.updateSettings({ theme: next });
      toast.success(t("settings.appearance_updated"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const handleFontSizeChange = async (next: FontSizeOption) => {
    setFontSize(next);
    try {
      await api.updateSettings({ font_size: next });
      toast.success(t("settings.appearance_updated"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const handleMascotSoundsToggle = async (next: boolean) => {
    setMascotSounds(next);
    try {
      await api.updateSettings({ mascot_sounds: next });
      toast.success(t("settings.appearance_updated"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const handleSmartApprovalToggle = async (next: boolean) => {
    setSmartApproval(next);
    try {
      await api.updateSettings({ smart_approval: next });
      toast.success(t("settings.agent_updated"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const handleSmartForgeToggle = async (next: boolean) => {
    setSmartForgeEnabled(next);
    try {
      await api.updateSettings({ smart_forge_enabled: next });
      toast.success(t("settings.agent_updated"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const handleApprovalModeChange = async (mode: ApprovalMode) => {
    if (mode === approvalMode) return;
    if (mode === "yolo" && window.prompt("Type YOLO to enable unrestricted editing") !== "YOLO") {
      toast.error("YOLO mode was not enabled.");
      return;
    }
    setApprovalMode(mode);
    try {
      await api.updateSettings({ approval_mode: mode });
      toast.success(t("topbar.approval_updated", { mode: t(`topbar.approval_${mode}`) }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  // Reload persisted messages from DB on return without restarting the agent
  const handleCloseAndReload = async () => {
    if (activeChatId && !isStreaming) {
      try {
        const rows = await api.getChatMessages(activeChatId);
        setMessages(hydrateMessages(rows));
      } catch {
        // ignore if chat was empty/new
      }
    }
    onClose();
  };

  const handleSave = async () => {
    setSaving(true);
    const modelChanged = draftModel && draftModel !== selectedModel;

    try {
      if (modelChanged) {
        if (isStreaming || activeChatId) {
          forgeWs.send({ type: "cancel", chat_id: activeChatId ?? 0 });
        }
        cancelAllRequests();
        setIsStreaming(false);
      }

      await api.updateSettings({
        selected_model: draftModel,
        context_length: draftCtx,
        language,
        theme,
        font_size: fontSize,
        mascot_sounds: mascotSounds,
        smart_approval: smartApproval,
      });
      setConfig({
        selectedModel: draftModel,
        contextLength: draftCtx,
        language,
        theme,
        fontSize,
        mascotSounds,
        smartApproval,
      });

      if (modelChanged && messages.length > 0) {
        clearMessages();
        const created = await api.createChat(
          activeProject?.id ?? null,
          t("sidebar.untitled"),
          draftModel
        );
        setActiveChatId(created.id);
        setActiveChatModel(created.model);
        setPinnedFiles([]);
        const list = await api.listChats(activeProject?.id ?? null);
        setChats(list);
      } else if (activeChatId && draftModel) {
        await api.updateChat(activeChatId, { model: draftModel });
        setActiveChatModel(draftModel);
        const list = await api.listChats(activeProject?.id ?? null);
        setChats(list);
        if (!modelChanged && !isStreaming) {
          const rows = await api.getChatMessages(activeChatId);
          setMessages(hydrateMessages(rows));
        }
      }

      toast.success(t("settings.model_updated_toast", { model: draftModel }));
      onClose();
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="model-settings-title"
      onCancel={(e) => {
        e.preventDefault();
        void handleCloseAndReload();
      }}
      className="m-auto w-full max-w-2xl border-none bg-transparent p-4 text-[#E8EAED] outline-none"
    >
      {open && (
        <motion.div
          {...scaleIn}
          className="glass-elevated max-h-[88vh] overflow-y-auto p-6 !rounded-[24px]"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FF7A45]/15 text-[#FF7A45]">
                {tab === "appearance" ? (
                  <Palette className="h-4 w-4" />
                ) : tab === "agent" ? (
                  <Wrench className="h-4 w-4" />
                ) : (
                  <Cpu className="h-4 w-4" />
                )}
              </span>
              <div className="text-start">
                <h1 id="model-settings-title" className="text-[18px] font-semibold text-white">
                  {t("settings.title")}
                </h1>
                <p className="text-[12.5px] text-[#9CA3AF]">{t("settings.subtitle")}</p>
              </div>
            </div>
            <GlassButton
              variant="icon"
              aria-label={t("settings.close_aria")}
              onClick={() => void handleCloseAndReload()}
            >
              <X className="h-4 w-4" />
            </GlassButton>
          </div>

          {/* Settings Tabs: Models & Language | Agent & Tools | Appearance */}
          <div role="tablist" className="mb-5 flex flex-wrap gap-2 border-b border-white/10 pb-3">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "models"}
              onClick={() => setTab("models")}
              className={`flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${
                tab === "models"
                  ? "bg-[#FF7A45] text-[#08090F] shadow-[0_0_12px_rgba(255,122,69,0.4)]"
                  : "border border-white/10 bg-white/[0.04] text-[#D1D5DB] hover:bg-white/[0.08]"
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>{t("settings.tab_models")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "agent"}
              onClick={() => setTab("agent")}
              className={`flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${
                tab === "agent"
                  ? "bg-[#FF7A45] text-[#08090F] shadow-[0_0_12px_rgba(255,122,69,0.4)]"
                  : "border border-white/10 bg-white/[0.04] text-[#D1D5DB] hover:bg-white/[0.08]"
              }`}
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>{t("settings.tab_agent")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "appearance"}
              onClick={() => setTab("appearance")}
              className={`flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${
                tab === "appearance"
                  ? "bg-[#FF7A45] text-[#08090F] shadow-[0_0_12px_rgba(255,122,69,0.4)]"
                  : "border border-white/10 bg-white/[0.04] text-[#D1D5DB] hover:bg-white/[0.08]"
              }`}
            >
              <Palette className="h-3.5 w-3.5" />
              <span>{t("settings.tab_appearance")}</span>
            </button>
          </div>

          {tab === "models" ? (
            <>
              {/* Language Switcher */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[#E8EAED]">
                  <Globe className="h-4 w-4 text-[#FF9E6E]" />
                  <span>{t("settings.language_label")}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {LANGUAGES.map((item) => {
                    const active = language === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => void handleLanguageChange(item.code)}
                        className={`cursor-pointer rounded-xl px-3 py-1.5 text-[12.5px] font-medium transition ${
                          active
                            ? "bg-[#FF7A45] text-[#08090F] shadow-[0_0_12px_rgba(255,122,69,0.4)]"
                            : "border border-white/10 bg-white/[0.04] text-[#D1D5DB] hover:bg-white/[0.08]"
                        }`}
                      >
                        {t(item.labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <ModelPickerPanel
                ollamaUrl={ollamaUrl}
                selectedModel={draftModel}
                contextLength={draftCtx}
                onSelectModel={(name, suggestedCtx) => {
                  setDraftModel(name);
                  setDraftCtx(suggestedCtx);
                }}
                onContextChange={setDraftCtx}
              />

              <div className="mt-6 flex justify-end gap-2.5">
                <GlassButton variant="ghost" onClick={() => void handleCloseAndReload()}>
                  {t("common.cancel")}
                </GlassButton>
                <GlassButton
                  variant="primary"
                  disabled={!draftModel || saving}
                  onClick={() => void handleSave()}
                >
                  {saving ? t("common.saving") : t("common.save")}
                </GlassButton>
              </div>
            </>
          ) : tab === "agent" ? (
            <div className="space-y-4">
              {/* Approval Mode selector with descriptions */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <div className="mb-3 flex items-center gap-2 text-[13px] font-medium text-[#E8EAED]">
                  <ShieldCheck className="h-4 w-4 text-[#FF9E6E]" />
                  <span>{t("settings.approval_mode_title")}</span>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      {
                        mode: "ask" as ApprovalMode,
                        labelKey: "topbar.approval_ask",
                        descKey: "topbar.approval_ask_tooltip",
                      },
                      {
                        mode: "auto" as ApprovalMode,
                        labelKey: "topbar.approval_auto",
                        descKey: "topbar.approval_auto_tooltip",
                      },
                      {
                        mode: "yolo" as ApprovalMode,
                        labelKey: "topbar.approval_yolo",
                        descKey: "topbar.approval_yolo_tooltip",
                      },
                    ]
                  ).map((opt) => {
                    const active = approvalMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void handleApprovalModeChange(opt.mode)}
                        className={`flex cursor-pointer flex-col items-start rounded-xl border p-3 text-start transition ${
                          active
                            ? opt.mode === "yolo"
                              ? "border-[#F87171]/60 bg-[#F87171]/15 text-white"
                              : "border-[#FF7A45]/70 bg-[#FF7A45]/15 text-white shadow-[0_0_12px_rgba(255,122,69,0.25)]"
                            : "border-white/10 bg-white/[0.03] text-[#D1D5DB] hover:bg-white/[0.06]"
                        }`}
                      >
                        <span className="text-[13px] font-semibold">{t(opt.labelKey)}</span>
                        <span className="mt-1 text-[11px] leading-snug text-[#9CA3AF]">
                          {t(opt.descKey)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Smart Forge toggle */}
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5 select-none">
                <div className="flex items-start gap-2.5">
                  <Zap className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9E6E]" />
                  <div>
                    <p className="text-[13px] font-medium text-[#E8EAED]">
                      {t("settings.smart_forge_label")}
                    </p>
                    <p className="text-[11.5px] text-[#9CA3AF]">
                      {t("settings.smart_forge_desc")}
                    </p>
                  </div>
                </div>
                <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={smartForgeEnabled}
                    onChange={(e) => void handleSmartForgeToggle(e.target.checked)}
                    className="peer sr-only"
                  />
                  <span className="h-5 w-9 rounded-full bg-white/15 transition peer-checked:bg-[#FF7A45]" />
                  <span className="absolute start-0.5 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-4 rtl:peer-checked:-translate-x-4" />
                </span>
              </label>

              {/* Smart Approval toggle */}
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5 select-none">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9E6E]" />
                  <div>
                    <p className="text-[13px] font-medium text-[#E8EAED]">
                      {t("settings.smart_approval_label")}
                    </p>
                    <p className="text-[11.5px] text-[#9CA3AF]">
                      {t("settings.smart_approval_desc")}
                    </p>
                  </div>
                </div>
                <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={smartApproval}
                    onChange={(e) => void handleSmartApprovalToggle(e.target.checked)}
                    className="peer sr-only"
                  />
                  <span className="h-5 w-9 rounded-full bg-white/15 transition peer-checked:bg-[#FF7A45]" />
                  <span className="absolute start-0.5 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-4 rtl:peer-checked:-translate-x-4" />
                </span>
              </label>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
                {onOpenSetup ? (
                  <GlassButton variant="ghost" size="sm" onClick={onOpenSetup}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{t("settings.rerun_setup")}</span>
                  </GlassButton>
                ) : (
                  <span />
                )}
                <GlassButton variant="primary" onClick={() => void handleCloseAndReload()}>
                  {t("common.close")}
                </GlassButton>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Theme selector */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[#E8EAED]">
                  <Palette className="h-4 w-4 text-[#FF9E6E]" />
                  <span>{t("settings.theme_label")}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {(["dark", "light", "system"] as ThemeMode[]).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => void handleThemeChange(opt)}
                      className={`cursor-pointer rounded-xl px-3 py-1.5 text-[12.5px] font-medium transition ${
                        theme === opt
                          ? "bg-[#FF7A45] text-[#08090F] shadow-[0_0_12px_rgba(255,122,69,0.4)]"
                          : "border border-white/10 bg-white/[0.04] text-[#D1D5DB] hover:bg-white/[0.08]"
                      }`}
                    >
                      {t(`settings.theme_${opt}`)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font size selector */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[#E8EAED]">
                  <Type className="h-4 w-4 text-[#FF9E6E]" />
                  <span>{t("settings.font_size_label")}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {(["small", "medium", "large"] as FontSizeOption[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => void handleFontSizeChange(sz)}
                      className={`cursor-pointer rounded-xl px-3 py-1.5 text-[12.5px] font-medium transition ${
                        fontSize === sz
                          ? "bg-[#FF7A45] text-[#08090F] shadow-[0_0_12px_rgba(255,122,69,0.4)]"
                          : "border border-white/10 bg-white/[0.04] text-[#D1D5DB] hover:bg-white/[0.08]"
                      }`}
                    >
                      {t(`settings.font_${sz}`)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Mascot Sounds toggle */}
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5 select-none">
                <div className="flex items-start gap-2.5">
                  <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9E6E]" />
                  <div>
                    <p className="text-[13px] font-medium text-[#E8EAED]">
                      {t("settings.mascot_sounds_label")}
                    </p>
                    <p className="text-[11.5px] text-[#9CA3AF]">
                      {t("settings.mascot_sounds_desc")}
                    </p>
                  </div>
                </div>
                <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={mascotSounds}
                    onChange={(e) => void handleMascotSoundsToggle(e.target.checked)}
                    className="peer sr-only"
                  />
                  <span className="h-5 w-9 rounded-full bg-white/15 transition peer-checked:bg-[#FF7A45]" />
                  <span className="absolute start-0.5 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-4 rtl:peer-checked:-translate-x-4" />
                </span>
              </label>

              <div className="mt-6 flex justify-end">
                <GlassButton variant="primary" onClick={() => void handleCloseAndReload()}>
                  {t("common.close")}
                </GlassButton>
              </div>
            </div>
          )}
        </motion.div>
      )}
    </dialog>
  );
}
