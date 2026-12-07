import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import ar from "@/locales/ar.json";
import en from "@/locales/en.json";
import fr from "@/locales/fr.json";

export type SupportedLanguage = "ar" | "en" | "fr";

export function applyDocumentDirection(lang: string): void {
  const normalized: SupportedLanguage = lang === "en" || lang === "fr" ? lang : "ar";
  document.documentElement.lang = normalized;
  document.documentElement.dir = normalized === "ar" ? "rtl" : "ltr";
  document.body.dir = normalized === "ar" ? "rtl" : "ltr";
}

function getInitialLanguage(): SupportedLanguage {
  try {
    const saved = localStorage.getItem("forge.language");
    if (saved === "ar" || saved === "en" || saved === "fr") {
      return saved;
    }
  } catch {
    // ignore storage access issues
  }
  return "ar";
}

const initialLng = getInitialLanguage();
applyDocumentDirection(initialLng);

void i18n.use(initReactI18next).init({
  resources: {
    ar: { translation: ar },
    en: { translation: en },
    fr: { translation: fr },
  },
  lng: initialLng,
  fallbackLng: "ar",
  interpolation: {
    escapeValue: false,
  },
});

i18n.on("languageChanged", (lng) => {
  applyDocumentDirection(lng);
  try {
    localStorage.setItem("forge.language", lng);
  } catch {
    // ignore
  }
});

export default i18n;
