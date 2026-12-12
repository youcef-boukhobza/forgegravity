export const spring = {
  type: "spring" as const,
  stiffness: 300,
  damping: 30,
};

export const fadeUp = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.2, ease: [0.4, 0, 0.2, 1] as const },
};

export const scaleIn = {
  initial: { opacity: 0, scale: 0.95 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.95 },
  transition: { ...spring },
};

export const stagger = {
  animate: {
    transition: {
      staggerChildren: 0.05,
    },
  },
};

export const springSnappy = { type: "spring" as const, stiffness: 420, damping: 32 };
export const springGentle = { type: "spring" as const, stiffness: 180, damping: 26 };
export const messageEnter = {
  initial: { opacity: 0, y: 8, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -6, scale: 0.985 },
  transition: springGentle,
};
export const messageExit = { opacity: 0, y: -6, scale: 0.985 };
export const collapse = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: { height: 0, opacity: 0 },
  transition: springGentle,
};
export const listStagger = { animate: { transition: { staggerChildren: 0.04 } } };
export const modalBackdrop = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.16 },
};
export const modalPanel = {
  initial: { opacity: 0, scale: 0.96, y: 8 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.96, y: 8 },
  transition: springSnappy,
};
export const pulse = { scale: [1, 1.04, 1], transition: { duration: 1.8, repeat: Infinity } };
export const shimmer = {
  animate: { backgroundPosition: ["200% 0", "-200% 0"] },
  transition: { duration: 1.6, repeat: Infinity, ease: "linear" as const },
};
