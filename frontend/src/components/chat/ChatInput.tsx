import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, AtSign, Paperclip, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { GlassButton } from "@/components/ui/GlassButton";
import { scaleIn } from "@/lib/motion";

interface ChatInputProps {
  onSend: (text: string) => void;
  onCancel: () => void;
  isStreaming: boolean;
  disabled?: boolean;
}

export function ChatInput({ onSend, onCancel, isStreaming, disabled }: ChatInputProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || isStreaming || disabled) return;
    onSend(trimmed);
    setText("");
  };

  // IME-safe Enter-to-submit per modern-web-guidance
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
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
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="glass-elevated flex flex-col gap-2 p-3 !rounded-2xl transition focus-within:border-[#FF7A45]/45"
      >
        <label htmlFor="forge-chat-input" className="sr-only">
          {t("chat.input_label")}
        </label>
        <textarea
          id="forge-chat-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t("chat.input_placeholder")}
          rows={1}
          disabled={disabled}
          className="forge-textarea resize-none bg-transparent px-1.5 py-1 text-[14px] text-[#E8EAED] placeholder:text-[#6B7280] focus:outline-none"
        />

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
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
              onClick={() => toast.info(t("chat.mention_soon"))}
              className="h-8 w-8 rounded-lg"
            >
              <AtSign className="h-4 w-4" />
            </GlassButton>
          </div>

          <div className="flex items-center gap-2">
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

      <p className="mt-2 text-center text-[11.5px] text-[#6B7280]">
        {t("chat.input_hint")}
      </p>
    </div>
  );
}
