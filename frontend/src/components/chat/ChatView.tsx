import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ArrowDown, GitBranch, ShieldAlert, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { toast } from "sonner";
import { api } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { ChatInput } from "@/components/chat/ChatInput";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { AgentStatusBar } from "@/components/chat/AgentStatusBar";
import { RunCommandModal } from "@/components/chat/RunCommandModal";
import { TerminalPanel } from "@/components/ide/TerminalPanel";
import { Forge } from "@/components/mascot/Forge";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp, spring } from "@/lib/motion";
import { stripRawToolJson } from "@/lib/sanitizeToolText";
import { type AttachedFileItem, useAppStore } from "@/store/appStore";
import { useStickToBottom } from "@/components/chat/useStickToBottom";

const FENCE_BLOCK_RE = /```[\s\S]*?```/g;
const SHOW_CODE_HINTS = [
  "show me the code",
  "show code",
  "print the code",
  "display the code",
  "أرني الكود",
  "اعرض الكود",
  "اظهر الكود",
  "montre-moi le code",
  "affiche le code",
];

function hasLongCodeBlock(content: string): boolean {
  const matches = content.match(FENCE_BLOCK_RE);
  if (!matches) return false;
  return matches.some((block) => block.split(/\r?\n/).length > 22);
}

function userAskedForCode(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return SHOW_CODE_HINTS.some((hint) => lower.includes(hint));
}

interface ChatViewProps {
  onOpenModelSettings: () => void;
}

