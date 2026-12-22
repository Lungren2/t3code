import { materialFileUrl } from "./materialIcons";
export default function CodeTabIcon({ path }: { path: string }) {
  return <img alt="" src={materialFileUrl(path)} className="size-4 shrink-0" />;
}
