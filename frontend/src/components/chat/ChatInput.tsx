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
import { type AttachedFileItem, type ApprovalMode, useAppStore } from "@/store/appStore";

const MAX_ATTACHMENT_BYTES = 100 * 1024; // 100 KB per attached file

function readFileAsText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("File read error"));
    reader.readAsText(file, "utf-8");
  });
}

interface ChatInputProps {
  onSend: (text: string, attachments: AttachedFileItem[]) => void;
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
  const [attachments, setAttachments] = useState<AttachedFileItem[]>([]);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [approvalMenuOpen, setApprovalMenuOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    const loaded: AttachedFileItem[] = [];
    for (const file of files) {
      const truncated = file.size > MAX_ATTACHMENT_BYTES;
      const slice = truncated ? file.slice(0, MAX_ATTACHMENT_BYTES) : file;
      try {
        const content = await readFileAsText(slice);
        if (content.includes("\u0000")) {
          toast.warning(t("chat.attachment_binary_skipped", { name: file.name }));
          continue;
        }
        if (truncated) {
          toast.warning(t("chat.attachment_truncated", { name: file.name }));
        }
        loaded.push({
          name: file.name,
          content,
          size: Math.min(file.size, MAX_ATTACHMENT_BYTES),
          truncated,
        });
      } catch {
        toast.error(t("chat.attachment_read_failed", { name: file.name }));
      }
    }

    if (loaded.length > 0) {
      setAttachments((prev) => {
        const byName = new Map(prev.map((item) => [item.name, item]));
        for (const item of loaded) {
          byName.set(item.name, item);
        }
        return Array.from(byName.values());
      });
      textareaRef.current?.focus();
    }
  };

  const removeAttachment = (name: string) => {
    setAttachments((prev) => prev.filter((item) => item.name !== name));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming || disabled) return;
    const outgoingAttachments = attachments;
    onSend(trimmed, outgoingAttachments);
    setText("");
    setAttachments([]);
  };

  const canSend = text.trim().length > 0 || attachments.length > 0;

  const approvalBadgeClass =
    approvalMode === "yolo"
      ? "border-[#F87171]/40 bg-[#F87171]/12 text-[#FCA5A5] hover:border-[#F87171]/65 hover:bg-[#F87171]/20"
      : approvalMode === "auto"
        ? "border-[#FF7A45]/35 bg-[#FF7A45]/10 text-[#FFB088] hover:border-[#FF7A45]/60 hover:bg-[#FF7A45]/18"
        : "border-[#60A5FA]/35 bg-[#60A5FA]/10 text-[#93C5FD] hover:border-[#60A5FA]/60 hover:bg-[#60A5FA]/18";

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
    <div className="sticky bottom-4 z-20 mx-auto w-full max-w-[820px] shrink-0 px-4 pt-2">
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
          className="glass-elevated flex flex-col gap-2 !rounded-[28px] px-4 py-3 transition-all duration-200 focus-within:border-[#FF7A45]/60 focus-within:shadow-[0_0_26px_-4px_rgba(255,122,69,0.38)]"
        >
          <input
            type="file"
            multiple
            className="hidden"
            ref={fileInputRef}
            onChange={(e) => void handleFileUpload(e)}
          />

          {attachments.length > 0 && (
            <div data-testid="attached-files-chips" className="flex flex-wrap items-center gap-1.5 px-1">
              <span className="text-[11px] text-[#9CA3AF]">{t("chat.attached_files")}</span>
              {attachments.map((att) => (
                <span
                  key={att.name}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#60A5FA]/35 bg-[#60A5FA]/12 px-2.5 py-0.5 font-mono text-[11px] text-[#BFDBFE]"
                >
                  <Paperclip className="h-3 w-3 shrink-0" />
                  <span dir="ltr" className="max-w-[180px] truncate">
                    {att.name}
                  </span>
                  <span className="text-[10px] text-[#93C5FD]/80">
                    ({Math.max(1, Math.round(att.size / 1024))} KB)
                  </span>
                  <button
                    type="button"
                    aria-label={t("chat.remove_attachment", { name: att.name })}
                    onClick={() => removeAttachment(att.name)}
                    className="inline-flex cursor-pointer items-center justify-center rounded-full p-0.5 hover:bg-white/15"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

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

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <GlassButton
                variant="ghost"
                size="icon"
                data-testid="attach-file-button"
                aria-label={t("chat.attach_file")}
                title={t("chat.attach_file")}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 w-8 rounded-lg"
              >
                <Paperclip className="h-4 w-4 shrink-0" />
              </GlassButton>
              {!isGeneralChat && (
                <GlassButton
                  variant="ghost"
                  size="icon"
                  aria-label={t("chat.mention_file")}
                  title={t("chat.mention_file")}
                  onClick={() => {
                    setText((prev) => (prev.endsWith(" ") || !prev ? `${prev}@` : `${prev} @`));
                    textareaRef.current?.focus();
                  }}
                  className="h-8 w-8 rounded-lg"
                >
                  <AtSign className="h-4 w-4 shrink-0" />
                </GlassButton>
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
                    className={`inline-flex h-8 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3 text-[12px] leading-none font-medium transition-colors duration-200 ${approvalBadgeClass}`}
                  >
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span className="forge-btn-label whitespace-nowrap">
                      {t(`topbar.approval_${approvalMode}`)}
                    </span>
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-75" />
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
                      className="!rounded-full border-[#F87171]/40 px-4 text-[#F87171] hover:bg-[#F87171]/15"
                    >
                      <Square className="h-4 w-4 shrink-0 fill-current" />
                      <span className="forge-btn-label whitespace-nowrap">{t("chat.stop")}</span>
                    </GlassButton>
                  </motion.div>
                ) : (
                  canSend && (
                    <motion.div key="send" {...scaleIn}>
                      <GlassButton
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={disabled}
                        aria-label={t("chat.send")}
                        className="!rounded-full px-4"
                      >
                        <span className="forge-btn-label whitespace-nowrap">{t("chat.send")}</span>
                        <ArrowUp className="h-4 w-4 shrink-0" />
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
