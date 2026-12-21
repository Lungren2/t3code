import type * as Path from "effect/Path";

// Only the Windows fork's local backend owns these paths. No renderer input,
// project setting or model option can specify an executable inside the bundle.
export function desktopCodex(
  path: Pick<Path.Path, "basename" | "dirname" | "join">,
  executable: string,
  binary: string,
  home: string,
): string | undefined {
  if (!["Cove.exe", "Codex Dev Desktop.exe"].includes(path.basename(executable))) return;
  const root = path.join(path.dirname(executable), "resources", "codex");
  const standard = !binary.trim() || binary.trim() === "codex";
  // Accounts choose their own home and credentials, not a different harness.
  if (!standard && !/[\\/](?:\.codex-dev|\.codex-cpa-enterprise)[\\/]?$/iu.test(home)) return;
  if (
    !standard &&
    !/[\\/](?:\.codex-dev|codex-dev[\\/]upgrade)[\\/]releases[\\/][a-f0-9]{40}[\\/]runtime[\\/]codex\.exe$/iu.test(
      binary,
    )
  )
    return;
  return path.join(root, "latest", "codex.exe");
}
