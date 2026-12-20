import {
  type GroupChatInput,
  type GroupChatMessage,
  ModelSelection,
  ProjectId,
  resolveTextGenerationSelectionEnabled,
} from "@t3tools/contracts";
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
import { briefingPrompt, parseBriefing } from "./BriefingWriter.ts";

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
    ) {
      const config = yield* settings.getSettings;
      const ids = [...new Set(projects)].sort();
      const projectId = ids[0];
      if (!config.threadGroupsEnabled || !projectId) return { briefingSupported: false };
      const selection = (id: ProjectId) =>
        resolveProjectSettings(config, id).settings.textGenerationModelSelection;
      const modelSelection = selection(projectId);
      if (
        !ids.every(
          (id) =>
            resolveTextGenerationSelectionEnabled(config, id, modelSelection.instanceId) &&
            Equal.equals(selection(id), modelSelection),
        )
      )
        return { briefingSupported: false };
      const supported = { briefingSupported: true };
      const since = action.type === "read" ? action.briefingSince : action.since;
      const throughSeq = page.at(-1)?.seq;
      if (since === undefined || !throughSeq) return supported;
      const { posts, briefingPartial } = sourcePosts(page, since);
      if (!posts.length) return supported;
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
        prompt: briefingPrompt(posts, preferences, today, yesterday),
      });
      const result =
        action.type === "read"
          ? Option.getOrUndefined(yield* Cache.getSuccess(cache, encoded))
          : yield* Cache.get(cache, encoded).pipe(Effect.orElseSucceed(() => undefined));
      const sections = result && parseBriefing(result.summary, posts);
      if (!sections) {
        if (action.type === "briefing") yield* Cache.invalidate(cache, encoded);
        return { ...supported, briefingPartial };
      }
      // Edits replace a suffix with a new sequence. A report overtaken by an edit
      // or a later correction must not appear as the current state of the room.
      const [current] =
        yield* sql`SELECT 1 FROM group_chat_heads WHERE room=${room} AND last=${throughSeq}
      AND EXISTS (SELECT 1 FROM orchestration_v2_projection_threads WHERE archived_at IS NULL
        AND deleted_at IS NULL AND json_extract(payload_json,'$.group.id')=${room.slice(6)})`;
      return current
        ? { ...supported, briefingPartial, briefing: { throughSeq, sections } }
        : supported;
    },
    Effect.orElseSucceed(() => ({ briefingSupported: false })),
  );
});
export type GroupBriefingReader = Effect.Success<typeof makeGroupBriefing>;
