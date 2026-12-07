import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { AnimatePresence, motion } from "framer-motion";
import { Eye, EyeOff, Info, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Forge } from "@/components/mascot/Forge";
import { SpeechBubble } from "@/components/mascot/SpeechBubble";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp, scaleIn, spring } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

export function MascotController() {
  const {
    mascotMood,
    mascotEnabled,
    mascotBubble,
    showWelcomeOverlay,
    onboardingCompleted,
    setMascotMood,
    setMascotBubble,
    setMascotEnabled,
    completeFirstVisitWelcome,
    replayWelcomeTour,
  } = useAppStore();

  const [popoverOpen, setPopoverOpen] = useState(false);
  const welcomeDialogRef = useRef<HTMLDialogElement>(null);

  // Manage native modal <dialog> for First-Visit Welcome Overlay
  useEffect(() => {
    const dialog = welcomeDialogRef.current;
    if (!dialog) return;
    if (showWelcomeOverlay && onboardingCompleted) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [showWelcomeOverlay, onboardingCompleted]);

  // Auto-hide transient speech bubbles after 4s
  useEffect(() => {
    if (!mascotBubble) return;
    const id = window.setTimeout(() => setMascotBubble(null), 4000);
    return () => window.clearTimeout(id);
  }, [mascotBubble, setMascotBubble]);

  if (!mascotEnabled) {
    return (
      <motion.div
        {...fadeUp}
        className="fixed right-6 bottom-6 z-40"
      >
        <GlassButton
          variant="glass"
          size="sm"
          onClick={() => setMascotEnabled(true)}
          aria-label="Show Forge mascot"
        >
          <Eye className="h-3.5 w-3.5 text-[#FF7A45]" />
          <span>Show Forge</span>
        </GlassButton>
      </motion.div>
    );
  }

  // During onboarding wizard, OnboardingWizard renders Forge inline
  if (!onboardingCompleted && !showWelcomeOverlay) {
    return null;
  }

  return (
    <>
      {/* First-Visit Full-Screen Welcome Overlay using native <dialog> */}
      <dialog
        ref={welcomeDialogRef}
        aria-labelledby="forge-welcome-title"
        onCancel={(e) => {
          e.preventDefault();
          completeFirstVisitWelcome();
        }}
        className="m-auto w-full max-w-lg border-none bg-transparent p-4 text-[#E8EAED] outline-none"
      >
        <motion.div
          {...scaleIn}
          className="glass-elevated flex flex-col items-center p-8 text-center !rounded-[24px]"
        >
          <motion.div layoutId="forge-mascot-shell" transition={spring}>
            <Forge mood="wave" size={220} />
          </motion.div>

          <div className="glass-surface mt-3 w-full px-5 py-4 text-left !rounded-2xl">
            <h1 id="forge-welcome-title" className="mb-2 flex items-center gap-2 text-lg font-semibold text-white">
              <Sparkles className="h-4 w-4 text-[#FF7A45]" />
              Hey there — I&apos;m Forge!
            </h1>
            <p className="text-[14px] leading-relaxed text-[#D1D5DB]">
              Welcome to <span className="font-semibold text-[#FF9E6E]">Forgegravity</span>, your 100% local AI
              coding partner. Everything runs right on your machine via Ollama — zero cloud calls, zero tracking.
              I can inspect your project directories, read files, and search code safely inside your workspace.
              Whenever you&apos;re ready, send your first prompt and I&apos;ll tuck myself into the corner while
              we work!
            </p>
          </div>

          <div className="mt-6 flex w-full justify-end">
            <GlassButton
              variant="primary"
              size="lg"
              autoFocus
              onClick={completeFirstVisitWelcome}
              className="w-full sm:w-auto"
            >
              Let&apos;s get started!
            </GlassButton>
          </div>
        </motion.div>
      </dialog>

      {/* Corner Floating / Peek Mascot */}
      <AnimatePresence>
        {!showWelcomeOverlay && (
          <motion.div
            layout
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.85, y: 20 }}
            transition={spring}
            className="fixed right-6 bottom-6 z-40 flex items-center gap-3"
          >
            <SpeechBubble text={mascotBubble} placement="left" />

            <Popover.Root open={popoverOpen} onOpenChange={setPopoverOpen}>
              <Popover.Trigger asChild>
                <motion.button
                  layoutId="forge-mascot-shell"
                  type="button"
                  aria-label="Interact with Forge mascot"
                  onClick={() => setPopoverOpen((v) => !v)}
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.96 }}
                  transition={spring}
                  className="group relative flex cursor-pointer items-center justify-center rounded-2xl p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45]"
                >
                  <Forge
                    mood={mascotMood}
                    size={mascotMood === "peek" ? 80 : 110}
                  />
                </motion.button>
              </Popover.Trigger>

              <Popover.Portal>
                <Popover.Content
                  side="top"
                  align="end"
                  sideOffset={10}
                  className="glass-elevated z-50 w-52 p-1.5 !rounded-2xl shadow-2xl outline-none"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setMascotMood("talking");
                      setMascotBubble("I'm Forge — your local anvil-forged coding companion powered by Ollama!");
                      window.setTimeout(() => setMascotMood("peek"), 3800);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-[#E8EAED] transition hover:bg-white/[0.07]"
                  >
                    <Info className="h-4 w-4 text-[#FF7A45]" />
                    <span>Who am I?</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      replayWelcomeTour();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-[#E8EAED] transition hover:bg-white/[0.07]"
                  >
                    <RotateCcw className="h-4 w-4 text-[#60A5FA]" />
                    <span>Replay Welcome Tour</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      toast.info("Full Settings modal arrives in M2. Use Setup in the TopBar to switch models.");
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-[#E8EAED] transition hover:bg-white/[0.07]"
                  >
                    <Sparkles className="h-4 w-4 text-[#FBBF24]" />
                    <span>Settings</span>
                  </button>

                  <div className="my-1 h-px bg-white/10" />

                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setMascotEnabled(false);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-[#9CA3AF] transition hover:bg-white/[0.07] hover:text-[#F87171]"
                  >
                    <EyeOff className="h-4 w-4" />
                    <span>Hide Forge</span>
                  </button>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
