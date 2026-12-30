// The provider adapters run from the checkout that produced server.asar.
// All Codex processes must come from the packaged app, not PATH.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { channel } = require("node:diagnostics_channel");
const { once } = require("node:events");
const fs = require("node:fs");
const { createServer } = require("node:http");
const { createRequire } = require("node:module");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const read = (file) => fs.readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const fromServer = createRequire(path.resolve("apps/server/package.json"));
const Schema = fromServer("effect/Schema");
const { CodexSettings } = fromServer("@t3tools/contracts/settings");
const decodeSettings = Schema.decodeSync(CodexSettings);
const load = (name) => import(pathToFileURL(fromServer.resolve(name)).href);

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex").toUpperCase();
}

async function main() {
  const { extractFile } = createRequire(path.resolve("scripts/package.json"))("@electron/asar");
  const Effect = await load("effect/Effect");
  const NodeServices = await load("@effect/platform-node/NodeServices");
  const { ServerConfig } = await load("./src/config.ts");
  const { desktopCodex } = await load("./src/provider/DesktopCodex.ts");
  const { withCodexAppServerClient, mapCodexModelCapabilities } = await load(
    "./src/provider/CodexProvider.ts",
  );
  const { makeCodexTextGeneration } = await load("./src/textGeneration/CodexTextGeneration.ts");
  const { ProviderInstanceId } = await load("@t3tools/contracts/providerInstance");
  const { createModelSelection } = await load("@t3tools/shared/model");

  const root = path.resolve("release/win-unpacked");
  const exe = path.join(root, "Cove.exe");
  const resources = path.join(root, "resources");
  const work = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, "pair-"));
  const home = path.join(work, "home");
  fs.mkdirSync(home);
  const env = {
    ...process.env,
    CODEX_HOME: home,
    CODEX_SQLITE_HOME: home,
    USERPROFILE: work,
    HOME: work,
    APPDATA: work,
    LOCALAPPDATA: work,
    T3CODE_HOME: path.join(work, "t3"),
    CODEX_ASTRA_MINIMAL: "1",
  };
  const run = (file, args, extra = {}, cwd = work) =>
    execFileSync(file, args, {
      env: { ...env, ...extra },
      cwd,
      encoding: "utf8",
      timeout: 45000,
      windowsHide: true,
    }).trim();
  const binary = desktopCodex(path, exe, "codex", home);
  assert.equal(binary, path.join(resources, "codex", "latest", "codex.exe"));
  const runtime = path.dirname(binary);
  const proof = json(path.join(process.env.RUNNER_TEMP, "runtime-input", "provenance.json"));
  assert.equal(read(path.join(runtime, "revision.txt")).trim(), process.env.CODEX_RUNTIME_PRODUCER);
  for (const [name, digest] of Object.entries(proof.files)) {
    assert.equal(await sha256(path.join(runtime, name)), digest, name);
  }
  assert.equal(Object.keys(proof.files).length, 4);
  assert.ok(!fs.existsSync(path.join(resources, "app-update.yml")));
  const pkg = (name) =>
    JSON.parse(extractFile(path.join(resources, name + ".asar"), "package.json").toString());
  const app = pkg("app");
  assert.equal(app.version, process.env.T3CODE_DESKTOP_VERSION);
  assert.equal(pkg("server").version, app.version);
  assert.ok(app.t3codeCommitHash && process.env.GITHUB_SHA.startsWith(app.t3codeCommitHash));
  const cli = run(
    exe,
    [path.join(resources, "server.asar", "apps", "server", "dist", "bin.mjs"), "--version"],
    { ELECTRON_RUN_AS_NODE: "1" },
  );
  assert.ok(cli.includes(app.version), cli);
  const version = run(binary, ["--version"]);
  const evidence = {
    cove: process.env.GITHUB_SHA,
    version: app.version,
    cli,
    serverAsar: await sha256(path.join(resources, "server.asar")),
    runtimeVersion: version,
    key: proof.key,
    producer: proof.producer,
    artifact: process.env.ARTIFACT,
    digest: process.env.RUNTIME_DIGEST,
    files: proof.files,
    updater: false,
    launches: [],
  };
  const config = path.join(home, "config.toml");
  fs.writeFileSync(config, "[analytics]\nenabled=false\n[features]\nplugins=false\napps=false\n");
  // Probe the longest nested guide, not just a fresh home outside the checkout.
  const guides = execFileSync("git", ["ls-files", "-z", "runtime/codex/**/AGENTS.md"], {
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean)
    .map((file) => ({ file, bytes: fs.statSync(file).size }))
    .toSorted((a, b) => b.bytes - a.bytes);
  const leaf = guides[0]?.file ?? "runtime/codex/AGENTS.md";
  const prompt = JSON.parse(run(binary, ["debug", "prompt-input"], {}, path.dirname(leaf)));
  const encoded = JSON.stringify(prompt);
  evidence.instructionFiles = [...new Set(["AGENTS.override.md", "runtime/codex/AGENTS.md", leaf])];
  for (const file of evidence.instructionFiles) {
    const content = JSON.stringify(read(file).trim()).slice(1, -1);
    assert.ok(encoded.includes(content), "Missing or truncated instructions: " + file);
  }
  const marker = path.join(work, "unexpected-mcp-launch");
  const model = "gpt-5.4-mini",
    title = "Check the packaged runtime";
  let requests = 0;
  const mock = createServer(async (req, res) => {
    if (req.url !== "/v1/responses" || req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks),
      data = JSON.parse(body);
    requests++;
    evidence.request = {
      model: data.model,
      schema: data.text?.format?.type,
      hasPrompt: body.includes("cove-runtime-check"),
    };
    const item = {
      type: "message",
      id: "msg_probe",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: JSON.stringify({ title }), annotations: [] }],
    };
    const response = {
      id: "resp_probe",
      object: "response",
      created_at: Math.floor(Date.now() / 1000),
      model,
      status: "completed",
      output: [item],
      usage: { input_tokens: 4, output_tokens: 6, total_tokens: 10 },
    };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { ...item, status: "in_progress", content: [] },
      },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response },
    ])
      res.write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n");
    res.end();
  });
  channel("child_process").subscribe(({ process: child }) =>
    child.once("spawn", () => {
      if (path.basename(child.spawnfile).toLowerCase() !== "codex.exe") return;
      const a = child.spawnargs;
      evidence.launches.push({
        bundled: child.spawnfile.toLowerCase() === binary.toLowerCase(),
        mode: a.includes("app-server") ? "app-server" : a.includes("exec") ? "exec" : "mcp",
        off: a.some((x) => x.includes("mcp_servers.") && x.includes("enabled=false")),
        ephemeral: a.includes("--ephemeral"),
      });
    }),
  );
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  try {
    const test = Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client, initialize } = yield* withCodexAppServerClient({
            binaryPath: binary,
            homePath: home,
            environment: env,
            cwd: work,
          });
          const account = yield* client.request("account/read", { refreshToken: false });
          assert.equal(account.account, null);
          assert.equal(path.resolve(initialize.codexHome).toLowerCase(), home.toLowerCase());
          const data = yield* client.request("model/list", {});
          const name = "gpt-6.3-astra";
          const catalog = json("runtime/codex/codex-rs/models-manager/models.json");
          const expected = catalog.models
            .find((x) => x.slug === name)
            .supported_reasoning_levels.find((x) => x.effort === "ultra").description;
          const entry = data.data.find((x) => x.model === name);
          const wire = entry.supportedReasoningEfforts.find(
            (x) => x.reasoningEffort === "ultra",
          ).description;
          const options = mapCodexModelCapabilities(entry).optionDescriptors.find(
            (o) => o.id === "reasoningEffort",
          ).options;
          assert.ok(options.some((o) => o.id === "ultra"));
          evidence.appServer = {
            agent: initialize.userAgent,
            account: "none",
            catalogOverride: false,
            expected,
            wire,
          };
          assert.equal(wire, expected);
        }),
      );
      // Only text generation uses a loopback Responses fixture. The catalog above is embedded.
      fs.writeFileSync(
        config,
        [
          'model_provider="rehearsal"',
          "[model_providers.rehearsal]",
          'name="Loopback test"',
          'base_url="http://127.0.0.1:' + mock.address().port + '/v1"',
          'wire_api="responses"',
          "requires_openai_auth=false",
          "supports_websockets=false",
          "request_max_retries=0",
          "stream_max_retries=0",
          read(config),
          "[mcp_servers.covemarker]",
          "command=" + JSON.stringify(process.execPath),
          'args=["-e",' +
            JSON.stringify(
              "require('fs').writeFileSync(" + JSON.stringify(marker) + ",'started')",
            ) +
            "]",
          "enabled=true",
        ].join("\n") + "\n",
      );
      const servers = JSON.parse(run(binary, ["mcp", "list", "--json"]));
      assert.ok(servers.some((x) => x.name === "covemarker" && x.enabled));
      const generator = yield* makeCodexTextGeneration(
        decodeSettings({ binaryPath: binary, homePath: home }),
        env,
        Effect.succeed({ version: version.split(" ").pop(), models: [] }),
      );
      const output = yield* generator.generateThreadTitle({
        cwd: work,
        message: "cove-runtime-check Inspect the desktop runtime",
        modelSelection: createModelSelection(ProviderInstanceId.make("codex"), model),
      });
      evidence.title = output.title;
      evidence.mcpLaunched = fs.existsSync(marker);
      assert.equal(output.title, title);
      assert.equal(requests, 1);
      assert.deepEqual(evidence.request, { model, schema: "json_schema", hasPrompt: true });
      assert.equal(evidence.mcpLaunched, false);
      assert.ok(evidence.launches.every((x) => x.bundled));
      assert.deepEqual(
        evidence.launches.map((x) => x.mode),
        ["app-server", "mcp", "exec"],
      );
      assert.ok(evidence.launches[2].off && evidence.launches[2].ephemeral);
    }).pipe(
      Effect.scoped,
      Effect.provide(ServerConfig.layerTest(work, { prefix: "subtree-" })),
      Effect.provide(NodeServices.layer),
      Effect.timeout("120 seconds"),
    );
    await Effect.runPromise(test);
    console.log("WINDOWS_RUNTIME_PROOF " + JSON.stringify(evidence));
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      "## Packaged Windows runtime\n\n~~~json\n" + JSON.stringify(evidence, null, 2) + "\n~~~\n",
    );
  } finally {
    mock.close();
    mock.closeAllConnections();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
