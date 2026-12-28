import {
  DEFAULT_TEXT_GENERATION_MODEL,
  PREFERRED_DEFAULT_CODEX_MODELS,
} from "@t3tools/contracts/model";
import { type GroupChatInput, type GroupChatMessage } from "@t3tools/contracts/groupChat";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { resolveTextGenerationSelectionEnabled } from "@t3tools/contracts/settings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerSettingsService } from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import type { ProjectService } from "../project/ProjectService.ts";
import type { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import type { GitVcsDriver } from "../vcs/GitVcsDriver.ts";
import { type ChapterCommit, briefingPrompt, parseBriefing } from "./BriefingWriter.ts";

type Request = Extract<GroupChatInput["action"], { type: "read" | "briefing" }>;
const key = Schema.fromJsonString(
  Schema.Struct({
    room: Schema.String,
    projectId: ProjectId,
    modelSelection: ModelSelection,
    throughSeq: Schema.Number,
    since: Schema.Number,
    today: Schema.optional(Schema.Number),
    yesterday: Schema.optional(Schema.Number),
    preferences: Schema.optional(Schema.String),
    prompt: Schema.String,
  }),
);
const encode = Schema.encodeSync(key);
const decode = Schema.decodeUnknownSync(key);

// The generator sees only selected public text and image basenames. Never serialize
// the wire messages: they include quoted previews, attachment references and receipts.
function sourcePosts(page: readonly GroupChatMessage[], since: number) {
  const posts = [];
  let remaining = 24_000;
  for (const m of page.toReversed()) {
    if (m.at < since || m.mentionOnly) continue;
    const imageNames = m.attachments?.map(
      ({ name }) => name.split(/[?#]/u)[0]?.split(/[\\/]/u).at(-1)?.slice(0, 120) || "image",
    );
    const text = m.imageOnly ? "" : m.text;
    remaining -= text.length + (imageNames?.join("").length ?? 0);
    if (remaining < 0) break;
    posts.push({
      id: m.id,
      at: m.at,
      text,
      author: m.author.threadId === null ? "User" : m.author.title.slice(0, 80),
      ...(imageNames?.length && { imageNames }),
      ...(m.reply && { replyTo: m.reply.id }),
    });
  }
  return { posts: posts.reverse(), briefingPartial: remaining < 0 };
}

type ChapterContext = {
  projects: ProjectService["Service"];
  git: GitVcsDriver["Service"];
  providers: ProviderInstanceRegistry["Service"];
  canRead: boolean;
};

const checkoutHistory = Effect.fn("Briefing.checkoutHistory")(
  function* (context: ChapterContext, id: ProjectId, since: number) {
    const project = yield* context.projects.getById(id);
    if (Option.isNone(project)) return [];
    const cwd = project.value.workspaceRoot;
    const run = (args: string[]) =>
      context.git.execute({
        operation: "briefing.history",
        cwd,
        args,
        timeoutMs: 2500,
        maxOutputBytes: 32000,
      });
    // Never walk up from an unrelated project folder into a parent repository.
    const prefix = yield* run(["rev-parse", "--show-prefix"]);
    if (prefix.stdout.trim()) return [];
    const log = yield* run([
      "log",
      "--no-show-signature",
      "--max-count=13",
      "--since=@" + Math.floor(since / 1000),
      "--abbrev=10",
      "--format=%h%x1f%ct%x1f%s",
      "HEAD",
      "--",
    ]);
    const result: ChapterCommit[] = [];
    for (const line of log.stdout.split(/\r?\n/u)) {
      const [hash, stamp, subject] = line.split("\x1f");
      const at = Number(stamp) * 1000;
      if (
        !hash ||
        !/^[0-9a-f]{7,40}$/u.test(hash) ||
        !subject ||
        !Number.isFinite(at) ||
        at < since
      )
        continue;
      result.push({
        hash,
        at,
        project: project.value.title.slice(0, 100),
        subject: subject.slice(0, 240),
      });
    }
    return result;
  },
  Effect.orElseSucceed(() => []),
);

// Keep an explicitly chosen writer. Upgrade only the default Codex utility
// selection, within the same account and its advertised text-capable models.
const chapterModel = Effect.fn("Briefing.chapterModel")(function* (
  selection: ModelSelection,
  context?: ChapterContext,
) {
  if (!context || selection.model !== DEFAULT_TEXT_GENERATION_MODEL) return selection;
  const instance = yield* context.providers.getInstance(selection.instanceId);
  if (!instance) return selection;
  const snapshot = yield* instance.snapshot.getSnapshot;
  if (snapshot.driver !== "codex") return selection;
  const model = PREFERRED_DEFAULT_CODEX_MODELS.find(
    (slug) =>
      slug.includes("astra") &&
      snapshot.models.some((m) => m.slug === slug && m.supportsTextGeneration !== false),
  );
  return model ? { ...selection, model } : selection;
});

// One bounded cache per server, shared across reconnects. A normal read can only
// peek at a finished result; it never waits for generation or starts a paid call.
export const makeGroupBriefing = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettingsService;
  const generator = yield* TextGeneration;
  const files = yield* FileSystem.FileSystem;
  const cache = yield* Cache.make({
    capacity: 32,
    timeToLive: "30 minutes",
    lookup: Effect.fn("Briefing.generate")(
      function* (encoded: string) {
        const { projectId, modelSelection, prompt } = decode(encoded);
        const cwd = yield* files.makeTempDirectoryScoped({ prefix: "t3-briefing-" });
        return yield* generator.generateGroupChatSummary({
          projectId,
          modelSelection,
          prompt,
          cwd,
        });
      },
      Effect.timeout("90 seconds"),
      Effect.scoped,
    ),
  });
  return Effect.fn("Briefing.read")(
    function* (
      room: string,
      projects: readonly ProjectId[],
      page: readonly GroupChatMessage[],
      action: Request,
      context?: ChapterContext,
    ) {
      const config = yield* settings.getSettings;
      const ids = [...new Set(projects)].sort();
      const projectId = ids[0];
      if (!config.threadGroupsEnabled || !projectId) return { briefingSupported: false };
      const selection = (id: ProjectId) =>
        resolveProjectSettings(config, id).settings.textGenerationModelSelection;
      const configured = selection(projectId);
      if (
        !ids.every(
          (id) =>
            resolveTextGenerationSelectionEnabled(config, id, configured.instanceId) &&
            Equal.equals(selection(id), configured),
        )
      )
        return { briefingSupported: false };
      const supported = { briefingSupported: true };
      const since = action.type === "read" ? action.briefingSince : action.since;
      const throughSeq = page.at(-1)?.seq ?? 0;
      if (since === undefined) return supported;
      const { posts, briefingPartial: truncated } = sourcePosts(page, since);
      const history = context?.canRead
        ? (yield* Effect.forEach(ids, (id) => checkoutHistory(context, id, since), {
            concurrency: 2,
          }))
            .flat()
            .sort((a, b) => b.at - a.at)
        : [];
      const commits = history.slice(0, 12);
      if (!posts.length && !commits.length) return supported;
      const briefingPartial = truncated || history.length > commits.length;
      const modelSelection = yield* chapterModel(configured, context);
      const available = { ...supported, briefingPartial, briefingHasCommits: commits.length > 0 };
      const preferences = action.type === "read" ? action.briefingPreferences : action.preferences;
      const today = action.type === "read" ? action.briefingToday : action.today;
      const yesterday = action.type === "read" ? action.briefingYesterday : action.yesterday;
      const encoded = encode({
        room,
        projectId,
        modelSelection,
        throughSeq,
        since,
        preferences,
        today,
        yesterday,
        prompt: briefingPrompt(posts, preferences, today, yesterday, commits),
      });
      const result =
        action.type === "read"
          ? Option.getOrUndefined(yield* Cache.getSuccess(cache, encoded))
          : yield* Cache.get(cache, encoded).pipe(Effect.orElseSucceed(() => undefined));
      const sections = result && parseBriefing(result.summary, posts, commits);
      if (!sections) {
        if (action.type === "briefing") yield* Cache.invalidate(cache, encoded);
        return available;
      }
      // Edits replace a suffix with a new sequence. A report overtaken by an edit
      // or a later correction must not appear as the current state of the room.
      const [current] =
        yield* sql`SELECT 1 WHERE COALESCE((SELECT last FROM group_chat_heads WHERE room=${room}),0)=${throughSeq}
      AND EXISTS (SELECT 1 FROM orchestration_v2_projection_threads WHERE archived_at IS NULL
        AND deleted_at IS NULL AND json_extract(payload_json,'$.group.id')=${room.slice(6)})`;
      return current ? { ...available, briefing: { throughSeq, sections } } : supported;
    },
    Effect.orElseSucceed(() => ({ briefingSupported: false })),
  );
});
export type GroupBriefingReader = Effect.Success<typeof makeGroupBriefing>;
