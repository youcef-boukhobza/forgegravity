import { useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  FileCode2,
  Paperclip,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/api/client";
import { GlassButton } from "@/components/ui/GlassButton";
import { fuzzyFilter } from "@/lib/fuzzy";
import { scaleIn } from "@/lib/motion";
import { type ApprovalMode, useAppStore } from "@/store/appStore";

interface ChatInputProps {
  onSend: (text: string) => void;
  onCancel: () => void;
  isStreaming: boolean;
  disabled?: boolean;
}

export function ChatInput({ onSend, onCancel, isStreaming, disabled }: ChatInputProps) {
  const { t } = useTranslation();
  const {
    activeProject,
    projectFiles,
    pinnedFiles,
    activeChatId,
    approvalMode,
    setApprovalMode,
    addPinnedFile,
    removePinnedFile,
  } = useAppStore();

  const [text, setText] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [approvalMenuOpen, setApprovalMenuOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isGeneralChat = activeProject === null;

  const mentionMatch = useMemo(() => {
    if (isGeneralChat) return null;
    const match = /(?:^|\s)@([^\s@]*)$/.exec(text);
    return match ? match[1] : null;
  }, [text, isGeneralChat]);

  const mentionCandidates = useMemo(() => {
    if (isGeneralChat || mentionMatch === null) return [];
    return fuzzyFilter(projectFiles, mentionMatch, (p) => p, 8);
  }, [projectFiles, mentionMatch, isGeneralChat]);

  const approvalOptions: Array<{ mode: ApprovalMode; labelKey: string; tipKey: string }> = [
    { mode: "ask", labelKey: "topbar.approval_ask", tipKey: "topbar.approval_ask_tooltip" },
    { mode: "auto", labelKey: "topbar.approval_auto", tipKey: "topbar.approval_auto_tooltip" },
    { mode: "yolo", labelKey: "topbar.approval_yolo", tipKey: "topbar.approval_yolo_tooltip" },
  ];

  const handleApprovalChange = async (mode: ApprovalMode) => {
    setApprovalMenuOpen(false);
    if (mode === approvalMode) return;
    setApprovalMode(mode);
    try {
      await api.updateSettings({ approval_mode: mode });
      toast.success(t("topbar.approval_updated", { mode: t(`topbar.approval_${mode}`) }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const selectMentionFile = (filePath: string) => {
    setText((prev) =>
      prev.replace(/(?:^|\s)@([^\s@]*)$/, (full) => {
        const lead = full.startsWith(" ") ? " " : "";
        return `${lead}@${filePath} `;
      })
    );
    addPinnedFile(filePath);
    if (activeChatId) {
      void api.pinChatFile(activeChatId, filePath, true).catch(() => {});
    }
    setHighlightIdx(0);
    textareaRef.current?.focus();
  };

  const handleUnpin = (filePath: string) => {
    removePinnedFile(filePath);
    if (activeChatId) {
      void api.pinChatFile(activeChatId, filePath, false).catch(() => {});
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || isStreaming || disabled) return;
    onSend(trimmed);
    setText("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionMatch !== null && mentionCandidates.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightIdx((idx) => (idx + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightIdx((idx) => (idx - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const chosen = mentionCandidates[Math.min(highlightIdx, mentionCandidates.length - 1)];
        if (chosen) selectMentionFile(chosen);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      formRef.current?.requestSubmit();
    }
  };

  return (
    <div className="sticky bottom-4 z-20 mx-auto w-full max-w-[820px] px-4 pt-2">
      <div className="relative">
        {/* @ Mention Autocomplete Popup (Project mode only) */}
        {!isGeneralChat && mentionMatch !== null && (
          <div
            role="listbox"
            aria-label={t("chat.mention_file")}
            className="glass-elevated absolute bottom-full mb-2 w-full max-w-md overflow-hidden p-1.5 !rounded-2xl shadow-2xl"
          >
            {mentionCandidates.length === 0 ? (
              <div className="px-3 py-2 text-[12px] text-[#9CA3AF]">
                {t("chat.mention_empty")}
              </div>
            ) : (
              <div className="max-h-52 space-y-0.5 overflow-y-auto">
                {mentionCandidates.map((filePath, idx) => (
                  <button
                    key={filePath}
                    type="button"
                    role="option"
                    aria-selected={idx === highlightIdx}
                    onClick={() => selectMentionFile(filePath)}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-1.5 text-start font-mono text-[12px] transition ${
                      idx === highlightIdx
                        ? "bg-[#FF7A45]/20 text-white"
                        : "text-[#D1D5DB] hover:bg-white/[0.06]"
                    }`}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
                    <span dir="ltr" className="truncate">
                      {filePath}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="glass-elevated flex flex-col gap-2 p-3 !rounded-2xl transition focus-within:border-[#FF7A45]/45"
        >
          {!isGeneralChat && pinnedFiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 px-1">
              <span className="text-[11px] text-[#9CA3AF]">{t("chat.pinned_files")}</span>
              {pinnedFiles.map((filePath) => (
                <span
                  key={filePath}
                  className="inline-flex items-center gap-1 rounded-full border border-[#FF7A45]/35 bg-[#FF7A45]/12 px-2 py-0.5 font-mono text-[11px] text-[#FFB088]"
                >
                  <FileCode2 className="h-3 w-3 shrink-0" />
                  <span dir="ltr" className="max-w-[180px] truncate">
                    {filePath}
                  </span>
                  <button
                    type="button"
                    aria-label={t("chat.remove_pin", { path: filePath })}
                    onClick={() => handleUnpin(filePath)}
                    className="cursor-pointer rounded-full p-0.5 hover:bg-white/10"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <label htmlFor="forge-chat-input" className="sr-only">
            {t("chat.input_label")}
          </label>
          <textarea
            ref={textareaRef}
            id="forge-chat-input"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setHighlightIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              isGeneralChat ? t("chat.input_placeholder_general") : t("chat.input_placeholder")
            }
            rows={1}
            disabled={disabled}
            className="forge-textarea resize-none bg-transparent px-1.5 py-1 text-[14px] text-[#E8EAED] placeholder:text-[#6B7280] focus:outline-none"
          />

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1">
              {!isGeneralChat && (
                <>
                  <GlassButton
                    variant="ghost"
                    size="icon"
                    aria-label={t("chat.attach_file")}
                    onClick={() => toast.info(t("chat.attachments_soon"))}
                    className="h-8 w-8 rounded-lg"
                  >
                    <Paperclip className="h-4 w-4" />
                  </GlassButton>
                  <GlassButton
                    variant="ghost"
                    size="icon"
                    aria-label={t("chat.mention_file")}
                    onClick={() => {
                      setText((prev) => (prev.endsWith(" ") || !prev ? `${prev}@` : `${prev} @`));
                      textareaRef.current?.focus();
                    }}
                    className="h-8 w-8 rounded-lg"
                  >
                    <AtSign className="h-4 w-4" />
                  </GlassButton>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {/* Compact Approval Mode selector next to Send */}
              <Popover.Root open={approvalMenuOpen} onOpenChange={setApprovalMenuOpen}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    data-testid="chat-input-approval-trigger"
                    title={t(`topbar.approval_${approvalMode}_tooltip`)}
                    aria-label={`${t("topbar.approval_mode_label")}: ${t(`topbar.approval_${approvalMode}`)}`}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-2 text-[11.5px] text-[#9CA3AF] transition hover:border-[#FF7A45]/40 hover:bg-white/[0.07] hover:text-[#E8EAED]"
                  >
                    <ShieldCheck
                      className={`h-3.5 w-3.5 ${
                        approvalMode === "yolo" ? "text-[#FCA5A5]" : "text-[#FF9E6E]"
                      }`}
                    />
                    <span>{t(`topbar.approval_${approvalMode}`)}</span>
                    <ChevronDown className="h-3 w-3 opacity-70" />
                  </button>
                </Popover.Trigger>

                <Popover.Portal>
                  <Popover.Content
                    side="top"
                    align="end"
                    sideOffset={8}
                    className="glass-elevated z-50 w-56 space-y-0.5 p-1.5 !rounded-2xl shadow-2xl outline-none"
                  >
                    {approvalOptions.map((opt) => {
                      const active = approvalMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() => void handleApprovalChange(opt.mode)}
                          className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-[12px] transition ${
                            active
                              ? "bg-[#FF7A45]/15 text-white"
                              : "text-[#D1D5DB] hover:bg-white/[0.07]"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">{t(opt.labelKey)}</p>
                            <p className="text-[10.5px] text-[#9CA3AF]">{t(opt.tipKey)}</p>
                          </div>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-[#FF7A45]" />}
                        </button>
                      );
                    })}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>

              <AnimatePresence mode="wait">
                {isStreaming ? (
                  <motion.div key="stop" {...scaleIn}>
                    <GlassButton
                      variant="glass"
                      size="sm"
                      onClick={onCancel}
                      aria-label={t("chat.stop")}
                      className="border-[#F87171]/40 text-[#F87171] hover:bg-[#F87171]/15"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>{t("chat.stop")}</span>
                    </GlassButton>
                  </motion.div>
                ) : (
                  text.trim().length > 0 && (
                    <motion.div key="send" {...scaleIn}>
                      <GlassButton
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={disabled}
                        aria-label={t("chat.send")}
                      >
                        <span>{t("chat.send")}</span>
                        <ArrowUp className="h-3.5 w-3.5" />
                      </GlassButton>
                    </motion.div>
                  )
                )}
              </AnimatePresence>
            </div>
          </div>
        </form>
      </div>

      <p className="mt-1.5 text-center text-[11px] text-[#6B7280]">{t("chat.input_hint")}</p>
    </div>
  );
}
