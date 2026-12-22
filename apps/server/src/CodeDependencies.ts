import { parse } from "@babel/parser";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { parse as parseJsonc } from "jsonc-parser";
import { isWithinRoot } from "./workspace/KnownWorkspaces.ts";
import { WorkspaceFileSystem } from "./workspace/WorkspaceFileSystem.ts";

type Source = {
  readonly path: string;
  readonly contents: string;
  readonly imports: readonly string[];
};
const extensions = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];
const sourceFile = /\.[cm]?[jt]sx?$/i;
const unsafe =
  /[\\:\p{Cc}?#]|^\/|(?:^|\/)\.(?!\.?\/)|(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|\/|$)|[. ]$/iu;

// Parse, never evaluate. A sample inside a comment, template or quoted string
// is not authority to read another file.
function importsOf(file: string, contents: string) {
  if (!sourceFile.test(file)) return [];
  const imports = new Set<string>();
  try {
    const ast = parse(contents, {
      sourceType: "unambiguous",
      createImportExpressions: true,
      errorRecovery: true,
      attachComment: false,
      plugins: [
        "typescript",
        ...(/\.[jt]sx?$/.test(file) && !file.endsWith(".ts") ? ["jsx" as const] : []),
      ],
    });
    const pending: unknown[] = [...ast.program.body].reverse();
    while (pending.length) {
      const node = pending.pop();
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) pending.push(node[i]);
        continue;
      }
      if (!("type" in node)) continue;
      const source = moduleLiteral(node);
      if (source && !unsafe.test(source)) imports.add(source);
      for (const child of Object.values(node).reverse()) {
        if (child && typeof child === "object") pending.push(child);
      }
    }
  } catch {
    return [];
  }
  return [...imports];
}

function moduleLiteral(node: object & { type: unknown }) {
  let arg: unknown;
  switch (node.type) {
    case "ImportDeclaration":
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration":
    case "ImportExpression":
      if ("source" in node) arg = node.source;
      break;
    case "TSImportType":
      if ("argument" in node) arg = node.argument;
      break;
    case "TSExternalModuleReference":
      if ("expression" in node) arg = node.expression;
      break;
    case "CallExpression":
      if (
        "callee" in node &&
        node.callee &&
        typeof node.callee === "object" &&
        "type" in node.callee &&
        node.callee.type === "Identifier" &&
        "name" in node.callee &&
        node.callee.name === "require" &&
        "arguments" in node &&
        Array.isArray(node.arguments) &&
        node.arguments.length === 1
      )
        arg = node.arguments[0];
  }
  return arg &&
    typeof arg === "object" &&
    "type" in arg &&
    arg.type === "StringLiteral" &&
    "value" in arg &&
    typeof arg.value === "string"
    ? arg.value
    : undefined;
}

const config = Schema.decodeUnknownOption(
  Schema.Struct({
    compilerOptions: Schema.Struct({
      baseUrl: Schema.optional(Schema.String),
      paths: Schema.Record(Schema.String, Schema.Array(Schema.String)),
    }),
  }),
);

function packageEntry(text: string, subpath: string): string | undefined {
  const manifest: unknown = parseJsonc(text);
  if (!manifest || typeof manifest !== "object") return;
  if ("exports" in manifest) {
    const exports = manifest.exports;
    if (typeof exports === "string") return subpath ? undefined : exports;
    if (!exports || typeof exports !== "object") return;
    const key = subpath ? "./" + subpath : ".";
    const entry: unknown = Object.hasOwn(exports, key)
      ? Reflect.get(exports, key)
      : subpath
        ? undefined
        : exports;
    if (typeof entry === "string") return entry;
    if (entry && typeof entry === "object") {
      if ("import" in entry && typeof entry.import === "string") return entry.import;
      if ("default" in entry && typeof entry.default === "string") return entry.default;
    }
    return;
  }
  if (subpath) return subpath;
  return "main" in manifest && typeof manifest.main === "string" ? manifest.main : "index";
}

