import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH,
  type EnvironmentId,
  type ProjectSearchContentsResult,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectContentSearch, projectEnvironment } from "~/state/projects";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { checkedReplacement, groupCodeMatches } from "./codeReplacement";
import { useCodeBuffers } from "./codeBuffers";
import { editKey } from "./codeEditDraft";
import { isCodeProjectLocked, useCodeProjectLocked } from "./codeProjectLock";
import { getUnsavedProjectFileQueryData } from "./projectFilesQueryState";

interface Props {
  environmentId: EnvironmentId;
  cwd: string;
  onOpen: (path: string, line: number) => void;
  onClose: () => void;
  initialQuery: string;
}

export function CodeSearch(props: Props) {
  return <ProjectSearch key={JSON.stringify([props.environmentId, props.cwd])} {...props} />;
}

function ProjectSearch({ environmentId, cwd, onOpen, onClose, initialQuery }: Props) {
  const gt = useGT();
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const locked = useCodeProjectLocked(environmentId, cwd);
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope) && !locked;
  const search = useAtomQueryRunner(projectContentSearch, { refresh: true, reportFailure: false });
  const read = useAtomQueryRunner(projectEnvironment.readFile, {
    refresh: true,
    reportFailure: false,
  });
  const [query, setQuery] = useState(initialQuery);
  const [replacement, setReplacement] = useState("");
  const [result, setResult] = useState<ProjectSearchContentsResult | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (confirming && locked) setConfirming(false);
  const active = useRef<{ controller: AbortController; replace: boolean } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop pending host reads and remaining writes when leaving the project.
  useEffect(() => () => active.current?.controller.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A conversation can take the workspace between writes. Never resume an interrupted batch on unlock.
  useEffect(() => {
    if (locked && active.current?.replace) active.current.controller.abort();
  }, [locked]);

  const rows = canRead ? (result?.matches ?? []) : [];
  const groups = groupCodeMatches(rows);
  const total = rows.reduce((n, row) => n + row.matchRanges.length, 0);
  const incomplete = result?.truncated || rows.some((row) => !row.matchRanges.length);
  const allowed = canWrite && total > 0 && !incomplete && !busy && query !== replacement;
  const target = {
    environmentId,
    input: { cwd, query, caseSensitive: true, wholeWord: false, useRegex: false, limit: 500 },
  };

  const run = async (replace: boolean) => {
    if (active.current || !query || !canRead || (replace && (!allowed || !confirming))) return;
    const controller = new AbortController();
    active.current = { controller, replace };
    const { signal } = controller;
    setBusy(true);
    setConfirming(false);
    setNotice("");
    let written = 0;
    let path = "";
    try {
      const fresh = await search(target, { signal });
      if (signal.aborted) {
        if (replace) setResult(null);
        return;
      }
      if (fresh._tag !== "Success") {
        setResult(null);
        setNotice(gt`Search failed. Try again.`);
        return;
      }
      setResult(fresh.value);
      if (!replace) return;
      if (fresh.value.truncated || JSON.stringify(fresh.value.matches) !== JSON.stringify(rows)) {
        setNotice(gt`Results changed. Review the new matches before replacing.`);
        return;
      }
      const writable = (relativePath: string) =>
        !signal.aborted &&
        !isCodeProjectLocked(environmentId, cwd) &&
        readEnvironmentScope(environmentId, AuthFilesystemWriteScope) &&
        readEnvironmentScope(environmentId, AuthFilesystemReadScope) &&
        !useCodeBuffers.getState()[editKey({ environmentId, cwd, relativePath })] &&
        !getUnsavedProjectFileQueryData(environmentId, cwd, relativePath);
      const load = async (relativePath: string) => {
        if (!writable(relativePath)) return null;
        const file = await read({ environmentId, input: { cwd, relativePath } }, { signal });
        return file._tag === "Success" && writable(relativePath) ? file.value : null;
      };
      const plans = [];
      for (const [relativePath, matches] of groups) {
        path = relativePath;
        const file = await load(path);
        if (!file || checkedReplacement(file, matches, query, replacement) === null) {
          if (signal.aborted || isCodeProjectLocked(environmentId, cwd)) {
            setResult(null);
            setNotice(
              gt`Operation interrupted. Confirmed writes: ${{ written }}. Search again before retrying.`,
            );
            return;
          }
          setNotice(
            gt`Nothing changed. Check for unsaved edits, incomplete or changed content, or read-only files: ${{ path }}`,
          );
          return;
        }
        plans.push({ relativePath, matches });
      }
      for (const plan of plans) {
        path = plan.relativePath;
        const file = await load(path);
        const contents = file && checkedReplacement(file, plan.matches, query, replacement);
        if (contents === null || !writable(path)) break;
        const saved = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
          environmentId,
          input: { cwd, relativePath: path, contents },
        });
        if (saved._tag !== "Success") break;
        written++;
        appAtomRegistry.refresh(
          projectEnvironment.readFile({ environmentId, input: { cwd, relativePath: path } }),
        );
      }
      setResult(null);
      setNotice(
        written === plans.length
          ? gt`Replaced ${{ total }} matches in ${{ written }} files.`
          : gt`Stopped at ${{ path }}. Confirmed writes: ${{ written }}. Search again before retrying.`,
      );
    } catch {
      setResult(null);
      setNotice(
        gt`Operation interrupted. Confirmed writes: ${{ written }}. Search again before retrying.`,
      );
    } finally {
      active.current = null;
      setBusy(false);
    }
  };
  return (
    <section className="flex h-full min-h-0 flex-col text-xs" aria-label={gt`Search and replace`}>
      <form
        className="space-y-2 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(false);
        }}
      >
        <div className="flex items-center justify-between">
          <span className="font-medium">{gt`Search and replace`}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={busy}
            onClick={onClose}
            aria-label={gt`Close search`}
          >
            <XIcon />
          </Button>
        </div>
        <div className="flex gap-1">
          <Input
            size="sm"
            aria-label={gt`Find`}
            placeholder={gt`Find (case-sensitive)`}
            disabled={busy}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setResult(null);
              setNotice("");
              setConfirming(false);
            }}
          />
          <Button
            size="icon-sm"
            type="submit"
            aria-label={gt`Search`}
            disabled={
              !canRead || busy || !query || query.length > PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH
            }
          >
            <SearchIcon />
          </Button>
        </div>
        <Input
          size="sm"
          aria-label={gt`Replace with`}
          placeholder={gt`Replace with`}
          value={replacement}
          disabled={!canWrite || busy}
          onChange={(event) => {
            setReplacement(event.target.value);
            setConfirming(false);
          }}
        />
        {confirming && allowed ? (
          <>
            <p className="wrap-anywhere">
              {replacement
                ? gt`Write ${{ total }} replacements to ${{ files: groups.size }} files on disk? This cannot be undone here.`
                : gt`Delete ${{ total }} matches from ${{ files: groups.size }} files on disk? This cannot be undone here.`}
            </p>
            <div className="flex flex-wrap gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setConfirming(false)}
              >{gt`Cancel`}</Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void run(true)}
              >{gt`Confirm replacement`}</Button>
            </div>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!allowed}
            onClick={() => setConfirming(true)}
          >{gt`Replace all`}</Button>
        )}
        <div role="status" className="text-muted-foreground wrap-anywhere">
          {locked && canRead && (
            <p>{gt`Replace is unavailable while a conversation is running in this project.`}</p>
          )}
          {!canRead
            ? gt`This connection cannot search host files.`
            : busy
              ? gt`Working…`
              : query.length > PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH
                ? gt`Search is limited to ${{ count: PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH }} characters.`
                : notice ||
                  (incomplete
                    ? gt`Partial results. Narrow your search to replace all.`
                    : result
                      ? gt`${{ total }} matches in ${{ files: groups.size }} files`
                      : null)}
        </div>
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {Array.from(groups, ([path, matches]) => (
          <div key={path}>
            <div
              className="sticky top-0 truncate bg-sidebar px-3 py-1 text-left font-medium"
              dir="rtl"
            >
              <bdi dir="ltr">{path}</bdi>
            </div>
            {matches.map((row) => {
              const visible = row.matchRanges.slice(0, 24);
              const offset = Math.max(0, (visible[0]?.start ?? 0) - 10);
              return (
                <button
                  key={row.lineNumber}
                  type="button"
                  disabled={busy}
                  className="flex w-full items-baseline gap-2 px-3 py-1 text-left font-mono hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2"
                  onClick={() => onOpen(path, row.lineNumber)}
                >
                  <span className="text-muted-foreground">{row.lineNumber}</span>
                  <span className="truncate whitespace-pre">
                    {visible.map(({ start, end }, i) => (
                      <span key={start}>
                        {row.lineContent.slice(row.matchRanges[i - 1]?.end ?? offset, start)}
                        <mark>{row.lineContent.slice(start, end)}</mark>
                      </span>
                    ))}
                    {row.lineContent.slice(visible.at(-1)?.end ?? 0)}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
