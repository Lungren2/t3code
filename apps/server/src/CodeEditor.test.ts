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
const graph = {
  root: { path: "a.ts", imports: ["./b"] },
  follow: (from: string, specifier: string) =>
    Effect.succeed(
      from === "a.ts" && specifier === "./b"
        ? { path: "b.ts", imports: [], contents: "export const value = 42;" }
        : null,
    ),
};

it.effect(
  "exposes only the buffer until an import is requested and preserves replacement whitespace",
  () =>
    Effect.gen(function* () {
      const prompts: string[] = [];
      const result = yield* requestEdit(input, graph, (prompt) => {
        prompts.push(prompt);
        return Effect.succeed(
          prompts.length === 1
            ? '{"from":"a.ts","specifier":"./b"}'
            : '{"replacement":"  value\\r\\n"}',
        );
      });
      expect(prompts[0]).toContain('"selected":"old"');
      expect(prompts[0]).not.toContain("value = 42");
      expect(prompts[1]).toContain("value = 42");
      expect(prompts.join("")).not.toContain(input.cwd);
      expect(result).toEqual({ replacement: "  value\r\n" });
    }),
);

it.effect("allows an answer without a listed but unavailable import", () =>
  Effect.gen(function* () {
    const result = yield* requestEdit(
      input,
      { ...graph, follow: () => Effect.succeed(null) },
      (prompt) =>
        Effect.succeed(
          prompt.includes('"unavailable":[{"from":"a.ts","specifier":"./b"}]')
            ? '{"replacement":"local"}'
            : '{"from":"a.ts","specifier":"./b"}',
        ),
    );
    expect(result.replacement).toBe("local");
  }),
);

it.effect(
  "rejects split characters before generation and never treats a failed answer as deletion",
  () =>
    Effect.gen(function* () {
      yield* Effect.flip(
        requestEdit({ ...input, start: 1 }, graph, () => Effect.die("unexpected generation")),
      );
      for (const answer of [
        "",
        "no edit",
        '{"replacement":"","start":0}',
        '{"from":"a.ts","specifier":"./other"}',
      ]) {
        yield* Effect.flip(requestEdit(input, graph, () => Effect.succeed(answer)));
      }
      expect(yield* requestEdit(input, graph, () => Effect.succeed('{"replacement":""}'))).toEqual({
        replacement: "",
      });
    }),
);
