import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Flame,
  RefreshCw,
  Terminal,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { api, type OllamaStatus } from "@/api/client";
import { Forge } from "@/components/mascot/Forge";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp, scaleIn, spring, stagger } from "@/lib/motion";
import { extractModelBillionSize } from "@/lib/utils";
import { useAppStore, type MascotMood } from "@/store/appStore";

interface OnboardingWizardProps {
  onComplete: () => void;
}

export function OnboardingWizard({ onComplete }: OnboardingWizardProps) {
  const { ollamaUrl, selectedModel, contextLength, setConfig } = useAppStore();

  const [step, setStep] = useState<1 | 2>(1);
  const [urlInput, setUrlInput] = useState(ollamaUrl || "http://localhost:11434");
  const [checking, setChecking] = useState(true);
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [chosenModel, setChosenModel] = useState(selectedModel || "");
  const [ctxInput, setCtxInput] = useState(contextLength || 32768);
  const [submitting, setSubmitting] = useState(false);

  const checkConnection = async (targetUrl?: string) => {
    setChecking(true);
    try {
      const res = await api.checkOllamaStatus(targetUrl ?? urlInput);
      setStatus(res);
      if (res.connected && res.models.length > 0 && !chosenModel) {
        const rec = res.models.find((m) => m.recommended) ?? res.models[0];
        setChosenModel(rec.name);
      }
    } catch (err) {
      setStatus({
        connected: false,
        url: targetUrl ?? urlInput,
        version: null,
        models: [],
        error: err instanceof Error ? err.message : "Could not reach backend",
      });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkConnection(urlInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const forgeMood: MascotMood =
    step === 1
      ? checking
        ? "wave"
        : status?.connected
          ? "happy"
          : "confused"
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
      });
      setConfig({
        onboardingCompleted: true,
        ollamaUrl: urlInput.trim(),
        selectedModel: chosenModel.trim(),
        contextLength: ctxInput,
      });
      toast.success("Welcome to the forge! 🔥");
      onComplete();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save setup");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative z-10 flex min-h-screen flex-col items-center justify-center px-4 py-10">
      {/* 3-dot progress bar (Screen 3 Project Open arrives in M2) */}
      <div className="mb-8 flex items-center gap-3" aria-label="Onboarding progress">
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
        <Forge mood={forgeMood} size={148} />
      </motion.div>

      <AnimatePresence mode="wait">
        {step === 1 ? (
          <motion.section
            key="step-1"
            {...fadeUp}
            className="w-full max-w-lg text-center"
          >
            <h1 className="text-[32px] font-bold tracking-tight text-white">
              Welcome to Forgegravity
            </h1>
            <p className="mt-1 text-[15px] text-[#9CA3AF]">
              Let&apos;s get your forge fired up.
            </p>

            <div className="glass-surface mt-6 p-6 text-left">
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
                        ? "Connecting to local Ollama..."
                        : status?.connected
                          ? `Ollama v${status.version} · ${status.models.length} model${status.models.length === 1 ? "" : "s"} ready`
                          : "Could not connect to Ollama"}
                    </p>
                    <p className="font-mono text-[12px] text-[#9CA3AF]">{urlInput}</p>
                  </div>
                </div>
              </div>

              {!checking && !status?.connected && (
                <motion.div
                  {...scaleIn}
                  className="mt-5 space-y-3 rounded-xl border border-[#F87171]/25 bg-[#F87171]/5 p-4 text-[13px] text-[#E8EAED]"
                >
                  <p className="font-medium text-[#F87171]">Troubleshooting checklist:</p>
                  <ul className="list-disc space-y-1.5 pl-5 text-[#D1D5DB]">
                    <li>Ollama not installed? Download it from ollama.com.</li>
                    <li>
                      Not running? Start it: open the Ollama app or run{" "}
                      <code className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[12px]">
                        ollama serve
                      </code>
                    </li>
                    <li>Running on another port? Update the custom URL below.</li>
                  </ul>
                </motion.div>
              )}

              <div className="mt-5">
                <label htmlFor="ollama-url" className="mb-1.5 block text-[12px] font-medium text-[#9CA3AF]">
                  Ollama URL
                </label>
                <div className="flex gap-2">
                  <input
                    id="ollama-url"
                    type="url"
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
                    <span>Retry</span>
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
                  <span>Continue</span>
                  <ArrowRight className="h-4 w-4" />
                </GlassButton>
              </div>
            </div>
          </motion.section>
        ) : (
          <motion.section
            key="step-2"
            {...fadeUp}
            className="w-full max-w-lg text-center"
          >
            <h1 className="text-[32px] font-bold tracking-tight text-white">
              Choose your brain
            </h1>
            <p className="mt-1 text-[15px] text-[#9CA3AF]">
              Smaller models are faster but struggle with file edits.
            </p>

            <div className="glass-surface mt-6 p-6 text-left">
              {status && status.models.length > 0 ? (
                <motion.div variants={stagger} initial="initial" animate="animate" className="space-y-2.5">
                  {status.models.map((model) => {
                    const selected = chosenModel === model.name;
                    const billions = extractModelBillionSize(model.name);
                    const isSmall = billions !== null && billions < 7;

                    return (
                      <motion.button
                        key={model.name}
                        variants={fadeUp}
                        whileHover={{ scale: 1.01 }}
                        whileTap={{ scale: 0.99 }}
                        type="button"
                        onClick={() => setChosenModel(model.name)}
                        className={`flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition ${
                          selected
                            ? "border-[#FF7A45] bg-[#FF7A45]/10 shadow-[0_0_20px_-6px_rgba(255,122,69,0.5)]"
                            : "border-white/10 bg-white/[0.03] hover:border-[#FF7A45]/50 hover:bg-white/[0.06]"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <Cpu className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-[#FF7A45]" : "text-[#9CA3AF]"}`} />
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[13px] font-medium text-white">
                                {model.name}
                              </span>
                              {model.recommended && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#FF7A45]/20 px-2 py-0.5 text-[11px] font-medium text-[#FF9E6E]">
                                  <Flame className="h-3 w-3" />
                                  Recommended
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[12px] text-[#9CA3AF]">
                              {model.size_gb} GB
                              {model.parameter_size ? ` · ${model.parameter_size}` : ""}
                            </p>
                            {isSmall && (
                              <p className="mt-1 flex items-center gap-1.5 text-[12px] text-[#FBBF24]">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                <span>May struggle with complex edits</span>
                              </p>
                            )}
                          </div>
                        </div>

                        <span
                          className={`mt-1 h-4 w-4 shrink-0 rounded-full border-2 transition ${
                            selected ? "border-[#FF7A45] bg-[#FF7A45]" : "border-white/25"
                          }`}
                        />
                      </motion.button>
                    );
                  })}
                </motion.div>
              ) : (
                <div className="rounded-xl border border-[#FBBF24]/30 bg-[#FBBF24]/5 p-4 text-[13px] text-[#E8EAED]">
                  <p className="flex items-center gap-2 font-medium text-[#FBBF24]">
                    <Terminal className="h-4 w-4" />
                    No local Ollama models pulled yet
                  </p>
                  <p className="mt-1.5 text-[#D1D5DB]">
                    Pull a recommended coding model in your terminal, then click Refresh:
                  </p>
                  <code className="mt-2 block rounded-lg bg-black/50 px-3 py-2 font-mono text-[12px] text-[#FF9E6E]">
                    ollama pull qwen2.5-coder:7b
                  </code>
                  <div className="mt-3 flex gap-2">
                    <GlassButton
                      variant="glass"
                      size="sm"
                      onClick={() => void checkConnection(urlInput)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Refresh models</span>
                    </GlassButton>
                  </div>
                </div>
              )}

              <div className="mt-5">
                <label htmlFor="context-length" className="mb-1.5 block text-[12px] font-medium text-[#9CA3AF]">
                  Context length (tokens)
                </label>
                <input
                  id="context-length"
                  type="number"
                  min={2048}
                  max={131072}
                  step={1024}
                  value={ctxInput}
                  onChange={(e) => setCtxInput(Number(e.target.value) || 32768)}
                  className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 font-mono text-[13px] text-white outline-none transition focus:border-[#FF7A45]"
                />
                <p className="mt-1 text-[12px] text-[#6B7280]">
                  Default 32,768. Higher context uses more VRAM/RAM.
                </p>
              </div>

              <div className="mt-6 flex items-center justify-between gap-3">
                <GlassButton variant="ghost" onClick={() => setStep(1)}>
                  Back
                </GlassButton>
                <GlassButton
                  variant="primary"
                  size="lg"
                  disabled={!chosenModel || submitting}
                  onClick={() => void handleFinishSetup()}
                >
                  <span>{submitting ? "Saving..." : "Finish Setup"}</span>
                </GlassButton>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
