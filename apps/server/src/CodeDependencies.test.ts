import * as NodeServices from "@effect/platform-node/NodeServices";
import { it, expect } from "@effect/vitest";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { makeCodeDependencies } from "./CodeDependencies.ts";
import { requestEdit } from "./CodeEditor.ts";
import * as ServerConfig from "./config.ts";
import * as KnownWorkspaces from "./workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "./workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "./workspace/WorkspacePaths.ts";

const layer = WorkspaceFileSystem.layer.pipe(
  Layer.provide(
    Layer.succeed(KnownWorkspaces.KnownWorkspaces, {
      contains: () => Effect.succeed(true),
      assertContains: () => Effect.void,
    }),
  ),
  Layer.provideMerge(WorkspaceEntries.layer),
  Layer.provideMerge(WorkspacePaths.layer),
  Layer.provideMerge(ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "code-deps-" })),
  Layer.provideMerge(NodeServices.layer),
);

it.layer(layer, { excludeTestServices: true })("code editor dependencies", (it) => {
  it.effect("can traverse a chain of re-exports past a cycle without resending the root", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const contents = 'export * from "./1";';
      const input = {
        cwd,
        relativePath: "0.ts",
        contents,
        instruction: "use the final export",
        start: 0,
        end: contents.length,
      };
      for (let i = 1; i <= 14; i++) {
        yield* fs.writeFileString(
          path.join(cwd, i + ".ts"),
          i === 14 ? 'export const last = 42; export * from "./0";' : `export * from "./${i + 1}";`,
        );
      }
      const graph = yield* makeCodeDependencies(input);
      let step = 0;
      const result = yield* requestEdit(input, graph, (prompt) => {
        const index = step++;
        if (index < 15)
          return Effect.succeed(`{"from":"${index}.ts","specifier":"./${(index + 1) % 15}"}`);
        expect(prompt).toContain("export const last = 42");
        expect(prompt.match(/"path":"0.ts"/g)).toHaveLength(1);
        return Effect.succeed('{"replacement":"export { last } from \\"./1\\";"}');
      });
      expect(result.replacement).toBe('export { last } from "./1";');
    }),
  );
  it.effect("starts at the unsaved buffer and only expands reached code edges", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const relativePath = "main.tsx";
      const contents = `import type { Card } from "./ui";
      // import "./private";
      const example = 'require("./private")';
      const dynamic = import(name);
      const view = <span/>;
      const next = import("./more.js");`;
      yield* fs.writeFileString(path.join(cwd, relativePath), 'import "./private"');
      yield* fs.writeFileString(path.join(cwd, "private.ts"), "private");
      yield* fs.makeDirectory(path.join(cwd, "ui"));
      yield* fs.writeFileString(path.join(cwd, "ui", "index.ts"), 'export {Card} from "./card";');
      yield* fs.writeFileString(path.join(cwd, "ui", "card.ts"), 'export * from "../main.tsx";');
      const graph = yield* makeCodeDependencies({ cwd, relativePath, contents });
      expect(graph.root.imports).toEqual(["./ui", "./more.js"]);
      expect(yield* graph.follow(relativePath, "./private")).toBeNull();
      expect(yield* graph.follow("ui/index.ts", "./card")).toBeNull();
      yield* fs.writeFileString(path.join(cwd, "more.ts"), "export const x=1");
      expect((yield* graph.follow(relativePath, "./more.js"))?.path).toBe("more.ts");
      const barrel = yield* graph.follow(relativePath, "./ui");
      expect(barrel?.imports).toEqual(["./card"]);
      expect((yield* graph.follow("ui/index.ts", "./card"))?.path).toBe("ui/card.ts");
      expect((yield* graph.follow("ui/card.ts", "../main.tsx"))?.contents).toBe(contents);
    }),
  );
  it.effect(
    "follows declared local aliases and package exports without exposing arbitrary files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const temp = yield* fs.makeTempDirectoryScoped();
        const cwd = path.join(temp, "project");
        const pkg = path.join(cwd, "node_modules", "demo");
        yield* fs.makeDirectory(pkg, { recursive: true });
        yield* fs.writeFileString(
          path.join(cwd, "tsconfig.json"),
          '{"compilerOptions":{"paths":{"~/*":["a/*","b/*","c/*","d/*","./*"]}}}',
        );
        yield* fs.writeFileString(path.join(cwd, "button.ts"), "export type Button = string");
        yield* fs.writeFileString(
          path.join(pkg, "package.json"),
          '{"exports":{".":{"import":"./entry.js"}}}',
        );
        yield* fs.writeFileString(path.join(pkg, "entry.js"), "module.exports = 1;");
        yield* fs.writeFileString(path.join(pkg, "private.js"), "private");
        yield* fs.writeFileString(path.join(temp, "outside.ts"), "outside");
        yield* fs.writeFileString(path.join(cwd, "large.ts"), "x".repeat(130 * 1024));
        if (symlinksSupported)
          yield* fs.symlink(path.join(temp, "outside.ts"), path.join(cwd, "linked.ts"));
        const graph = yield* makeCodeDependencies({
          cwd,
          relativePath: "app.ts",
          contents: `
      import "~/button"; const mod=require("demo"); import "demo/private";
      import "../outside"; import "./linked"; import "./large"; import "./.env";`,
        });
        expect((yield* graph.follow("app.ts", "~/button"))?.path).toBe("button.ts");
        expect((yield* graph.follow("app.ts", "./large"))?.contents.length).toBe(130 * 1024);
        expect((yield* graph.follow("app.ts", "demo"))?.path).toBe("node_modules/demo/entry.js");
        for (const spec of [
          "../outside",
          "./linked",
          "./.env",
          "demo/private",
          "./button",
          path.join(cwd, "button.ts"),
        ])
          expect(yield* graph.follow("app.ts", spec)).toBeNull();
      }),
  );
});
