"use strict";

const client = require("./client.js");

const EXT_ID = "ai.nodecode.nodecode";
const KEYCHAIN_SERVICE = "ai.nodecode.nodecode";
const KEYCHAIN_USER = "api_key";

let disposables = null;

function getSetting(key, fallback) {
  const fullKey = EXT_ID + "." + key;
  const wsVal = nova.workspace && nova.workspace.config ? nova.workspace.config.get(fullKey) : null;
  if (wsVal !== null && wsVal !== undefined && wsVal !== "") {
    return wsVal;
  }
  const globalVal = nova.config ? nova.config.get(fullKey) : null;
  if (globalVal !== null && globalVal !== undefined && globalVal !== "") {
    return globalVal;
  }
  return fallback;
}

function getApiKey() {
  try {
    if (nova.credentials && typeof nova.credentials.getPassword === "function") {
      const stored = nova.credentials.getPassword(KEYCHAIN_SERVICE, KEYCHAIN_USER);
      if (stored && String(stored).trim()) {
        return String(stored).trim();
      }
    }
  } catch (err) {
    console.error("Failed reading Keychain credential:", client.redactSecrets(err && err.message ? err.message : err));
  }
  const envKey = nova.environment && nova.environment.NODECODE_API_KEY ? String(nova.environment.NODECODE_API_KEY).trim() : "";
  return envKey;
}

function notify(id, title, body) {
  const req = new NotificationRequest(id);
  req.title = title;
  req.body = client.redactSecrets(body);
  nova.notifications.add(req);
}

function getActiveCodeContext(editor) {
  const active = editor || (nova.workspace ? nova.workspace.activeTextEditor : null);
  if (!active || !active.document) {
    return null;
  }
  const selectedRange = active.selectedRange;
  let isSelection = false;
  let code = "";
  if (selectedRange && !selectedRange.empty && typeof active.getTextInRange === "function") {
    code = active.getTextInRange(selectedRange) || "";
    isSelection = code.trim().length > 0;
  }
  if (!isSelection) {
    const fullRange = new Range(0, active.document.length);
    code = active.document.getTextInRange(fullRange) || "";
  }
  return {
    code: code,
    isSelection: isSelection,
    filePath: active.document.path || "untitled",
    syntax: active.document.syntax || ""
  };
}

function formatMarkdownReport(heading, model, filePath, isSelection, bodyText, usage) {
  const lines = [
    "# " + heading,
    "",
    "- **Model:** `" + model + "`",
    "- **Scope:** " + (isSelection ? "Selection" : "Active file") + " (`" + filePath + "`)"
  ];
  if (usage && (usage.prompt_tokens || usage.completion_tokens)) {
    lines.push("- **Tokens:** prompt " + (usage.prompt_tokens || 0) + ", completion " + (usage.completion_tokens || 0));
  }
  lines.push("", bodyText, "");
  return lines.join("\n");
}

async function runCyberAction(editor, mode, heading, instruction) {
  const ctx = getActiveCodeContext(editor);
  if (!ctx || !ctx.code.trim()) {
    notify("nodecode-empty", "Nodecode", "Open a file or select code before running this command.");
    return;
  }

  const apiKey = getApiKey();
  const apiBaseUrl = getSetting("apiBaseUrl", client.DEFAULT_API_BASE);
  const model = getSetting("model", client.DEFAULT_MODEL);
  const temperature = getSetting("temperature", client.DEFAULT_TEMPERATURE);
  const maxTokens = getSetting("maxTokens", client.DEFAULT_MAX_TOKENS);

  notify("nodecode-status", "Nodecode", "Querying " + model + "...");

  try {
    const messages = client.buildChatMessages({
      mode: mode,
      instruction: instruction,
      code: ctx.code,
      isSelection: ctx.isSelection,
      filePath: ctx.filePath,
      syntax: ctx.syntax
    });
    const result = await client.requestChatCompletion({
      apiBaseUrl: apiBaseUrl,
      apiKey: apiKey,
      model: model,
      temperature: temperature,
      maxTokens: maxTokens,
      messages: messages
    });
    const doc = formatMarkdownReport(heading, result.model, ctx.filePath, ctx.isSelection, result.text, result.usage);
    await nova.workspace.openNewTextDocument({ content: doc, syntax: "markdown" });
    nova.notifications.cancel("nodecode-status");
  } catch (err) {
    nova.notifications.cancel("nodecode-status");
    notify("nodecode-error", "Nodecode Error", err && err.message ? err.message : String(err));
  }
}

