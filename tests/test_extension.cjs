"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const EXT_DIR = path.resolve(__dirname, "..", "Nodecode.novaextension");
const client = require(path.join(EXT_DIR, "Scripts", "client.js"));

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "valid PNG header");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test("extension.json is strict valid JSON with all required Panic Nova fields and icons", () => {
  const raw = fs.readFileSync(path.join(EXT_DIR, "extension.json"), "utf8");
  const m = JSON.parse(raw);
  assert.equal(m.identifier, "ai.nodecode.nodecode");
  assert.equal(m.organization, "Foresight Labs");
  assert.equal(m.name, "Nodecode");
  assert.equal(m.license, "MIT");
  assert.equal(m.main, "main.js");
  assert.ok(Array.isArray(m.categories) && m.categories.includes("commands") && m.categories.includes("tasks"));
  assert.equal(m.homepage, "https://nodecode.ai/docs/install");
  assert.equal(m.repository, "https://github.com/nodecode-ai/nodecode-nova");
  assert.equal(m.bugs, "https://github.com/nodecode-ai/nodecode-nova/issues");
  assert.equal(m.entitlements.process, true);
  assert.equal(m.entitlements.requests, true);

  // Verify icons and required bundle docs exist with zero symlinks
  for (const rel of ["extension.png", "extension@2x.png", "README.md", "CHANGELOG.md", "LICENSE", "Scripts/main.js", "Scripts/client.js"]) {
    const fp = path.join(EXT_DIR, rel);
    const st = fs.lstatSync(fp);
    assert.ok(st.isFile() && !st.isSymbolicLink(), rel + " must be a regular file");
  }
  const s1 = readPngSize(path.join(EXT_DIR, "extension.png"));
  const s2 = readPngSize(path.join(EXT_DIR, "extension@2x.png"));
  assert.ok(s1.width >= 32 && s1.width === s1.height);
  assert.equal(s2.width, s1.width * 2);
  assert.equal(s2.height, s1.height * 2);

  // Ensure zero em dashes in user-facing copy
  for (const rel of ["README.md", "CHANGELOG.md", "extension.json"]) {
    const txt = fs.readFileSync(path.join(EXT_DIR, rel), "utf8");
    assert.equal(txt.includes("\u2014"), false, rel + " must not contain em dashes");
  }
});

test("normalizeApiBaseUrl enforces HTTPS on remote hosts and allows localhost loopback", () => {
  assert.equal(client.normalizeApiBaseUrl("https://api.nodecode.ai/v1/"), "https://api.nodecode.ai/v1");
  assert.equal(client.normalizeApiBaseUrl("http://127.0.0.1:8080/v1"), "http://127.0.0.1:8080/v1");
  assert.equal(client.normalizeApiBaseUrl("http://localhost:8000/v1"), "http://localhost:8000/v1");
  assert.throws(() => client.normalizeApiBaseUrl("http://api.nodecode.ai/v1"), /must use https/);
  assert.throws(() => client.normalizeApiBaseUrl("ftp://api.nodecode.ai/v1"), /Invalid API base URL/);
});

test("redactSecrets strips Bearer tokens, nc_ keys, sk- keys, and explicit secrets", () => {
  const s = client.redactSecrets("Auth failed: Bearer supersecrettoken123 nc_live_abc123456 sk-proj-999999999999", "my-custom-key-42");
  assert.equal(s.includes("supersecrettoken123"), false);
  assert.equal(s.includes("nc_live_abc123456"), false);
  assert.equal(s.includes("sk-proj-999999999999"), false);
  assert.equal(client.redactSecrets("leak my-custom-key-42 here", "my-custom-key-42"), "leak [REDACTED] here");
});

test("buildCliArgs constructs exact Nodecode CLI flag sequences", () => {
  assert.deepEqual(client.buildCliArgs({ versionOnly: true }), ["--version"]);
  assert.deepEqual(client.buildCliArgs({ profile: "sec", continueSession: true }), ["-p", "sec", "--continue"]);
  assert.deepEqual(
    client.buildCliArgs({ profile: "dev", model: "nodecode-cyber-v1", filePath: "/tmp/app.js", prompt: "audit this" }),
    ["-p", "dev", "--model", "nodecode-cyber-v1", "@/tmp/app.js", "--", "audit this"]
  );
});

