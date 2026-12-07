import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Cpu, Globe, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/api/client";
import { ModelPickerPanel } from "@/components/models/ModelPickerPanel";
import { GlassButton } from "@/components/ui/GlassButton";
import type { SupportedLanguage } from "@/i18n";
import { scaleIn } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

interface ModelSettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

const LANGUAGES: Array<{ code: SupportedLanguage; labelKey: string }> = [
  { code: "ar", labelKey: "settings.language_ar" },
  { code: "en", labelKey: "settings.language_en" },
  { code: "fr", labelKey: "settings.language_fr" },
];

export function ModelSettingsDialog({ open, onClose }: ModelSettingsDialogProps) {
  const { t, i18n } = useTranslation();
  const {
    ollamaUrl,
    selectedModel,
    contextLength,
    language,
    activeChatId,
    activeProject,
    setConfig,
    setLanguage,
    setActiveChatModel,
    setChats,
  } = useAppStore();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [draftModel, setDraftModel] = useState(selectedModel);
  const [draftCtx, setDraftCtx] = useState(contextLength);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraftModel(selectedModel);
      setDraftCtx(contextLength);
    }
  }, [open, selectedModel, contextLength]);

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

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.updateSettings({
        selected_model: draftModel,
        context_length: draftCtx,
        language,
      });
      setConfig({ selectedModel: draftModel, contextLength: draftCtx, language });

      if (activeChatId && draftModel) {
        await api.updateChat(activeChatId, { model: draftModel });
        setActiveChatModel(draftModel);
        const list = await api.listChats(activeProject?.id);
        setChats(list);
      }

      toast.success(t("settings.model_updated_toast", { model: draftModel }));
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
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
        onClose();
      }}
      className="m-auto w-full max-w-2xl border-none bg-transparent p-4 text-[#E8EAED] outline-none"
    >
      {open && (
        <motion.div
          {...scaleIn}
          className="glass-elevated max-h-[88vh] overflow-y-auto p-6 !rounded-[24px]"
        >
          <div className="mb-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FF7A45]/15 text-[#FF7A45]">
                <Cpu className="h-4 w-4" />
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
              onClick={onClose}
            >
              <X className="h-4 w-4" />
            </GlassButton>
          </div>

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
            <GlassButton variant="ghost" onClick={onClose}>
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
        </motion.div>
      )}
    </dialog>
  );
}
