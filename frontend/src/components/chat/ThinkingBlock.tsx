import { useEffect, useState } from "react";
import { Brain, ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

interface ThinkingBlockProps {
  thinking: string;
  durationMs?: number;
  isStreaming?: boolean;
}

export function ThinkingBlock({
  thinking,
  durationMs,
  isStreaming = false,
}: ThinkingBlockProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(isStreaming);

  useEffect(() => {
    setExpanded(isStreaming);
  }, [isStreaming]);

  if (!thinking) return null;
  const seconds = Math.max(1, Math.round((durationMs ?? 0) / 1000));

  return (
    <section className="rounded-xl border border-white/10 bg-white/[0.025]">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-start text-xs text-[#9CA3AF]"
      >
        {expanded ? (
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
        )}
        <Brain aria-hidden="true" className="h-3.5 w-3.5 text-[#A78BFA]" />
        <span>{isStreaming ? t("chat.thinking") : t("chat.thought_for", { seconds })}</span>
      </button>
      {expanded && (
        <div className="whitespace-pre-wrap border-t border-white/[0.06] px-3 py-2 text-xs leading-relaxed text-[#9CA3AF]">
          {thinking}
        </div>
      )}
    </section>
  );
}
