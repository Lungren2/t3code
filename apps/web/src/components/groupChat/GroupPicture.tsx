import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ImagePlusIcon, RotateCcwIcon } from "lucide-react";
import { useRef } from "react";
import { projectMonogram } from "@t3tools/shared/projectMonogram";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { MenuItem } from "../ui/menu";
import { toastManager } from "../ui/toast";

// Only a small square thumbnail is stored. Never send the original file to the group.
async function thumbnail(file: File) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw new Error();
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const size = Math.min(image.width, image.height);
    canvas
      .getContext("2d")!
      .drawImage(
        image,
        (image.width - size) / 2,
        (image.height - size) / 2,
        size,
        size,
        0,
        0,
        128,
        128,
      );
    return canvas.toDataURL("image/webp", 0.88);
  } finally {
    image.close();
  }
}

function usePicture(id: string) {
  return useLocalStorage("t3:group-picture:" + id, "", Schema.String);
}

export function GroupPicture({
  id,
  name,
  fill = false,
}: {
  id: string;
  name: string;
  fill?: boolean;
}) {
  const [src] = usePicture(id);
  // Seed by group, not title, so renaming a room doesn't change its colour.
  let hue = 0;
  for (const c of id) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return (
    <span
      aria-hidden="true"
      className={`inline-flex ${fill ? "size-full" : "size-8"} shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-semibold text-white ring-1 ring-inset ring-white/15`}
      style={{ backgroundColor: `hsl(${hue} 53% 34%)` }}
    >
      {src.startsWith("data:image/") ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        projectMonogram(name)
      )}
    </span>
  );
}

export function useGroupPictureMenu(id: string) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [src, setSrc] = usePicture(id);
  return {
    picker: (
      <input
        type="file"
        hidden
        ref={input}
        accept="image/jpeg,image/png,image/webp"
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!file) return;
          try {
            setSrc(await thumbnail(file));
          } catch {
            toastManager.add({
              type: "error",
              title: gt`Choose a PNG, JPEG or WebP image up to 10 MB.`,
            });
          }
        }}
      />
    ),
    items: (
      <>
        <MenuItem onClick={() => input.current?.click()}>
          <ImagePlusIcon />
          <T>Change group picture</T>
        </MenuItem>
        {src && (
          <MenuItem onClick={() => setSrc("")}>
            <RotateCcwIcon />
            <T>Remove group picture</T>
          </MenuItem>
        )}
      </>
    ),
  };
}
