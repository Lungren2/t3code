import { useAtomValue } from "@effect/atom-react";
import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { type GroupEffort, withGroupEffort } from "./groupReasoning";

export function useGroupReasoning(
  environmentId: EnvironmentId,
  members: readonly EnvironmentThreadShell[],
) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const setModel = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    label: "change group reasoning",
  });
  return async (level: GroupEffort) => {
    // Validate the entire roster before the first write. A level never implies switching models.
    const updates = members.map((member) => {
      const current = member.modelSelection;
      if (level !== "default") {
        const provider = providerInstanceEntriesFor(
          providers,
          settings,
          member.projectId,
          current.instanceId,
        ).find((p) => p.instanceId === current.instanceId);
        const model = provider?.models.find(
          (m) => m.slug === current.model || m.aliases?.includes(current.model),
        );
        const effort = model?.capabilities?.optionDescriptors?.find(
          (d) => d.id === "reasoningEffort",
        );
        if (
          effort?.type !== "select" ||
          !selectableProviderOptionChoices(effort).some((o) => o.id === level)
        ) {
          throw new Error(
            gt`${{ name: member.dmName ?? member.title }} cannot use ${{ level }} on ${{ model: current.model }}.`,
          );
        }
      }
      return { member, next: withGroupEffort(current, level) };
    });
    for (const { member, next } of updates) {
      if (modelSelectionsEqual(member.modelSelection, next)) continue;
      const result = await setModel({
        environmentId,
        input: { threadId: member.id, modelSelection: next },
      });
      if (result._tag !== "Success") {
        throw new Error(
          gt`Could not update ${{ name: member.dmName ?? member.title }}. Earlier changes may have applied. Message not sent.`,
        );
      }
    }
  };
}
