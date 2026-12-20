#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use tauri::{RunEvent, WebviewUrl, WebviewWindowBuilder};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct LaunchPlan {
    node_exe: PathBuf,
    server_script: PathBuf,
    working_dir: PathBuf,
    standalone: bool,
    data_root: Option<PathBuf>,
    gallery_dir: Option<PathBuf>,
    runtime_exe: Option<PathBuf>,
    pake_json: Option<PathBuf>,
    uninstaller_exe: Option<PathBuf>,
}

fn pick_port() -> u16 {
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", 4175)) {
        if let Ok(addr) = listener.local_addr() {
            return addr.port();
        }
    }
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("failed to bind local port");
    listener
        .local_addr()
        .expect("failed to read local port")
        .port()
}

fn find_repo_root(start: &Path) -> Option<PathBuf> {
    let mut current = Some(start);
    while let Some(dir) = current {
        if dir.join("desktop").join("server.mjs").is_file() {
            return Some(dir.to_path_buf());
        }
        current = dir.parent();
    }
    None
}

fn resolve_launch_plan() -> Result<LaunchPlan, String> {
    let exe_dir = std::env::current_exe()
        .map_err(|e| format!("Cannot locate executable: {e}"))?
        .parent()
        .ok_or_else(|| "Cannot determine executable directory".to_string())?
        .to_path_buf();

    let bundled_resources = exe_dir.join("resources");
    let bundled_server = bundled_resources.join("desktop").join("server.mjs");

    if bundled_server.is_file() {
        let bundled_node = bundled_resources.join("node").join("node.exe");
        let node_exe = if bundled_node.is_file() {
            bundled_node
        } else {
            PathBuf::from("node")
        };

        let data_root = std::env::var_os("WEBAPPMAKER_DATA_ROOT")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("LOCALAPPDATA")
                    .map(|base| PathBuf::from(base).join("WebAppEz").join("data"))
            });

        if let Some(ref root) = data_root {
            let _ = std::fs::create_dir_all(root);
        }

        return Ok(LaunchPlan {
            node_exe,
            server_script: bundled_server,
            working_dir: bundled_resources.join("desktop"),
            standalone: true,
            data_root,
            gallery_dir: Some(bundled_resources.join("gallery").join("apps")),
            runtime_exe: Some(bundled_resources.join("runtime").join("pake.exe")),
            pake_json: Some(bundled_resources.join("runtime").join("pake.json")),
            uninstaller_exe: Some(
                bundled_resources
                    .join("desktop")
                    .join("bin.local")
                    .join("WebAppMaker.Uninstaller.exe"),
            ),
        });
    }

    let repo_root = find_repo_root(&exe_dir)
        .or_else(|| std::env::current_dir().ok().and_then(|cwd| find_repo_root(&cwd)))
        .ok_or_else(|| "Could not locate desktop/server.mjs in resources or workspace.".to_string())?;

    Ok(LaunchPlan {
        node_exe: PathBuf::from("node"),
        server_script: repo_root.join("desktop").join("server.mjs"),
        working_dir: repo_root.clone(),
        standalone: false,
        data_root: std::env::var_os("WEBAPPMAKER_DATA_ROOT").map(PathBuf::from),
        gallery_dir: None,
        runtime_exe: None,
        pake_json: None,
        uninstaller_exe: None,
    })
}

fn spawn_backend(plan: &LaunchPlan, port: u16) -> Result<Child, String> {
    let mut cmd = Command::new(&plan.node_exe);
    cmd.arg(&plan.server_script)
        .current_dir(&plan.working_dir)
        .env("WEBAPPEZ_PORT", port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    if plan.standalone {
        cmd.env("WEBAPPEZ_STANDALONE", "1");
    }
    if let Some(ref path) = plan.data_root {
        cmd.env("WEBAPPMAKER_DATA_ROOT", path);
    }
    if let Some(ref path) = plan.gallery_dir {
        cmd.env("WEBAPPEZ_GALLERY_DIR", path);
    }
    if let Some(ref path) = plan.runtime_exe {
        cmd.env("WEBAPPEZ_RUNTIME_EXE", path);
    }
    if let Some(ref path) = plan.pake_json {
        cmd.env("WEBAPPEZ_PAKE_JSON", path);
    }
    if let Some(ref path) = plan.uninstaller_exe {
        cmd.env("WEBAPPEZ_UNINSTALLER_PATH", path);
    }

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.spawn()
        .map_err(|e| format!("Failed to start WebAppEz backend ({:?}): {e}", plan.node_exe))
}

fn wait_for_health(port: u16, child: &mut Child, timeout: Duration) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    let request = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    while Instant::now() < deadline {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("Backend exited early with status {status}"));
        }
        if let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) {
            let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
            let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
            if stream.write_all(request.as_bytes()).is_ok() {
                let mut buf = [0u8; 256];
                if let Ok(n) = stream.read(&mut buf) {
                    let head = String::from_utf8_lossy(&buf[..n]);
                    if head.contains("200 OK") {
                        return Ok(());
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(60));
    }
    Err("Timed out waiting for WebAppEz backend to start.".to_string())
}

fn stop_backend(holder: &Arc<Mutex<Option<Child>>>) {
    if let Ok(mut guard) = holder.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn main() {
    let plan = resolve_launch_plan().expect("failed to resolve WebAppEz launch layout");
    let port = pick_port();
    let mut child = spawn_backend(&plan, port).expect("failed to spawn WebAppEz backend");
    if let Err(err) = wait_for_health(port, &mut child, Duration::from_secs(12)) {
        let _ = child.kill();
        let _ = child.wait();
        panic!("{err}");
    }

    let backend_child = Arc::new(Mutex::new(Some(child)));
    let cleanup_child = Arc::clone(&backend_child);

    let url = format!("http://127.0.0.1:{port}/")
        .parse()
        .expect("valid localhost URL");

    let app = tauri::Builder::default()
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("WebAppEz")
                .inner_size(1260.0, 820.0)
                .min_inner_size(900.0, 600.0)
                .center()
                .resizable(true)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building WebAppEz desktop app");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            stop_backend(&cleanup_child);
        }
    });

    stop_backend(&backend_child);
}
