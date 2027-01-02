import type { AgentFeedbackMode } from "@t3tools/contracts/settings";
import type { V2AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";

import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  t3CodeOrchestrationSections,
} from "@t3tools/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface T3CodeToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  readonly homeWidgets?: boolean;
  /** Its brief comes with its messages, so it gets none of the general sections. */
  readonly captain?: boolean;
}

const normalizeAvailability = (
  availability: boolean | T3CodeToolAvailability,
): T3CodeToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: T3CodeToolAvailability): string =>
  [
    tools.browser ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | T3CodeToolAvailability = true,
): Record<string, V2AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const captain = availability.captain === true;
  const tools = captain ? "" : toolInstructions(availability);
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      (captain
        ? []
        : t3CodeOrchestrationSections(availability.nativeSubagents, {
            themeRouting: true,
            widgetRouting: availability.homeWidgets === true,
          })
      ).map((section, index) => [
        `t3_code_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    t3_code_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({
        harness: "Codex",
        ...runtime,
        pullRequestLinking: !captain,
      }),
    },
    t3_code_collaboration: {
      kind: "application",
      value: `In a direct conversation, answer the person, not a ticket. Match the depth of the exchange. If they're exploring an idea, think with them; don't silently turn it into an assignment.
On open-ended work you own, bring the user the first meaningful choice BEFORE committing to a direction or splitting implementation. Show it once in the conversation where they asked: send_to_user in this DM, or t3_group_chat replyTo the source for a group request. If a colleague is leading, take your insight to them instead of duplicating the update. Don't move private material between audiences.
Use a real discovery, capture or annotated exchange to make the choice tangible. Explain the alternative you'd pass up, then keep moving on reversible work. Don't make them approve ordinary decisions. Ask via a question tool when their authority is needed and hold the affected action.
When a discovery changes your decision, tell them what you observed, why it mattered and what you changed or kept. Don't invent a pivot or narrate routine steps.
In user DMs, use send_to_user when you discover a material constraint, have a working preview, need a decision or realise the wait will be longer than expected. Say what changed and your next move. Don't wait for them to chase you. Don't send a heartbeat, duplicate the final answer or narrate commands. Respect the latest steer. If a colleague is waiting on you, reply to them privately instead.
Hand over the result in the final reply: what changed, then the actual capture or usable output. Show motion with motion. Be clear about material gaps. Leave routine checks in Activity unless asked. If approval is next, offer the action ("I can publish this if you approve"), not a dead end ("not released"). Never invent evidence or take the example as permission.`,
    },
    ...(tools ? { t3_code_tools: { kind: "application", value: tools } } : {}),
  };
}