export function ChatView({ onOpenModelSettings: _onOpenModelSettings }: ChatViewProps) {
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
    pinnedFiles,
    ollamaUrl,
    mascotEnabled,
    onboardingCompleted,
    showWelcomeOverlay,
    activeToolMode,
    agentStatus,
    agentStatusDetail,
    approvalMode,
    showThinking,
    addUserMessage,
    addSystemMessage,
    startAssistantMessage,
    markFirstSessionMessageSent,
    setMascotMood,
    setConfig,
    setProjectHasGit,
    setActiveChatModel,
    setActiveToolMode,
  } = useAppStore(
    useShallow((s) => ({
      messages: s.messages,
      isStreaming: s.isStreaming,
      activeChatId: s.activeChatId,
      activeChatModel: s.activeChatModel,
      activeProject: s.activeProject,
      selectedModel: s.selectedModel,
      availableModels: s.availableModels,
      smartForgeEnabled: s.smartForgeEnabled,
      gitWarningVisible: s.gitWarningVisible,
      pinnedFiles: s.pinnedFiles,
      ollamaUrl: s.ollamaUrl,
      mascotEnabled: s.mascotEnabled,
      onboardingCompleted: s.onboardingCompleted,
      showWelcomeOverlay: s.showWelcomeOverlay,
      activeToolMode: s.activeToolMode,
      agentStatus: s.agentStatus,
      agentStatusDetail: s.agentStatusDetail,
      approvalMode: s.approvalMode,
      showThinking: s.showThinking,
      addUserMessage: s.addUserMessage,
      addSystemMessage: s.addSystemMessage,
      startAssistantMessage: s.startAssistantMessage,
      markFirstSessionMessageSent: s.markFirstSessionMessageSent,
      setMascotMood: s.setMascotMood,
      setConfig: s.setConfig,
      setProjectHasGit: s.setProjectHasGit,
      setActiveChatModel: s.setActiveChatModel,
      setActiveToolMode: s.setActiveToolMode,
    }))
  );
  const activeRuntime = useAppStore((s) =>
    s.activeChatId === null ? undefined : s.chatStates[s.activeChatId]
  );
  const activeStatus = activeRuntime?.agentStatus ?? agentStatus;

  const [initializingGit, setInitializingGit] = useState(false);
  const interceptedMsgIdsRef = useRef<Set<string>>(new Set());
  const cancelTimeoutRef = useRef<number | null>(null);
  const { scrollRef, isAtBottom, jumpToLatest } = useStickToBottom(messages);

  useEffect(() => {
    if (isStreaming || cancelTimeoutRef.current === null) return;
    window.clearTimeout(cancelTimeoutRef.current);
    cancelTimeoutRef.current = null;
  }, [isStreaming]);

  useEffect(
    () => () => {
      if (cancelTimeoutRef.current !== null) {
        window.clearTimeout(cancelTimeoutRef.current);
      }
    },
    []
  );

  const isGeneralChat = activeProject === null;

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

  // Intercept long printed code blocks in project mode when no file-write tools were used
  useEffect(() => {
    if (isStreaming || isGeneralChat || activeToolMode === "general" || messages.length === 0) {
      return;
    }
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant" || last.isStreaming || last.isError) {
      return;
    }
    if (interceptedMsgIdsRef.current.has(last.id)) {
      return;
    }
    const usedWriteTools = Boolean(
      last.toolCalls?.some(
        (tc) => tc.name === "create_file" || tc.name === "write_file" || tc.name === "edit_file"
      )
    );
    const cleanedContent = stripRawToolJson(last.content);
    if (usedWriteTools || !hasLongCodeBlock(cleanedContent)) {
      return;
    }

    let prevUserContent = "";
    for (let i = messages.length - 2; i >= 0; i -= 1) {
      if (messages[i].role === "user") {
        prevUserContent = messages[i].content;
        break;
      }
    }
    if (prevUserContent && userAskedForCode(prevUserContent)) {
      return;
    }

    interceptedMsgIdsRef.current.add(last.id);
    addSystemMessage(t("chat.use_tools_instead_of_printing"));
  }, [messages, isStreaming, isGeneralChat, activeToolMode, addSystemMessage, t]);

  const activeEffectiveModel = (activeChatId && activeChatModel) || selectedModel;
  const activeModelMeta = availableModels.find((m) => m.name === activeEffectiveModel);
  const isTextBasedModel = Boolean(
    !isGeneralChat &&
      activeModelMeta &&
      (activeModelMeta.tool_mode === "text_based" ||
        activeModelMeta.supports_native_tools === false ||
        activeModelMeta.supports_tools === false)
  );

  const handleSend = async (
    text: string,
    attachments: AttachedFileItem[] = [],
    appendUserMessage = true
  ) => {
    const trimmed = text.trim();
    const displayText = trimmed || t("chat.analyze_attachments_default");
    const routeText =
      trimmed || `Analyze files: ${attachments.map((a) => a.name).join(" ")}`;
    let targetModel = (activeChatId && activeChatModel) || selectedModel;
    let smartSystemText: string | null = null;

    if (smartForgeEnabled) {
      try {
        const routed = await api.smartRoute(routeText, ollamaUrl);
        if (routed.model) {
          targetModel = routed.model;
          const matchedMeta = availableModels.find((m) => m.name === routed.model);
          const routedTextBased =
            routed.tool_mode === "text_based" ||
            matchedMeta?.tool_mode === "text_based" ||
            matchedMeta?.supports_native_tools === false;
          setConfig({
            selectedModel: routed.model,
            ...(matchedMeta ? { contextLength: matchedMeta.suggested_context } : {}),
          });
          setActiveChatModel(routed.model);
          setActiveToolMode(routedTextBased ? "text_based" : "native");
          if (activeChatId) {
            void api.updateChat(activeChatId, { model: routed.model });
          }
          const reasonText =
            routed.reason === "coding"
              ? t("smart_forge.reason_coding")
              : t("smart_forge.reason_general");
          smartSystemText = t("smart_forge.selected", {
            model: routed.model,
            reason: reasonText,
          });
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          return;
        }
        toast.warning(t("errors.smart_route_failed"));
      }
    }

    if (appendUserMessage) {
      markFirstSessionMessageSent();
    }
    if (mascotEnabled) {
      setMascotMood("thinking");
    }
    if (appendUserMessage) {
      addUserMessage(
        displayText,
        attachments.map(({ name, size, content, truncated }) => ({
          name,
          size,
          content,
          truncated,
        }))
      );
    }
    if (smartSystemText && appendUserMessage) {
      addSystemMessage(smartSystemText);
    }
    startAssistantMessage();

    forgeWs.send({
      type: "send_message",
      chat_id: activeChatId ?? 0,
      general_chat: isGeneralChat,
      project_id: activeProject?.id ?? null,
      model: targetModel,
      text: displayText,
      attachments: attachments.map(({ name, content, size }) => ({
        name,
        content,
        size,
      })),
      mentioned_files: isGeneralChat ? [] : pinnedFiles,
      retry: !appendUserMessage,
    });
  };

  const handleRetry = async (assistantMessage: (typeof messages)[number]) => {
    if (isStreaming) return;
    const currentMessages = useAppStore.getState().messages;
    const failedIndex = currentMessages.findIndex((message) => message.id === assistantMessage.id);
    if (failedIndex < 0) return;
    const previousUser = currentMessages
      .slice(0, failedIndex)
      .reverse()
      .find((message) => message.role === "user");
    if (!previousUser) return;

    const retryAttachments: AttachedFileItem[] = [];
    for (const attachment of previousUser.attachments ?? []) {
      if (typeof attachment.content !== "string") {
        toast.error(t("chat.retry_attachments_unavailable"));
        return;
      }
      retryAttachments.push({
        name: attachment.name,
        size: attachment.size,
        content: attachment.content,
        ...(attachment.truncated ? { truncated: true } : {}),
      });
    }

    await handleSend(previousUser.content, retryAttachments, false);
  };

  const handleCancel = () => {
    const currentMessages = useAppStore.getState().messages;
    const activeMessageId = currentMessages[currentMessages.length - 1]?.id;
    const sent = forgeWs.send({
      type: "cancel",
      chat_id: activeChatId ?? 0,
    });
    if (!sent) toast.error(t("errors.ws_disconnected"));
    if (cancelTimeoutRef.current !== null) {
      window.clearTimeout(cancelTimeoutRef.current);
    }
    cancelTimeoutRef.current = window.setTimeout(() => {
      cancelTimeoutRef.current = null;
      const state = useAppStore.getState();
      const lastMessage = state.messages[state.messages.length - 1];
      if (!state.isStreaming || lastMessage?.id !== activeMessageId) return;
      const error = t("errors.cancel_timeout");
      state.clearPendingApprovals(error);
      state.setAgentStatus("idle", null);
      state.appendErrorMessage(error);
    }, 10000);
  };

  const lastAssistantMessageId = [...messages]
    .reverse()
    .find((message) => message.role === "assistant")?.id;
  const previousUserContent: string[] = [];
  let latestUserContent = "";
  for (const message of messages) {
    previousUserContent.push(latestUserContent);
    if (message.role === "user") {
      latestUserContent = message.content;
    }
  }

  return (
    <main className="relative z-10 flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      <div
        ref={scrollRef}
        className="relative mx-auto flex w-full max-w-[820px] flex-1 flex-col overflow-y-auto px-4 py-6"
      >
        {!isGeneralChat && activeProject && (gitWarningVisible || activeProject.hasGit === false) && (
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

        {approvalMode === "yolo" && (
          <div role="alert" data-testid="yolo-banner" className="mb-4 flex items-center gap-2.5 rounded-2xl border border-[#EF4444]/60 bg-[#EF4444]/15 px-4 py-2.5 text-[12.5px] font-semibold text-[#FECACA]">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>YOLO mode is active: destructive and hard-block rules still apply.</span>
          </div>
        )}

        {isTextBasedModel && (
          <div
            role="status"
            data-testid="text-based-banner"
            className="mb-4 flex items-center gap-2.5 rounded-2xl border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-4 py-2.5 text-[12.5px] text-[#FDE68A]"
          >
            <Zap className="h-4 w-4 shrink-0 text-[#FBBF24]" />
            <span>{t("chat.text_based_banner")}</span>
          </div>
        )}

        {messages.length === 0 ? (
          <motion.div
            {...fadeUp}
            className="flex flex-1 flex-col items-center justify-center py-8 text-center"
          >
            {mascotEnabled && onboardingCompleted && !showWelcomeOverlay && (
              <motion.div
                layoutId="forge-shared-mascot"
                transition={spring}
              >
                <Forge mood="idle" size={136} />
              </motion.div>
            )}
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {t("chat.welcome_headline")}
            </h1>
            <p className="mt-2 text-[13.5px] text-[#9CA3AF]">
              {isGeneralChat ? (
                t("chat.general_chat_subtitle")
              ) : (
                <>
                  <span className="font-mono text-[#FF9E6E]">{activeProject.name}</span>
                  {activeEffectiveModel ? (
                    <>
                      {" · "}
                      <span className="font-mono text-[#E8EAED]">{activeEffectiveModel}</span>
                    </>
                  ) : null}
                </>
              )}
            </p>
          </motion.div>
        ) : (
          <div className="space-y-4 pb-6">
            {messages.map((msg, index) => {
              const hideCodeBlocks =
                !isGeneralChat &&
                activeToolMode !== "general" &&
                !userAskedForCode(previousUserContent[index]);
              return (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  hideCodeBlocks={hideCodeBlocks}
                  showThinking={showThinking}
                  onRetry={
                    msg.isError && msg.id === lastAssistantMessageId
                      ? () => void handleRetry(msg)
                      : undefined
                  }
                  retryDisabled={isStreaming}
                />
              );
            })}
          </div>
        )}
        {!isAtBottom && messages.length > 0 && (
          <button
            type="button"
            onClick={jumpToLatest}
            className="sticky bottom-2 mx-auto mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#141926]/95 px-3 py-1.5 text-xs text-[#E8EAED] shadow-lg backdrop-blur-md"
          >
            <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
            {t("chat.jump_to_latest")}
          </button>
        )}
      </div>

      <TerminalPanel />

      {activeStatus !== "idle" && (
        <AgentStatusBar
          status={activeStatus}
          detail={activeRuntime?.agentStatusDetail ?? agentStatusDetail}
        />
      )}

      <ChatInput
        onSend={(text, attachments) => void handleSend(text, attachments)}
        onCancel={handleCancel}
        isStreaming={isStreaming}
      />
      <RunCommandModal />
    </main>
  );
}
