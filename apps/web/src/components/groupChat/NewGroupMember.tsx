import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type RuntimeMode } from "@t3tools/contracts/providerPolicy";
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
import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import { resolveCompatibleRuntimeMode, resolveRuntimeModeOptions } from "../chat/runtimeModeConfig";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuItem,
  MenuGroup,
  MenuGroupLabel,
  MenuSeparator,
} from "../ui/menu";
import { groupPinStatus } from "@t3tools/contracts/groupChat";

export interface MemberDraft {
  source: ThreadId;
  existing?: ThreadId | undefined;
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

export function availableMember(member: EnvironmentThreadShell) {
  return (
    groupPinStatus({
      ...member,
      activeRunId: member.runtime?.activeRunId,
      status: member.runtime?.status,
      pendingRuntimeRequest: member.hasPendingApprovals || member.hasPendingUserInput,
    }) === "idle"
  );
}

type MemberControlProps = {
  draft: MemberDraft;
  busy: boolean;
  change: (draft: MemberDraft) => void;
};

type MemberPickerProps = MemberControlProps & {
  members: readonly EnvironmentThreadShell[];
};

export function MemberRecipient({ members, draft, busy, change }: MemberPickerProps) {
  const gt = useGT();
  const selected = members.find((t) => t.id === draft.existing);
  const label = !draft.existing
    ? gt`New member`
    : selected
      ? gt`Update ${{ name: selected.dmName ?? selected.title }}`
      : gt`Choose a member`;
  const select = (existing?: ThreadId) => {
    if (existing !== draft.existing) change({ ...draft, existing, messageId: newMessageId() });
  };
  return (
    <Menu>
      <MenuTrigger render={<ComposerControl size="xs" disabled={busy} />}>
        <span className="max-w-48 truncate">{label}</span>
        <ComposerControlIcon size="xs" icon={ChevronDownIcon} />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80 overflow-auto">
        <MenuItem onClick={() => select()}>
          {gt`New member`}
          {!draft.existing && <CheckIcon />}
        </MenuItem>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>{gt`Change a member’s responsibility`}</MenuGroupLabel>
          {members.map((t) => {
            const available = availableMember(t);
            return (
              <MenuItem key={t.id} disabled={!available} onClick={() => select(t.id)}>
                <span className="max-w-52 truncate">{t.dmName ?? t.title}</span>
                {!available && <span className="text-xs">{gt`Unavailable`}</span>}
                {t.id === draft.existing && <CheckIcon />}
              </MenuItem>
            );
          })}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

export function MemberSource({ members, draft, busy, change }: MemberPickerProps) {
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
            aria-label={gt`Choose project and starting settings`}
          />
        }
      >
        <span className="max-w-40 truncate">
          {selected ? projectName(selected) : gt`Choose a project`}
        </span>
        <ComposerControlIcon size="xs" icon={ChevronDownIcon} />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80 overflow-auto">
        <MenuGroup>
          <MenuGroupLabel>{gt`New member · copy settings from`}</MenuGroupLabel>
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
        </MenuGroup>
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
  const { instanceId, model, options } = draft.modelSelection;
  const instances = providerInstanceEntriesFor(providers, settings, projectId, instanceId);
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
