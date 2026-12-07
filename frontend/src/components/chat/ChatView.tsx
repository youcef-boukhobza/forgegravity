import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, FolderSearch, GitBranch, Plus, RefreshCw, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { ChatInput } from "@/components/chat/ChatInput";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { RunCommandModal } from "@/components/chat/RunCommandModal";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp, stagger } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

interface ChatViewProps {
  onOpenModelSettings: () => void;
}

export function ChatView({ onOpenModelSettings }: ChatViewProps) {
  const { t } = useTranslation();
  const {
    messages,
    isStreaming,
    activeChatId,
    activeChatModel,
    activeProject,
    selectedModel,
    availableModels,
    smartForgeEnabled,
    gitWarningVisible,
    ollamaUrl,
    addUserMessage,
    startAssistantMessage,
    markFirstSessionMessageSent,
    setConfig,
    setProjectHasGit,
    setActiveChatId,
    setActiveChatModel,
    clearMessages,
    setChats,
  } = useAppStore();

  const [initializingGit, setInitializingGit] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const handleInitGit = async () => {
    if (!activeProject || initializingGit) return;
    setInitializingGit(true);
    try {
      await api.initProjectGit(activeProject.id);
      setProjectHasGit(true);
      toast.success(t("git.init_success"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setInitializingGit(false);
    }
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const starterPrompts = [
    t("chat.starter_1"),
    t("chat.starter_2"),
    t("chat.starter_3"),
  ];

  const activeEffectiveModel = (activeChatId && activeChatModel) || selectedModel;
  const activeModelMeta = availableModels.find((m) => m.name === activeEffectiveModel);
  const isUsingUnsupportedOldModel =
    Boolean(activeChatId) && Boolean(activeModelMeta && activeModelMeta.supports_tools === false);

  const firstToolCapableModel = availableModels.find((m) => m.supports_tools !== false);

  const handleStartNewChat = async () => {
    const fallbackModel =
      availableModels.find((m) => m.name === selectedModel && m.supports_tools !== false)?.name ??
      firstToolCapableModel?.name ??
      selectedModel;
    try {
      const created = await api.createChat(
        activeProject?.id,
        t("sidebar.untitled"),
        fallbackModel || undefined
      );
      setActiveChatId(created.id);
      setActiveChatModel(created.model);
      clearMessages();
      const list = await api.listChats(activeProject?.id);
      setChats(list);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    }
  };

  const handleSwitchOldChatModel = async () => {
    if (!firstToolCapableModel) {
      onOpenModelSettings();
      return;
    }
    if (!activeChatId) {
      onOpenModelSettings();
      return;
    }
    try {
      await api.updateChat(activeChatId, { model: firstToolCapableModel.name });
      await api.updateSettings({ selected_model: firstToolCapableModel.name });
      setConfig({
        selectedModel: firstToolCapableModel.name,
        contextLength: firstToolCapableModel.suggested_context,
      });
      setActiveChatModel(firstToolCapableModel.name);
      const list = await api.listChats(activeProject?.id);
      setChats(list);
      toast.success(t("chat.model_switched", { model: firstToolCapableModel.name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.save_failed"));
    }
  };

  const handleSend = async (text: string) => {
    let targetModel = (activeChatId && activeChatModel) || selectedModel;

    if (smartForgeEnabled) {
      try {
        const routed = await api.smartRoute(text, ollamaUrl);
        if (routed.model) {
          targetModel = routed.model;
          const matchedMeta = availableModels.find((m) => m.name === routed.model);
          setConfig({
            selectedModel: routed.model,
            ...(matchedMeta ? { contextLength: matchedMeta.suggested_context } : {}),
          });
          setActiveChatModel(routed.model);
          if (activeChatId) {
            void api.updateChat(activeChatId, { model: routed.model });
          }
          toast.info(t("chat.smart_routed", { model: routed.model }), { duration: 2200 });
        }
      } catch {
        toast.warning(t("errors.smart_route_failed"));
      }
    }

    const chosenMeta = availableModels.find((m) => m.name === targetModel);
    if (chosenMeta && chosenMeta.supports_tools === false) {
      toast.error(t("models.no_tools_click_warning"));
      return;
    }

    markFirstSessionMessageSent();
    addUserMessage(text);
    startAssistantMessage();

    forgeWs.send({
      type: "send_message",
      chat_id: activeChatId ?? 0,
      model: targetModel,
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
    <main className="relative z-10 flex min-h-[calc(100vh-80px)] min-w-0 flex-1 flex-col justify-between">
      <div className="mx-auto w-full max-w-[820px] flex-1 px-4 py-6">
        {activeProject && (gitWarningVisible || activeProject.hasGit === false) && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-4 py-3 text-[13px] text-[#FDE68A]">
            <div className="flex items-center gap-2.5">
              <GitBranch className="h-4 w-4 shrink-0 text-[#FBBF24]" />
              <span>{t("git.not_initialized")}</span>
            </div>
            <GlassButton
              variant="glass"
              size="sm"
              disabled={initializingGit}
              onClick={() => void handleInitGit()}
            >
              <GitBranch className="h-3.5 w-3.5 text-[#FBBF24]" />
              <span>{t("git.init_button")}</span>
            </GlassButton>
          </div>
        )}

        {isUsingUnsupportedOldModel && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F87171]/40 bg-[#F87171]/10 px-4 py-3 text-[13px] text-[#FCA5A5]">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171]" />
              <span>
                {t("chat.old_model_no_tools_warning", { model: activeEffectiveModel })}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <GlassButton
                variant="glass"
                size="sm"
                onClick={() => void handleStartNewChat()}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t("chat.start_new_chat")}</span>
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                onClick={() => void handleSwitchOldChatModel()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t("chat.change_model")}</span>
              </GlassButton>
            </div>
          </div>
        )}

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
                {t("chat.ready_inside")}{" "}
                <span className="font-mono text-[#FF9E6E]">
                  {activeProject?.name ?? t("chat.workspace_fallback")}
                </span>
              </h2>
              <p className="mt-1.5 text-[13.5px] text-[#9CA3AF]">
                {t("chat.using_model")}{" "}
                <span className="font-mono text-[#E8EAED]">
                  {activeEffectiveModel || t("chat.no_model_selected")}
                </span>
                . {t("chat.empty_subtitle")}
              </p>

              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {starterPrompts.map((prompt) => (
                  <GlassButton
                    key={prompt}
                    variant="glass"
                    size="sm"
                    onClick={() => void handleSend(prompt)}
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
        onSend={(text) => void handleSend(text)}
        onCancel={handleCancel}
        isStreaming={isStreaming}
      />
      <RunCommandModal />
    </main>
  );
}
