import { startTransition, addTransitionType } from "react";
import { isDesktopHost } from "./desktop";

// Motion uses seconds. Match the interaction roles in workspace-motion.css.
export const timing = {
  control: 0.16,
  panel: 0.22,
  exit: 0.14,
  enterEase: [0.22, 1, 0.36, 1] as const,
  moveEase: [0.4, 0, 0.2, 1] as const,
  exitEase: [0.4, 0, 1, 1] as const,
};

export function prefersReducedMotion() {
  return typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function transitionUpdate(update: () => void, type = "tk-forward") {
  if (isDesktopHost() || prefersReducedMotion()) {
    update();
    return;
  }
  startTransition(() => {
    addTransitionType(type);
    update();
  });
}
