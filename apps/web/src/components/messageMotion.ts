import { flushSync } from "react-dom";
import { springTiming } from "~/lib/springTiming";

function canMove(node: Element) {
  const view = node.ownerDocument.defaultView;
  return (
    node.isConnected &&
    !node.ownerDocument.hidden &&
    !!view &&
    !view.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function scope(el: Element) {
  return el.closest("[data-chat-canvas], [data-group-conversation]");
}

// The row (including its portrait) rides the same displacement as the older
// rows. Never scale text or pull an already-painted message back to its origin.
export function arrive(row: HTMLElement, mine: boolean, continued: boolean, shift = 0) {
  if (!canMove(row)) return;
  const rect = row.getBoundingClientRect();
  const view = row.ownerDocument.defaultView;
  if (!rect.height || rect.bottom <= 0 || !view || rect.top >= view.innerHeight) return;
  const composer = mine
    ? scope(row)?.querySelector("[data-chat-composer-main-surface]")?.getBoundingClientRect()
    : null;
  const direction = getComputedStyle(row).direction === "rtl" ? -1 : 1;
  const dx = continued ? 0 : mine ? 0 : -10 * direction;
  const dy =
    shift ||
    (continued
      ? 4
      : composer?.height
        ? Math.max(0, Math.min(rect.height, composer.top - rect.bottom + composer.height / 4))
        : 6);
  const timing = springTiming(row, shift || !continued ? "slow" : "moderate");
  row.animate(
    [
      { opacity: 0, translate: dx + "px " + dy + "px" },
      { opacity: 1, translate: "0 0" },
    ],
    timing,
  );
}

export function insertMessages(
  viewport: HTMLElement,
  previous: Element | null,
  distance: number,
  added: HTMLElement[],
) {
  const shift = previous?.isConnected && distance > 0 ? Math.min(distance, 64) : 0;
  if (shift && previous) shiftVisibleRows(viewport, previous, shift);
  for (const row of added)
    arrive(row, row.hasAttribute("data-outgoing"), row.hasAttribute("data-continued"), shift);
}

// Read the source before focusing the editor can scroll it away. A restored
// draft has no originating gesture and should not fly in.
export function quoteFrom(source: HTMLElement | undefined | null) {
  if (!source || !canMove(source)) return;
  const root = scope(source);
  const from = source.getBoundingClientRect();
  if (!root || !from.height) return;
  source.ownerDocument.defaultView?.requestAnimationFrame(() => {
    const banner = root
      .querySelector<HTMLElement>("[data-reply-preview]")
      ?.closest<HTMLElement>("[data-composer-banner-surface]");
    if (!banner || !canMove(banner)) return;
    const to = banner.getBoundingClientRect();
    const dx = from.left + from.width / 2 - to.left - to.width / 2;
    const dy = from.bottom - to.bottom;
    banner.animate(
      [
        { opacity: 0.25, translate: dx + "px " + dy + "px", scale: "0.8" },
        { opacity: 1, translate: "0 0", scale: "1" },
      ],
      springTiming(banner, "slow"),
    );
  });
}

// Commit the real size once. Interpolating height would trigger repeated
// virtual-list measurements and move the reader's scroll anchor.
export function toggleMessage(button: HTMLElement, toggle: () => void) {
  const bubble = button.closest<HTMLElement>(".conversation-bubble");
  const body = bubble?.querySelector<HTMLElement>(
    "[data-reply-collapsed], [data-user-message-body]",
  );
  if (!bubble || !body || !canMove(body)) {
    toggle();
    return;
  }
  const height = body.offsetHeight;
  const viewport = body.closest<HTMLElement>(".messages-timeline-scroll");
  const before = body.getBoundingClientRect().top;
  flushSync(toggle);
  if (!body.isConnected) return;
  const after = body.getBoundingClientRect().top;
  if (viewport && before >= viewport.getBoundingClientRect().top)
    viewport.scrollTop += after - before;
  if (body.offsetHeight > height) {
    bubble.animate(
      [
        { clipPath: "inset(0 0 " + (body.offsetHeight - height) + "px 0 round 1rem)" },
        { clipPath: "inset(0 0 0px 0 round 1rem)" },
      ],
      springTiming(body, "slow"),
    );
  } else {
    body.animate([{ opacity: 0.65 }, { opacity: 1 }], springTiming(body, "moderate"));
  }
}

function shiftVisibleRows(viewport: HTMLElement, previous: Element, distance: number) {
  const view = viewport.ownerDocument.defaultView;
  if (!view || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const top = viewport.getBoundingClientRect().top;
  const rows: Element[] = [];
  for (
    let row: Element | null = previous;
    row && row.getBoundingClientRect().bottom > top;
    row = row.previousElementSibling
  ) {
    rows.push(row);
  }
  const timing = springTiming(viewport, "slow");
  for (const row of rows) {
    row.animate([{ translate: `0 ${distance}px` }, { translate: "0 0" }], timing);
  }
}

// Never return a gallery item to a different thumbnail or a virtualized row.
export function mediaFlight(viewport: HTMLElement, opener: HTMLElement, returning: boolean) {
  const thumbnail = opener.querySelector("img");
  if (
    !thumbnail ||
    !canMove(thumbnail) ||
    !canMove(viewport) ||
    !opener.closest("[data-chat-message],[data-timeline-row-id]")
  )
    return;
  const from = thumbnail.getBoundingClientRect();
  const to = viewport.getBoundingClientRect();
  if (
    !from.width ||
    !from.height ||
    !to.width ||
    !to.height ||
    from.bottom <= 0 ||
    from.top >= viewport.ownerDocument.documentElement.clientHeight
  )
    return;
  const scale = Math.min(from.width / to.width, from.height / to.height);
  const x = from.left + from.width / 2 - to.left - to.width / 2;
  const y = from.top + from.height / 2 - to.top - to.height / 2;
  const small = { translate: x + "px " + y + "px", scale: String(scale) };
  const large = { translate: "0 0", scale: "1" };
  return viewport.animate(returning ? [large, small] : [small, large], {
    ...springTiming(viewport, returning ? "moderate" : "slow"),
    easing: "cubic-bezier(0.22, 0.76, 0.32, 1)",
  });
}
