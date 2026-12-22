// oxlint-disable effecttsgo/node-builtin-import -- Vite loads the installed theme at build time outside the Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import type { Plugin } from "vite-plus";

// One Code-only module, rather than a request for every SVG in dev.
export function materialIconsPlugin(): Plugin {
  const id = "virtual:cove-material-icons";
  return {
    name: "cove-material-icons",
    resolveId(source) {
      return source === id ? "\0" + id : null;
    },
    load(source) {
      if (source !== "\0" + id) return null;
      const root = NodePath.dirname(
        NodeModule.createRequire(import.meta.url).resolve(
          "material-icon-theme/dist/material-icons.json",
        ),
      );
      const manifest = JSON.parse(
        NodeFS.readFileSync(NodePath.resolve(root, "material-icons.json"), "utf8"),
      ) as {
        iconDefinitions: Record<string, { iconPath: string }>;
      };
      const urls = Object.fromEntries(
        Object.entries(manifest.iconDefinitions).map(([name, def]) => [
          name,
          "data:image/svg+xml;base64," +
            NodeFS.readFileSync(NodePath.resolve(root, def.iconPath)).toString("base64"),
        ]),
      );
      return "export default " + JSON.stringify(urls) + ";";
    },
  };
}
