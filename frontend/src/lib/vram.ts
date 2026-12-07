import type { FitClass, HardwareProfile, OllamaModel } from "@/api/client";

export function parseParamsBillion(parameterSize: string | null | undefined, name = ""): number {
  for (const src of [parameterSize ?? "", name]) {
    const match = src.match(/(\d+(?:\.\d+)?)\s*([bm])/i);
    if (match) {
      const val = Number.parseFloat(match[1]);
      return match[2].toLowerCase() === "m" ? val / 1000 : val;
    }
  }
  return 7.0;
}

export function estimateVramGb(model: OllamaModel, contextLength: number): number {
  const weightsGb = (model.size_bytes / 1024 ** 3) * 1.2;
  const paramsB = parseParamsBillion(model.parameter_size, model.name);
  const kvGb = paramsB * (Math.max(1024, contextLength) / 8192) * 0.15;
  const overheadGb = 0.8;
  return Number((weightsGb + kvGb + overheadGb).toFixed(2));
}

export function classifyWithContext(
  model: OllamaModel,
  hardware: HardwareProfile | null,
  contextLength: number
): { requiredGb: number; budgetGb: number; fitClass: FitClass; reason: string } {
  const requiredGb = estimateVramGb(model, contextLength);
  if (!hardware) {
    return {
      requiredGb,
      budgetGb: 8,
      fitClass: model.fit_class,
      reason: model.fit_reason,
    };
  }

  const hasGpu = hardware.vram_free_gb !== null && hardware.backend !== "cpu";
  const budgetGb = (hasGpu ? hardware.vram_free_gb : hardware.ram_free_gb) || hardware.ram_free_gb;

  if (requiredGb <= budgetGb * 0.85) {
    return {
      requiredGb,
      budgetGb,
      fitClass: "perfect",
      reason: hasGpu ? "models.fit_perfect_gpu" : "models.fit_perfect_cpu",
    };
  }
  if (requiredGb <= budgetGb) {
    return {
      requiredGb,
      budgetGb,
      fitClass: "tight",
      reason: "models.fit_tight",
    };
  }
  if (requiredGb <= budgetGb * 2.5) {
    return {
      requiredGb,
      budgetGb,
      fitClass: "cpu_offload",
      reason: "models.fit_offload",
    };
  }
  return {
    requiredGb,
    budgetGb,
    fitClass: "too_big",
    reason: "models.fit_too_big",
  };
}
