import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";
import { clearCodeEdit, editKey } from "./codeEditDraft";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";

type Tabs = {
  paths: readonly string[];
  active: string | null;
  line: number | null;
  revision: number;
};

const empty: Tabs = { paths: [], active: null, line: null, revision: 0 };

interface CodeWorkspace {
  returnTo: string | null;
  explorer: HTMLDivElement | null;
  tabs: Record<string, Tabs>;
}

export const useCodeWorkspace = create<CodeWorkspace>(() => ({
  returnTo: null,
  explorer: null,
  tabs: {},
}));

export function mountExplorer(explorer: HTMLDivElement | null) {
  useCodeWorkspace.setState({ explorer });
}

export function enterCode(href: string, thread: ScopedThreadRef | null, cwd?: string) {
  const panel = useRightPanelStore.getState();
  const state = selectThreadRightPanelState(panel.byThreadKey, thread);
  const surface = state.surfaces.find((item) => item.id === state.activeSurfaceId);
  if (thread && state.isOpen && (surface?.kind === "files" || surface?.kind === "file")) {
    if (cwd && surface.kind === "file" && !surface.attachment) {
      const key = JSON.stringify([thread.environmentId, cwd]);
      useCodeWorkspace.setState(({ tabs }) => {
        const current = tabs[key] ?? empty;
        const paths = new Set(current.paths);
        for (const item of state.surfaces) {
          if (item.kind === "file" && !item.attachment) paths.add(item.relativePath);
        }
        return {
          tabs: {
            ...tabs,
            [key]: {
              paths: [...paths],
              active: surface.relativePath,
              line: surface.revealLine ?? null,
              revision: current.revision + 1,
            },
          },
        };
      });
    }
    panel.close(thread);
  } else if (thread && state.maximized) {
    panel.setMaximized(thread, false);
  }
  useCodeWorkspace.setState({ returnTo: href });
}

export function useCodeTabs(environmentId: EnvironmentId, cwd: string) {
  const key = JSON.stringify([environmentId, cwd]);
  const tabs = useCodeWorkspace((state) => state.tabs[key] ?? empty);
  const update = (change: (current: Tabs) => Tabs) =>
    useCodeWorkspace.setState((state) => ({
      tabs: { ...state.tabs, [key]: change(state.tabs[key] ?? empty) },
    }));
  return {
    ...tabs,
    open(path: string, line: number | null = null) {
      update((current) => ({
        paths: current.paths.includes(path) ? current.paths : [...current.paths, path],
        active: path,
        line,
        revision: current.revision + 1,
      }));
    },
    close(path: string) {
      clearCodeEdit(editKey({ environmentId, cwd, relativePath: path }));
      update((current) => {
        const paths = current.paths.filter((item) => item !== path);
        if (current.active !== path) return { ...current, paths };
        const index = current.paths.indexOf(path);
        return {
          paths,
          active: paths[index] ?? paths.at(-1) ?? null,
          line: null,
          revision: current.revision + 1,
        };
      });
    },
  };
}
