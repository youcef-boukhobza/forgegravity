import { useState } from "react";
import { motion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { AlertTriangle, Brain, CheckCircle2, Flame, Paperclip, RotateCcw, User } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/api/client";
import { ActivityTimeline } from "@/components/chat/ActivityTimeline";
import { ToolCallCard } from "@/components/chat/ToolCallCard";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp } from "@/lib/motion";
import { stripRawToolJson } from "@/lib/sanitizeToolText";
import { useAppStore, type ChatMessageItem } from "@/store/appStore";

interface MessageBubbleProps {
  message: ChatMessageItem;
  hideCodeBlocks?: boolean;
  onRetry?: () => void;
  retryDisabled?: boolean;
}

function RichContent({
  text,
  isStreaming,
  hideCodeBlocks = false,
}: {
  text: string;
  isStreaming?: boolean;
  hideCodeBlocks?: boolean;
}) {
  const { t } = useTranslation();
  if (hideCodeBlocks) {
    return (
      <p className="text-[12px] text-[#9CA3AF]">
        {t("chat.code_hidden_in_project")}
      </p>
    );
  }
  return (
    <div className="space-y-2 text-[14px] leading-relaxed text-[#E8EAED] [&_a]:text-[#60A5FA] [&_blockquote]:border-s-2 [&_blockquote]:border-white/20 [&_blockquote]:ps-3 [&_li]:ms-5 [&_table]:block [&_table]:overflow-x-auto [&_p]:whitespace-pre-wrap [&_p]:break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
          ),
          code: ({ className, children, ...props }) =>
            className ? (
              <code className={className} {...props}>{children}</code>
            ) : (
              <code className="rounded bg-white/10 px-1 py-0.5 font-mono text-[12.5px]" {...props}>{children}</code>
            ),
        }}
      >
        {text}
      </ReactMarkdown>
      {isStreaming && text && (
        <span className="streaming-caret ms-0.5" aria-hidden="true">▍</span>
      )}
      {isStreaming && !text && (
        <span className="streaming-caret" aria-hidden="true">
          ▍
        </span>
      )}
    </div>
  );
}

function isJsonObjectOrArray(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === "object";
  } catch {
    return false;
  }
}

