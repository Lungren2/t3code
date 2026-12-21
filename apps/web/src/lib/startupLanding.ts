import { resolveThreadRouteTarget } from "../threadRoutes";
import type { AppRouter } from "../router";
const lastChat = new WeakMap<AppRouter, string>();
export function previousChat(router: AppRouter) {
  return lastChat.get(router);
}

export function showingBriefing(router: AppRouter, pathname: string, workspace: unknown) {
  return pathname === "/" && workspace === "briefing" && openedBriefings.has(router);
}

// Restored URLs survive a restart. A deliberate open in this window does not.
const openedBriefings = new WeakSet<AppRouter>();
export function openBriefing(router: AppRouter) {
  openedBriefings.add(router);
  return router.navigate({ to: "/", search: { workspace: "briefing" } });
}

export function trackStartupLanding(router: AppRouter) {
  router.subscribe("onResolved", ({ toLocation }) => {
    if (
      toLocation.pathname === "/group-chat" ||
      resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {})
    ) {
      lastChat.set(router, toLocation.href);
    }
  });
}