function runProcess(command, args, cwd) {
  return new Promise(function (resolve, reject) {
    let stdout = "";
    let stderr = "";
    const options = { args: args };
    if (cwd) {
      options.cwd = cwd;
    }
    try {
      const proc = new Process(command, options);
      proc.onStdout(function (line) { stdout += line; });
      proc.onStderr(function (line) { stderr += line; });
      proc.onDidExit(function (status) {
        resolve({ status: status, stdout: stdout.trim(), stderr: stderr.trim() });
      });
      proc.start();
    } catch (err) {
      reject(err);
    }
  });
}

function resolveCliInvocation(cliArgs) {
  const cliPath = String(getSetting("cliPath", client.DEFAULT_CLI_PATH)).trim() || client.DEFAULT_CLI_PATH;
  if (cliPath.indexOf("/") === 0) {
    return { command: cliPath, args: cliArgs };
  }
  return { command: "/usr/bin/env", args: [cliPath].concat(cliArgs) };
}

async function handleCheckCli() {
  const inv = resolveCliInvocation(client.buildCliArgs({ versionOnly: true }));
  try {
    const res = await runProcess(inv.command, inv.args, nova.workspace ? nova.workspace.path : null);
    if (res.status === 0) {
      notify("nodecode-cli-ok", "Nodecode CLI Ready", res.stdout || "nodecode is installed.");
    } else {
      notify("nodecode-cli-err", "Nodecode CLI Not Found", (res.stderr || "Exit code " + res.status) + "\nInstall guide: https://nodecode.ai/docs/install");
    }
  } catch (err) {
    notify("nodecode-cli-err", "Nodecode CLI Error", (err && err.message ? err.message : String(err)) + "\nInstall guide: https://nodecode.ai/docs/install");
  }
}

function handleRunCliOnSelection(editor) {
  const ctx = getActiveCodeContext(editor);
  if (!ctx) {
    notify("nodecode-cli-empty", "Nodecode CLI", "Open a file before running Nodecode CLI on it.");
    return;
  }
  nova.workspace.showInputPanel(
    "Enter a prompt for Nodecode CLI" + (ctx.filePath !== "untitled" ? " (" + ctx.filePath + ")" : "") + ":",
    { label: "Prompt", placeholder: "Explain or fix this code", prompt: "Run" },
    async function (prompt) {
      if (!prompt || !String(prompt).trim()) {
        return;
      }
      const profile = getSetting("profile", "");
      const model = getSetting("model", "");
      const fileArg = ctx.filePath && ctx.filePath !== "untitled" ? ctx.filePath : "";
      const fullPrompt = ctx.isSelection
        ? String(prompt).trim() + "\n\nSelected snippet:\n```" + ctx.syntax + "\n" + ctx.code + "\n```"
        : String(prompt).trim();
      const cliArgs = client.buildCliArgs({
        profile: profile,
        model: model,
        filePath: fileArg,
        prompt: fullPrompt
      });
      const inv = resolveCliInvocation(cliArgs);
      notify("nodecode-cli-run", "Nodecode CLI", "Running nodecode...");
      try {
        const res = await runProcess(inv.command, inv.args, nova.workspace ? nova.workspace.path : null);
        nova.notifications.cancel("nodecode-cli-run");
        if (res.status !== 0 && !res.stdout) {
          notify("nodecode-cli-err", "Nodecode CLI Error", res.stderr || "Exited with status " + res.status);
          return;
        }
        const out = [
          "# Nodecode CLI Output",
          "",
          res.stdout || "(no stdout)",
          res.stderr ? "\n## stderr\n\n```\n" + res.stderr + "\n```" : ""
        ].join("\n");
        await nova.workspace.openNewTextDocument({ content: out, syntax: "markdown" });
      } catch (err) {
        nova.notifications.cancel("nodecode-cli-run");
        notify("nodecode-cli-err", "Nodecode CLI Error", err && err.message ? err.message : String(err));
      }
    }
  );
}

