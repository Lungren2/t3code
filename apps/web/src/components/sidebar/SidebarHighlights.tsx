import { spring } from "~/lib/springs";
import { sidebarTiming } from "../Sidebar.motion";

// Project onto the common surface only during travel. At rest the fill belongs
// to the row again, so sticky scrolling, content-visibility and drag transforms
// never need to be tracked by a second layout system.
function trackHighlights(surface: HTMLDivElement) {
  const group = surface.parentElement;
  if (!group || !surface.animate) return;
  const reduce = surface.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)");
  function layer(fill: HTMLElement, tier: "fast" | "moderate") {
    const timing = sidebarTiming(surface, tier);
    let animation: Animation | null = null;
    let target: HTMLElement | null = null;
    const clear = () => {
      animation?.cancel();
      animation = null;
      target?.removeAttribute("data-sidebar-gliding");
      target = null;
      fill.hidden = true;
    };
    const move = (from: HTMLElement | null, to: HTMLElement | null) => {
      const previous = animation ? fill.getBoundingClientRect() : from?.getBoundingClientRect();
      clear();
      if (reduce?.matches || group?.hasAttribute("data-sidebar-dragging")) return;
      const next = to?.getBoundingClientRect();
      const rect = next ?? previous;
      if (!rect?.height || !rect.width) return;
      const origin = surface.getBoundingClientRect();
      // Until the absolute overlay has layout, sizing a fill would move the rows under the pointer.
      if (!origin.height || !origin.width) return;
      const transform = (box: DOMRect) =>
        `translate3d(${box.left - origin.left}px,${box.top - origin.top}px,0) scale(${box.width / rect.width},${box.height / rect.height})`;
      fill.style.width = `${rect.width}px`;
      fill.style.height = `${rect.height}px`;
      fill.hidden = false;
      target = to;
      target?.setAttribute("data-sidebar-gliding", "");
      animation = fill.animate(
        [
          { transform: transform(previous?.height ? previous : rect), opacity: previous ? 1 : 0 },
          { transform: transform(rect), opacity: next ? 1 : 0 },
        ],
        next ? timing : { duration: spring[tier].exit.duration * 1000, easing: "ease-out" },
      );
      animation.onfinish = clear;
    };
    return { clear, move };
  }
  const hover = layer(surface.children[0] as HTMLElement, "fast");
  const selection = layer(surface.children[1] as HTMLElement, "moderate");
  let hovered: HTMLElement | null = null;
  function onPointer(event: PointerEvent) {
    if (
      event.pointerType === "touch" ||
      event.buttons ||
      reduce?.matches ||
      group?.hasAttribute("data-sidebar-dragging")
    )
      return;
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-sidebar-glide="hover"]')
        : null;
    if (row === hovered) return;
    if (!row && hovered && event.type !== "pointerleave") {
      const box = hovered.getBoundingClientRect();
      if (event.clientY >= box.top - 4 && event.clientY <= box.bottom + 4) return;
    }
    hover.move(hovered, row);
    hovered = row;
  }
  function reset() {
    hover.clear();
    selection.clear();
    hovered = null;
  }
  const observer = new MutationObserver((records) => {
    if (group.hasAttribute("data-sidebar-dragging") || reduce?.matches) {
      reset();
      return;
    }
    const old = records.find((entry) => entry.oldValue === "current")?.target;
    const next = records.find(
      (entry) =>
        entry.target instanceof HTMLElement && entry.target.dataset.sidebarGlide === "current",
    )?.target;
    if (next instanceof HTMLElement) {
      hover.clear();
      hovered = null;
      selection.move(old instanceof HTMLElement && old.isConnected ? old : null, next);
    } else if (old) {
      selection.clear();
    }
  });
  observer.observe(group, {
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["data-sidebar-glide", "data-sidebar-dragging"],
  });
  group.addEventListener("pointerover", onPointer);
  group.addEventListener("pointerleave", onPointer);
  group.addEventListener("pointerdown", reset);
  reduce?.addEventListener("change", reset);
  return () => {
    observer.disconnect();
    group.removeEventListener("pointerover", onPointer);
    group.removeEventListener("pointerleave", onPointer);
    group.removeEventListener("pointerdown", reset);
    reduce?.removeEventListener("change", reset);
    reset();
  };
}

export function SidebarHighlights() {
  return (
    <div
      aria-hidden
      ref={trackHighlights}
      className="pointer-events-none absolute inset-0 overflow-clip"
    >
      <div
        hidden
        className="absolute top-0 left-0 origin-top-left rounded-md bg-sidebar-row-hover"
      />
      <div
        hidden
        className="absolute top-0 left-0 origin-top-left rounded-md bg-sidebar-row-active"
      />
    </div>
  );
}
