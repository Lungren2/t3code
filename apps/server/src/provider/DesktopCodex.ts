import type { ModelSelection, SelectProviderOptionDescriptor } from "@t3tools/contracts";
import type {
  ProviderSelectionTransitionInput,
  ProviderSelectionTransitionPlan,
} from "@t3tools/provider-core/server/selectionTransition";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import type * as Path from "effect/Path";

const optionId = "codexDevRuntime";
type Channel = "latest" | "baseline";

export interface DesktopCodex {
  readonly latest: string;
  readonly baseline: string;
  readonly preferred: Channel;
}

// Only the Windows fork's local backend owns these paths. No renderer input,
// project setting or model option can specify an executable inside the bundle.
export function desktopCodex(
  path: Pick<Path.Path, "basename" | "dirname" | "join">,
  executable: string,
  binary: string,
  home: string,
  instance: string,
): DesktopCodex | undefined {
  if (path.basename(executable) !== "Codex Dev Desktop.exe") return;
  const root = path.join(path.dirname(executable), "resources", "codex");
  const standard = !binary.trim() || binary.trim() === "codex";
  const dev = /[\\/]\.codex-dev[\\/]?$/iu.test(home);
  const enterprise =
    instance === "codex-enterprise" && /[\\/]\.codex-cpa-enterprise[\\/]?$/iu.test(home);
  if (!(dev || enterprise)) return;
  if (
    !standard &&
    !/[\\/](?:\.codex-dev|codex-dev[\\/]upgrade)[\\/]releases[\\/][a-f0-9]{40}[\\/]runtime[\\/]codex\.exe$/iu.test(
      binary,
    )
  )
    return;
  return {
    latest: path.join(root, "latest", "codex.exe"),
    baseline: path.join(root, "baseline", "codex.exe"),
    // Retain the comparison population. The Dev profile's existing default is the experimental pick.
    preferred: standard || instance === "codex-astra-minimal" ? "latest" : "baseline",
  };
}

export function runtimeControl(bundle: DesktopCodex): SelectProviderOptionDescriptor {
  return {
    id: optionId,
    type: "select",
    label: "Codex runtime",
    description:
      "Applies to this conversation. Start a new thread for a clean instruction comparison.",
    currentValue: bundle.preferred,
    options: [
      {
        id: "latest",
        label: "Latest",
        description: "Follow the runtime shipped with Desktop.",
        isDefault: bundle.preferred === "latest",
      },
      {
        id: "baseline",
        label: "Baseline",
        description: "Use the original Astra harness.",
        isDefault: bundle.preferred === "baseline",
      },
    ],
  };
}

export function threadRuntime(bundle: DesktopCodex, selection: ModelSelection) {
  const pick = getModelSelectionStringOptionValue(selection, optionId);
  const channel = pick === "latest" || pick === "baseline" ? pick : bundle.preferred;
  return { binaryPath: bundle[channel], minimal: channel === "latest" ? "1" : "0" };
}

export function runtimeTransition(
  bundle: DesktopCodex | undefined,
  { current, target }: Pick<ProviderSelectionTransitionInput, "current" | "target">,
): ProviderSelectionTransitionPlan {
  return bundle &&
    threadRuntime(bundle, current).binaryPath !== threadRuntime(bundle, target).binaryPath
    ? { type: "restart_session" }
    : { type: "apply_on_next_turn" };
}
