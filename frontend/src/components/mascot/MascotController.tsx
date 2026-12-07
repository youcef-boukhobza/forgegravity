import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Eye, EyeOff, Info, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { forgeWs } from "@/api/ws";
import { Forge } from "@/components/mascot/Forge";
import { SpeechBubble } from "@/components/mascot/SpeechBubble";
import { GlassButton } from "@/components/ui/GlassButton";
import { fadeUp, scaleIn, spring } from "@/lib/motion";
import { playMascotChime } from "@/lib/sound";
import { type MascotMood, useAppStore } from "@/store/appStore";

interface MascotControllerProps {
  onOpenSettings?: () => void;
}

export function MascotController({ onOpenSettings }: MascotControllerProps) {
  const { t } = useTranslation();
  const prefersReducedMotion = useReducedMotion();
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

  // Bind mascot moods directly to WebSocket lifecycle events
  useEffect(() => {
    let settleTimer: number | null = null;
    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };
    const schedulePeek = (delayMs: number) => {
      clearSettle();
      settleTimer = window.setTimeout(() => {
        const cur = useAppStore.getState();
        if (cur.mascotEnabled && !cur.isStreaming) {
          cur.setMascotMood("peek");
        }
      }, delayMs);
    };

    const unsub = forgeWs.onEvent((evt) => {
      switch (evt.type) {
        case "token":
          clearSettle();
          setMascotMood("thinking");
          break;
        case "tool_call":
          clearSettle();
          setMascotMood("working");
          break;
        case "tool_result":
          if (evt.error) {
            setMascotMood("confused");
            schedulePeek(2600);
          } else {
            setMascotMood("happy");
            if (useAppStore.getState().mascotSounds) {
              playMascotChime();
            }
            schedulePeek(2200);
          }
          break;
        case "error":
          setMascotMood("confused");
          schedulePeek(2800);
          break;
        case "mascot_state": {
          const mood = evt.state as MascotMood;
          clearSettle();
          if (mood === "idle") {
            setMascotMood("peek");
          } else {
            setMascotMood(mood);
            if (mood === "happy" || mood === "confused") {
              schedulePeek(2200);
            }
          }
          break;
        }
        case "done": {
          const curMood = useAppStore.getState().mascotMood;
          if (curMood === "thinking" || curMood === "working") {
            setMascotMood("peek");
          } else if (curMood === "happy" || curMood === "confused") {
            schedulePeek(2200);
          }
          break;
        }
      }
    });

    return () => {
      clearSettle();
      unsub();
    };
  }, [setMascotMood]);

  if (!mascotEnabled) {
    return (
      <motion.div
        {...fadeUp}
        className="fixed end-6 bottom-6 z-40"
      >
        <GlassButton
          variant="glass"
          size="sm"
          onClick={() => setMascotEnabled(true)}
          aria-label={t("mascot.show_forge")}
        >
          <Eye className="h-3.5 w-3.5 text-[#FF7A45]" />
          <span>{t("mascot.show_forge")}</span>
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

          <div className="glass-surface mt-3 w-full px-5 py-4 text-start !rounded-2xl">
            <h1
              id="forge-welcome-title"
              className="mb-2 flex items-center gap-2 text-lg font-semibold text-white"
            >
              <Sparkles className="h-4 w-4 text-[#FF7A45]" />
              {t("mascot.welcome_title")}
            </h1>
            <p className="text-[14px] leading-relaxed text-[#D1D5DB]">
              {t("mascot.welcome_body")}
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
              {t("mascot.lets_start")}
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
            className="fixed end-4 bottom-4 z-40 flex items-center gap-3"
          >
            <SpeechBubble text={mascotBubble} placement="left" />

            <AnimatePresence>
              {mascotMood === "thinking" && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={spring}
                  className="glass-surface flex h-8 w-8 items-center justify-center !rounded-full border border-[#FF7A45]/35"
                >
                  <Loader2
                    className={`h-4 w-4 text-[#FF7A45] ${
                      prefersReducedMotion ? "" : "animate-spin"
                    }`}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <Popover.Root open={popoverOpen} onOpenChange={setPopoverOpen}>
              <Popover.Trigger asChild>
                <motion.button
                  layoutId="forge-mascot-shell"
                  type="button"
                  aria-label={t("mascot.interact_aria")}
                  onClick={() => setPopoverOpen((v) => !v)}
                  onMouseEnter={() => {
                    if (useAppStore.getState().mascotMood === "peek") {
                      setMascotMood("laughing");
                    }
                  }}
                  onMouseLeave={() => {
                    if (useAppStore.getState().mascotMood === "laughing") {
                      setMascotMood("peek");
                    }
                  }}
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.96 }}
                  transition={spring}
                  className="group relative flex cursor-pointer items-center justify-center rounded-2xl p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45]"
                >
                  <Forge
                    mood={mascotMood}
                    size={mascotMood === "peek" ? 56 : 76}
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
                      setMascotBubble(t("mascot.who_am_i_bubble"));
                      window.setTimeout(() => setMascotMood("peek"), 3800);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-start text-[13px] text-[#E8EAED] transition hover:bg-white/[0.07]"
                  >
                    <Info className="h-4 w-4 text-[#FF7A45]" />
                    <span>{t("mascot.who_am_i")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      replayWelcomeTour();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-start text-[13px] text-[#E8EAED] transition hover:bg-white/[0.07]"
                  >
                    <RotateCcw className="h-4 w-4 text-[#60A5FA]" />
                    <span>{t("mascot.replay_tour")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      if (onOpenSettings) {
                        onOpenSettings();
                      } else {
                        toast.info(t("mascot.open_settings_hint"));
                      }
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-start text-[13px] text-[#E8EAED] transition hover:bg-white/[0.07]"
                  >
                    <Sparkles className="h-4 w-4 text-[#FBBF24]" />
                    <span>{t("mascot.model_hardware")}</span>
                  </button>

                  <div className="my-1 h-px bg-white/10" />

                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setMascotEnabled(false);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-start text-[13px] text-[#9CA3AF] transition hover:bg-white/[0.07] hover:text-[#F87171]"
                  >
                    <EyeOff className="h-4 w-4" />
                    <span>{t("mascot.hide_forge")}</span>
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