function handleSetApiKey() {
  nova.workspace.showInputPanel(
    "Enter your Nodecode Cyber v1 API key (stored in macOS Keychain):",
    { label: "API Key", placeholder: "nc_...", prompt: "Save", secure: true },
    function (value) {
      if (value === null || value === undefined) {
        return;
      }
      const trimmed = String(value).trim();
      if (!trimmed) {
        notify("nodecode-key", "Nodecode", "API key was empty; existing key left unchanged.");
        return;
      }
      try {
        nova.credentials.setPassword(KEYCHAIN_SERVICE, KEYCHAIN_USER, trimmed);
        notify("nodecode-key", "Nodecode", "Cyber v1 API key saved in macOS Keychain.");
      } catch (err) {
        notify("nodecode-key-err", "Keychain Error", err && err.message ? err.message : String(err));
      }
    }
  );
}

function handleRemoveApiKey() {
  try {
    nova.credentials.removePassword(KEYCHAIN_SERVICE, KEYCHAIN_USER);
    notify("nodecode-key", "Nodecode", "Cyber v1 API key removed from macOS Keychain.");
  } catch (err) {
    notify("nodecode-key-err", "Keychain Error", err && err.message ? err.message : String(err));
  }
}

async function handleTestConnection() {
  const apiBaseUrl = getSetting("apiBaseUrl", client.DEFAULT_API_BASE);
  const apiKey = getApiKey();
  try {
    const res = await client.requestModels({ apiBaseUrl: apiBaseUrl, apiKey: apiKey });
    const list = res.models.length > 0 ? res.models.join(", ") : "endpoint reachable";
    notify("nodecode-conn-ok", "Cyber v1 Connected", "HTTP " + res.status + " (" + res.elapsedMs + " ms): " + list);
  } catch (err) {
    notify("nodecode-conn-err", "Cyber v1 Connection Failed", err && err.message ? err.message : String(err));
  }
}

class NodecodeTaskAssistant {
  provideTasks() {
    const profile = getSetting("profile", "");
    const cwd = nova.workspace ? nova.workspace.path : null;

    const startInv = resolveCliInvocation(client.buildCliArgs({ profile: profile }));
    const startTask = new Task("Nodecode: Interactive Shell");
    startTask.setAction(Task.Run, new TaskProcessAction(startInv.command, {
      args: startInv.args,
      cwd: cwd || undefined
    }));

    const contInv = resolveCliInvocation(client.buildCliArgs({ profile: profile, continueSession: true }));
    const contTask = new Task("Nodecode: Continue Session");
    contTask.setAction(Task.Run, new TaskProcessAction(contInv.command, {
      args: contInv.args,
      cwd: cwd || undefined
    }));

    return [startTask, contTask];
  }
}

exports.activate = function activate() {
  disposables = new CompositeDisposable();

  disposables.add(nova.commands.register(EXT_ID + ".askSelection", function (editor) {
    nova.workspace.showInputPanel(
      "Ask Cyber v1 about the selected code or active file:",
      { label: "Question", placeholder: "What does this function do?", prompt: "Ask" },
      function (question) {
        if (question && String(question).trim()) {
          runCyberAction(editor, "ask", "Cyber v1 Answer", question);
        }
      }
    );
  }));

  disposables.add(nova.commands.register(EXT_ID + ".securityReview", function (editor) {
    runCyberAction(editor, "security", "Cyber v1 Security Review", "");
  }));

  disposables.add(nova.commands.register(EXT_ID + ".suggestFix", function (editor) {
    runCyberAction(editor, "fix", "Cyber v1 Fix Suggestion", "");
  }));

  disposables.add(nova.commands.register(EXT_ID + ".runCliOnSelection", handleRunCliOnSelection));
  disposables.add(nova.commands.register(EXT_ID + ".setApiKey", handleSetApiKey));
  disposables.add(nova.commands.register(EXT_ID + ".removeApiKey", handleRemoveApiKey));
  disposables.add(nova.commands.register(EXT_ID + ".testConnection", handleTestConnection));
  disposables.add(nova.commands.register(EXT_ID + ".checkCli", handleCheckCli));

  disposables.add(nova.assistants.registerTaskAssistant(new NodecodeTaskAssistant(), {
    identifier: EXT_ID + ".tasks",
    name: "Nodecode"
  }));
};

exports.deactivate = function deactivate() {
  if (disposables) {
    disposables.dispose();
    disposables = null;
  }
};

exports._internal = {
  getSetting: getSetting,
  getApiKey: getApiKey,
  getActiveCodeContext: getActiveCodeContext,
  resolveCliInvocation: resolveCliInvocation,
  NodecodeTaskAssistant: NodecodeTaskAssistant
};
