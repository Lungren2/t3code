import { useAtomValue } from "@effect/atom-react";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  ThreadGroup,
  MessageId,
  ThreadId,
  ModelSelection,
  RuntimeMode,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId, newThreadId } from "../../lib/utils";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects } from "../../state/entities";
import { useManagedPolicy } from "../../state/managedPolicy";
import {
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../../state/runtimeModeLimits";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import { resolveCompatibleRuntimeMode, resolveRuntimeModeOptions } from "../chat/runtimeModeConfig";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { toastManager } from "../ui/toast";

export interface MemberDraft {
  source: ThreadId;
  modelSelection: ModelSelection;
  runtimeMode: RuntimeMode;
  threadId: ThreadId;
  messageId: MessageId;
  returnText: string;
}

export function newMemberDraft(template: EnvironmentThreadShell, returnText: string): MemberDraft {
  return {
    source: template.id,
    modelSelection: template.modelSelection,
    runtimeMode: template.runtimeMode,
    threadId: newThreadId(),
    messageId: newMessageId(),
    returnText,
  };
}

export function useStartGroupMember() {
  const gt = useGT();
  const m = useMessages();
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return async (
    group: ThreadGroup,
    template: EnvironmentThreadShell,
    draft: MemberDraft,
    text: string,
  ) => {
    const { environmentId, projectId } = template;
    const { modelSelection, runtimeMode, threadId, messageId } = draft;
    const createdAt = new Date().toISOString();
    const title = deriveThreadTitleSeed({ text, attachments: [], fallbackLabels: [] }, m);
    const result = await start({
      environmentId,
      input: {
        threadId,
        message: {
          messageId,
          role: "user",
          text,
          attachments: [],
          context: { version: 1, records: [], groupCatchUp: group.id },
        },
        titleSeed: title,
        modelSelection,
        runtimeMode,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId,
            title,
            modelSelection,
            runtimeMode,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdAt,
            group,
          },
        },
        createdAt,
      },
    });
    if (result._tag === "Failure")
      return (
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not start the thread.`
      );
    toastManager.add({ type: "success", title: gt`Thread started in ${{ name: group.name }}` });
    return null;
  };
}

type MemberControlProps = {
  draft: MemberDraft;
  busy: boolean;
  change: (draft: MemberDraft) => void;
};

export function MemberSource({
  members,
  draft,
  busy,
  change,
}: MemberControlProps & {
  members: readonly EnvironmentThreadShell[];
}) {
  const gt = useGT();
  const projects = useProjects();
  const projectName = (member: EnvironmentThreadShell) =>
    projects.find((p) => p.environmentId === member.environmentId && p.id === member.projectId)
      ?.title ?? member.title;
  const selected = members.find((t) => t.id === draft.source);
  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl
            size="xs"
            disabled={busy}
            aria-label={gt`Use a member’s project, model and permissions`}
          />
        }
      >
        <span className="max-w-40 truncate">
          {selected ? projectName(selected) : gt`Choose a project`}
        </span>
        <ComposerControlIcon size="xs" icon={ChevronDownIcon} />
      </MenuTrigger>
      <MenuPopup align="start">
        {members.map((t) => (
          <MenuItem key={t.id} onClick={() => change(newMemberDraft(t, draft.returnText))}>
            <div className="max-w-64">
              <div className="truncate">{t.dmName ?? t.title}</div>
              <div className="truncate text-xs text-muted-foreground">
                {projectName(t)} · {t.modelSelection.model} · {t.runtimeMode}
              </div>
            </div>
            {t.id === draft.source && <CheckIcon />}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export function MemberModel({
  template,
  draft,
  busy,
  change,
}: MemberControlProps & {
  template: EnvironmentThreadShell;
}) {
  const m = useMessages();
  const { environmentId, projectId } = template;
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const instances = providerInstanceEntriesFor(providers, settings, projectId);
  const { instanceId, model, options } = draft.modelSelection;
  const entry = instances.find((e) => e.instanceId === instanceId);
  const cwd =
    useProjects().find((p) => p.environmentId === environmentId && p.id === projectId)
      ?.workspaceRoot ?? null;
  const policy = useManagedPolicy(environmentId);
  const limits = useProviderRuntimeModeLimits(
    runtimeModeLimitsTarget(environmentId, instanceId, cwd),
  );
  const { modes } = resolveCompatibleRuntimeMode(
    draft.runtimeMode,
    entry?.snapshot.supportedRuntimeModes,
  );
  const traits: TraitsSelectionInput | null = entry
    ? {
        provider: entry.driverKind,
        instanceId,
        models: entry.models,
        model,
        modelOptions: options,
        allowPromptInjectedEffort: false,
        includePlanAgent: selectsPlanAgent(options),
        onModelOptionsChange: (next) =>
          change({ ...draft, modelSelection: createModelSelection(instanceId, model, next) }),
      }
    : null;
  const effort = describeComposerEffort(traits, settings.effortDisplay, "sm", m);
  return (
    <ProviderModelPicker
      environmentId={environmentId}
      workspaceCwd={cwd}
      isComposerOwned
      activeInstanceId={instanceId}
      model={model}
      lockedProvider={null}
      instanceEntries={instances}
      modelOptionsByInstance={getCustomModelOptionsByInstance(
        settings,
        providers,
        instanceId,
        model,
      )}
      disabled={busy}
      popupAlign="end"
      triggerSuffix={effort.suffix}
      triggerDetail={effort.detail}
      effortColumn={<ComposerEffortColumn traits={traits} />}
      footer={
        <ComposerPickerFooter
          traits={traits}
          runtimeMode={draft.runtimeMode}
          runtimeModeOptions={resolveRuntimeModeOptions(modes, policy, m, limits)}
          onRuntimeModeChange={(runtimeMode) => change({ ...draft, runtimeMode })}
        />
      }
      onInstanceModelChange={(id, slug) => {
        if (id === instanceId && slug === model) return;
        const next = instances.find((e) => e.instanceId === id);
        change({
          ...draft,
          modelSelection: createModelSelection(id, slug),
          runtimeMode: resolveCompatibleRuntimeMode(
            draft.runtimeMode,
            next?.snapshot.supportedRuntimeModes,
          ).mode,
        });
      }}
    />
  );
}
