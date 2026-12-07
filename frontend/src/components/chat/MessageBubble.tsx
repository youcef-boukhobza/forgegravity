import { useState } from "react";
import { motion } from "framer-motion";
import { Check, Copy, Flame, User } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ToolCallCard } from "@/components/chat/ToolCallCard";
import { fadeUp } from "@/lib/motion";
import type { ChatMessageItem } from "@/store/appStore";

interface MessageBubbleProps {
  message: ChatMessageItem;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div dir="ltr" className="my-2.5 overflow-hidden rounded-xl border border-white/10 bg-[#0D1117] text-left">
      <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.03] px-3 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-wider text-[#9CA3AF]">
          {lang || t("common.code")}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#9CA3AF] transition hover:bg-white/10 hover:text-white"
        >
          {copied ? <Check className="h-3 w-3 text-[#4ADE80]" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? t("common.copied") : t("common.copy")}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-relaxed text-[#E6EDF3]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function RichContent({ text, isStreaming }: { text: string; isStreaming?: boolean }) {
  const parts = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-[14px] leading-relaxed text-[#E8EAED]">
      {parts.map((part, idx) => {
        if (part.startsWith("```") && part.endsWith("```")) {
          const inner = part.slice(3, -3);
          const firstNewline = inner.indexOf("\n");
          const lang = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : "";
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1) : inner;
          return <CodeBlock key={idx} code={code} lang={lang} />;
        }

        if (!part.trim()) return null;

        return (
          <p key={idx} dir="auto" className="whitespace-pre-wrap break-words">
            {part}
            {isStreaming && idx === parts.length - 1 && (
              <span className="streaming-caret ms-0.5" aria-hidden="true">
                ▍
              </span>
            )}
          </p>
        );
      })}
      {isStreaming && !text && (
        <span className="streaming-caret" aria-hidden="true">
          ▍
        </span>
      )}
    </div>
  );
}

export function MessageBubble({ message }: MessageBubbleProps) {
  if (message.role === "user") {
    return (
      <motion.div {...fadeUp} className="flex justify-end">
        <div className="glass-surface flex max-w-[82%] items-start gap-2.5 !rounded-2xl px-4 py-3">
          <p dir="auto" className="whitespace-pre-wrap break-words text-[14px] text-[#E8EAED]">
            {message.content}
          </p>
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[#9CA3AF]">
            <User className="h-3.5 w-3.5" />
          </span>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div {...fadeUp} className="flex items-start gap-3">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#FF7A45]/30 bg-[#FF7A45]/15 text-[#FF7A45]">
        <Flame className="h-3.5 w-3.5" />
      </div>

      <div className="min-w-0 flex-1 space-y-2.5">
        {message.toolCalls && message.toolCalls.length > 0 && (
          <div className="space-y-2">
            {message.toolCalls.map((tc) => (
              <ToolCallCard key={tc.callId} toolCall={tc} />
            ))}
          </div>
        )}

        {(message.content || message.isStreaming) && (
          <div className="glass-surface !rounded-2xl px-4 py-3">
            <RichContent text={message.content} isStreaming={message.isStreaming} />
          </div>
        )}
      </div>
    </motion.div>
  );
}
