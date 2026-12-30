import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import { git } from "./check-changed.ts";

const suites = [
  [
    "Group conversations",
    "GroupChat.test.ts GroupIntroductions.test.ts GroupComposer.browser.test.tsx",
  ],
  ["Archived locks", "CodeProjectLock.test.ts"],
  ["Remote consent", "CoveRemoteSettings.browser.test.tsx"],
  [
    "File safety",
    "WorkspaceFileSystem.test.ts fileSaveCoordinator.test.ts fileSaveSessions.browser.test.tsx",
  ],
  ["Windows isolation and updates", "DesktopUserData.test.ts DesktopUpdates.test.ts"],
  ["Database upgrades", "persistence/Migrations.test.ts reconcileV2PreviewMigration.test.ts"],
] as const;

const read = (...args: string[]) =>
  git(".", ["--no-lazy-fetch", ...args]).pipe(Effect.map((out) => out.toString().trimEnd()));

const covePaths = [".", ":(exclude)runtime/codex"];

const paths = (base: string, tip: string, ...scope: ReadonlyArray<string>) =>
  read("diff", "--no-renames", "--name-only", "-z", base, tip, "--", ...scope).pipe(
    Effect.map((out) => new Set(out.split("\0").filter(Boolean))),
  );

const migrations = (tip: string) =>
  read("ls-tree", "--name-only", tip + ":apps/server/src/persistence/Migrations").pipe(
    Effect.map((out) => out.split("\n").filter((name) => /^\d+_\w+\.ts$/.test(name))),
  );

export const upstreamCheck = Effect.fn("upstreamCheck")(function* (details: boolean) {
  const [head, upstream] = yield* Effect.all([
    read("rev-parse", "--verify", "HEAD"),
    read("rev-parse", "--verify", "refs/remotes/upstream/main"),
  ]);
  const base = yield* read("merge-base", head, upstream);
  const [counts, ours, theirs, existing, previous, incoming] = yield* Effect.all(
    [
      read("rev-list", "--left-right", "--count", head + "..." + upstream, "--", ...covePaths),
      paths(base, head, ...covePaths),
      paths(base, upstream, ...covePaths),
      migrations(head),
      migrations(base),
      migrations(upstream),
    ],
    { concurrency: 3 },
  );
  const [ahead, behind] = counts.split(/\s+/);
  const shared = [...ours].filter((path) => theirs.has(path));
  const added = incoming.filter((file) => !previous.includes(file));
  const invalid = incoming.filter(
    (file, index) =>
      Number(file.split("_")[0]) !== index + 1 ||
      (index < previous.length && file !== previous[index]),
  );
  invalid.push(...previous.slice(incoming.length));
  const lines = [
    `Committed HEAD ${head.slice(0, 10)} vs local upstream/main ${upstream.slice(0, 10)} (base ${base.slice(0, 10)})`,
    ahead +
      " fork commits touching Cove, " +
      behind +
      " upstream commits touching T3. No fetch or merge performed.",
    ours.size + " fork paths, " + shared.length + " also changed upstream (not a conflict count).",
    "Upstream migrations: " + added.length + " new; Cove execution head: " + existing.length,
  ];
  for (const file of invalid) lines.push("BLOCKED: upstream migration sequence changed at " + file);
  for (const [index, file] of added.entries()) {
    if (invalid.length) break;
    const id = Number(file.split("_")[0]);
    const collision = id <= existing.length ? " (execution ID occupied)" : "";
    lines.push("  " + file + collision + " -> proposed " + (existing.length + index + 1));
  }
  if (shared.length > 0) {
    const history = yield* read(
      "log",
      "--no-merges",
      "--no-renames",
      "--format=%x00%h %s",
      "--name-only",
      base + ".." + upstream,
    );
    const candidates = history
      .split("\0")
      .flatMap((entry) => {
        const [subject, ...files] = entry.trim().split("\n").filter(Boolean);
        const sources = files.filter(
          (path) => /\.(ts|tsx|rs)$/.test(path) && !path.endsWith(".gen.ts"),
        );
        const touched = sources.filter((path) => ours.has(path));
        if (touched.length < 2 || touched.length * 2 < sources.length) return [];
        return [{ subject, touched, total: sources.length }];
      })
      .sort((a, b) => b.touched.length - a.touched.length);
    lines.push(
      "Possible replacements (upstream commits touching mostly fork-modified source; review, not proof):",
    );
    for (const { subject, touched, total } of candidates.slice(0, details ? undefined : 6)) {
      lines.push("  " + touched.length + "/" + total + " " + subject);
      if (details) lines.push(...touched);
    }
    if (candidates.length === 0) lines.push("  none");
    if (details) lines.push("All overlapping paths:", ...shared);
  }
  if (details && behind !== "0")
    lines.push(yield* read("log", "--oneline", head + ".." + upstream));
  if (behind !== "0") {
    lines.push("Required before integration (run desktop checks on Windows):");
    for (const [label, tests] of suites) lines.push(label + ": vp test run " + tests);
  }
  const codex = yield* read("for-each-ref", "--format=%(objectname)", "refs/remotes/openai/main");
  if (codex) {
    const common = yield* read("merge-base", head, codex);
    const [changes, local, remote] = yield* Effect.all([
      read("rev-list", "--count", common + ".." + codex),
      paths(common, head + ":runtime/codex"),
      paths(common, codex),
    ]);
    const overlap = [...local].filter((file) => remote.has(file));
    lines.push(
      "Codex: openai/main " +
        codex.slice(0, 10) +
        " has " +
        changes +
        " new commits since " +
        common.slice(0, 10) +
        ".",
      local.size +
        " runtime fork paths, " +
        overlap.length +
        " also changed upstream (not a conflict count).",
    );
    if (details) lines.push(...overlap.map((file) => "runtime/codex/" + file));
  } else {
    lines.push("Codex not compared: fetch openai/main to include runtime changes.");
  }
  yield* Console.log(lines.join("\n"));
  if (invalid.length > 0) return yield* Effect.fail("Upstream migration history changed.");
});

const command = Command.make(
  "upstream:check",
  { details: Flag.Boolean("details").pipe(Flag.withDefault(false)) },
  ({ details }) => upstreamCheck(details),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
