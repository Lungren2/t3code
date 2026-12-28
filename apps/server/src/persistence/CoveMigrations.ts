// Append at the next free execution ID. These slots are permanent, including on fresh installs.
export const coveMigrations = [
  [136, "GroupChat", () => import("./Migrations/136_GroupChat.ts")],
  [137, "GroupChatReceipts", () => import("./Migrations/137_GroupChatReceipts.ts")],
  [138, "GroupChatPreviews", () => import("./Migrations/138_GroupChatPreviews.ts")],
  [139, "GroupChatAttention", () => import("./Migrations/139_GroupChatAttention.ts")],
  [140, "GroupChatRewind", () => import("./Migrations/140_GroupChatRewind.ts")],
  [141, "GroupChatReads", () => import("./Migrations/141_GroupChatReads.ts")],
  [142, "GroupWork", () => import("./Migrations/142_GroupWork.ts")],
  [143, "GroupActivationBudget", () => import("./Migrations/143_GroupActivationBudget.ts")],
  [144, "GroupCoordination", () => import("./Migrations/144_GroupCoordination.ts")],
  [145, "ChatFavorites", () => import("./Migrations/145_ChatFavorites.ts")],
  [146, "GroupPin", () => import("./Migrations/146_GroupPin.ts")],
  [172, "GroupIntroductions", () => import("./Migrations/172_GroupIntroductions.ts")],
] as const;

export function upstreamExecutionId(upstreamId: number) {
  let id = upstreamId;
  for (const [reserved] of coveMigrations) {
    if (reserved > id) break;
    id++;
  }
  return id;
}
