import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import {
  decodeJsonReply,
  fromRunner,
} from "@t3tools/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerSettings from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import { makeGroupPlanner } from "./GroupPlanner.ts";

const projectId = ProjectId.make("private-project-id");
const selection = { instanceId: ProviderInstanceId.make("codex"), model: "project-choice" };
const services = Layer.merge(
  NodeServices.layer,
  ServerSettings.layerTest({
    projectSettingsOverrides: { [projectId]: { textGenerationModelSelection: selection } },
  }),
);
const input = {
  projectId,
  text: "Fix the layout, then verify the result.",
  members: [
    { id: ThreadId.make("private-thread-id"), title: "Layout", activity: "private activity" },
    {
      id: ThreadId.make("reviewer"),
      title: "Review",
      projectId: ProjectId.make("private-other-project"),
      titlePolicy: { activity: "private other activity", suggestion: "private other suggestion" },
    },
  ],
  existing: [
    {
      id: "private-work-id",
      title: "Sidebar",
      ownerId: ThreadId.make("private-thread-id"),
      evidence: ["private evidence"],
    },
  ],
};
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const task = { title: "Fix the layout", owner: 0, dependencies: [] };

it.effect("plans once with only shared data and resolves topical owners and prerequisites", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directories: string[] = [];
    const generator = fromRunner("fixture", (request) => {
      directories.push(request.cwd);
      expect(request.operation).toBe("generateGroupChatSummary");
      expect(request.investigate).toBeUndefined();
      expect(request.modelSelection).toMatchObject(selection);
      expect(request.prompt).not.toContain("private");
      expect(request.prompt).toContain('{"index":1,"title":"Review"}');
      expect(request.prompt).toContain('{"title":"Sidebar","owner":0}');
      const tasks = request.prompt.includes(input.text)
        ? [
            task,
            { title: "Verify layout", owner: 1, dependencies: [0] },
            { title: "Verify contrast", owner: null, dependencies: [0] },
          ]
        : [];
      return decodeJsonReply(request, "fixture", encode({ summary: encode(tasks) }));
    });
    const plan = yield* makeGroupPlanner.pipe(Effect.provideService(TextGeneration, generator));
    expect(yield* plan(input)).toEqual([
      { title: task.title, ownerId: input.members[0]!.id, dependencies: [] },
      { title: "Verify layout", ownerId: input.members[1]!.id, dependencies: [0] },
      { title: "Verify contrast", ownerId: null, dependencies: [0] },
    ]);
    expect(directories).toHaveLength(1);
    expect(yield* fs.exists(directories[0]!)).toBe(false);
    expect(yield* plan({ ...input, text: "Thanks!" })).toEqual([]);
    expect(yield* plan({ ...input, text: "👍" })).toEqual([]);
    expect(directories).toHaveLength(2);
  }).pipe(Effect.provide(services)),
);

it.effect(
  "rejects malformed or unsafe plans as a whole without retrying or leaking the response",
  () =>
    Effect.gen(function* () {
      const invalid = [
        "not JSON",
        encode([{ ...task, owner: 2 }]),
        encode([{ ...task, dependencies: [0] }]),
        encode([
          { ...task, dependencies: [1] },
          { ...task, title: "Later" },
        ]),
        encode([task, { ...task, title: "Later", dependencies: [0, 0] }]),
        encode([{ ...task, title: "Sidebar" }]),
        encode([{ ...task, approved: true }]),
        encode(Array.from({ length: 7 }, (_, i) => ({ ...task, title: "Work " + i }))),
        "x".repeat(4097),
      ];
      let calls = 0;
      const generator = fromRunner("fixture", (request) =>
        decodeJsonReply(request, "fixture", encode({ summary: invalid[calls++] })),
      );
      const plan = yield* makeGroupPlanner.pipe(Effect.provideService(TextGeneration, generator));
      for (const _reply of invalid) {
        expect((yield* Effect.flip(plan(input))).message).toBe(
          "The planner returned an invalid work plan.",
        );
      }
      expect(calls).toBe(invalid.length);
    }).pipe(Effect.provide(services)),
);
