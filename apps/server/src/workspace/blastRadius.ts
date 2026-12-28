import {
  type ProjectBlastRadiusResult,
  type ProjectContentMatch,
} from "@t3tools/contracts/project";
import * as Effect from "effect/Effect";

import { WorkspaceEntries } from "./WorkspaceEntries.ts";

const isTest = /(?:^|\/)(?:tests?|__tests__|specs?)\/|(?:[._](?:test|spec|story)|_tests)\./i;
const noise =
  /(?:^|\/)(?:_?generated|__snapshots__|vendor|third_party)\/|\.(?:snap|lock|min\.js|ndjson)$/i;

interface Candidate {
  readonly path: string;
  readonly line: number;
  readonly reason: string;
  readonly rank: number;
}

// A file points to its import stem, a wire name also to its implementation spelling.
// These are search leads, not a claim that every textual match is a dependency.
export const discoverBlastRadius = Effect.fn("WorkspaceEntries.discoverBlastRadius")(function* (
  cwd: string,
  target: string,
) {
  const entries = yield* WorkspaceEntries;
  const search = (query: string, exact: boolean) =>
    entries.searchContents({
      cwd,
      query,
      limit: 200,
      caseSensitive: exact,
      wholeWord: exact,
      useRegex: false,
    });
  const source = target.replaceAll("\\", "/").replace(/^\.\//, "");
  const name = source.split("/").at(-1) ?? source;
  const moduleName = name.replace(/\.(?:[cm]?[jt]sx?|rs|py|go|cs|java|swift|kt|vue|svelte)$/, "");
  // A qualified field like open_report.mode points to the owning contract.
  const stem = moduleName === name && /^\w+\.\w+$/.test(name) ? name.split(".")[0] : moduleName;
  if (!stem || stem.length < 2) return { references: [], truncated: false };
  const alias = stem.replace(/[-_]([a-z])/g, (_, next: string) => next.toUpperCase());
  const best = new Map<string, Candidate>();
  let truncated = false;
  let toolSchema = false;

  const offer = (match: ProjectContentMatch, rank: number, reason: string) => {
    const { path, lineNumber: line } = match;
    if (path === source || noise.test(path)) return;
    if (path.length > 180 || /[\r\n]/.test(path)) {
      truncated = true;
      return;
    }
    const prev = best.get(path);
    if (!prev || rank < prev.rank || (rank === prev.rank && line < prev.line)) {
      best.set(path, { path, line, rank, reason });
    }
  };

  for (const term of new Set([stem, alias])) {
    const exact = term === stem;
    const result = yield* search(term, exact);
    truncated ||= result.truncated;
    for (const match of result.matches) {
      const text = match.lineContent.trim();
      if (noise.test(match.path) || !text || /^(?:\/\/|\/\*|\* |# )/.test(text)) continue;
      if (isTest.test(match.path)) {
        offer(match, exact ? 4 : 7, "test reference");
      } else if (/\.mdx?$/i.test(match.path)) {
        offer(match, 9, "documentation");
      } else if (/\bTool\.make\(|^parameters:\s*\w+/.test(text)) {
        toolSchema = true;
        offer(match, 0, "tool registration or parameters");
      } else if (
        text.startsWith("case ") ||
        text.includes("McpToolAccess.") ||
        text.includes(": Effect.fn(")
      ) {
        offer(match, 2, "dispatch");
      } else if (
        /^(?:export\s+)?(?:interface|class|struct|enum|trait)\s|^(?:export )?type \w+ ?=/.test(
          text,
        ) ||
        /(?:^|\/)contracts\//.test(match.path)
      ) {
        offer(match, 3, "type or contract");
      } else if (/^\w+:\s*\w+Input\b/.test(text)) {
        offer(match, 3, "input consumer");
      } else if (/\b(?:function|fn|def|const)\s/.test(text)) {
        offer(match, exact ? 3 : 5, exact ? "declaration or binding" : "related binding");
      } else if (/\b(?:import|from|require|use|mod)\b/.test(text)) {
        offer(match, 4, "import");
      } else {
        offer(match, exact ? 5 : 7, exact ? "reference" : "related spelling");
      }
    }
  }

  // Schema-wide checks consume the tool registry without naming individual tools.
  if (toolSchema) {
    const consumers = yield* search("inputSchema", true);
    truncated ||= consumers.truncated;
    for (const match of consumers.matches) {
      if (/^\s*inputSchema:\s*\w+\.inputSchema\b/.test(match.lineContent)) {
        offer(match, isTest.test(match.path) ? 1 : 5, "possible schema-wide consumer");
      }
    }
  }
  const ranked = [...best.values()].sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path));
  const references = ranked.slice(0, 10).map(({ path, line, reason }) => ({ path, line, reason }));
  return {
    references,
    truncated: truncated || ranked.length > references.length,
  } satisfies ProjectBlastRadiusResult;
});
