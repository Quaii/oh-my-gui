#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backend_path;
mod folder_picker;
#[cfg(windows)]
mod installer_shutdown;
#[cfg(windows)]
mod removal;
mod native_icon;
mod notifications;
#[cfg(windows)]
mod startup;
mod tray;
mod updates;
mod window_frame;

use std::{
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{webview::NewWindowResponse, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

struct Backend {
    child: Mutex<Child>,
    stopping: AtomicBool,
}
#[derive(Default)]
struct BackendExit {
    confirmed: AtomicBool,
    prompting: AtomicBool,
}
struct InstallerBusy(AtomicBool);
struct InstallerCloseAllowed(AtomicBool);
struct WindowMode(Mutex<Option<String>>);
#[cfg(target_os = "linux")]
struct TrayUnavailable;
impl Backend {
    fn exited(&self) -> bool {
        self.child.try_lock().ok().and_then(|mut child| child.try_wait().ok().flatten()).is_some()
    }

    fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        let Ok(mut child) = self.child.lock() else {
            return;
        };
        if child.try_wait().ok().flatten().is_some() {
            return;
        }
        if let Some(mut input) = child.stdin.take() {
            let _ = input.write_all(b"shutdown\n");
        }
        let deadline = Instant::now() + Duration::from_secs(6);
        while Instant::now() < deadline {
            if child.try_wait().ok().flatten().is_some() {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let _ = Command::new("taskkill")
                .args(["/PID", &child.id().to_string(), "/T", "/F"])
                .creation_flags(0x08000000)
                .status();
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}
impl Drop for Backend {
    fn drop(&mut self) {
        self.stop();
    }
}

fn clear_installer_environment(command: &mut Command) {
    command
        .env_remove("OMP_INSTALLER_PAYLOAD")
        .env_remove("OMP_INSTALL_PROGRESS");
}

fn start_backend(
    app: &tauri::AppHandle,
    installer: bool,
) -> Result<(Backend, String), Box<dyn std::error::Error>> {
    let runtime: PathBuf = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/runtime")
    } else {
        let relative = if cfg!(target_os = "macos") {
            "resources/runtime"
        } else {
            "runtime"
        };
        app.path()
            .resource_dir()
            .map_err(|error| format!("Missing app file directory: {error}"))?
            .join(relative)
    };
    let runtime = backend_path::for_child(&runtime);
    let token = uuid::Uuid::new_v4().simple().to_string();
    let port: u64 = if installer { 4320 } else { 4319 };
    let node = if cfg!(all(target_os = "macos", not(debug_assertions))) {
        std::env::current_exe()?.with_file_name("node")
    } else {
        runtime.join(if cfg!(windows) { "node.exe" } else { "node" })
    };
    #[cfg(windows)]
    let (home, data) = (startup::home(app)?, startup::data(app)?);
    #[cfg(not(windows))]
    let (home, data) = (app.path().home_dir()?, app.path().app_data_dir()?);
    let entry = runtime.join("server/src/index.mjs");
    for file in [&node, &entry, &runtime.join("web/dist/index.html")] {
        if !file.is_file() {
            return Err(format!("Missing app file: {}", file.display()).into());
        }
    }
    let mut command = Command::new(&node);
    command
        .arg(entry)
        .current_dir(backend_path::for_child(&home))
        .env("HOST", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("OMP_DESKTOP_TOKEN", &token)
        .env("OMP_APP_VERSION", env!("CARGO_PKG_VERSION"))
        .env(
            "OMP_UPDATES_CONFIGURED",
            if updates::configured() && !installer {
                "true"
            } else {
                "false"
            },
        )
        .env("OMP_DESKTOP_DATA", backend_path::for_child(&data))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        // Desktop launchers may omit shell startup paths. Preserve PATH order.
        let path = std::env::var_os("PATH").unwrap_or_default();
        let home = app.path().home_dir()?;
        let mut extra = vec![home.join(".bun/bin"), PathBuf::from("/usr/local/bin")];
        #[cfg(target_os = "macos")]
        extra.insert(1, PathBuf::from("/opt/homebrew/bin"));
        #[cfg(target_os = "linux")]
        extra.extend([
            home.join(".local/bin"),
            PathBuf::from("/home/linuxbrew/.linuxbrew/bin"),
            home.join(".linuxbrew/bin"),
        ]);
        command.env(
            "PATH",
            std::env::join_paths(std::env::split_paths(&path).chain(extra))?,
        );
    }
    // Normal launches may originate from an older installer; enforce mode here too.
    clear_installer_environment(&mut command);
    if installer {
        command.env(
            "OMP_INSTALLER_PAYLOAD",
            backend_path::for_child(&std::env::current_exe()?)
                .parent()
                .ok_or("Missing installer directory")?
                .join("install-payload.exe"),
        );
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let child = command.spawn();
    let child = child.map_err(|error| {
        std::io::Error::new(
            error.kind(),
            format!(
                "Could not start the bundled Node runtime at {}: {error}",
                node.display()
            ),
        )
    });
    let mut child = child?;
    let stdout = child.stdout.take().ok_or("Missing backend output")?;
    let backend = Backend {
        child: Mutex::new(child),
        stopping: AtomicBool::new(false),
    };
    let (send, receive) = mpsc::channel();
    let native_app = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(data) = line.strip_prefix("OMP_DESKTOP_READY ") {
                if serde_json::from_str::<serde_json::Value>(data)
                    .ok()
                    .and_then(|v| v["port"].as_u64())
                    == Some(port)
                {
                    let _ = send.send(());
                }
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_INSTALLING ") {
                native_app
                    .state::<InstallerBusy>()
                    .0
                    .store(data == "true", Ordering::SeqCst);
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_WINDOW ") {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(data) {
                    if let Some(window) = native_app.get_webview_window("main") {
                        match value["action"].as_str() {
                            Some("ready") => {
                                let mode = if installer {
                                    "installer"
                                } else if value["mode"] == "setup" {
                                    "setup"
                                } else {
                                    "workspace"
                                };
                                let display_window = window.clone();
                                let _ = window.run_on_main_thread(move || {
                                    if let Err(error) = reveal_window(&display_window, mode) {
                                        startup_failure(
                                            display_window.app_handle(),
                                            installer,
                                            &format!("The window could not open: {error}"),
                                        );
                                    }
                                });
                            }
                            Some("hide") => {
                                // Many Linux desktops have no usable status-notifier host.
                                // Keep the window reachable through the task switcher.
                                #[cfg(target_os = "linux")]
                                let _ = window.minimize();
                                #[cfg(not(target_os = "linux"))]
                                let _ = window.hide();
                            }
                            Some("drag") => {
                                let _ = window.start_dragging();
                            }
                            Some("minimize") => {
                                let _ = window.minimize();
                            }
                            Some("toggle-maximize") => {
                                if window.is_maximized().unwrap_or(false) {
                                    let _ = window.unmaximize();
                                } else {
                                    let _ = window.maximize();
                                }
                                sync_window_state(&window);
                            }
                            Some("close") => {
                                let _ = window.close();
                            }
                            Some("close-confirmed")
                                if !native_app
                                    .state::<InstallerBusy>()
                                    .0
                                    .load(Ordering::SeqCst) =>
                            {
                                native_app
                                    .state::<InstallerCloseAllowed>()
                                    .0
                                    .store(true, Ordering::SeqCst);
                                let _ = window.close();
                            }
                            #[cfg(windows)]
                            Some(mode @ ("backdrop-clear" | "backdrop-blur" | "backdrop-acrylic")) if !installer => {
                                use tauri::window::{Effect, EffectsBuilder};
                                // Remove the previous DWM material before changing composition APIs.
                                let _ = window.set_effects(None);
                                if mode != "backdrop-clear" {
                                    let effect = if mode == "backdrop-blur" { Effect::Blur } else { Effect::Acrylic };
                                    let _ = window.set_effects(EffectsBuilder::new().effect(effect).build());
                                }
                                // Switching the compositor material can restore the accent border.
                                let frame_window = window.clone();
                                let _ = window.run_on_main_thread(move || window_frame::apply(&frame_window));
                            }
                            Some("sync-state") => sync_window_state(&window),
                            _ => {}
                        }
                    }
                }
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_FOLDER ") {
                if !installer {
                    if let Ok(value) = serde_json::from_str(data) {
                        folder_picker::open(&native_app, value);
                    }
                }
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_NOTIFICATION ") {
                if !installer {
                    if let Ok(value) = serde_json::from_str(data) {
                        let handle = native_app.clone();
                        let _ = native_app
                            .run_on_main_thread(move || notifications::dispatch(&handle, value));
                    }
                }
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_TRAY_ACTION ") {
                if !installer {
                    if let Ok(value) = serde_json::from_str(data) {
                        tray::action(&native_app, value);
                    }
                }
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_UPDATE ") {
                if !installer && ["check", "download", "install"].contains(&data) {
                    updates::dispatch(native_app.clone(), data);
                }
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_TRAY ") {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(data) {
                    let handle = native_app.clone();
                    let _ = native_app.run_on_main_thread(move || {
                        #[cfg(target_os = "linux")]
                        if handle.try_state::<TrayUnavailable>().is_some() {
                            return;
                        }
                        let _ = tray::update(&handle, &value);
                    });
                }
            } else if let Some(data) = line.strip_prefix("OMP_DESKTOP_APPEARANCE ") {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(data) {
                    if let Some(bytes) = value["accent"].as_str().and_then(native_icon::pixels) {
                        if let Some(window) = native_app.get_webview_window("main") {
                            let _ = window.set_icon(tauri::image::Image::new_owned(
                                bytes.clone(),
                                64,
                                64,
                            ));
                            if let Some(tray) = native_app.tray_by_id("omp") {
                                let _ = tray
                                    .set_icon(Some(tauri::image::Image::new_owned(bytes, 64, 64)));
                            }
                        }
                    }
                }
            } else {
                println!("{line}");
            }
        }
    });
    receive.recv_timeout(Duration::from_secs(30)).map_err(|_| "The desktop backend could not start. Close the other app or installer instance and try again.")?;
    Ok((
        backend,
        format!("http://127.0.0.1:{port}/desktop/bootstrap?token={token}"),
    ))
}

