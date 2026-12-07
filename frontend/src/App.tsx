import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { Toaster } from "sonner";
import { api } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { ChatView } from "@/components/chat/ChatView";
import { TopBar } from "@/components/chat/TopBar";
import { MascotController } from "@/components/mascot/MascotController";
import { OnboardingWizard } from "@/components/onboarding/OnboardingWizard";
import { AmbientBackground } from "@/components/ui/AmbientBackground";
import { useAppStore, type MascotMood } from "@/store/appStore";

const queryClient = new QueryClient();

function ForgeAppShell() {
  const {
    onboardingCompleted,
    setConfig,
    setActiveProject,
    setActiveChatId,
    setWsConnected,
    appendToken,
    addToolCall,
    resolveToolCall,
    finishAssistantMessage,
    appendErrorMessage,
    setMascotMood,
  } = useAppStore();

  const [forceWizard, setForceWizard] = useState(false);

  // Initial bootstrap: fetch onboarding status + active project
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [onboarding, projects] = await Promise.all([
          api.getOnboarding(),
          api.getProjects(),
        ]);
        if (!active) return;

        setConfig({
          onboardingCompleted: onboarding.onboarding_completed,
          ollamaUrl: onboarding.ollama_url,
          selectedModel: onboarding.selected_model,
          contextLength: onboarding.context_length,
        });

        if (projects.length > 0) {
          setActiveProject({
            id: projects[0].id,
            name: projects[0].name,
            path: projects[0].path,
          });
        }
      } catch {
        if (!active) return;
        setConfig({ onboardingCompleted: false });
      }
    })();

    return () => {
      active = false;
    };
  }, [setConfig, setActiveProject]);

  // Connect WebSocket once onboarding is done
  useEffect(() => {
    if (!onboardingCompleted || forceWizard) return;

    forgeWs.connect();
    const unsubStatus = forgeWs.onStatus((connected) => setWsConnected(connected));
    const unsubEvents = forgeWs.onEvent((evt) => {
      switch (evt.type) {
        case "token":
          setActiveChatId(evt.chat_id);
          appendToken(evt.delta);
          break;
        case "tool_call":
          addToolCall({ callId: evt.call_id, name: evt.name, args: evt.args });
          break;
        case "tool_result":
          resolveToolCall(evt.call_id, evt.result, evt.error);
          break;
        case "mascot_state": {
          const mood = evt.state as MascotMood;
          setMascotMood(mood);
          if (mood === "happy") {
            window.setTimeout(() => {
              useAppStore.getState().setMascotMood("peek");
            }, 2200);
          }
          break;
        }
        case "error":
          appendErrorMessage(evt.message);
          break;
        case "done":
          setActiveChatId(evt.chat_id);
          finishAssistantMessage();
          break;
      }
    });

    return () => {
      unsubStatus();
      unsubEvents();
    };
  }, [
    onboardingCompleted,
    forceWizard,
    setWsConnected,
    setActiveChatId,
    appendToken,
    addToolCall,
    resolveToolCall,
    finishAssistantMessage,
    appendErrorMessage,
    setMascotMood,
  ]);

  const showOnboarding = onboardingCompleted === false || forceWizard;

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <AmbientBackground />

      {onboardingCompleted === null ? (
        <div className="relative z-10 flex min-h-screen items-center justify-center">
          <div className="glass-surface px-5 py-3 text-[13.5px] text-[#9CA3AF]">
            Heating up Forgegravity…
          </div>
        </div>
      ) : showOnboarding ? (
        <OnboardingWizard onComplete={() => setForceWizard(false)} />
      ) : (
        <>
          <TopBar onOpenSetup={() => setForceWizard(true)} />
          <ChatView />
          <MascotController />
        </>
      )}
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <ForgeAppShell />
        <Toaster
          theme="dark"
          position="top-right"
          toastOptions={{
            className: "glass-elevated !text-[#E8EAED] !border-white/15",
          }}
        />
      </MotionConfig>
    </QueryClientProvider>
  );
}
