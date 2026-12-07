import { Cpu, Flame, Folder, RefreshCw, Sparkles } from "lucide-react";
import { GlassButton } from "@/components/ui/GlassButton";
import { useAppStore } from "@/store/appStore";

interface TopBarProps {
  onOpenSetup: () => void;
}

export function TopBar({ onOpenSetup }: TopBarProps) {
  const { activeProject, selectedModel, wsConnected } = useAppStore();

  return (
    <header className="glass-surface sticky top-0 z-30 mx-3 mt-3 flex h-14 items-center justify-between gap-3 px-4 !rounded-2xl">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#FF7A45_0%,#FFB088_100%)] text-[#08090F] shadow-[0_0_16px_rgba(255,122,69,0.4)]">
            <Flame className="h-4 w-4" />
          </span>
          <span className="font-semibold tracking-tight text-white">Forgegravity</span>
        </div>

        {activeProject && (
          <div
            title={activeProject.path}
            className="hidden items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[12.5px] text-[#D1D5DB] sm:flex"
          >
            <Folder className="h-3.5 w-3.5 text-[#FF9E6E]" />
            <span className="max-w-[200px] truncate font-mono">{activeProject.name}</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[12px] text-[#E8EAED]">
          <span
            className={`h-2 w-2 rounded-full ${
              wsConnected ? "bg-[#4ADE80] shadow-[0_0_8px_#4ADE80]" : "bg-[#F87171]"
            }`}
            aria-label={wsConnected ? "WebSocket connected" : "WebSocket disconnected"}
          />
          <Cpu className="h-3.5 w-3.5 text-[#9CA3AF]" />
          <span className="max-w-[160px] truncate font-mono">
            {selectedModel || "No model"}
          </span>
        </div>

        <GlassButton
          variant="ghost"
          size="sm"
          onClick={onOpenSetup}
          title="Re-run Setup Wizard"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Setup</span>
        </GlassButton>

        <GlassButton
          variant="icon"
          aria-label="Replay Forge Welcome"
          onClick={() => useAppStore.getState().replayWelcomeTour()}
          title="Replay Forge Welcome"
        >
          <Sparkles className="h-4 w-4 text-[#FF9E6E]" />
        </GlassButton>
      </div>
    </header>
  );
}