#[cfg(test)]
mod environment_tests {
    use super::*;
    #[test]
    fn normal_backend_does_not_inherit_installer_mode() {
        let mut command = Command::new("node");
        command
            .env("OMP_INSTALLER_PAYLOAD", "stale-payload")
            .env("OMP_INSTALL_PROGRESS", "stale-log");
        clear_installer_environment(&mut command);
        for key in ["OMP_INSTALLER_PAYLOAD", "OMP_INSTALL_PROGRESS"] {
            assert_eq!(
                command
                    .get_envs()
                    .find(|(name, _)| *name == std::ffi::OsStr::new(key))
                    .map(|(_, value)| value),
                Some(None)
            );
        }
    }
}

fn sync_window_state(window: &tauri::WebviewWindow) {
    if let Ok(maximized) = window.is_maximized() {
        let script=format!("window.dispatchEvent(new CustomEvent('omp:window-state', {{ detail: {{ maximized: {maximized} }} }}));");
        let _ = window.eval(&script);
    }
}

fn preview_url_allowed(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && !matches!(url.port(), Some(4319 | 4320))
        && !url.host_str().unwrap_or_default().trim_end_matches('.').ends_with(".localhost")
}

fn require_preview_controller(window: &tauri::WebviewWindow) -> Result<(), String> {
    let origin = window.url().map_err(|_| "Preview unavailable")?;
    if window.label() != "main" || origin.origin().ascii_serialization() != "http://127.0.0.1:4319" {
        return Err("Preview unavailable".into());
    }
    Ok(())
}

