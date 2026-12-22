// oxlint-disable effecttsgo/node-builtin-import -- Standalone Cove runs directly on Node without the T3 Effect runtime.
import * as NodeHttp from "node:http";
import { Refusal, type openCove } from "./service.ts";

export function coveServer(cove: ReturnType<typeof openCove>) {
  return NodeHttp.createServer(
    { requestTimeout: 15_000, headersTimeout: 10_000 },
    async (req, res) => {
      // No cookies or ambient authorization. Mutations need a single-use code or a signed request.
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,X-Cove-Proof");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", "application/json");
      try {
        if (req.method === "OPTIONS") {
          res.writeHead(204).end();
          return;
        }
        if (req.method === "GET" && req.url === "/v1/health") {
          res.end(JSON.stringify({ service: "cove-remote", version: 2 }));
          return;
        }
        if (req.method !== "POST" || !["/v1/pair", "/v1/action"].includes(req.url ?? ""))
          throw new Refusal(404, "missing");
        if (req.headers["content-type"] !== "application/json") throw new Refusal(415, "invalid");
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 768 * 1024) throw new Refusal(413, "size");
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks).toString("utf8");
        if (req.url === "/v1/pair") {
          const pair = JSON.parse(body);
          res.end(JSON.stringify(cove.pair(pair?.code, pair?.key)));
        } else {
          const proof = req.headers["x-cove-proof"];
          if (typeof proof !== "string") throw new Refusal(401, "device");
          res.end(JSON.stringify(await cove.execute(body, proof)));
        }
      } catch (error) {
        const failure =
          error instanceof Refusal
            ? error
            : error instanceof SyntaxError
              ? new Refusal(400, "invalid")
              : new Refusal(503, "unavailable");
        res.writeHead(failure.status).end(JSON.stringify({ error: failure.message }));
      }
    },
  );
}
