import { type ProjectId, type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { resolveTextGenerationSelectionEnabled } from "@t3tools/contracts/settings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerSettingsService } from "./serverSettings.ts";
import { TextGeneration } from "./textGeneration/TextGeneration.ts";
import { ActivityUsage } from "./activityUsage.ts";

export const makeActivityNarrator = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettingsService;
  const generator = yield* TextGeneration;
  const usage = yield* ActivityUsage;
  const fs = yield* FileSystem.FileSystem;
  const recent = new Map<RunId, { at: number; revision: string; summary: string | null }>();
  return Effect.fn("Activity.narrate")(
    function* ({ threadId, runId }: { threadId: ThreadId; runId: RunId }) {
      const config = yield* settings.getSettings;
      if (!config.liveActivitySummaries) return null;
      const [thread] = yield* sql<{ projectId: ProjectId }>`
        SELECT json_extract(t.payload_json,'$.projectId') AS projectId
        FROM orchestration_v2_projection_threads t
        JOIN orchestration_v2_projection_runs r ON t.thread_id=r.thread_id
        WHERE t.thread_id=${threadId} AND r.run_id=${runId} AND r.status='running'
          AND t.deleted_at IS NULL AND t.archived_at IS NULL
          AND json_extract(r.payload_json,'$.userMessageId') NOT LIKE 'group-chat:%'
          AND json_extract(r.payload_json,'$.userMessageId') NOT LIKE 'group-activity:%'`;
      if (!thread) return null;
      const { projectId } = thread;
      const { instanceId } = resolveProjectSettings(config, projectId).settings
        .textGenerationModelSelection;
      if (!resolveTextGenerationSelectionEnabled(config, projectId, instanceId)) return null;
      const now = yield* Clock.currentTimeMillis;
      const previous = recent.get(runId);
      const skip = (summary: string | null) => {
        usage?.skip(runId);
        return summary;
      };
      if (previous && now - previous.at < 20_000) return skip(previous.summary);

      // Only categorical activity crosses the model boundary. Never send command lines,
      // tool arguments, paths, output, reasoning or the conversation itself.
      const rows = yield* sql<{ activity: string; status: string }>`
        SELECT status, CASE
          WHEN type='command_execution' THEN CASE
            WHEN json_extract(payload_json,'$.input') LIKE 'git diff%' THEN 'review changes'
            WHEN json_extract(payload_json,'$.input') LIKE 'git status%' THEN 'check workspace status'
            WHEN json_extract(payload_json,'$.input') LIKE 'rg %' THEN 'search code'
            WHEN json_extract(payload_json,'$.input') LIKE 'cat %' THEN 'read files'
            WHEN json_extract(payload_json,'$.input') LIKE '% test %' OR json_extract(payload_json,'$.input') LIKE '% test' THEN 'test command'
            WHEN json_extract(payload_json,'$.input') LIKE '% build' THEN 'build command'
            ELSE 'shell command' END
          ELSE type END AS activity
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id=${threadId} AND run_id=${runId}
          AND type IN ('file_change','file_search','web_search','command_execution','dynamic_tool','subagent')
        ORDER BY ordinal DESC LIMIT 8`;
      const latest = rows[0];
      if (!latest || latest.activity === "shell command" || latest.activity === "dynamic_tool")
        return skip(null);
      const events = rows.toReversed().map(({ activity, status }) => activity + ": " + status);
      const revision = events.join("; ");
      if (previous?.revision === revision) return skip(previous.summary);
      const entry = { at: now, revision, summary: null as string | null };
      for (const [key, value] of recent) if (now - value.at > 300_000) recent.delete(key);
      recent.set(runId, entry);
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "cove-activity-" });
      const generate = generator
        .generateGroupChatSummary({
          projectId,
          cwd,
          exactCodexModel: true,
          modelSelection: { instanceId, model: "gpt-6-luna" },
          prompt:
            "Return JSON with a summary string for a live working bubble. Write like a teammate, 3–9 words, starting with an -ing verb. Focus on the latest action. Use earlier events only to explain a retry or setback. No counts, tool jargon, speculation, success claims or final punctuation. Say “Rerunning tests after an edit” rather than listing commands. If unclear, return an empty string. Activity, oldest first: " +
            revision,
        })
        .pipe(
          Effect.timeout("15 seconds"),
          Effect.map((result) => {
            const line = result.summary.trim();
            return line && line.length <= 80 && !/[\r\n]/u.test(line) ? line : null;
          }),
          Effect.orElseSucceed(() => null),
        );
      entry.summary = yield* usage ? usage.measure(runId)(generate) : generate;
      return entry.summary;
    },
    Effect.scoped,
    Effect.orElseSucceed(() => null),
  );
});
