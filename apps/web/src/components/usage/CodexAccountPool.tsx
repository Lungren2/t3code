import { useState } from "react";
import { T, useGT, useMessages } from "gt-react";
import { AuthSettingsWriteScope, AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts/settings";
import { type ServerProvider } from "@t3tools/contracts/server";
import { type UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  chooseCodexAccount,
  codexPoolAccounts,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatPacePause, formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import {
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import { useProjects } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";

export function CodexAccountPool({
  environmentId,
  label,
  providers,
  sources,
  now,
}: {
  environmentId: EnvironmentId;
  label: string | null;
  providers: readonly ServerProvider[];
  sources: UsageLimitSourceSnapshots;
  now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const save = useUpdateEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const managesProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const showUsed = useClientSettings((s) => s.usageLimitsShowUsed);
  const [compact, setCompact] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<ProjectId | null>(null);
  const projects = useProjects().filter(
    (p) => p.environmentId === environmentId && !p.archivedAt && !p.isScratch,
  );
  const project = projects.find((p) => p.id === selected);
  const overrides = project && settings.projectSettingsOverrides[project.id];
  const allowed = overrides?.codexAutoAccounts ?? [];
  const auto = allowed.length >= 2;
  const schedule = settings.usageWorkSchedule;
  const accounts = codexPoolAccounts({ providers, sources, now, schedule });
  const session = accounts.flatMap((a) => a.windows).find((w) => w.kind === "session");
  const eligible = accounts.filter(({ provider }) =>
    resolveProjectProviderInstanceEnabled(settings, project?.id ?? null, provider.instanceId),
  );
  const included = eligible.filter(({ provider }) => allowed.includes(provider.instanceId));
  const candidates = included.filter((a) => a.available && a.known && !a.exhausted);
  const bothAhead =
    candidates.length > 1 && candidates.every((a) => a.aheadBy !== null && a.aheadBy >= 0);
  const best = chooseCodexAccount(included);
  const name = (provider: ServerProvider) =>
    provider.displayName || (provider.instanceId === "codex" ? gt`Personal` : provider.instanceId);
  const toggle = (on: boolean) => {
    if (!project || saving || (on && eligible.length < 2)) return;
    setSaving(true);
    const done = () => setSaving(false);
    save(
      {
        projectSettingsOverrides: {
          [project.id]: {
            ...overrides,
            codexAutoAccounts: on ? eligible.map((a) => a.provider.instanceId) : [],
          },
        },
      },
      { onSaved: done, onFailed: done },
    );
  };
  return (
    <section className="@container min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <h2 className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="size-1.5 rounded-full bg-info" />
          <T>Codex accounts</T>
          {label && <span className="text-sm text-muted-foreground">{label}</span>}
        </h2>
        <div className="flex gap-1">
          <Button
            variant={compact ? "ghost" : "secondary"}
            size="xs"
            aria-pressed={!compact}
            onClick={() => setCompact(false)}
          >
            <T>Full</T>
          </Button>
          <Button
            variant={compact ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={compact}
            onClick={() => setCompact(true)}
          >
            <T>Compact</T>
          </Button>
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-60 max-w-full">
            <Select<ProjectId>
              value={project?.id ?? null}
              items={projects.map((p) => ({ value: p.id, label: p.title }))}
              onValueChange={setSelected}
              disabled={saving}
            >
              <SelectTrigger aria-label={gt`Routing project`}>
                <SelectValue placeholder={gt`Choose a project`} />
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    <span className="truncate">{p.title}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch
              checked={auto}
              disabled={
                !project ||
                !canWrite ||
                !managesProviders ||
                saving ||
                (!auto && eligible.length < 2)
              }
              onCheckedChange={toggle}
            />
            <T>Auto routing</T>
          </label>
          {auto && (
            <span className="text-sm text-foreground">
              {bothAhead
                ? gt`All accounts at or ahead of pace · Closest: ${{ name: best ? name(best.provider) : "" }}`
                : best
                  ? gt`Most headroom: ${{ name: name(best.provider) }}`
                  : gt`No confirmed capacity`}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground" hidden={auto && compact}>
          {!project ? (
            <T>
              Choose a project to manage routing. Projects stay on their selected account by
              default.
            </T>
          ) : auto ? (
            <T>
              Switches on the next turn at pace or when out of quota. If all are ahead, the closest
              to pace is preferred. Turn off to stay on the current account.
            </T>
          ) : eligible.length < 2 ? (
            <T>Enable at least two Codex accounts for this project to use Auto.</T>
          ) : (
            gt`Auto allows this project’s code and conversation history to be sent to ${{ accounts: eligible.map((a) => name(a.provider)).join(", ") }}.`
          )}
        </p>
      </div>
      <div className="divide-y border-y">
        {accounts.map(
          ({ provider, account, limits, windows, available, exhausted, aheadBy, known }) => {
            const enabled = eligible.some((a) => a.provider === provider);
            const status = !enabled
              ? gt`Disabled for project`
              : !available
                ? gt`Unavailable`
                : exhausted
                  ? gt`Out of quota`
                  : !known
                    ? gt`Quota unknown`
                    : aheadBy === null
                      ? gt`Available`
                      : aheadBy > 0
                        ? gt`${{ gap: Math.ceil(aheadBy) }}% ahead of pace`
                        : aheadBy === 0
                          ? gt`At pace`
                          : gt`${{ gap: Math.ceil(-aheadBy) }}% below pace`;
            const plan = account?.plan ?? provider.auth.label;
            const credits = limits?.resetCredits?.availableCount;
            return (
              <div
                key={provider.instanceId}
                className="grid min-w-0 items-center gap-4 py-4 @2xl:grid-cols-[minmax(9rem,1fr)_3fr]"
              >
                <div className="min-w-0 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold wrap-anywhere">{name(provider)}</span>
                    {auto && enabled && (
                      <span className="text-muted-foreground">
                        {allowed.includes(provider.instanceId) ? gt`Auto` : gt`Not in pool`}
                      </span>
                    )}
                  </div>
                  {!compact && plan && plan !== name(provider) && (
                    <p className="text-info-foreground">{plan}</p>
                  )}
                  <p
                    className={
                      exhausted || (aheadBy ?? 0) > 0
                        ? "text-warning-foreground"
                        : "text-muted-foreground"
                    }
                  >
                    {status}
                  </p>
                  {!compact && credits !== undefined && (
                    <p className="text-muted-foreground">{gt`Banked resets: ${{ credits }}`}</p>
                  )}
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-4">
                  {session && !windows.some((w) => w.kind === "session") && (
                    <div className="space-y-2 text-xs text-muted-foreground">
                      <p>{session.label}</p>
                      <p>
                        <T>Not reported</T>
                      </p>
                    </div>
                  )}
                  {windows.map((w) => {
                    const amount = usageLimitDisplayPercent(remainingPercent(w), showUsed);
                    const pace = paceRemainingPercent(w, now, schedule);
                    const wait = formatPacePause(w, now, m, schedule);
                    return (
                      <div key={w.id} className="min-w-0 space-y-2 text-xs tabular-nums">
                        <div className="flex flex-wrap justify-between gap-1">
                          <span className="text-muted-foreground">{w.label}</span>
                          <span className="font-medium">
                            {showUsed ? gt`${{ amount }}% used` : gt`${{ amount }}% left`}
                          </span>
                        </div>
                        <div className="relative h-1 rounded-full bg-foreground/10">
                          <div
                            className="h-full rounded-full bg-info"
                            style={{ width: amount + "%" }}
                          />
                          {pace !== null && (
                            <div
                              className="absolute -top-0.5 h-2 w-px bg-foreground"
                              style={{
                                insetInlineStart: usageLimitDisplayPercent(pace, showUsed) + "%",
                              }}
                            />
                          )}
                        </div>
                        {!compact && (
                          <div className="space-y-1 text-muted-foreground">
                            <p>{formatResetsIn(w, now, m)}</p>
                            {wait && <p className="text-warning-foreground">{wait}</p>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          },
        )}
      </div>
    </section>
  );
}