export const makeCodeDependencies = Effect.fn("CodeDependencies.make")(function* (input: {
  cwd: string;
  relativePath: string;
  contents: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspace = yield* WorkspaceFileSystem;
  const cwd = path.resolve(input.cwd);
  const relative = (absolute: string) => path.relative(cwd, absolute).split(path.sep).join("/");
  const safe = (absolute: string) =>
    isWithinRoot(path, absolute, cwd) &&
    !relative(absolute)
      .split("/")
      .some((segment) => segment.startsWith(".") || /[. ]$/.test(segment));
  const bufferPath = path.resolve(cwd, input.relativePath);
  const root = {
    path: input.relativePath,
    imports:
      !path.isAbsolute(input.relativePath) && safe(bufferPath)
        ? importsOf(input.relativePath, input.contents)
        : [],
  };
  const nodes = new Map<string, Source>([[root.path, { ...root, contents: input.contents }]]);
  const canonicalRoot = yield* fs.realPath(cwd).pipe(Effect.orElseSucceed(() => null));

  const read = Effect.fn("CodeDependencies.read")(
    function* (absolute: string) {
      if (!canonicalRoot || !safe(absolute)) return null;
      const segments = relative(absolute).split("/");
      let component = canonicalRoot;
      for (const segment of segments) {
        component = path.join(component, segment);
        const stat = yield* fs.lstat(component);
        if (stat.type !== "Directory" && stat.type !== "File") return null;
      }
      const real = yield* fs.realPath(absolute);
      if (
        !isWithinRoot(path, real, canonicalRoot) ||
        path.relative(canonicalRoot, real) !== path.relative(cwd, absolute)
      )
        return null;
      const info = yield* fs.stat(real);
      if (info.type !== "File") return null;
      const file = yield* workspace.readFile({ cwd, relativePath: relative(absolute) });
      return file.readOnly || file.truncated || file.exists === false ? null : file.contents;
    },
    Effect.orElseSucceed(() => null),
  );

  const bases = Effect.fn("CodeDependencies.bases")(function* (dir: string, specifier: string) {
    if (/^\.{1,2}\//.test(specifier)) return [path.resolve(dir, specifier)];
    function* ancestors() {
      for (let current = dir; isWithinRoot(path, current, cwd); current = path.dirname(current)) {
        yield current;
        if (current === cwd || current === path.dirname(current)) break;
      }
    }
    // Only use explicit path mappings. Never execute a package's resolver or bundler config.
    for (const ancestor of ancestors()) {
      const text = yield* read(path.join(ancestor, "tsconfig.json"));
      if (text === null) continue;
      const parsed = config(parseJsonc(text));
      if (parsed._tag === "None") break;
      const { paths, baseUrl = "." } = parsed.value.compilerOptions;
      if (path.isAbsolute(baseUrl) || baseUrl.includes(":")) return [];
      const pattern = Object.keys(paths)
        .filter(
          (key) =>
            key === specifier || (key.endsWith("/*") && specifier.startsWith(key.slice(0, -1))),
        )
        .sort((a, b) => b.length - a.length)[0];
      if (!pattern) break;
      const tail = pattern.endsWith("*") ? specifier.slice(pattern.length - 1) : "";
      return (paths[pattern] ?? [])
        .filter((value) => !unsafe.test(value))
        .map((value) =>
          path.resolve(
            ancestor,
            baseUrl,
            value.replace("*", () => tail),
          ),
        );
    }
    const pkg = /^((?:@[\w.-]+\/)?[\w-][\w.-]*)(?:\/(.+))?$/.exec(specifier);
    if (!pkg?.[1] || specifier.split("/").includes("..")) return [];
    for (const ancestor of ancestors()) {
      const folder = path.join(ancestor, "node_modules", pkg[1]);
      const manifest = yield* read(path.join(folder, "package.json"));
      if (manifest === null) continue;
      const entry = packageEntry(manifest, pkg[2] ?? "");
      if (!entry || unsafe.test(entry)) return [];
      const target = path.resolve(folder, entry);
      return isWithinRoot(path, target, folder) ? [target] : [];
    }
    return [];
  });

  const follow = Effect.fn("CodeDependencies.follow")(function* (
    from: string,
    specifier: string,
  ): Effect.fn.Return<Source | null> {
    if (!nodes.get(from)?.imports.includes(specifier)) return null;
    for (const base of yield* bases(path.dirname(path.resolve(cwd, from)), specifier)) {
      if (!safe(base)) continue;
      for (const candidate of candidates(base)) {
        const name = relative(candidate);
        if (candidate === bufferPath) return nodes.get(root.path) ?? null;
        const known = nodes.get(name);
        if (known) return known;
        const contents = yield* read(candidate);
        if (contents === null) continue;
        const node = { path: name, contents, imports: importsOf(name, contents) };
        nodes.set(name, node);
        return node;
      }
    }
    return null;
  });
  return { root, follow };
});

function candidates(base: string) {
  if (sourceFile.test(base)) {
    const mapped = base.replace(/\.([cm]?)js(x?)$/i, ".$1ts$2");
    return mapped === base ? [base] : [base, mapped];
  }
  return extensions.map((ext) => base + ext).concat(extensions.map((ext) => base + "/index" + ext));
}
