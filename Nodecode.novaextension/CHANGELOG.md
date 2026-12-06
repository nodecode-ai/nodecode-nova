## Version 0.1.0

### Major features
- Added Cyber v1 editor actions (Ask About Selection, Security Review Selection, Suggest Fix for Selection) with results opened in a clean Markdown tab.
- Added Nodecode CLI Nova Task Assistant (Interactive Shell and Continue Session) plus on-demand CLI execution on the active selection or file.

### Minor features
- Added macOS Keychain API key storage via Nova Credentials with `NODECODE_API_KEY` environment fallback.
- Added connection test (`/v1/models`) and Nodecode CLI installation check commands.
- Enforced HTTPS on remote API endpoints and automatic token redaction in error notifications.
