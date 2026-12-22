// oxlint-disable effecttsgo/node-builtin-import -- Standalone electron-builder hook. Read PE headers at fixed offsets and invoke the SDK without a shell.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

// Only the unsigned inputs in our pinned Windows x64 distribution may
// receive Cove's identity. A new native dependency requires explicit review.
// In particular, ONNX's dxcompiler.dll is signed, Electron's copy is not.
const app = "resources/app.asar.unpacked/node_modules/";
const server = "resources/server.asar.unpacked/node_modules/";
const cursor = "resources/node_modules/@cursor/sdk-win32-x64/";
const unsignedDependencies = new Set([
  "dxcompiler.dll",
  "ffmpeg.dll",
  "vk_swiftshader.dll",
  "vulkan-1.dll",
  "resources/elevate.exe",
  cursor + "bin/cursorsandbox.exe",
  cursor + "bin/rg.exe",
  cursor + "vendor/tree-sitter/binding.node",
  cursor + "vendor/tree-sitter-bash/binding.node",
  app + "@clerk/electron-passkeys/electron-passkeys.win32-x64-msvc.node",
  app + "@clerk/electron-passkeys-win32-x64-msvc/electron-passkeys.win32-x64-msvc.node",
  app + "@crowecawcaw/xa11y-win32-x64-msvc/xa11y.win32-x64-msvc.node",
  app + "@napi-rs/keyring/keyring.win32-x64-msvc.node",
  app + "@napi-rs/keyring-win32-x64-msvc/keyring.win32-x64-msvc.node",
  ...[app, server].flatMap((root) => [
    root + "@koromix/koffi-win32-x64/win32_x64/koffi.node",
    root + "@yuuang/ffi-rs-win32-ia32-msvc/ffi-rs.win32-ia32-msvc.node",
    root + "@yuuang/ffi-rs-win32-x64-msvc/ffi-rs.win32-x64-msvc.node",
  ]),
  server + "@ff-labs/fff-bin-win32-x64/fff_c.dll",
  server + "node-pty/prebuilds/win32-x64/conpty.node",
  server + "node-pty/prebuilds/win32-x64/conpty_console_list.node",
  ...[
    "ggml-base",
    "ggml-cpu-alderlake",
    "ggml-cpu-cannonlake",
    "ggml-cpu-cascadelake",
    "ggml-cpu-haswell",
    "ggml-cpu-icelake",
    "ggml-cpu-sandybridge",
    "ggml-cpu-skylakex",
    "ggml-cpu-sse42",
    "ggml-cpu-x64",
    "ggml-vulkan",
    "ggml",
    "transcribe",
  ].map((name) => server + "@transcribe-cpp/win32-x64-cpu-vulkan/" + name + ".dll"),
]);

const coveFiles = new Set([
  "Cove.exe",
  "Uninstall Cove.exe",
  "resources/resource-monitor/t3-resource-monitor.exe",
  "resources/app.asar.unpacked/apps/desktop/prod-resources/resource-monitor/t3-resource-monitor.exe",
  "resources/app.asar.unpacked/apps/desktop/resources/resource-monitor/t3-resource-monitor.exe",
  ...[
    "codex.exe",
    "codex-code-mode-host.exe",
    "codex-command-runner.exe",
    "codex-windows-sandbox-setup.exe",
  ].map((name) => "resources/codex/latest/" + name),
]);

// Use the PE security directory only to distinguish an absent signature
// from a broken one. SignTool, not this check, decides whether to trust it.
export async function hasCertificateTable(file: string) {
  const handle = await NodeFSP.open(file, "r");
  try {
    const read = async (at: number, length: number) => {
      const data = Buffer.alloc(length);
      const { bytesRead } = await handle.read(data, 0, length, at);
      if (bytesRead !== length) throw new Error("Truncated PE: " + file);
      return data;
    };
    const dos = await read(0, 64);
    if (dos.readUInt16LE() !== 0x5a4d) throw new Error("Missing MZ header: " + file);
    const pe = await read(dos.readUInt32LE(60), 24 + 152);
    const magic = pe.readUInt16LE(24);
    // Optional header, then data directory 4 (IMAGE_DIRECTORY_ENTRY_SECURITY).
    const directory = magic === 0x20b ? 112 : 96;
    if (
      pe.readUInt32LE() !== 0x4550 ||
      (magic !== 0x10b && magic !== 0x20b) ||
      pe.readUInt16LE(20) < directory + 40 ||
      pe.readUInt32LE(24 + directory - 4) < 5
    )
      throw new Error("Invalid PE header: " + file);
    return pe.readBigUInt64LE(24 + directory + 32) !== 0n;
  } finally {
    await handle.close();
  }
}

export function signingAction(relative: string, embedded: boolean, installer: string) {
  if (embedded) {
    if (coveFiles.has(relative) || relative === installer)
      throw new Error("Unexpected pre-signed Cove input: " + relative);
    return "verify";
  }
  if (!coveFiles.has(relative) && relative !== installer && !unsignedDependencies.has(relative))
    throw new Error("Unapproved unsigned binary: " + relative);
  return "sign";
}

export default async function sign(
  { path: file, hash }: { path: string; hash: string },
  packager: { projectDir: string },
) {
  const {
    CODEX_DEV_SIGNING_THUMBPRINT: thumbprint,
    CODEX_DEV_SIGNTOOL: tool,
    CODEX_DEV_SIGNING_LOG: log,
    T3CODE_DESKTOP_VERSION: version,
  } = process.env;
  if (
    !tool ||
    !NodePath.isAbsolute(tool) ||
    !log ||
    !version ||
    !thumbprint ||
    !/^[A-Fa-f0-9]{40}$/.test(thumbprint) ||
    hash !== "sha256"
  )
    throw new Error("Missing or invalid private Windows signing configuration");
  const dist = NodePath.join(packager.projectDir, "dist");
  const installer = "Cove-" + version + "-x64.exe";
  const output = NodePath.relative(dist, file).replaceAll("\\", "/");
  let relative: string;
  if (output === installer) relative = installer;
  else if (output === installer.slice(0, -3) + "__uninstaller.exe") relative = "Uninstall Cove.exe";
  else if (output.startsWith("win-unpacked/")) relative = output.slice("win-unpacked/".length);
  // electron-builder adds the NSIS elevation helper from a separate staging directory.
  else if (file.replaceAll("\\", "/").endsWith("/resources/elevate.exe"))
    relative = "resources/elevate.exe";
  else throw new Error("Unexpected signing path: " + file);

  const action = signingAction(relative, await hasCertificateTable(file), installer);
  const args =
    action === "verify"
      ? ["verify", "/pa", "/all", "/q", file]
      : [
          "sign",
          "/sha1",
          thumbprint,
          "/fd",
          "SHA256",
          "/tr",
          "http://timestamp.digicert.com",
          "/td",
          "SHA256",
          file,
        ];
  NodeChildProcess.execFileSync(tool, args, { stdio: "inherit", windowsHide: true });
  // Keep the receipt outside the installer. Reconcile it against the actual
  // installation after removing the key, including files the builder might skip.
  const digest = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(file)) digest.update(chunk);
  await NodeFSP.appendFile(
    log,
    JSON.stringify({ relative, action, sha256: digest.digest("hex") }) + "\n",
  );
}
