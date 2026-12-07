import { motion, useReducedMotion } from "framer-motion";

const EMBERS = [
  { id: 1, left: "18%", delay: 0, duration: 9, size: 3 },
  { id: 2, left: "34%", delay: 2.1, duration: 11, size: 2.5 },
  { id: 3, left: "58%", delay: 1.4, duration: 10, size: 3 },
  { id: 4, left: "76%", delay: 3.5, duration: 12, size: 2 },
  { id: 5, left: "88%", delay: 0.7, duration: 9.5, size: 2.5 },
  { id: 6, left: "46%", delay: 4.2, duration: 13, size: 2 },
];

export function AmbientBackground() {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      style={{
        background: "linear-gradient(135deg, #08090F 0%, #0F1119 100%)",
      }}
    >
      {/* Top-right molten radial glow at 5% opacity */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 92% 8%, rgba(255, 122, 69, 0.05) 0%, rgba(255, 122, 69, 0.015) 35%, transparent 65%)",
        }}
      />

      {/* 8x8px subtle workspace grid */}
      <div className="ambient-grid absolute inset-0" />

      {/* Subtle floating fire embers */}
      {!prefersReducedMotion &&
        EMBERS.map((ember) => (
          <motion.span
            key={ember.id}
            className="absolute bottom-[-12px] rounded-full bg-[#FF7A45]"
            style={{
              left: ember.left,
              width: ember.size,
              height: ember.size,
              boxShadow: "0 0 8px rgba(255, 122, 69, 0.7)",
            }}
            initial={{ y: 0, opacity: 0 }}
            animate={{
              y: ["0vh", "-105vh"],
              x: [0, ember.id % 2 === 0 ? 18 : -18, 0],
              opacity: [0, 0.45, 0.25, 0],
            }}
            transition={{
              duration: ember.duration,
              delay: ember.delay,
              repeat: Infinity,
              ease: "linear",
            }}
          />
        ))}
    </div>
  );
}
