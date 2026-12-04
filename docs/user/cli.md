# CLI reference (`cajucode`)

The `cajucode` command runs and manages CajuCode servers, background services, remote access, threads, workflows, and diagnostics. Run `cajucode --help` or `cajucode <command> --help` for full flags.

See [Install CajuCode](./install.md#command-line) for installation (`curl -fsSL https://raw.githubusercontent.com/srlokao/t3code/main/scripts/install.sh | sh`, `irm https://raw.githubusercontent.com/srlokao/t3code/main/scripts/install.ps1 | iex`, or `npx cajucode@latest`).

## Running and connecting

| Command                              | Description                                                                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `cajucode [path]` / `cajucode start` | Start a foreground server and open the web app (optionally in a project directory).                                              |
| `cajucode serve`                     | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                     |
| `cajucode app [path]`                | Open a directory as a project/thread in the running desktop app.                                                                 |
| `cajucode up`                        | Interactive setup for remote access (T3 Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `cajucode connect`                   | Manage T3 Connect (`cajucode connect`, `status`, `login`, `logout`, `link`, `unlink`).                                           |
| `cajucode status`                    | Show how other devices can reach this host (`--json`).                                                                           |
| `cajucode pair`                      | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                    |

## Background service and updates

| Command                                   | Description                                                                                                                                         |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cajucode service`                        | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `cajucode update [version]`               | Update `cajucode` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                              |
| `cajucode install` / `cajucode uninstall` | Install or remove the `cajucode` launcher and background service (keeps `~/.cajucode/userdata`).                                                    |

## Threads, projects, and workflows

| Command             | Description                                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cajucode thread`   | Script threads on the host (`start`, `send`, `show`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-t3-thread). |
| `cajucode project`  | Manage projects on the host (e.g. `cajucode project add <path> --track <folder>`).                                                                                                                            |
| `cajucode workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                        |

## Environments, auth, themes, and policy

| Command                | Description                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cajucode environment` | Link or manage peer environments (`cajucode environment link <addr> --pairing-code <code> --access <mode>`, `--from <file>`).                          |
| `cajucode auth`        | Manage pairing codes, sessions, and T3 Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`). |
| `cajucode theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                    |
| `cajucode policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).              |

## Diagnostics and maintenance

| Command                  | Description                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `cajucode doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`).                                       |
| `cajucode browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `cajucode trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `cajucode triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the T3 triage playbook.                    |
| `cajucode feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
