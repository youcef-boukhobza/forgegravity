import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap leading-none font-medium select-none cursor-pointer",
    "transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)]",
    "hover:-translate-y-[1px] active:translate-y-0 active:scale-[0.98]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A45] focus-visible:ring-offset-2 focus-visible:ring-offset-[#08090F]",
    "disabled:opacity-45 disabled:pointer-events-none disabled:hover:translate-y-0",
  ].join(" "),
  {
    variants: {
      variant: {
        primary:
          "rounded-xl text-[#08090F] font-semibold bg-[linear-gradient(135deg,#FF7A45_0%,#FFB088_100%)] shadow-[0_6px_20px_-6px_rgba(255,122,69,0.45)] hover:shadow-[0_0_24px_rgba(255,122,69,0.5)]",
        glass:
          "glass-surface !rounded-xl text-[#E8EAED] hover:bg-white/[0.08] hover:border-white/[0.16]",
        ghost:
          "rounded-xl text-[#9CA3AF] hover:text-[#E8EAED] hover:bg-white/[0.05]",
        icon:
          "glass-surface !rounded-full w-9 h-9 p-0 text-[#E8EAED] hover:bg-white/[0.09] hover:border-white/[0.16]",
      },
      size: {
        sm: "h-8 px-3 text-[13px]",
        md: "h-10 px-4 text-[14px]",
        lg: "h-11 px-5 text-[14px]",
        icon: "w-9 h-9 p-0",
      },
    },
    defaultVariants: {
      variant: "glass",
      size: "md",
    },
  }
);

export interface GlassButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const GlassButton = React.forwardRef<HTMLButtonElement, GlassButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => {
    const resolvedSize = variant === "icon" && !size ? "icon" : size;
    return (
      <button
        ref={ref}
        type={type}
        className={cn(buttonVariants({ variant, size: resolvedSize }), className)}
        {...props}
      />
    );
  }
);
GlassButton.displayName = "GlassButton";
