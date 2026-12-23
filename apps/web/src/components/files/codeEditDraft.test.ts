import { expect, it } from "vite-plus/test";
import { clearCodeEdit, parseCodeEdit, startCodeEdit, useCodeEdits } from "./codeEditDraft";

it("uses UTF-16 buffer offsets without consuming the next newline", () => {
  const source = "🪶\r\ntwo\r\nthree\r\nfour";
  expect(parseCodeEdit("/line 2 shorten", source)).toBeNull();
  const edit = parseCodeEdit("/lines 2-3 shorten", source)!;
  expect(source.slice(edit.start, edit.end)).toBe("two\r\nthree");
  expect(parseCodeEdit("/lines 4 shorten", source)?.end).toBe(source.length);
  expect(parseCodeEdit("shorten", source)).toEqual({
    instruction: "shorten",
    start: 0,
    end: source.length,
  });
  for (const bad of ["/lines 0 x", "/lines 5 x", "/lines 3-2 x", "/lines 2-3", "/lines 1.5 edit"])
    expect(parseCodeEdit(bad, source)).toBeNull();
});

it("only delivers to the original tab and ignores cancelled responses after reopen", async () => {
  const edit = { start: 0, end: 3, replacement: "edited" };
  const old = Promise.withResolvers<typeof edit>();
  const run = startCodeEdit("a", "first", "old", () => old.promise, "error");
  useCodeEdits.setState({ b: { text: "unrelated" } });
  clearCodeEdit("a");
  await startCodeEdit("a", "second", "new", async () => edit, "error");
  old.resolve({ ...edit, replacement: "late" });
  await run;
  expect(useCodeEdits.getState().a?.ready).toEqual({ expected: "new", edit });
  expect(useCodeEdits.getState().b).toEqual({ text: "unrelated" });
  clearCodeEdit("a");
  clearCodeEdit("b");
});
