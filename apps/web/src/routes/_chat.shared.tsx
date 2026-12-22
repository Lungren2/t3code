import { createFileRoute } from "@tanstack/react-router";
import { CovePage } from "../components/CovePage";

export const Route = createFileRoute("/_chat/shared")({
  validateSearch: (search: Record<string, unknown>): { room?: string; index?: number } => ({
    ...(typeof search.room === "string" && /^[a-f0-9-]{36}$/i.test(search.room)
      ? { room: search.room }
      : {}),
    ...(typeof search.index === "number" &&
    Number.isInteger(search.index) &&
    search.index >= 0 &&
    search.index < 64
      ? { index: search.index }
      : {}),
  }),
  component: SharedRoute,
});
function SharedRoute() {
  const { room, index } = Route.useSearch();
  return <CovePage key={room ?? "list"} roomId={room} initialIndex={index ?? 0} />;
}
