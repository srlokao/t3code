# Desktop (Tauri, experimental)

A lightweight desktop window for CajuCode written in Rust with [Tauri 2](https://tauri.app). It is an alternative to the Electron app in `apps/desktop`, not a replacement.

On launch it asks a CajuCode server already running on this machine for a one-time pairing URL (`cajucode pair`). If none is running, it starts one (`cajucode start --no-browser` on a free loopback port) and stops it when the window closes. Either way the window opens signed in, without a pairing screen. Links to other sites open in the system browser.

## Run

Requires Rust, the `cajucode` command on `PATH` (or `CAJUCODE_SERVER_BIN` pointing at it), and on Linux the WebKitGTK build packages listed in [Tauri's prerequisites](https://tauri.app/start/prerequisites/).

```sh
cd apps/desktop-tauri/src-tauri
cargo run            # development build
cargo install tauri-cli --version "^2" && cargo tauri build   # installers
```

## Not supported yet

The window loads the web app without the Electron bridge, so desktop-only features are unavailable: in-app browser previews, auto-updates, native notifications and menus, OS keychain and passkeys, SSH/WSL environments, and opening `cajucode app` folders in the running window. Use the Electron app when you need them.
