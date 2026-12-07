import { useEffect, useId, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";
import { useMousePosition } from "@/lib/useMousePosition";
import { spring } from "@/lib/motion";
import type { MascotMood } from "@/store/appStore";

interface ForgeProps {
  mood: MascotMood;
  size?: number;
  className?: string;
}

export function Forge({ mood, size = 120, className = "" }: ForgeProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/:/g, "");
  const prefersReducedMotion = useReducedMotion();
  const mouse = useMousePosition(3);
  const [isBlinking, setIsBlinking] = useState(false);

  // Natural blink every 4-6 seconds
  useEffect(() => {
    if (prefersReducedMotion || mood === "hidden") return;
    let timeoutId: number;

    const scheduleBlink = () => {
      const delay = 4000 + Math.random() * 2000;
      timeoutId = window.setTimeout(() => {
        setIsBlinking(true);
        window.setTimeout(() => {
          setIsBlinking(false);
          scheduleBlink();
        }, 140);
      }, delay);
    };

    scheduleBlink();
    return () => window.clearTimeout(timeoutId);
  }, [prefersReducedMotion, mood]);

  const isWaving = mood === "wave";
  const isTalking = mood === "talking";
  const isThinking = mood === "thinking";
  const isWorking = mood === "working";
  const isHappy = mood === "happy";
  const isConfused = mood === "confused";
  const isLaughing = mood === "laughing";
  const isPeek = mood === "peek";

  const pupilX = isThinking ? 0 : mouse.x;
  const pupilY = isThinking ? -3 : mouse.y;

  // Body animation variants per state
  const bodyAnimate = prefersReducedMotion
    ? {}
    : isWorking
      ? { rotate: [-1.2, 1.2, -1.2], y: [0, -1, 0] }
      : isHappy
        ? { y: [0, -10, 0, -5, 0], scale: [1, 1.04, 1] }
        : isConfused
          ? { rotate: 14, y: 0 }
          : isLaughing
            ? { y: [0, -3, 0], rotate: [-2, 2, -2] }
            : isWaving
              ? { rotate: [-4, 0, -3, 0], y: [0, -3, 0] }
              : isPeek
                ? { x: 16, y: 12 }
                : { y: [-2, 2, -2], rotate: 0 };

  const bodyTransition = isWorking
    ? { duration: 0.28, repeat: Infinity, ease: "easeInOut" as const }
    : isHappy
      ? { duration: 0.7, ease: "easeOut" as const }
      : isLaughing
        ? { duration: 0.25, repeat: Infinity, ease: "easeInOut" as const }
        : isConfused
          ? spring
          : isPeek
            ? spring
            : { duration: 3, repeat: Infinity, ease: "easeInOut" as const };

  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 160 160"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`overflow-visible select-none ${className}`}
      aria-label={t("mascot.aria_label", { mood })}
      animate={bodyAnimate}
      transition={bodyTransition}
    >
      <defs>
        <linearGradient id={`${uid}-body`} x1="25" y1="30" x2="135" y2="145" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#353B4E" />
          <stop offset="48%" stopColor="#2A2F3E" />
          <stop offset="100%" stopColor="#1A1D26" />
        </linearGradient>
        <linearGradient id={`${uid}-base`} x1="40" y1="100" x2="120" y2="144" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#252A38" />
          <stop offset="100%" stopColor="#141720" />
        </linearGradient>
        <linearGradient id={`${uid}-sheen`} x1="30" y1="36" x2="115" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.16" />
          <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${uid}-ember`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFB088" />
          <stop offset="100%" stopColor="#FF7A45" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Subtle warm forge glow behind anvil */}
      <ellipse cx="80" cy="136" rx="46" ry="9" fill="#000000" fillOpacity="0.45" />
      <ellipse cx="80" cy="134" rx="34" ry="5" fill="#FF7A45" fillOpacity={isWorking || isHappy ? 0.28 : 0.1} />

      {/* Thinking dots above Forge */}
      {isThinking && (
        <g>
          {[0, 1, 2].map((idx) => (
            <motion.circle
              key={idx}
              cx={68 + idx * 12}
              cy={22}
              r={3.5}
              fill="#FF9E6E"
              animate={prefersReducedMotion ? {} : { y: [0, -5, 0], opacity: [0.45, 1, 0.45] }}
              transition={{ duration: 0.9, delay: idx * 0.18, repeat: Infinity }}
            />
          ))}
        </g>
      )}

      {/* Confused question mark */}
      {isConfused && (
        <motion.text
          x="126"
          y="34"
          fill="#FBBF24"
          fontSize="24"
          fontWeight="700"
          fontFamily="Inter, sans-serif"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring}
        >
          ?
        </motion.text>
      )}

      {/* Sparks during working or happy */}
      {(isWorking || isHappy) && !prefersReducedMotion && (
        <g>
          {[
            { cx: 58, dx: -14, dy: -26, delay: 0 },
            { cx: 82, dx: 4, dy: -32, delay: 0.15 },
            { cx: 102, dx: 16, dy: -24, delay: 0.3 },
          ].map((sp, i) => (
            <motion.circle
              key={i}
              cx={sp.cx}
              cy={42}
              r={isHappy ? 3.5 : 2.8}
              fill={isHappy ? "#FBBF24" : "#FF7A45"}
              initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
              animate={{ x: sp.dx, y: sp.dy, opacity: [0, 1, 0], scale: [0.8, 1.2, 0.3] }}
              transition={{ duration: 0.75, delay: sp.delay, repeat: Infinity, ease: "easeOut" }}
            />
          ))}
        </g>
      )}

      {/* Waving curved steel arm (appears on wave) */}
      {isWaving && (
        <motion.g
          style={{ transformOrigin: "34px 86px" }}
          animate={
            prefersReducedMotion
              ? {}
              : { rotate: [-20, 20, -20, 20, -10, 0] }
          }
          transition={{ duration: 1.5, repeat: Infinity, repeatDelay: 0.6, ease: "easeInOut" }}
        >
          <path
            d="M35 86 C20 82, 14 68, 18 54"
            stroke="#3A4157"
            strokeWidth="8"
            strokeLinecap="round"
          />
          <circle cx="18" cy="52" r="5.5" fill="#4A5266" stroke="#FF7A45" strokeWidth="1.5" />
        </motion.g>
      )}

      {/* Anvil Body Layer */}
      <g>
        {/* Base pedestal */}
        <path
          d="M44 122 L116 122 L126 135 C127 137 125.5 139 123 139 L37 139 C34.5 139 33 137 34 135 Z"
          fill={`url(#${uid}-base)`}
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="1.2"
        />
        {/* Waist neck */}
        <path
          d="M54 96 L106 96 L112 122 L48 122 Z"
          fill={`url(#${uid}-base)`}
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
        />
        {/* Top anvil horn + face (classic trapezoidal silhouette) */}
        <path
          d="M18 52 C14 52 13 46 18 45 L46 42 L118 42 C133 42 145 48 145 55 C145 62 133 69 120 71 L110 98 L50 98 L41 72 C29 69 22 61 18 52 Z"
          fill={`url(#${uid}-body)`}
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="1.4"
        />
        {/* Top hardened flat face accent */}
        <path
          d="M44 43 L118 43 C128 43 135 46 138 49 L36 49 Z"
          fill="rgba(255,255,255,0.09)"
        />
        {/* Diagonal 15% metallic sheen */}
        <path
          d="M42 45 L72 45 L58 96 L44 96 Z"
          fill={`url(#${uid}-sheen)`}
        />
      </g>

      {/* Eyebrows Layer */}
      <g stroke="#B8BFCE" strokeWidth="2.4" strokeLinecap="round">
        <motion.path
          d="M56 58 Q63 54 70 57"
          animate={{
            y: isConfused ? -4 : isThinking ? -2 : 0,
            rotate: isConfused ? -12 : 0,
          }}
          style={{ transformOrigin: "63px 57px" }}
          transition={spring}
        />
        <motion.path
          d="M90 57 Q97 54 104 58"
          animate={{
            y: isThinking ? -2 : 0,
            rotate: isConfused ? 8 : 0,
          }}
          style={{ transformOrigin: "97px 57px" }}
          transition={spring}
        />
      </g>

      {/* Eyes Layer */}
      <g>
        {isLaughing ? (
          /* Happy closed ^ ^ arcs */
          <g stroke="#F1F3F7" strokeWidth="3.2" strokeLinecap="round" fill="none">
            <path d="M56 72 Q63 63 70 72" />
            <path d="M90 72 Q97 63 104 72" />
          </g>
        ) : (
          <>
            {/* Left Eye */}
            <motion.g
              style={{ transformOrigin: "63px 70px" }}
              animate={{ scaleY: isBlinking ? 0.08 : 1 }}
              transition={{ duration: 0.09 }}
            >
              <ellipse cx="63" cy="70" rx="8.5" ry="10.5" fill="#F8FAFC" />
              <motion.g animate={{ x: pupilX, y: pupilY }} transition={{ type: "spring", stiffness: 450, damping: 28 }}>
                <circle cx="63.5" cy="70.5" r="4.6" fill="#08090F" />
                <circle cx="65" cy="68.5" r="1.6" fill="#FFFFFF" />
              </motion.g>
            </motion.g>

            {/* Right Eye (hidden slightly in peek? No, Forge shows partial anvil + one blinking eye!) */}
            <motion.g
              style={{ transformOrigin: "97px 70px" }}
              animate={{ scaleY: isBlinking ? 0.08 : 1, opacity: isPeek ? 0.2 : 1 }}
              transition={{ duration: 0.09 }}
            >
              <ellipse cx="97" cy="70" rx="8.5" ry="10.5" fill="#F8FAFC" />
              <motion.g animate={{ x: pupilX, y: pupilY }} transition={{ type: "spring", stiffness: 450, damping: 28 }}>
                <circle cx="97.5" cy="70.5" r="4.6" fill="#08090F" />
                <circle cx="99" cy="68.5" r="1.6" fill="#FFFFFF" />
              </motion.g>
            </motion.g>
          </>
        )}
      </g>

      {/* Mouth Layer */}
      <g>
        {isTalking ? (
          <motion.ellipse
            cx="80"
            cy="87"
            rx="7"
            ry="4.5"
            fill="#08090F"
            stroke="#FF9E6E"
            strokeWidth="1.5"
            animate={prefersReducedMotion ? {} : { scaleY: [0.6, 1.35, 0.7] }}
            transition={{ duration: 0.22, repeat: Infinity }}
            style={{ transformOrigin: "80px 87px" }}
          />
        ) : isLaughing || isHappy ? (
          <path
            d="M69 83 Q80 95 91 83 Z"
            fill="#08090F"
            stroke="#FF9E6E"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        ) : isConfused ? (
          <path
            d="M72 87 Q76 84 80 87 Q84 90 88 87"
            stroke="#E8EAED"
            strokeWidth="2.4"
            strokeLinecap="round"
            fill="none"
          />
        ) : (
          <path
            d="M71 85 Q80 92 89 85"
            stroke="#E8EAED"
            strokeWidth="2.6"
            strokeLinecap="round"
            fill="none"
          />
        )}
      </g>
    </motion.svg>
  );
}
