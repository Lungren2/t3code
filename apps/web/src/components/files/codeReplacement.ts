import type { ProjectContentMatch, ProjectReadFileResult } from "@t3tools/contracts";

export function groupCodeMatches(matches: readonly ProjectContentMatch[]) {
  const groups = new Map<string, ProjectContentMatch[]>();
  for (const match of matches) {
    const rows = groups.get(match.path) ?? [];
    rows.push(match);
    groups.set(match.path, rows);
  }
  return groups;
}

// Search can return a shortened line, or omit ranges beyond the preview. Never
// replace occurrences that weren't represented in the reviewed result.
export function checkedReplacement(
  file: ProjectReadFileResult,
  rows: readonly ProjectContentMatch[],
  query: string,
  replacement: string,
) {
  if (
    !query ||
    !rows.length ||
    file.truncated ||
    file.readOnly ||
    file.exists === false ||
    file.contents.includes("\uFFFD") ||
    file.contents.includes("\0")
  )
    return null;
  let rowIndex = 0;
  let count = 0;
  const lines = file.contents.split("\n");
  for (const [index, raw] of lines.entries()) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    let start = line.indexOf(query);
    if (start < 0) continue;
    const row = rows[rowIndex++];
    if (
      !row ||
      row.path !== file.relativePath ||
      row.lineNumber !== index + 1 ||
      row.lineContent !== line
    )
      return null;
    let rangeIndex = 0;
    while (start >= 0) {
      const range = row.matchRanges[rangeIndex++];
      if (range?.start !== start || range.end !== start + query.length) return null;
      count++;
      start = line.indexOf(query, range.end);
    }
    if (row.matchRanges.length !== rangeIndex) return null;
  }
  if (rowIndex !== rows.length) return null;
  // Don't turn an editable file into a truncated one or allocate a huge expansion.
  const bytes = new TextEncoder();
  const size =
    file.byteLength + count * (bytes.encode(replacement).length - bytes.encode(query).length);
  if (size > 1024 * 1024) return null;
  return file.contents.replaceAll(query, () => replacement);
}