test("buildChatMessages handles selection, active file, and long truncation", () => {
  const msgs = client.buildChatMessages({
    mode: "security",
    code: "const q = `SELECT * FROM u WHERE id=${req.id}`;",
    isSelection: true,
    filePath: "/repo/db.js",
    syntax: "javascript"
  });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, "system");
  assert.match(msgs[1].content, /Selected code \(`\/repo\/db\.js`\)/);
  assert.match(msgs[1].content, /```javascript/);

  const longRes = client.truncateContext("a".repeat(200), 50);
  assert.equal(longRes.truncated, true);
  assert.match(longRes.text, /truncated to 50/);
});

test("requestModels and requestChatCompletion E2E against real loopback HTTP server", async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body });
      if (req.url === "/v1/models" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "nodecode-cyber-v1" }, { id: "nodecode-decide-v1" }] }));
        return;
      }
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        if (req.headers.authorization !== "Bearer nc_test_valid_token_999") {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Invalid Bearer nc_bad_token_123456" } }));
          return;
        }
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          model: parsed.model,
          choices: [{ message: { role: "assistant", content: "Use parameterized queries to prevent SQL injection." } }],
          usage: { prompt_tokens: 42, completion_tokens: 12 }
        }));
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";

  try {
    const modelsRes = await client.requestModels({ apiBaseUrl: baseUrl });
    assert.equal(modelsRes.status, 200);
    assert.deepEqual(modelsRes.models, ["nodecode-cyber-v1", "nodecode-decide-v1"]);

    const chatRes = await client.requestChatCompletion({
      apiBaseUrl: baseUrl,
      apiKey: "nc_test_valid_token_999",
      model: "nodecode-cyber-v1",
      messages: [{ role: "user", content: "audit" }]
    });
    assert.equal(chatRes.model, "nodecode-cyber-v1");
    assert.match(chatRes.text, /parameterized queries/);
    assert.equal(chatRes.usage.prompt_tokens, 42);

    await assert.rejects(
      () => client.requestChatCompletion({
        apiBaseUrl: baseUrl,
        apiKey: "nc_bad_token_123456",
        messages: [{ role: "user", content: "audit" }]
      }),
      (err) => err.message.includes("HTTP 401") && !err.message.includes("nc_bad_token_123456")
    );

    await assert.rejects(
      () => client.requestChatCompletion({
        apiBaseUrl: baseUrl,
        apiKey: "",
        messages: [{ role: "user", content: "audit" }]
      }),
      /No Cyber v1 API key configured/
    );
  } finally {
    server.close();
  }
  assert.equal(seen.length, 3);
});

test("Nova runtime activate(), commands, Keychain credentials, Process CLI check, and TaskAssistant", async () => {
  const registeredCommands = {};
  const notifications = [];
  const openedDocs = [];
  const keychain = {};
  let taskAssistant = null;

  global.CompositeDisposable = class {
    constructor() { this.items = []; }
    add(d) { this.items.push(d); }
    dispose() { this.disposed = true; }
  };
  global.NotificationRequest = class {
    constructor(id) { this.id = id; }
  };
  global.Range = class {
    constructor(start, end) { this.start = start; this.end = end; this.empty = start === end; }
  };
  global.Task = class {
    constructor(name) { this.name = name; this.actions = {}; }
    setAction(kind, action) { this.actions[kind] = action; }
  };
  global.Task.Run = "run";
  global.TaskProcessAction = class {
    constructor(command, options) { this.command = command; this.options = options; }
  };
  global.Process = class {
    constructor(command, options) { this.command = command; this.options = options; }
    onStdout(fn) { this._out = fn; }
    onStderr(fn) { this._err = fn; }
    onDidExit(fn) { this._exit = fn; }
    start() {
      if (this._out) this._out("nodecode 0.1.22\n");
      if (this._exit) this._exit(0);
    }
  };
  global.nova = {
    config: {
      values: { "ai.nodecode.nodecode.cliPath": "nodecode", "ai.nodecode.nodecode.model": "nodecode-cyber-v1" },
      get(k) { return this.values[k]; }
    },
    workspace: {
      path: "/Users/dev/project",
      config: { get() { return null; } },
      activeTextEditor: {
        selectedRange: new global.Range(0, 12),
        getTextInRange() { return "const x = 1;"; },
        document: { path: "/Users/dev/project/index.js", syntax: "javascript", length: 12, getTextInRange() { return "const x = 1;"; } }
      },
      async openNewTextDocument(opts) { openedDocs.push(opts); },
      showInputPanel(_msg, _opts, cb) { cb("nc_keychain_secret_888"); }
    },
    credentials: {
      getPassword(s, u) { return keychain[s + ":" + u] || null; },
      setPassword(s, u, v) { keychain[s + ":" + u] = v; },
      removePassword(s, u) { delete keychain[s + ":" + u]; }
    },
    environment: { NODECODE_API_KEY: "nc_env_fallback_777" },
    notifications: {
      add(req) { notifications.push(req); },
      cancel() {}
    },
    commands: {
      register(name, fn) { registeredCommands[name] = fn; return { dispose() {} }; }
    },
    assistants: {
      registerTaskAssistant(assistant, opts) { taskAssistant = { assistant, opts }; return { dispose() {} }; }
    }
  };

  delete require.cache[require.resolve(path.join(EXT_DIR, "Scripts", "main.js"))];
  const ext = require(path.join(EXT_DIR, "Scripts", "main.js"));
  ext.activate();

  assert.equal(Object.keys(registeredCommands).length, 8);
  assert.ok(taskAssistant && taskAssistant.opts.name === "Nodecode");

  const tasks = taskAssistant.assistant.provideTasks();
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].name, "Nodecode: Interactive Shell");
  assert.equal(tasks[1].name, "Nodecode: Continue Session");
  assert.deepEqual(tasks[1].actions.run.options.args, ["nodecode", "--continue"]);

  // Env fallback before Keychain key is stored
  assert.equal(ext._internal.getApiKey(), "nc_env_fallback_777");

  // Save key to Keychain via command
  registeredCommands["ai.nodecode.nodecode.setApiKey"]();
  assert.equal(ext._internal.getApiKey(), "nc_keychain_secret_888");

  // Remove key from Keychain
  registeredCommands["ai.nodecode.nodecode.removeApiKey"]();
  assert.equal(ext._internal.getApiKey(), "nc_env_fallback_777");

  // Check CLI installation command via Process
  await registeredCommands["ai.nodecode.nodecode.checkCli"]();
  const cliNotif = notifications.find((n) => n.id === "nodecode-cli-ok");
  assert.ok(cliNotif && cliNotif.body.includes("nodecode 0.1.22"));

  ext.deactivate();
});