export function MessageBubble({
  message,
  hideCodeBlocks = false,
  onRetry,
  retryDisabled = false,
}: MessageBubbleProps) {
  const { t } = useTranslation();
  const activeChatId = useAppStore((s) => s.activeChatId);
  const activeProject = useAppStore((s) => s.activeProject);
  const markSnapshotUndone = useAppStore((s) => s.markSnapshotUndone);
  const setGitWarningVisible = useAppStore((s) => s.setGitWarningVisible);
  const [undoing, setUndoing] = useState(false);

  const handleUndo = async () => {
    if (!message.snapshotSha || !activeChatId || undoing || message.snapshotUndone) return;
    if (activeProject?.hasGit === false) {
      setGitWarningVisible(true);
      toast.warning(t("git.not_initialized"));
      return;
    }
    setUndoing(true);
    try {
      await api.undoChatSnapshot(activeChatId, message.snapshotSha);
      markSnapshotUndone(message.snapshotSha);
      toast.success(t("git.undo_success", { sha: message.snapshotSha.slice(0, 7) }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setUndoing(false);
    }
  };

  if (message.role === "system") {
    return (
      <motion.div
        {...fadeUp}
        data-testid="smart-forge-system-message"
        className="flex items-center gap-2 rounded-xl border border-[#FF7A45]/25 bg-[#FF7A45]/8 px-3.5 py-2 text-[12.5px] text-[#FFD7C4]"
      >
        <Brain className="h-4 w-4 shrink-0 text-[#FF7A45]" />
        <span dir="auto" className="min-w-0 break-words">
          {message.content}
        </span>
      </motion.div>
    );
  }

  if (message.role === "user") {
    return (
      <motion.div {...fadeUp} className="flex justify-end">
        <div className="glass-surface flex max-w-[82%] items-start gap-2.5 !rounded-2xl px-4 py-3">
          <div className="min-w-0 space-y-2">
            {message.attachments && message.attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {message.attachments.map((att) => (
                  <span
                    key={att.name}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#60A5FA]/35 bg-[#60A5FA]/12 px-2.5 py-0.5 font-mono text-[11px] text-[#BFDBFE]"
                  >
                    <Paperclip className="h-3 w-3 shrink-0" />
                    <span dir="ltr" className="max-w-[180px] truncate">
                      {att.name}
                    </span>
                  </span>
                ))}
              </div>
            )}
            <p dir="auto" className="whitespace-pre-wrap break-words text-[14px] text-[#E8EAED]">
              {message.content}
            </p>
          </div>
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[#9CA3AF]">
            <User className="h-3.5 w-3.5" />
          </span>
        </div>
      </motion.div>
    );
  }

  const sanitizedContent = stripRawToolJson(message.content);
  const displayAssistantContent =
    hideCodeBlocks && isJsonObjectOrArray(sanitizedContent) ? "" : sanitizedContent;
  const toolCalls = message.toolCalls ?? [];
  const otherToolCalls = toolCalls.filter(
    (toolCall) => !["create_file", "write_file", "edit_file"].includes(toolCall.name)
  );
  const hasFileActivity = toolCalls.some((toolCall) =>
    ["create_file", "write_file", "edit_file"].includes(toolCall.name)
  );

  if (
    !displayAssistantContent.trim() &&
    otherToolCalls.length === 0 &&
    !hasFileActivity &&
    !message.isError &&
    !message.snapshotSha
  ) {
    return null;
  }

  return (
    <motion.div {...fadeUp} className="flex items-start gap-3">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#FF7A45]/30 bg-[#FF7A45]/15 text-[#FF7A45]">
        <Flame className="h-3.5 w-3.5" />
      </div>

      <div className="min-w-0 flex-1 space-y-2.5">
        {hasFileActivity && <ActivityTimeline toolCalls={toolCalls} />}

        {otherToolCalls.length > 0 && (
          <div className="space-y-1.5">
            {otherToolCalls.map((tc) => (
              <ToolCallCard key={tc.callId} toolCall={tc} />
            ))}
          </div>
        )}

        {displayAssistantContent.trim() && (
          <div
            className={`glass-surface !rounded-2xl px-4 py-3 ${
              message.isError ? "border-[#F87171]/40 bg-[#F87171]/10" : ""
            }`}
          >
            {message.isError ? (
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" />
                <div className="min-w-0 flex-1">
                  <RichContent
                    text={displayAssistantContent}
                    isStreaming={message.isStreaming}
                    hideCodeBlocks={hideCodeBlocks}
                  />
                </div>
              </div>
            ) : (
              <RichContent
                text={displayAssistantContent}
                isStreaming={message.isStreaming}
                hideCodeBlocks={hideCodeBlocks}
              />
            )}
          </div>
        )}

        {message.isError && onRetry && (
          <div className="flex justify-start">
            <GlassButton
              variant="glass"
              size="sm"
              disabled={retryDisabled}
              onClick={onRetry}
              className="border-[#F87171]/30 text-[#FCA5A5] hover:border-[#F87171]/60"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t("common.retry")}</span>
            </GlassButton>
          </div>
        )}

        {message.snapshotSha && !message.isStreaming && (
          <div className="flex items-center justify-end gap-2">
            <GlassButton
              variant="glass"
              size="sm"
              disabled={undoing || message.snapshotUndone}
              onClick={() => void handleUndo()}
              className={
                message.snapshotUndone
                  ? "border-[#4ADE80]/30 text-[#86EFAC]"
                  : "border-[#FF7A45]/35 text-[#FFB088] hover:border-[#FF7A45]"
              }
            >
              {message.snapshotUndone ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80]" />
                  <span>{t("git.undo_done")}</span>
                </>
              ) : (
                <>
                  <RotateCcw className={`h-3.5 w-3.5 ${undoing ? "animate-spin" : ""}`} />
                  <span>{t("git.undo_button")}</span>
                </>
              )}
            </GlassButton>
          </div>
        )}
      </div>
    </motion.div>
  );
}
