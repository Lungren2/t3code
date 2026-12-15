import { spring } from "./springs";

// Web Animations needs the resolved easing, not a CSS var() reference.
export function springTiming(node: HTMLElement, tier: keyof typeof spring) {
  const curve = node.ownerDocument.defaultView
    ?.getComputedStyle(node)
    .getPropertyValue(`--spring-${tier}-curve`)
    .trim();
  return { duration: spring[tier].duration * 1000, easing: curve || "ease-out" };
}
