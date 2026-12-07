import { AnimatePresence, motion } from "framer-motion";
import { scaleIn } from "@/lib/motion";

interface SpeechBubbleProps {
  text: string | null;
  placement?: "left" | "bottom";
  className?: string;
}

export function SpeechBubble({ text, placement = "left", className = "" }: SpeechBubbleProps) {
  return (
    <AnimatePresence>
      {text && (
        <motion.div
          key={text}
          {...scaleIn}
          className={`glass-elevated relative max-w-[280px] !rounded-2xl px-4 py-2.5 text-[13px] text-[#E8EAED] shadow-2xl ${className}`}
        >
          <p className="leading-relaxed">{text}</p>
          {placement === "left" ? (
            <span
              aria-hidden="true"
              className="absolute top-1/2 -right-1.5 h-3 w-3 -translate-y-1/2 rotate-45 border-t border-r border-white/15 bg-[#191C26]"
            />
          ) : (
            <span
              aria-hidden="true"
              className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-t border-l border-white/15 bg-[#191C26]"
            />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