#[tauri::command]
async fn preview_sessions(window: tauri::WebviewWindow) -> Result<Vec<(String, String)>, String> {
    require_preview_controller(&window)?;
    let mut sessions = Vec::new();
    for (id, page) in window.app_handle().webview_windows() {
        if !id.starts_with("preview-") { continue; }
        let mut address = String::new();
        if let Ok(mut url) = page.url() {
            if preview_url_allowed(&url) {
                url.set_query(None);
                url.set_fragment(None);
                address = url.to_string();
            }
        }
        sessions.push((id, address));
    }
    sessions.sort();
    Ok(sessions)
}

#[tauri::command]
async fn preview_control(window: tauri::WebviewWindow, id: String, action: String, address: Option<String>) -> Result<(), String> {
    require_preview_controller(&window)?;
    if !id.starts_with("preview-") { return Err("Invalid preview".into()); }
    let page = window.app_handle().get_webview_window(&id).ok_or("Preview closed")?;
    // Only fixed history actions. No page content, scripts or IPC handles cross the boundary.
    match action.as_str() {
        "close" => page.close(),
        "focus" => page.unminimize().and_then(|_| page.set_focus()),
        "reload" => page.reload(),
        "back" => page.eval("history.back()"),
        "forward" => page.eval("history.forward()"),
        "navigate" => {
            let url = tauri::Url::parse(address.as_deref().unwrap_or_default()).map_err(|_| "Invalid address")?;
            if !preview_url_allowed(&url) { return Err("Preview unavailable".into()); }
            page.navigate(url).and_then(|_| page.set_focus())
        }
        _ => return Err("Invalid preview action".into()),
    }.map_err(|_| "Preview unavailable".into())
}

