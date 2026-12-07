import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { FolderSearch, Terminal } from "lucide-react";
import { forgeWs } from "@/api/ws";
import { ChatInput } from "@/components/chat/ChatInput";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp, stagger } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

const STARTER_PROMPTS = [
  "list files in src",
  "list files in backend/app",
  "search_files for run_react_loop",
];

export function ChatView() {
  const {
    messages,
    isStreaming,
    activeChatId,
    activeProject,
    selectedModel,
    addUserMessage,
    startAssistantMessage,
    markFirstSessionMessageSent,
  } = useAppStore();

  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSend = (text: string) => {
    markFirstSessionMessageSent();
    addUserMessage(text);
    startAssistantMessage();

    forgeWs.send({
      type: "send_message",
      chat_id: activeChatId ?? 0,
      text,
      attachments: [],
      mentioned_files: [],
    });
  };

  const handleCancel = () => {
    forgeWs.send({
      type: "cancel",
      chat_id: activeChatId ?? 0,
    });
  };

  return (
    <main className="relative z-10 flex min-h-[calc(100vh-68px)] flex-col justify-between">
      <div className="mx-auto w-full max-w-[800px] flex-1 px-4 py-6">
        {messages.length === 0 ? (
          <motion.div
            variants={stagger}
            initial="initial"
            animate="animate"
            className="mt-10 flex flex-col items-center text-center"
          >
            <motion.div variants={fadeUp} className="glass-surface max-w-md p-6">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-[#FF7A45]/30 bg-[#FF7A45]/10 text-[#FF7A45]">
                <FolderSearch className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold text-white">
                Ready inside{" "}
                <span className="font-mono text-[#FF9E6E]">
                  {activeProject?.name ?? "workspace"}
                </span>
              </h2>
              <p className="mt-1.5 text-[13.5px] text-[#9CA3AF]">
                Using{" "}
                <span className="font-mono text-[#E8EAED]">
                  {selectedModel || "no model selected"}
                </span>
                . Ask Forgegravity to inspect files, search code, or answer questions locally.
              </p>

              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <GlassButton
                    key={prompt}
                    variant="glass"
                    size="sm"
                    onClick={() => handleSend(prompt)}
                    className="font-mono text-[12px]"
                  >
                    <Terminal className="h-3.5 w-3.5 text-[#FF7A45]" />
                    <span>{prompt}</span>
                  </GlassButton>
                ))}
              </div>
            </motion.div>
          </motion.div>
        ) : (
          <div className="space-y-4 pb-6">
            {messages.map((msg) => (
              <MessageBubble key={msg.id} message={msg} />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <ChatInput
        onSend={handleSend}
        onCancel={handleCancel}
        isStreaming={isStreaming}
      />
    </main>
  );
}
