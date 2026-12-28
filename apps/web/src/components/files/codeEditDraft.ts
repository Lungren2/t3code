import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";

export function parseCodeEdit(text: string, buffer: string) {
  const prompt = text.trim();
  if (!prompt) return null;
  if (!/^\/lines\b/i.test(prompt)) {
    if (prompt.startsWith("/")) return null;
    return { instruction: prompt, start: 0, end: buffer.length };
  }
  const match = /^\/lines\s+(\d+)(?:\s*-\s*(\d+))?\s+([\s\S]+)$/i.exec(prompt);
  if (!match) return null;
  const startLine = Number(match[1]);
  const endLine = Number(match[2] ?? match[1]);
  if (startLine < 1 || endLine < startLine) return null;
  let line = 1;
  let start = 0;
  for (const newline of buffer.matchAll(/\r\n?|\n/g)) {
    if (line === endLine) return { instruction: match[3]!.trim(), start, end: newline.index };
    line++;
    if (line === startLine) start = newline.index + newline[0].length;
  }
  if (line !== endLine) return null;
  return { instruction: match[3]!.trim(), start, end: buffer.length };
}

export type EditFile = { environmentId: EnvironmentId; cwd: string; relativePath: string };
export const editKey = ({ environmentId, cwd, relativePath }: EditFile) =>
  JSON.stringify([environmentId, cwd, relativePath]);

export type CodeEdit = { start: number; end: number; replacement: string };

type Draft = {
  text: string;
  request?: AbortController;
  ready?: { expected: string; edit: CodeEdit };
  error?: string;
};

export const useCodeEdits = create<Record<string, Draft>>(() => ({}));

export function clearCodeEdit(key: string) {
  useCodeEdits.getState()[key]?.request?.abort();
  useCodeEdits.setState(({ [key]: _removed, ...rest }) => rest, true);
}

export async function startCodeEdit(
  key: string,
  text: string,
  expected: string,
  generate: (signal: AbortSignal) => Promise<CodeEdit>,
  failure: string | ((cause: unknown) => string),
) {
  if (useCodeEdits.getState()[key]?.request) return;
  const request = new AbortController();
  useCodeEdits.setState({ [key]: { text, request } });
  try {
    const edit = await generate(request.signal);
    if (useCodeEdits.getState()[key]?.request === request)
      useCodeEdits.setState({ [key]: { text, ready: { expected, edit } } });
  } catch (cause) {
    if (useCodeEdits.getState()[key]?.request === request)
      useCodeEdits.setState({
        [key]: { text, error: typeof failure === "string" ? failure : failure(cause) },
      });
  }
}
