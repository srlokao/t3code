#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! A light desktop window around the `cajucode` server.
//!
//! It reuses a server that is already running on this machine (`cajucode pair`) or
//! starts one (`cajucode start --no-browser`), then opens the one-time pairing URL the
//! server prints, so the window is signed in without showing a pairing screen.

use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use url::Url;

const SERVER_STOP_GRACE: Duration = Duration::from_secs(10);

#[derive(Default)]
struct ServerProcess(Mutex<Option<Child>>);

fn server_command() -> Command {
    let program = std::env::var("CAJUCODE_SERVER_BIN").unwrap_or_else(|_| {
        #[cfg(target_os = "windows")]
        {
            if let Ok(profile) = std::env::var("USERPROFILE") {
                let candidate = std::path::PathBuf::from(profile)
                    .join(".cajucode")
                    .join("bin")
                    .join("cajucode.cmd");
                if candidate.is_file() {
                    return candidate.to_string_lossy().into_owned();
                }
            }
            "cajucode.cmd".to_owned()
        }
        #[cfg(not(target_os = "windows"))]
        {
            "cajucode".to_owned()
        }
    });
    let mut command = Command::new(program);
    command
        .stdin(Stdio::null())
        // The window decides what to open; don't turn the launch folder into a project.
        .env("CAJUCODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD", "false");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::process::CommandExt;
        // If the window crashes, stop the server it started instead of orphaning it.
        unsafe {
            command.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
                Ok(())
            });
        }
    }
    command
}

fn strip_ansi(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for next in chars.by_ref() {
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

fn pairing_url(line: &str) -> Option<Url> {
    let clean = strip_ansi(line);
    ["pairingUrl:", "Pairing URL:"].iter().find_map(|marker| {
        let start = clean.find(marker)? + marker.len();
        let url = Url::parse(clean[start..].trim()).ok()?;
        matches!(url.scheme(), "http" | "https").then_some(url)
    })
}

fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port())
}

fn show_status(window: &WebviewWindow, status: &str, detail: &str) {
    let script = format!(
        "window.__status && window.__status({}, {})",
        js_string(status),
        js_string(detail)
    );
    let _ = window.eval(&script);
}

fn js_string(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '<' => out.push_str("\\u003c"),
            c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' => {
                out.push_str(&format!("\\u{:04x}", c as u32))
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn open_app(window: &WebviewWindow, origin: &Arc<Mutex<Option<String>>>, url: Url) {
    *origin.lock().unwrap() = Some(url.origin().ascii_serialization());
    if let Err(error) = window.navigate(url) {
        show_status(window, "Could not open CajuCode", &error.to_string());
    }
}

/// Asks a server that is already running here for a pairing URL.
fn pair_with_running_server() -> Option<Url> {
    let output = server_command()
        .arg("pair")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .find_map(pairing_url)
}

fn start_server(
    app: &AppHandle,
    window: &WebviewWindow,
    origin: &Arc<Mutex<Option<String>>>,
) -> Result<(), String> {
    let port = free_port().map_err(|error| error.to_string())?;
    let mut child = server_command()
        .args(["start", "--no-browser", "--port", &port.to_string()])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            format!("Could not run the cajucode command ({error}). Install CajuCode's CLI or set CAJUCODE_SERVER_BIN.")
        })?;
    let stdout = child.stdout.take().ok_or("The server has no output.")?;
    if let Some(stderr) = child.stderr.take() {
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                eprintln!("[t3] {line}");
            }
        });
    }
    *app.state::<ServerProcess>().0.lock().unwrap() = Some(child);

    let mut opened = false;
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        println!("[t3] {line}");
        if !opened {
            if let Some(url) = pairing_url(&line) {
                open_app(window, origin, url);
                opened = true;
            }
        }
    }
    if opened {
        show_status(
            window,
            "The CajuCode server stopped",
            "Restart the app to start it again.",
        );
        Ok(())
    } else {
        Err(
            "The server exited before it was ready. Run `cajucode start` in a terminal to see why."
                .to_owned(),
        )
    }
}

fn connect(app: AppHandle, window: WebviewWindow, origin: Arc<Mutex<Option<String>>>) {
    if let Some(url) = pair_with_running_server() {
        open_app(&window, &origin, url);
        return;
    }
    show_status(&window, "Starting CajuCode…", "");
    if let Err(detail) = start_server(&app, &window, &origin) {
        show_status(&window, "Could not start CajuCode", &detail);
    }
}

fn stop_server(app: &AppHandle) {
    let Some(mut child) = app.state::<ServerProcess>().0.lock().unwrap().take() else {
        return;
    };
    #[cfg(unix)]
    {
        // SIGTERM lets the server close its database cleanly.
        unsafe {
            libc::kill(child.id() as libc::pid_t, libc::SIGTERM);
        }
        let deadline = Instant::now() + SERVER_STOP_GRACE;
        while Instant::now() < deadline {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(ServerProcess::default())
        .setup(|app| {
            let origin: Arc<Mutex<Option<String>>> = Arc::default();
            let navigation_origin = origin.clone();
            let handle = app.handle().clone();
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("CajuCode")
                    .inner_size(1280.0, 820.0)
                    .min_inner_size(640.0, 480.0)
                    .on_navigation(move |url| {
                        let allowed = navigation_origin.lock().unwrap().clone();
                        let same_app = match &allowed {
                            Some(allowed) => url.origin().ascii_serialization() == *allowed,
                            None => true,
                        };
                        if same_app || !matches!(url.scheme(), "http" | "https") {
                            return true;
                        }
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                        false
                    })
                    .build()?;
            let handle = app.handle().clone();
            std::thread::spawn(move || connect(handle, window, origin));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the CajuCode window");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            stop_server(app);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_pairing_urls_from_server_output() {
        let url = pairing_url("  pairingUrl: http://localhost:3773/pair#token=abc").unwrap();
        assert_eq!(url.as_str(), "http://localhost:3773/pair#token=abc");
        let url =
            pairing_url("\u{1b}[1mPairing URL:\u{1b}[0m http://127.0.0.1:4000/pair#t=1").unwrap();
        assert_eq!(url.port(), Some(4000));
        assert!(pairing_url("App link: cajucode://pair?x=1").is_none());
        assert!(pairing_url("listening on 3773").is_none());
    }

    #[test]
    fn escapes_status_text_for_scripts() {
        assert_eq!(js_string("a\"b</script>\n"), "\"a\\\"b\\u003c/script>\\n\"");
    }
}
