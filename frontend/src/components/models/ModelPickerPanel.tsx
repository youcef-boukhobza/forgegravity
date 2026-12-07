import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  Ban,
  ChevronDown,
  Cpu,
  Flame,
  Monitor,
  RefreshCw,
  SlidersHorizontal,
  Terminal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  api,
  type FitClass,
  type HardwareProfile,
  type OllamaModel,
  type PullSuggestion,
} from "@/api/client";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp, scaleIn } from "@/lib/motion";
import { classifyWithContext } from "@/lib/vram";
import { useAppStore } from "@/store/appStore";

interface ModelPickerPanelProps {
  ollamaUrl: string;
  selectedModel: string;
  contextLength: number;
  onSelectModel: (modelName: string, suggestedContext: number) => void;
  onContextChange: (ctx: number) => void;
  onLoadingChange?: (loading: boolean) => void;
}

export function HardwareCard({
  hardware,
  refreshing,
  onRescan,
}: {
  hardware: HardwareProfile;
  refreshing: boolean;
  onRescan: () => void;
}) {
  const { t } = useTranslation();
  const hasGpu = hardware.backend !== "cpu" && hardware.gpu_name !== null;

  return (
    <div
      className={`rounded-2xl border p-4 text-start ${
        hasGpu
          ? "border-white/12 bg-white/[0.04]"
          : "border-[#F87171]/35 bg-[#F87171]/10"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              hasGpu
                ? "bg-[#FF7A45]/15 text-[#FF9E6E]"
                : "bg-[#F87171]/20 text-[#F87171]"
            }`}
          >
            {hasGpu ? <Monitor className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          </span>

          <div className="space-y-1 text-[13px]">
            {hasGpu ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-white">{hardware.gpu_name}</span>
                  <span className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] uppercase text-[#FF9E6E]">
                    {hardware.backend}
                  </span>
                  <span className="rounded-full bg-white/[0.05] px-2 py-0.5 font-mono text-[10.5px] text-[#9CA3AF]">
                    {hardware.detection_source}
                  </span>
                </div>
                <p className="text-[#D1D5DB]">
                  {t("models.vram_label")}{" "}
                  <span className="font-mono text-white">
                    {hardware.vram_total_gb ?? "?"} GB
                  </span>{" "}
                  ({hardware.vram_free_gb ?? "?"} GB {t("models.free")}) · {t("models.ram_label")}{" "}
                  <span className="font-mono text-white">{hardware.ram_total_gb} GB</span> (
                  {hardware.ram_free_gb} GB {t("models.free")})
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold text-[#FCA5A5]">
                  {t("models.no_gpu_warning")}
                </p>
                <p className="text-[#E5E7EB]">
                  {t("models.ram_label")}{" "}
                  <span className="font-mono">{hardware.ram_total_gb} GB</span> (
                  {hardware.ram_free_gb} GB {t("models.free")}) · {t("models.backend_label")}{" "}
                  <span className="font-mono uppercase">{hardware.backend}</span>
                </p>
              </>
            )}
          </div>
        </div>

        <GlassButton
          variant="glass"
          size="sm"
          onClick={onRescan}
          disabled={refreshing}
          title={t("models.rescan_hw")}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span className="hidden sm:inline">{t("models.rescan_hw")}</span>
        </GlassButton>
      </div>
    </div>
  );
}

export function ModelPickerPanel({
  ollamaUrl,
  selectedModel,
  contextLength,
  onSelectModel,
  onContextChange,
  onLoadingChange,
}: ModelPickerPanelProps) {
  const { t } = useTranslation();
  const prefersReducedMotion = useReducedMotion();
  const { setHardwareProfile, setAvailableModels } = useAppStore();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [pullSuggestions, setPullSuggestions] = useState<PullSuggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [noToolsWarning, setNoToolsWarning] = useState<string | null>(null);
  const [showManualCtx, setShowManualCtx] = useState(false);
  const [pendingWarningModel, setPendingWarningModel] = useState<OllamaModel | null>(null);

  const ctxInputRef = useRef<HTMLInputElement>(null);
  const warnDialogRef = useRef<HTMLDialogElement>(null);

  const loadDiscovery = useCallback(
    async (refreshHardware = false) => {
      if (refreshHardware) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      onLoadingChange?.(true);
      setError(null);

      try {
        const hw = await api.getHardware(refreshHardware);
        setHardware(hw);
        setHardwareProfile(hw);

        const res = await api.getModels(ollamaUrl, false);
        setHardware(res.hardware);
        setHardwareProfile(res.hardware);
        setModels(res.models);
        setAvailableModels(res.models);
        setPullSuggestions(res.pull_suggestions);

        // Preserve existing selection only if still installed AND supports tools
        const existing = res.models.find(
          (m) => m.name === selectedModel && m.supports_tools !== false
        );
        if (existing) {
          onSelectModel(existing.name, existing.suggested_context);
        } else {
          const toolCapable = res.models.filter((m) => m.supports_tools !== false);
          if (toolCapable.length > 0) {
            const best =
              toolCapable.find((m) => m.recommended) ??
              toolCapable.find((m) => m.fit_class === "perfect") ??
              toolCapable[0];
            onSelectModel(best.name, best.suggested_context);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t("errors.load_models_failed"));
      } finally {
        setLoading(false);
        setRefreshing(false);
        onLoadingChange?.(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ollamaUrl]
  );

  useEffect(() => {
    void loadDiscovery(false);
  }, [loadDiscovery]);

  // Manage native modal <dialog> for too_big warning
  useEffect(() => {
    const dialog = warnDialogRef.current;
    if (!dialog) return;
    if (pendingWarningModel) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingWarningModel]);

  const handleCardSelect = (model: OllamaModel) => {
    if (model.supports_tools === false || model.fit_class === "no_tools") {
      const msg = t("models.no_tools_click_warning");
      setNoToolsWarning(msg);
      toast.warning(msg);
      return;
    }
    setNoToolsWarning(null);
    if (model.fit_class === "too_big") {
      setPendingWarningModel(model);
      return;
    }
    onSelectModel(model.name, model.suggested_context);
  };

  const confirmTooBigSelection = () => {
    if (pendingWarningModel) {
      onSelectModel(pendingWarningModel.name, pendingWarningModel.suggested_context);
    }
    setPendingWarningModel(null);
  };

  const groups = useMemo(() => {
    const perfect = models.filter(
      (m) => m.supports_tools !== false && m.fit_class === "perfect"
    );
    const slower = models.filter(
      (m) =>
        m.supports_tools !== false &&
        (m.fit_class === "tight" || m.fit_class === "cpu_offload")
    );
    const tooBig = models.filter(
      (m) => m.supports_tools !== false && m.fit_class === "too_big"
    );
    const noTools = models.filter(
      (m) => m.supports_tools === false || m.fit_class === "no_tools"
    );
    return { perfect, slower, tooBig, noTools };
  }, [models]);

  const activeModelObj = useMemo(
    () => models.find((m) => m.name === selectedModel) ?? null,
    [models, selectedModel]
  );

  const liveMeter = useMemo(() => {
    if (!activeModelObj) return null;
    return classifyWithContext(activeModelObj, hardware, contextLength);
  }, [activeModelObj, hardware, contextLength]);

  const getLocalizedFitReason = (fitClass: FitClass) => {
    const hasGpu = hardware?.backend !== "cpu" && hardware?.vram_free_gb !== null;
    switch (fitClass) {
      case "perfect":
        return hasGpu ? t("models.fit_perfect_gpu") : t("models.fit_perfect_cpu");
      case "tight":
        return t("models.fit_tight");
      case "cpu_offload":
        return t("models.fit_offload");
      case "too_big":
        return t("models.fit_too_big");
      case "no_tools":
        return t("models.no_tools_reason");
    }
  };

  const renderModelCard = (model: OllamaModel) => {
    const isNoTools = model.supports_tools === false || model.fit_class === "no_tools";
    const selected = !isNoTools && selectedModel === model.name;
    const isTooBig = model.fit_class === "too_big";
    const isSlower = model.fit_class === "tight" || model.fit_class === "cpu_offload";

    return (
      <div
        key={model.name}
        className={`rounded-xl border p-3.5 transition ${
          isNoTools
            ? "border-[#F87171]/30 bg-[#F87171]/[0.04] opacity-75"
            : selected
              ? "border-[#FF7A45] bg-[#FF7A45]/10 shadow-[0_0_20px_-6px_rgba(255,122,69,0.5)]"
              : isTooBig
                ? "border-[#F87171]/25 bg-white/[0.025] hover:border-[#F87171]/60 hover:bg-white/[0.05]"
                : "border-white/10 bg-white/[0.03] hover:border-[#FF7A45]/50 hover:bg-white/[0.06]"
        }`}
      >
        <button
          type="button"
          onClick={() => handleCardSelect(model)}
          aria-disabled={isNoTools}
          className={`flex w-full items-start justify-between gap-3 text-start ${
            isNoTools ? "cursor-not-allowed" : "cursor-pointer"
          }`}
        >
          <div className="flex items-start gap-3">
            {isNoTools ? (
              <Ban className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" />
            ) : (
              <Cpu
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  selected ? "text-[#FF7A45]" : isTooBig ? "text-[#F87171]" : "text-[#9CA3AF]"
                }`}
              />
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[13px] font-semibold text-white">
                  {model.name}
                </span>
                {isNoTools && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#F87171]/40 bg-[#F87171]/15 px-2 py-0.5 text-[11px] font-medium text-[#FCA5A5]">
                    <AlertTriangle className="h-3 w-3" />
                    {t("models.no_tools_badge")}
                  </span>
                )}
                {!isNoTools && model.recommended && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FF7A45]/20 px-2 py-0.5 text-[11px] font-medium text-[#FF9E6E]">
                    <Flame className="h-3 w-3" />
                    {t("models.recommended")}
                  </span>
                )}
              </div>

              <p className="text-[12px] text-[#9CA3AF]">
                {model.parameter_size ?? "?"} · {model.quantization ?? t("common.default")} ·{" "}
                <span className="font-mono text-[#D1D5DB]">{model.size_gb} GB</span>
              </p>

              <p
                className={`text-[12px] ${
                  isNoTools || isTooBig
                    ? "text-[#FCA5A5]"
                    : isSlower
                      ? "text-[#FCD34D]"
                      : "text-[#86EFAC]"
                }`}
              >
                {!isNoTools && (
                  <>
                    {t("models.estimated_vram")}{" "}
                    <span className="font-mono">~{model.estimated_vram_gb} GB</span> ·{" "}
                  </>
                )}
                {getLocalizedFitReason(model.fit_class)}
              </p>

              {!isNoTools && (
                <p className="text-[12px] text-[#D1D5DB]">
                  {t("models.suggested_context")}{" "}
                  <span className="font-mono text-[#FF9E6E]">
                    {model.suggested_context.toLocaleString()} {t("models.tokens")}
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* Radio button — visibly disabled for no_tools */}
          <input
            type="radio"
            name="forge-model-select"
            checked={selected}
            disabled={isNoTools}
            readOnly
            tabIndex={-1}
            aria-label={model.name}
            className="mt-1 h-4 w-4 shrink-0 accent-[#FF7A45] disabled:cursor-not-allowed disabled:opacity-40"
          />
        </button>

        {!isNoTools && (
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={() => {
                if (!selected) {
                  handleCardSelect(model);
                }
                setShowManualCtx(true);
                window.setTimeout(() => ctxInputRef.current?.focus(), 60);
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-[#9CA3AF] transition hover:bg-white/10 hover:text-white"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>{t("models.edit_manual")}</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="flex items-center gap-2 text-[13.5px] text-[#FF9E6E]">
          <span>{t("models.checking_hw_models")}</span>
        </div>
        <div className="space-y-3">
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className={`h-16 rounded-2xl border border-white/10 bg-white/[0.04] ${
                prefersReducedMotion ? "" : "animate-pulse"
              }`}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-start">
      {hardware && (
        <HardwareCard
          hardware={hardware}
          refreshing={refreshing}
          onRescan={() => void loadDiscovery(true)}
        />
      )}

      {error && (
        <div className="rounded-xl border border-[#F87171]/30 bg-[#F87171]/10 p-3.5 text-[13px] text-[#FCA5A5]">
          {error}
        </div>
      )}

      {noToolsWarning && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-[#F87171]/40 bg-[#F87171]/12 p-3.5 text-[13px] text-[#FCA5A5]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171]" />
          <span>{noToolsWarning}</span>
        </div>
      )}

      <div className="flex items-center justify-between">
        <span className="text-[12.5px] font-medium text-[#9CA3AF]">
          {t("models.installed_count", { count: models.length })}
        </span>
        <GlassButton
          variant="glass"
          size="sm"
          onClick={() => void loadDiscovery(true)}
          disabled={refreshing}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span>{t("models.refresh")}</span>
        </GlassButton>
      </div>

      {models.length === 0 ? (
        <div className="rounded-xl border border-[#FBBF24]/30 bg-[#FBBF24]/5 p-4 text-[13px] text-[#E8EAED]">
          <p className="flex items-center gap-2 font-medium text-[#FBBF24]">
            <Terminal className="h-4 w-4" />
            {t("models.no_models_title")}
          </p>
          <p className="mt-1.5 text-[#D1D5DB]">{t("models.no_models_subtitle")}</p>
          <div className="mt-2.5 space-y-2">
            {pullSuggestions.map((s) => (
              <div key={s.command} className="rounded-lg bg-black/50 px-3 py-2">
                <code dir="ltr" className="block font-mono text-[12px] text-[#FF9E6E]">
                  {s.command}
                </code>
                <span className="text-[11.5px] text-[#9CA3AF]">{s.note}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <section aria-label={t("models.installed_count", { count: models.length })} className="space-y-2.5">
          {groups.perfect.length > 0 && (
            <details className="forge-group glass-surface !rounded-2xl p-3" open>
              <summary className="flex items-center justify-between gap-2 px-1 py-1 text-[13px] font-semibold text-[#86EFAC]">
                <span>{t("models.group_perfect", { count: groups.perfect.length })}</span>
                <ChevronDown className="forge-chevron h-4 w-4 text-[#9CA3AF]" />
              </summary>
              <motion.div {...fadeUp} className="mt-3 space-y-2.5">
                {groups.perfect.map(renderModelCard)}
              </motion.div>
            </details>
          )}

          {groups.slower.length > 0 && (
            <details className="forge-group glass-surface !rounded-2xl p-3">
              <summary className="flex items-center justify-between gap-2 px-1 py-1 text-[13px] font-semibold text-[#FCD34D]">
                <span>{t("models.group_slower", { count: groups.slower.length })}</span>
                <ChevronDown className="forge-chevron h-4 w-4 text-[#9CA3AF]" />
              </summary>
              <div className="mt-3 space-y-2.5">{groups.slower.map(renderModelCard)}</div>
            </details>
          )}

          {groups.tooBig.length > 0 && (
            <details className="forge-group glass-surface !rounded-2xl border-[#F87171]/25 p-3">
              <summary className="flex items-center justify-between gap-2 px-1 py-1 text-[13px] font-semibold text-[#FCA5A5]">
                <span>{t("models.group_too_big", { count: groups.tooBig.length })}</span>
                <ChevronDown className="forge-chevron h-4 w-4 text-[#9CA3AF]" />
              </summary>
              <div className="mt-3 space-y-2.5">{groups.tooBig.map(renderModelCard)}</div>
            </details>
          )}

          {groups.noTools.length > 0 && (
            <details className="forge-group glass-surface !rounded-2xl border-[#F87171]/35 p-3" open>
              <summary className="flex items-center justify-between gap-2 px-1 py-1 text-[13px] font-semibold text-[#FCA5A5]">
                <span>{t("models.group_no_tools", { count: groups.noTools.length })}</span>
                <ChevronDown className="forge-chevron h-4 w-4 text-[#9CA3AF]" />
              </summary>
              <div className="mt-3 space-y-2.5">{groups.noTools.map(renderModelCard)}</div>
            </details>
          )}
        </section>
      )}

      {/* Context Length & Live VRAM Meter */}
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="context-length" className="text-[12.5px] font-medium text-[#D1D5DB]">
            {t("models.context_length")}
          </label>
          {activeModelObj && activeModelObj.supports_tools !== false && (
            <button
              type="button"
              onClick={() => onContextChange(activeModelObj.suggested_context)}
              className="cursor-pointer text-[11.5px] text-[#FF9E6E] hover:underline"
            >
              {t("models.reset_smart_suggestion", {
                count: activeModelObj.suggested_context.toLocaleString(),
              })}
            </button>
          )}
        </div>

        <input
          ref={ctxInputRef}
          id="context-length"
          type="number"
          min={1024}
          max={131072}
          step={1024}
          value={contextLength}
          onChange={(e) => onContextChange(Math.max(1024, Number(e.target.value) || 4096))}
          className={`mt-2 h-10 w-full rounded-xl border bg-white/[0.04] px-3 font-mono text-[13px] text-white outline-none transition focus:border-[#FF7A45] ${
            showManualCtx ? "border-[#FF7A45]" : "border-white/10"
          }`}
        />

        {liveMeter && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#D1D5DB]">
                {t("models.vram_usage", {
                  required: liveMeter.requiredGb,
                  budget: liveMeter.budgetGb,
                })}
              </span>
              <span className="font-mono text-[11.5px] text-[#9CA3AF]">
                {Math.min(
                  100,
                  Math.round((liveMeter.requiredGb / Math.max(0.1, liveMeter.budgetGb)) * 100)
                )}
                %
              </span>
            </div>
            <progress
              aria-label={t("models.vram_aria")}
              className="forge-vram-progress"
              max={liveMeter.budgetGb}
              value={Math.min(liveMeter.budgetGb, liveMeter.requiredGb)}
              data-level={
                liveMeter.fitClass === "too_big"
                  ? "danger"
                  : liveMeter.fitClass === "tight" || liveMeter.fitClass === "cpu_offload"
                    ? "warn"
                    : "ok"
              }
            />
          </div>
        )}
      </div>

      {/* Red confirmation modal when user picks a too_big model */}
      <dialog
        ref={warnDialogRef}
        aria-labelledby="too-big-warn-title"
        onCancel={(e) => {
          e.preventDefault();
          setPendingWarningModel(null);
        }}
        className="m-auto w-full max-w-md border-none bg-transparent p-4 text-[#E8EAED] outline-none"
      >
        <motion.div
          {...scaleIn}
          className="glass-elevated border-[#F87171]/40 p-6 !rounded-2xl"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F87171]/20 text-[#F87171]">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <h1 id="too-big-warn-title" className="text-[16px] font-semibold text-white">
                {t("models.too_big_title")}
              </h1>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#D1D5DB]">
                {t("models.too_big_body", {
                  name: pendingWarningModel?.name ?? "",
                  required: pendingWarningModel?.estimated_vram_gb ?? 0,
                  free: hardware?.vram_free_gb ?? hardware?.ram_free_gb ?? "?",
                })}
              </p>
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2.5">
            <GlassButton
              variant="glass"
              autoFocus
              onClick={() => setPendingWarningModel(null)}
            >
              {t("common.cancel")}
            </GlassButton>
            <GlassButton
              variant="primary"
              onClick={confirmTooBigSelection}
              className="!bg-none !bg-[#EF4444] !text-white hover:!shadow-[0_0_20px_rgba(239,68,68,0.5)]"
            >
              {t("models.proceed_anyway")}
            </GlassButton>
          </div>
        </motion.div>
      </dialog>
    </div>
  );
}
