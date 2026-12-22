// oxlint-disable effecttsgo/global-console -- Standalone Cove runs directly on Node without the T3 Effect runtime.
import { github, openCove } from "./service.ts";
import { coveServer } from "./http.ts";

const [action = "", arg = ""] = process.argv.slice(2);
if (
  !["serve", "invite", "devices", "revoke"].includes(action) ||
  (["invite", "revoke"].includes(action) && !arg)
) {
  console.error("Usage: node cli.ts serve | invite GITHUB_LOGIN | devices | revoke DEVICE_ID");
  process.exit(1);
}
const service = openCove(
  process.env.COVE_DB ?? import.meta.dirname + "/cove.sqlite",
  github(process.env.COVE_GITHUB_TOKEN ?? ""),
);
if (action === "serve") {
  const server = coveServer(service);
  const host = process.env.COVE_HOST ?? "127.0.0.1";
  const port = Number(process.env.COVE_PORT ?? 8787);
  server.listen(port, host, () => console.log("Cove Remote listening on", host, port));
  server.on("close", () => service.close());
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
} else {
  try {
    if (action === "invite") {
      console.log("Deliver privately to the verified GitHub user. One use, valid for 10 minutes.");
      console.log(await service.invite(arg));
    } else if (action === "devices") console.table(service.devices());
    else console.log(service.revoke(arg) ? "Device revoked" : "Unknown device");
  } finally {
    service.close();
  }
}
