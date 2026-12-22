import type { FileTreeIcons } from "@pierre/trees";
import theme from "material-icon-theme/dist/material-icons.json";
import urls from "virtual:cove-material-icons";
import { T3_PIERRE_ICONS } from "~/pierre-icons";

const names = new Map(Object.entries(theme.fileNames));
const extensions = new Map(Object.entries(theme.fileExtensions));
const folders = new Map(Object.entries(theme.folderNames));
const expanded = new Map(Object.entries(theme.folderNamesExpanded));

function fileId(name: string) {
  const exact = names.get(name);
  if (exact) return exact;
  for (let dot = name.indexOf("."); dot >= 0; dot = name.indexOf(".", dot + 1)) {
    const id = extensions.get(name.slice(dot + 1));
    if (id) return id;
  }
  return theme.file;
}
export function materialFileUrl(path: string) {
  return urls[fileId(path.split("/").at(-1)!.toLowerCase())];
}

// Only mount symbols for file types in the listing. Pierre exposes folder
// chevrons separately, so keep them and add the open/closed folder beside them.
export function codeTreeIcons(paths: readonly string[]): FileTreeIcons {
  const byFileName: Record<string, string> = Object.create(null);
  const ids = new Set([theme.file]);
  const dirs = new Set<string>();
  for (const path of paths) {
    if (path.endsWith("/")) {
      const name = path.split("/").at(-2)?.toLowerCase();
      if (name && folders.has(name)) dirs.add(name);
      continue;
    }
    const name = path.split("/").at(-1)!.toLowerCase();
    const id = fileId(name);
    ids.add(id);
    byFileName[name] = "material-" + id;
  }
  const symbols = Array.from(
    ids,
    (id) =>
      '<symbol id="material-' +
      id +
      '" viewBox="0 0 16 16"><image width="16" height="16" href="' +
      urls[id] +
      '"/></symbol>',
  ).join("");
  const css = [
    "[data-item-rename-input]{outline:1px solid var(--ring,currentColor);outline-offset:-1px;border-radius:3px;padding-inline:4px}",
    '[data-item-type="folder"] [data-item-section="content"]{padding-inline-start:20px;background:var(--folder-icon) left center/16px 16px no-repeat}',
  ];
  for (const name of ["", ...dirs]) {
    const selector = name
      ? '[data-item-type="folder"]:is([data-item-path="' +
        CSS.escape(name) +
        '/" i],[data-item-path$="/' +
        CSS.escape(name) +
        '/" i])'
      : '[data-item-type="folder"]';
    css.push(
      selector + "{--folder-icon:url(" + urls[folders.get(name) ?? theme.folder] + ")}",
      selector +
        '[aria-expanded="true"]{--folder-icon:url(' +
        urls[expanded.get(name) ?? theme.folderExpanded] +
        ")}",
    );
  }
  return {
    set: "none",
    byFileName,
    remap: { "file-tree-icon-file": "material-file" },
    spriteSheet: T3_PIERRE_ICONS.spriteSheet.replace(
      "</svg>",
      symbols + "<style>" + css.join("") + "</style></svg>",
    ),
  };
}
