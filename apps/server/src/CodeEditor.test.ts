import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { requestEdit } from "./CodeEditor.ts";

const input = {
  cwd: "/private/workspace",
  relativePath: "a.ts",
  contents: "🌊old\r\n",
  start: 2,
  end: 5,
  instruction: "Use the exported value",
};

it.effect("sends only the requested range in one call and preserves whitespace", () =>
  Effect.gen(function* () {
    const prompts: string[] = [];
    const result = yield* requestEdit(input, (prompt) => {
      prompts.push(prompt);
      return Effect.succeed({ replacement: "  value\r\n" });
    });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('"selected":"old"');
    expect(prompts[0]).not.toContain("🌊");
    expect(prompts[0]).not.toContain(input.cwd);
    expect(result).toEqual({ replacement: "  value\r\n" });
  }),
);

it.effect("rejects invalid boundaries and malformed replacements but allows deletion", () =>
  Effect.gen(function* () {
    for (const start of [1, input.end + 1]) {
      yield* Effect.flip(
        requestEdit({ ...input, start }, () => Effect.die("unexpected generation")),
      );
    }
    for (const replacement of ["\0", "\ud800"]) {
      yield* Effect.flip(requestEdit(input, () => Effect.succeed({ replacement })));
    }
    expect(yield* requestEdit(input, () => Effect.succeed({ replacement: "" }))).toEqual({
      replacement: "",
    });
  }),
);
