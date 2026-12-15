import { springTiming } from "~/lib/springTiming";

export function revealConversation(viewport: HTMLElement) {
  const view = viewport.ownerDocument.defaultView;
  if (!view || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  return viewport.animate(
    [
      { opacity: 0.25, translate: "22px 0" },
      { opacity: 1, translate: "0 0" },
    ],
    springTiming(viewport, "slow"),
  );
}