#[tauri::command]
async fn preview_page(window: tauri::WebviewWindow, address: String) -> Result<String, String> {
    require_preview_controller(&window)?;
    let url = tauri::Url::parse(&address).map_err(|_| "Invalid address")?;
    if !preview_url_allowed(&url) {
        return Err("Preview unavailable".into());
    }
    let id = format!("preview-{}", uuid::Uuid::new_v4());
    WebviewWindowBuilder::new(
        window.app_handle(),
        id.clone(),
        WebviewUrl::External(url),
    )
    .title("Private web preview")
    .incognito(true)
    .inner_size(1024.0, 740.0)
    .on_navigation(preview_url_allowed)
    .on_new_window(|_, _| NewWindowResponse::Deny)
    .build()
    .map_err(|_| "Preview unavailable")?;
    Ok(id)
}

fn external(url: &tauri::Url) {
    if matches!(url.scheme(), "https" | "http") {
        let _ = open::that_detached(url.as_str());
    }
}

fn startup_failure(app: &tauri::AppHandle, installer: bool, message: &str) {
    #[cfg(windows)]
    match startup::show(app, message, installer) {
        Ok(()) => return,
        Err(error) => eprintln!("Could not open recovery window: {error}"),
    }
    #[cfg(not(windows))]
    let _ = installer;
    startup_error(message);
    app.exit(1);
}

fn startup_error(message: &str) {
    eprintln!("{message}");
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::{DialogExt, GtkWindowExt};
        // Desktop launchers do not have a console. Headless invocations still
        // get stderr and a nonzero status without trying to show a dialog.
        if gtk::is_initialized_main_thread() {
            let dialog = gtk::MessageDialog::new(
                None::<&gtk::Window>,
                gtk::DialogFlags::MODAL,
                gtk::MessageType::Error,
                gtk::ButtonsType::Close,
                message,
            );
            dialog.set_title("Oh My GUI could not start");
            dialog.run();
            dialog.close();
        }
    }
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let text: Vec<u16> = message.encode_utf16().chain(Some(0)).collect();
        let title: Vec<u16> = "Oh My GUI could not start"
            .encode_utf16()
            .chain(Some(0))
            .collect();
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

