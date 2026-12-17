import { spring } from "~/lib/springs";
import { springTiming } from "~/lib/springTiming";

// Project onto the common surface only during travel. At rest the fill belongs
// to the row again, so sticky scrolling, content-visibility and drag transforms
// never need to be tracked by a second layout system.
function trackHighlights(surface: HTMLDivElement) {
  const group = surface.parentElement;
  if (!group || !surface.animate) return;
  const reduce = surface.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)");
  function layer(fill: HTMLElement, tier: "fast" | "slow") {
    const timing = springTiming(surface, tier);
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
      const previous =
        animation && target ? fill.getBoundingClientRect() : from?.getBoundingClientRect();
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
  const selection = layer(surface.children[1] as HTMLElement, "slow");
  let hovered: HTMLElement | null = null;
  // Only bridge the gap between two rows, never padding, the end of the list or a control.
  function inSeam(event: MouseEvent, row: HTMLElement) {
    if (
      !group?.contains(row) ||
      row.dataset.sidebarGlide !== "hover" ||
      !(event.target instanceof Element) ||
      !event.target.matches("ul, li")
    )
      return false;
    const box = row.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (
      x < box.left ||
      x >= box.right ||
      (y >= box.top && y < box.bottom) ||
      y < box.top - 4 ||
      y > box.bottom + 4
    )
      return false;
    const across = y < box.top ? box.top - 4 : box.bottom + 4;
    const next = surface.ownerDocument.elementFromPoint(x, across)?.closest("[data-sidebar-glide]");
    return next != null && next !== row && group.contains(next);
  }
  function clearSeam() {
    hovered?.removeAttribute("data-sidebar-held");
  }
  function onPointer(event: PointerEvent) {
    if (
      event.pointerType === "touch" ||
      (event.buttons && event.type !== "pointerleave") ||
      group?.hasAttribute("data-sidebar-dragging")
    )
      return;
    const row =
      event.type !== "pointerleave" && event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-sidebar-glide="hover"]')
        : null;
    if (!row && hovered && event.type !== "pointerleave" && inSeam(event, hovered)) {
      hovered.toggleAttribute("data-sidebar-held", true);
      return;
    }
    clearSeam();
    if (row === hovered) return;
    hover.move(hovered, row);
    hovered = row;
  }
  function onPointerMove(event: PointerEvent) {
    if (hovered?.hasAttribute("data-sidebar-held")) onPointer(event);
  }
  function onPointerDown(event: PointerEvent) {
    if (
      event.pointerType !== "touch" &&
      hovered?.hasAttribute("data-sidebar-held") &&
      inSeam(event, hovered)
    )
      return;
    reset();
  }
  function onClick(event: MouseEvent) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (hovered?.hasAttribute("data-sidebar-held") && inSeam(event, hovered)) {
      const row = hovered;
      reset();
      row.click();
    }
  }
  function reset() {
    clearSeam();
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
      clearSeam();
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
  group.addEventListener("pointermove", onPointerMove);
  group.addEventListener("pointerdown", onPointerDown);
  group.addEventListener("click", onClick);
  reduce?.addEventListener("change", reset);
  return () => {
    observer.disconnect();
    group.removeEventListener("pointerover", onPointer);
    group.removeEventListener("pointerleave", onPointer);
    group.removeEventListener("pointermove", onPointerMove);
    group.removeEventListener("pointerdown", onPointerDown);
    group.removeEventListener("click", onClick);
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
