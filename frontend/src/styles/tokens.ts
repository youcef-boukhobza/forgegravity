export const colors = {
  // Background (Dark mode default)
  bg: {
    base: "#08090F",
    elevated: "#0F1119",
    subtle: "#161922",
  },
  // Glass surfaces
  glass: {
    surface: "rgba(255,255,255,0.04)",
    border: "rgba(255,255,255,0.08)",
    borderHover: "rgba(255,255,255,0.16)",
    highlight: "rgba(255,255,255,0.10)",
  },
  // Molten accent (Forgegravity identity)
  accent: {
    primary: "#FF7A45",
    glow: "#FF9E6E",
    deep: "#C44A18",
    gradient: "linear-gradient(135deg, #FF7A45 0%, #FFB088 100%)",
  },
  // Steel
  steel: {
    50: "#F1F3F7",
    100: "#DDE1EA",
    200: "#B8BFCE",
    400: "#7A8399",
    600: "#4A5266",
    800: "#2A2F3E",
  },
  // Semantic
  success: "#4ADE80",
  warning: "#FBBF24",
  error: "#F87171",
  info: "#60A5FA",
  // Text
  text: {
    primary: "#E8EAED",
    secondary: "#9CA3AF",
    tertiary: "#6B7280",
    inverse: "#08090F",
  },
} as const;

export const spacing = {
  1: "4px",
  2: "8px",
  3: "12px",
  4: "16px",
  6: "24px",
  8: "32px",
  12: "48px",
  16: "64px",
} as const;

export const radii = {
  sm: "8px",
  default: "12px",
  card: "16px",
  modal: "24px",
  pill: "999px",
} as const;
