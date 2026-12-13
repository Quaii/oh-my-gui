use std::path::PathBuf;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn profile_folder(
    resolved: tauri::Result<PathBuf>,
    fallback: Option<PathBuf>,
    name: &str,
) -> Result<PathBuf, String> {
    resolved.or_else(|error| {
        fallback
            .filter(|path| path.is_absolute() && path.is_dir())
            .ok_or_else(|| format!("Windows profile folder {name} is unavailable ({error})."))
    })
}

pub fn home(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    profile_folder(
        app.path().home_dir(),
        std::env::var_os("USERPROFILE").map(PathBuf::from),
        "USERPROFILE",
    )
}

pub fn data(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().or_else(|error| {
        profile_folder(
            Err(error),
            std::env::var_os("APPDATA").map(PathBuf::from),
            "APPDATA",
        )
        .map(|dir| dir.join(&app.config().identifier))
    })
}

fn guidance(detail: &str, installer: bool) -> (&'static str, &'static str) {
    if detail.contains("Windows profile folder") || detail == "unknown path" {
        return (
            "Windows couldn’t find a profile folder",
            "Check that your user folder and AppData are available, then reopen Oh My GUI.",
        );
    }
    if detail.starts_with("Missing app file") || detail.starts_with("Could not start the bundled") {
        return if installer {
            ("Setup couldn’t load its files", "Check your temporary folder and free disk space, then run a fresh copy of the installer.")
        } else {
            ("Oh My GUI couldn’t load its files", "Keep the runtime folder next to OhMyGUI.exe. Run the installer again to restore missing files.")
        };
    }
    if detail.contains("desktop backend") {
        return (
            "The local service didn’t start",
            "Close any other copy of the app or installer and try again. If this continues, rerun the Windows installer.",
        );
    }
    if installer {
        (
            "Setup couldn’t start",
            "Close the installer and run a fresh copy from a local folder.",
        )
    } else {
        (
            "Oh My GUI couldn’t start",
            "Close the app and reopen it. If this continues, run the Windows installer again.",
        )
    }
}

// The main window depends on Node. This page is embedded in the executable
// so it can also explain a missing or incomplete runtime.
pub fn show(app: &tauri::AppHandle, detail: &str, installer: bool) -> tauri::Result<()> {
    if app.get_webview_window("startup-error").is_some() {
        return Ok(());
    }
    let (title, help) = guidance(detail, installer);
    let colors = if installer {
        None
    } else {
        data(app)
            .ok()
            .and_then(|dir| std::fs::read(dir.join("startup-colors.json")).ok())
            .and_then(|bytes| serde_json::from_slice::<[String; 5]>(&bytes).ok())
    };
    let data = serde_json::json!([title, help, detail, colors]);
    let handle = app.clone();
    let window = WebviewWindowBuilder::new(
        app,
        "startup-error",
        WebviewUrl::App("startup-error.html".into()),
    )
    .title(title)
    .inner_size(480.0, 330.0)
    .resizable(false)
    .decorations(false)
    .center()
    .initialization_script(crate::notifications::language_script(app))
    .initialization_script(format!("window.startupFailure = {data};"))
    .on_navigation(move |url| {
        if url.path() == "/dismiss" {
            handle.exit(1);
        }
        url.path() == "/startup-error.html"
    })
    .build()?;
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
    crate::window_frame::apply(&window);
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { .. } = event {
            handle.exit(1);
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_fallback_requires_an_existing_absolute_directory() {
        let valid = std::env::temp_dir();
        let resolve = |path| profile_folder(Err(tauri::Error::UnknownPath), Some(path), "APPDATA");
        assert_eq!(resolve(valid.clone()).unwrap(), valid);
        assert!(resolve("relative".into()).unwrap_err().contains("APPDATA"));
        assert!(resolve(valid.join(uuid::Uuid::new_v4().to_string())).is_err());
    }

    #[test]
    fn recovery_depends_on_the_failed_component_and_launch_mode() {
        assert!(guidance("unknown path", false).1.contains("AppData"));
        assert!(guidance("Missing app file: node.exe", true)
            .1
            .contains("temporary"));
        assert!(guidance("Missing app file: node.exe", false)
            .1
            .contains("runtime"));
    }
}
