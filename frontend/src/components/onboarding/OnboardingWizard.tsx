import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle2,
  Flame,
  Globe,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, type OllamaStatus } from "@/api/client";
import { Forge } from "@/components/mascot/Forge";
import { ModelPickerPanel } from "@/components/models/ModelPickerPanel";
import { GlassButton } from "@/components/ui/GlassButton";
import type { SupportedLanguage } from "@/i18n";
import { fadeUp, scaleIn, spring } from "@/lib/motion";
import { useAppStore, type MascotMood } from "@/store/appStore";

interface OnboardingWizardProps {
  onComplete: () => void;
}

const LANGUAGES: Array<{ code: SupportedLanguage; labelKey: string }> = [
  { code: "ar", labelKey: "settings.language_ar" },
  { code: "en", labelKey: "settings.language_en" },
  { code: "fr", labelKey: "settings.language_fr" },
];

export function OnboardingWizard({ onComplete }: OnboardingWizardProps) {
  const { t, i18n } = useTranslation();
  const { ollamaUrl, selectedModel, contextLength, language, setConfig, setLanguage } =
    useAppStore();

  const [step, setStep] = useState<1 | 2>(1);
  const [urlInput, setUrlInput] = useState(ollamaUrl || "http://localhost:11434");
  const [checking, setChecking] = useState(true);
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [chosenModel, setChosenModel] = useState(selectedModel || "");
  const [ctxInput, setCtxInput] = useState(contextLength || 16384);
  const [discoveringModels, setDiscoveringModels] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const checkConnection = async (targetUrl?: string) => {
    setChecking(true);
    try {
      const res = await api.checkOllamaStatus(targetUrl ?? urlInput);
      setStatus(res);
    } catch (err) {
      setStatus({
        connected: false,
        url: targetUrl ?? urlInput,
        version: null,
        models: [],
        error: err instanceof Error ? err.message : t("errors.backend_unreachable"),
      });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkConnection(urlInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLanguageChange = async (lang: SupportedLanguage) => {
    await i18n.changeLanguage(lang);
    setLanguage(lang);
    try {
      await api.updateSettings({ language: lang });
    } catch {
      // backend might be unavailable during offline onboarding
    }
  };

  const forgeMood: MascotMood =
    step === 1
      ? checking
        ? "wave"
        : status?.connected
          ? "happy"
          : "confused"
      : discoveringModels
        ? "thinking"
        : chosenModel
          ? "happy"
          : "thinking";

  const handleFinishSetup = async () => {
    setSubmitting(true);
    try {
      await api.completeOnboarding({
        ollama_url: urlInput.trim(),
        selected_model: chosenModel.trim(),
        context_length: ctxInput,
        language,
      });
      setConfig({
        onboardingCompleted: true,
        ollamaUrl: urlInput.trim(),
        selectedModel: chosenModel.trim(),
        contextLength: ctxInput,
        language,
      });
      toast.success(t("onboarding.saved_toast"));
      onComplete();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative z-10 flex min-h-screen flex-col items-center justify-center px-4 py-10">
      {/* Language switcher pill bar */}
      <div className="mb-5 flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 backdrop-blur-md">
        <Globe className="h-3.5 w-3.5 text-[#FF9E6E]" />
        <span className="text-[11.5px] text-[#9CA3AF]">{t("onboarding.language_label")}:</span>
        <div className="flex items-center gap-1">
          {LANGUAGES.map((item) => {
            const active = language === item.code;
            return (
              <button
                key={item.code}
                type="button"
                onClick={() => void handleLanguageChange(item.code)}
                className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-medium transition ${
                  active
                    ? "bg-[#FF7A45] text-[#08090F]"
                    : "text-[#D1D5DB] hover:bg-white/10 hover:text-white"
                }`}
              >
                {t(item.labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3-dot progress bar */}
      <div className="mb-6 flex items-center gap-3" aria-label={t("onboarding.progress_aria")}>
        {[1, 2, 3].map((dot) => {
          const active = dot === step;
          const completed = dot < step;
          return (
            <span
              key={dot}
              className={`h-2.5 rounded-full transition-all duration-300 ${
                active
                  ? "w-8 bg-[#FF7A45] shadow-[0_0_12px_rgba(255,122,69,0.7)]"
                  : completed
                    ? "w-2.5 bg-[#FF9E6E]"
                    : "w-2.5 bg-white/15"
              }`}
            />
          );
        })}
      </div>

      {/* Inline Forge Mascot */}
      <motion.div layout transition={spring} className="mb-3">
        <Forge mood={forgeMood} size={136} />
      </motion.div>

      <AnimatePresence mode="wait">
        {step === 1 ? (
          <motion.section
            key="step-1"
            {...fadeUp}
            className="w-full max-w-lg text-center"
          >
            <h1 className="text-[32px] font-bold tracking-tight text-white">
              {t("onboarding.welcome_title")}
            </h1>
            <p className="mt-1 text-[15px] text-[#9CA3AF]">
              {t("onboarding.welcome_subtitle")}
            </p>

            <div className="glass-surface mt-6 p-6 text-start">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {checking ? (
                    <RefreshCw className="h-5 w-5 animate-spin text-[#FF7A45]" />
                  ) : status?.connected ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-[#4ADE80]" />
                  ) : (
                    <XCircle className="h-5 w-5 shrink-0 text-[#F87171]" />
                  )}
                  <div>
                    <p className="text-[14px] font-medium text-[#E8EAED]">
                      {checking
                        ? t("onboarding.connecting")
                        : status?.connected
                          ? t(
                              status.models.length === 1
                                ? "onboarding.connected_status_one"
                                : "onboarding.connected_status",
                              {
                                version: status.version ?? "",
                                count: status.models.length,
                              }
                            )
                          : t("onboarding.connect_failed")}
                    </p>
                    <p dir="ltr" className="font-mono text-[12px] text-[#9CA3AF]">
                      {urlInput}
                    </p>
                  </div>
                </div>
              </div>

              {!checking && !status?.connected && (
                <motion.div
                  {...scaleIn}
                  className="mt-5 space-y-3 rounded-xl border border-[#F87171]/25 bg-[#F87171]/5 p-4 text-[13px] text-[#E8EAED]"
                >
                  <p className="font-medium text-[#F87171]">
                    {t("onboarding.troubleshooting_title")}
                  </p>
                  <ul className="list-disc space-y-1.5 ps-5 text-[#D1D5DB]">
                    <li>{t("onboarding.tip_install")}</li>
                    <li>
                      {t("onboarding.tip_serve")}{" "}
                      <code
                        dir="ltr"
                        className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[12px]"
                      >
                        ollama serve
                      </code>
                    </li>
                    <li>{t("onboarding.tip_port")}</li>
                  </ul>
                </motion.div>
              )}

              <div className="mt-5">
                <label
                  htmlFor="ollama-url"
                  className="mb-1.5 block text-[12px] font-medium text-[#9CA3AF]"
                >
                  {t("onboarding.ollama_url")}
                </label>
                <div className="flex gap-2">
                  <input
                    id="ollama-url"
                    type="url"
                    dir="ltr"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    className="h-10 flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 font-mono text-[13px] text-white outline-none transition focus:border-[#FF7A45]"
                  />
                  <GlassButton
                    variant="glass"
                    onClick={() => void checkConnection(urlInput)}
                    disabled={checking}
                  >
                    <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />
                    <span>{t("common.retry")}</span>
                  </GlassButton>
                </div>
              </div>

              <div className="mt-6 flex justify-end">
                <GlassButton
                  variant="primary"
                  size="lg"
                  disabled={checking || !status?.connected}
                  onClick={() => setStep(2)}
                >
                  <span>{t("common.continue")}</span>
                  <ArrowRight className="h-4 w-4 rtl:rotate-180" />
                </GlassButton>
              </div>
            </div>
          </motion.section>
        ) : (
          <motion.section
            key="step-2"
            {...fadeUp}
            className="w-full max-w-2xl text-center"
          >
            <h1 className="text-[32px] font-bold tracking-tight text-white">
              {t("onboarding.choose_brain_title")}
            </h1>
            <p className="mt-1 text-[15px] text-[#9CA3AF]">
              {t("onboarding.choose_brain_subtitle")}
            </p>

            <div className="glass-surface mt-6 p-6">
              <ModelPickerPanel
                ollamaUrl={urlInput}
                selectedModel={chosenModel}
                contextLength={ctxInput}
                onSelectModel={(modelName, suggestedCtx) => {
                  setChosenModel(modelName);
                  setCtxInput(suggestedCtx);
                }}
                onContextChange={setCtxInput}
                onLoadingChange={setDiscoveringModels}
              />

              <div className="mt-6 flex items-center justify-between gap-3">
                <GlassButton variant="ghost" onClick={() => setStep(1)}>
                  {t("common.back")}
                </GlassButton>
                <GlassButton
                  variant="primary"
                  size="lg"
                  disabled={!chosenModel || submitting}
                  onClick={() => void handleFinishSetup()}
                >
                  <Flame className="h-4 w-4" />
                  <span>{submitting ? t("common.saving") : t("onboarding.finish_setup")}</span>
                </GlassButton>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
