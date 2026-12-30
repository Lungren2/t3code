import * as NodeURL from "node:url";

export function vitePlusCommand(
  args: ReadonlyArray<string>,
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node tooling has no Effect runtime; tests pass the platform explicitly.
  platform: NodeJS.Platform = process.platform,
): [command: string, args: Array<string>] {
  // Windows cannot spawn the package manager's vp.cmd shim without a shell.
  // Use Vite+'s exported JS entry with this Node instead, keeping paths and
  // arguments literal. Resolve here, not from the patch check's temporary cwd.
  if (platform === "win32") {
    return [
      process.execPath,
      [NodeURL.fileURLToPath(import.meta.resolve("vite-plus/bin")), ...args],
    ];
  }
  return ["vp", [...args]];
}

export function formatCommands(
  files: ReadonlyArray<string>,
  mode: "check" | "write",
  platform: NodeJS.Platform,
) {
  if (files.length === 0) return [];
  const flags = [
    "fmt",
    ...(mode === "check" ? ["--check"] : []),
    "--no-error-on-unmatched-pattern",
  ];
  if (platform !== "win32") return [[...flags, ...files]];

  // CreateProcessW allows 32,767 UTF-16 units including the final NUL. Count the
  // actual launcher and allow one separator (or NUL) and two quotes per path.
  const [launcher, args] = vitePlusCommand(flags, platform);
  const prefix = [launcher, ...args].reduce((n, arg) => n + arg.length + 3, 0);
  const batches: Array<Array<string>> = [];
  let batch: Array<string> | undefined;
  let length = 0;
  for (const file of files) {
    if (!batch || length + file.length + 3 > 32_767) {
      batch = [...flags];
      batches.push(batch);
      length = prefix;
    }
    batch.push(file);
    length += file.length + 3;
  }
  return batches;
}
