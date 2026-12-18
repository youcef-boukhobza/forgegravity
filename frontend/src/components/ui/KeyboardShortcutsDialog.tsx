import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Keyboard, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { GlassButton } from "@/components/ui/GlassButton";
import { scaleIn } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

export function KeyboardShortcutsDialog() {
  const { t } = useTranslation();
  const shortcutsOpen = useAppStore((s) => s.shortcutsOpen);
  const setShortcutsOpen = useAppStore((s) => s.setShortcutsOpen);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (shortcutsOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [shortcutsOpen]);

  const items = [
    { keys: "Ctrl + K", label: t("shortcuts.palette") },
    { keys: "Ctrl + Shift + N", label: t("shortcuts.new_chat") },
    { keys: "Ctrl + O", label: t("shortcuts.open_project") },
    { keys: "Ctrl + ,", label: t("shortcuts.settings") },
    { keys: "Ctrl + /", label: t("shortcuts.help") },
    { keys: "Esc", label: t("shortcuts.close_modal") },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="shortcuts-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        setShortcutsOpen(false);
      }}
      className="m-auto w-full max-w-md border-none bg-transparent p-4 text-[#E8EAED] outline-none"
    >
      {shortcutsOpen && (
        <motion.div {...scaleIn} className="glass-elevated p-5 !rounded-2xl">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FF7A45]/15 text-[#FF7A45]">
                <Keyboard className="h-4 w-4" />
              </span>
              <div>
                <h1 id="shortcuts-dialog-title" className="text-[16px] font-semibold text-white">
                  {t("shortcuts.title")}
                </h1>
                <p className="text-[12px] text-[#9CA3AF]">{t("shortcuts.subtitle")}</p>
              </div>
            </div>
            <GlassButton
              variant="icon"
              aria-label={t("common.close")}
              onClick={() => setShortcutsOpen(false)}
            >
              <X className="h-4 w-4" />
            </GlassButton>
          </div>

          <div className="space-y-2">
            {items.map((item) => (
              <div
                key={item.keys}
                className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[13px]"
              >
                <span className="text-[#E8EAED]">{item.label}</span>
                <kbd
                  dir="ltr"
                  className="rounded-lg border border-white/15 bg-white/[0.06] px-2 py-0.5 font-mono text-[11.5px] text-[#FFB088]"
                >
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>
        </motion.div>
      )}
    </dialog>
  );
}
