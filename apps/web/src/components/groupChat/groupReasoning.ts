import { createModelSelection } from "@t3tools/shared/model";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";

export const reasoningCommand = "/set-reasoning";
export const reasoningLevels = [
  ["low", "low"],
  ["med", "medium"],
  ["high", "high"],
  ["xhigh", "xhigh"],
  ["max", "max"],
  ["ultra", "ultra"],
  ["prst", "persistent"],
  ["default", "default"],
] as const;
export type GroupEffort = (typeof reasoningLevels)[number][1];

export function parseGroupReasoning(input: string) {
  const match = /^\/set-reasoning(?::([^\s]*))?(?:\s+|$)/iu.exec(input);
  if (!match) return null;
  const token = match[1]?.toLowerCase();
  const level = reasoningLevels.find(([alias, value]) => alias === token || value === token)?.[1];
  return { level, text: input.slice(match[0].length) };
}

export function withGroupEffort(selection: ModelSelection, effort: GroupEffort) {
  const options = selection.options?.filter((o) => o.id !== "reasoningEffort") ?? [];
  if (effort !== "default") options.push({ id: "reasoningEffort", value: effort });
  return createModelSelection(selection.instanceId, selection.model, options);
}