fn reveal_window(window: &tauri::WebviewWindow, mode: &str) -> tauri::Result<()> {
    let app = window.app_handle();
    let mode_state = app.state::<WindowMode>();
    let mut current = mode_state.0.lock().unwrap();
    if current.as_deref() != Some(mode) {
        let compact = mode != "workspace";
        window.set_min_size(Some(tauri::LogicalSize::new(
            if compact { 640.0 } else { 900.0 },
            if compact { 440.0 } else { 640.0 },
        )))?;
        window.set_size(tauri::LogicalSize::new(
            if compact { 680.0 } else { 1440.0 },
            if compact { 460.0 } else { 960.0 },
        ))?;
        window.set_resizable(!compact)?;
        window.center()?;
        *current = Some(mode.to_owned());
    }
    window_frame::apply(window);
    window.show()
}

fn setup_window(app: &mut tauri::App, installer: bool) -> Result<(), Box<dyn std::error::Error>> {
    let port = if installer { 4320 } else { 4319 };
    app.manage(InstallerBusy(AtomicBool::new(false)));
    app.manage(InstallerCloseAllowed(AtomicBool::new(false)));
    app.manage(BackendExit::default());
    app.manage(WindowMode(Mutex::new(None)));
    app.manage(updates::Updates::default());
    let uninstall = installer && std::env::args().nth(1).as_deref() == Some("--uninstaller");
    let url = if uninstall {
        None
    } else {
        let (backend, url) = start_backend(app.handle(), installer)?;
        app.manage(backend);
        Some(url)
    };
    #[cfg(not(target_os = "linux"))]
    let custom_chrome = cfg!(any(windows, target_os = "macos"));
    #[cfg(target_os = "linux")]
    let custom_chrome = {
        use gtk::prelude::ObjectExt;
        // Wayland window moves need the compositor's pointer grab. Keep its native frame.
        gtk::gdk::Display::default()
            .is_some_and(|display| display.type_().name() == "GdkX11Display")
    };
    let location = match &url {
        Some(origin) => WebviewUrl::External(origin.parse()?),
        None => WebviewUrl::App("index.html".into()),
    };
    let builder = WebviewWindowBuilder::new(app, "main", location);
    #[cfg(windows)]
    let builder = if installer {
        builder
    } else {
        use tauri::window::{Effect, EffectsBuilder};
        builder
            .transparent(true)
            .effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
            .initialization_script("window.__OMG_ACRYLIC__=true;")
    };
    let window = builder
        .title(if uninstall {
            "Uninstall Oh My GUI"
        } else if installer { "Oh My GUI Setup" } else { "Oh My GUI" })
        .decorations(!custom_chrome)
        .shadow(installer || !cfg!(windows))
        .visible(false)
        .inner_size(680.0, 460.0)
        .min_inner_size(640.0, 440.0)
        .resizable(!installer)
        .center()
        .disable_drag_drop_handler()
        .initialization_script(notifications::language_script(app.handle()))
        .initialization_script(if uninstall {
            "window.__OMP_DESKTOP__=true;window.__OMP_CUSTOM_CHROME__=true;window.__OMP_INSTALLER__=true;window.__OMG_UNINSTALL__=true;"
        } else if installer {
            "window.__OMP_DESKTOP__=true;window.__OMP_CUSTOM_CHROME__=true;window.__OMP_INSTALLER__=true;"
        } else if cfg!(target_os = "linux") {
            if custom_chrome {
                "window.__OMP_DESKTOP__=true;window.__OMP_CUSTOM_CHROME__=true;window.__OMP_MINIMIZE_INSTEAD_OF_TRAY__=true;"
            } else {
                "window.__OMP_DESKTOP__=true;window.__OMP_MINIMIZE_INSTEAD_OF_TRAY__=true;"
            }
        } else if custom_chrome {
            "window.__OMP_DESKTOP__=true;window.__OMP_CUSTOM_CHROME__=true;"
        } else {
            "window.__OMP_DESKTOP__=true;"
        })
        .on_navigation(move |url| {
            if uninstall {
                return url.host_str() == Some("tauri.localhost") && matches!(url.scheme(), "http" | "https");
            }
            if url.scheme() == "http"
                && url.host_str() == Some("127.0.0.1")
                && url.port() == Some(port)
            {
                true
            } else {
                external(url);
                false
            }
        })
        .on_new_window(move |url, _| {
            if !uninstall { external(&url); }
            NewWindowResponse::Deny
        })
        .build()?;
    window_frame::apply(&window);
    if !installer {
        tray::prepare(app.handle(), url.as_deref().ok_or("Missing tray origin")?)?;
        let tray_result =
            tray::update(app.handle(), &serde_json::json!({"recent":[],"running":[]}));
        #[cfg(target_os = "linux")]
        if let Err(error) = tray_result {
            // The window does not depend on the desktop's optional status indicator.
            eprintln!("Linux status indicator unavailable: {error}");
            app.manage(TrayUnavailable);
        }
        #[cfg(not(target_os = "linux"))]
        tray_result?;
    }
    if !installer {
        let observed = window.clone();
        thread::spawn(move || {
            loop {
                let handle = observed.app_handle();
                let Some(backend) = handle.try_state::<Backend>() else { break; };
                if backend.stopping.load(Ordering::SeqCst) { break; }
                if backend.exited() {
                    let display = observed.clone();
                    let _ = observed.run_on_main_thread(move || {
                        if display.app_handle().state::<Backend>().stopping.load(Ordering::SeqCst) { return; }
                        display.app_handle().state::<BackendExit>().confirmed.store(true, Ordering::SeqCst);
                        // Preserve the existing webview and in-memory drafts but make
                        // the OS close control usable without calling the dead backend.
                        let _ = display.set_decorations(true);
                    });
                    break;
                }
                thread::sleep(Duration::from_millis(750));
            }
        });
    }
    let was_maximized = AtomicBool::new(window.is_maximized().unwrap_or(false));
    let state_window = window.clone();
    window.on_window_event(move |event| {
        #[cfg(windows)]
        if matches!(event, tauri::WindowEvent::Focused(true)) {
            let _ = state_window.request_user_attention(None);
        }
        if matches!(event, tauri::WindowEvent::Destroyed) {
            state_window.app_handle().exit(0);
        }
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            let app = state_window.app_handle();
            let allowed = app.state::<InstallerCloseAllowed>().0.swap(false, Ordering::SeqCst);
            let busy = app.state::<InstallerBusy>().0.load(Ordering::SeqCst);
            if !allowed || busy {
                api.prevent_close();
                let exit = app.state::<BackendExit>();
                if !installer && !busy && app.try_state::<Backend>().is_some_and(|backend| {
                    !backend.stopping.load(Ordering::SeqCst)
                        && (exit.confirmed.load(Ordering::SeqCst) || backend.exited())
                }) {
                    if exit.prompting.swap(true, Ordering::SeqCst) { return; }
                    let closing = state_window.clone();
                    app.dialog()
                        .message("The local Pi process stopped. Keep this window open to copy any unsaved drafts, or quit and reopen Oh My GUI.")
                        .title("Pi stopped")
                        .kind(MessageDialogKind::Warning)
                        .buttons(MessageDialogButtons::OkCancelCustom("Quit".into(), "Keep open".into()))
                        .show(move |quit| {
                            let window = closing.clone();
                            let _ = closing.run_on_main_thread(move || {
                                let app = window.app_handle();
                                app.state::<BackendExit>().prompting.store(false, Ordering::SeqCst);
                                if quit {
                                    app.state::<InstallerCloseAllowed>().0.store(true, Ordering::SeqCst);
                                    if window.close().is_err() {
                                        app.state::<InstallerCloseAllowed>().0.store(false, Ordering::SeqCst);
                                    }
                                }
                            });
                        });
                } else {
                    let _ = state_window.eval("window.dispatchEvent(new Event('omp:close-requested'));");
                }
            }
        }
        if matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
        ) {
            window_frame::resized(&state_window);
            if let Ok(maximized) = state_window.is_maximized() {
                if was_maximized.swap(maximized, Ordering::Relaxed) != maximized {
                    sync_window_state(&state_window);
                }
            }
        }
    });
    let startup_app = app.handle().clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(20));
        if startup_app
            .state::<WindowMode>()
            .0
            .lock()
            .unwrap()
            .is_none()
        {
            let failed_app = startup_app.clone();
            let _ = startup_app.run_on_main_thread(move || {
                startup_failure(
                    &failed_app,
                    installer,
                    "The interface did not load within 20 seconds.",
                );
            });
        }
    });
    Ok(())
}

