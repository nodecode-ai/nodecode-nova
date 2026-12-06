# Nodecode for Nova

Official MIT-licensed Panic Nova extension for [Nodecode CLI](https://nodecode.ai/docs/install) and [Cyber v1](https://nodecode.ai/cyber).

## What it does

- Runs `nodecode` and `nodecode --continue` as native Nova Tasks.
- Invokes `nodecode` on the active file or selection from the Editor menu.
- Queries `https://api.nodecode.ai/v1` (`nodecode-cyber-v1`) for Q&A, security review, and fix suggestions, opening answers in a new Markdown tab.
- Stores API keys in macOS Keychain via `nova.credentials` (with `NODECODE_API_KEY` fallback), enforces HTTPS for remote endpoints, and redacts credentials from errors.

## Install

- Install from the Panic Nova Extension Library, or double-click `Nodecode.novaextension` on macOS.
- Install the CLI via the [Nodecode CLI installation guide](https://nodecode.ai/docs/install) and review the [Cyber v1 API docs](https://nodecode.ai/docs/cyber) and [Zero Data Retention architecture](https://nodecode.ai/zero-data-retention).

## Development & Tests

Zero runtime dependencies. Requires Node.js 20+ for the test suite:

```sh
node --test tests/test_extension.cjs
node scripts/live_smoke.cjs
```

On macOS with Panic Nova installed:

```sh
nova extension validate Nodecode.novaextension
```

## License

MIT (Foresight Labs).
