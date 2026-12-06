**Nodecode** connects Panic Nova to the [Nodecode CLI](https://nodecode.ai/docs/install) and [Cyber v1](https://nodecode.ai/cyber) for private coding and security analysis.

## Features

- **Cyber v1 editor actions**: Ask questions, run a security review, or request a fix for the selected code (or active file). Output opens in a new Markdown tab without modifying your buffer.
- **Nodecode CLI tasks**: Launch `nodecode` or resume the latest workspace session (`nodecode --continue`) directly from Nova's Tasks toolbar.
- **Run CLI on selection**: Send a prompt with the active file context to `nodecode` and view the output in Nova.
- **Keychain credential storage**: Store your API key in macOS Keychain (`Extensions -> Nodecode -> Set Cyber v1 API Key`) or inherit `NODECODE_API_KEY` from your login shell.
- **Privacy by design**: Zero extension telemetry, HTTPS-only remote API calls, automatic secret redaction in error messages, and [Zero Data Retention](https://nodecode.ai/zero-data-retention) inference on `api.nodecode.ai`.

## Requirements

- **For CLI tasks and commands**: Install the CLI using the [Nodecode CLI installation guide](https://nodecode.ai/docs/install), then verify via `Extensions -> Nodecode -> Check Nodecode CLI Installation`.
- **For Cyber v1 editor actions**: Configure a Cyber v1 API key via `Extensions -> Nodecode -> Set Cyber v1 API Key` (or export `NODECODE_API_KEY`). See the [Cyber v1 API docs](https://nodecode.ai/docs/cyber) for models and endpoints.

## Configuration

Configure globally under `Extensions -> Extension Library -> Nodecode -> Settings` or per project under `Project -> Project Settings -> Nodecode`:

- **Nodecode CLI Path**: Binary name or full path (default: `nodecode`).
- **Nodecode Profile**: Optional `-p` profile name for CLI invocations.
- **Cyber v1 API Base URL**: OpenAI-compatible base URL (default: `https://api.nodecode.ai/v1`).
- **Model**: Model ID (default: `nodecode-cyber-v1`).
- **Temperature / Max Output Tokens**: Sampling parameters for Cyber v1 requests.

## License

MIT - maintained by Foresight Labs.