fn main() {
    #[cfg(windows)]
    if let Some(action @ ("--installer-check-app" | "--installer-close-app")) =
        std::env::args().nth(1).as_deref()
    {
        match installer_shutdown::run(action == "--installer-close-app") {
            Ok(state) => println!("{state}"),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
        return;
    }
    #[cfg(target_os = "linux")]
    if let Err(error) = gtk::init() {
        // Tao panics if GTK cannot connect to a display. Fail clearly before
        // creating the event loop (e.g. when invoked over SSH without a display).
        eprintln!("Oh My GUI needs a graphical Linux session: {error}");
        std::process::exit(1);
    }
    let installer = cfg!(windows) && matches!(std::env::args().nth(1).as_deref(), Some("--installer" | "--uninstaller"));
    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
        notifications::set_interface_language,
        preview_page,
        preview_control,
        preview_sessions
    ]);
    #[cfg(windows)]
    let builder = if installer && std::env::args().nth(1).as_deref() == Some("--uninstaller") {
        builder.invoke_handler(tauri::generate_handler![removal::removal_action, notifications::set_interface_language])
    } else {
        builder
    };
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|app| {
            use tauri::menu::{Menu, MenuItem};
            let menu = Menu::default(app)?;
            let top = menu.items()?;
            if let Some(app_menu) = top.first().and_then(|item| item.as_submenu()) {
                // In the pinned Tauri default this is the application submenu
                // with About, Services, Hide and Quit. Preserve the other items.
                for item in app_menu.items()? {
                    if let Some(quit) = item.as_predefined_menuitem() {
                        let label = quit.text()?;
                        if label == "Quit" || label.starts_with("Quit ") {
                            let guarded = MenuItem::with_id(app, "omp-safe-quit", label, true, Some("Command+Q"))?;
                            app_menu.remove(quit)?;
                            app_menu.append(&guarded)?;
                            break;
                        }
                    }
                }
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "omp-safe-quit" {
                // Run the same main-window close/unsaved-work path as tray Quit.
                tray::action(app, serde_json::json!({ "action": "quit" }));
            }
        });
    #[cfg(not(target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_notification::init());
    let result = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            // Setup runs during the event loop, after Builder::build. Handle failures
            // here so the GUI-subsystem installer does not disappear in a Tauri panic.
            let setup_result = setup_window(app, installer);
            if let Err(error) = setup_result {
                startup_failure(app.handle(), installer, &error.to_string());
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match result {
        Ok(app) => app,
        Err(error) => {
            startup_error(&error.to_string());
            #[cfg(target_os = "linux")]
            std::process::exit(1);
            #[cfg(not(target_os = "linux"))]
            return;
        }
    };
    app.run(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(backend) = app.try_state::<Backend>() {
                backend.stop();
            }
        }
    });
}
