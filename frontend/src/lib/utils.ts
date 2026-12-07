import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function extractModelBillionSize(name: string): number | null {
  const match = name.match(/:(\d+(?:\.\d+)?)b\b/i) ?? name.match(/(\d+(?:\.\d+)?)b\b/i);
  if (!match) return null;
  const val = Number.parseFloat(match[1]);
  return Number.isFinite(val) ? val : null;
}
