//! Windows interactive removal runs from the temporary shell, without a Node backend.
use std::{
    env, fs,
    os::windows::{ffi::OsStrExt, process::CommandExt},
    path::PathBuf,
    process::Command,
    ptr::null_mut,
    sync::atomic::Ordering,
};
use tauri::{Manager, WebviewWindow};
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};

fn target() -> Result<PathBuf, String> {
    let programs = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or("Windows could not locate your application folder.")?
        .join("Programs");
    let requested = env::args_os().nth(2).ok_or("Missing application folder.")?;
    let directory = ["Oh My GUI", "omp"]
        .into_iter()
        .map(|name| programs.join(name))
        .find(|path| path.as_os_str() == requested)
        .ok_or("Unexpected application folder. Open Uninstall from Windows Settings.")?;
    let engine = directory.join("uninstall.exe");
    let invalid = "Windows could not verify the installation. Run setup again to repair it.";
    if !fs::symlink_metadata(&directory).is_ok_and(|m| m.is_dir())
        || !fs::symlink_metadata(&engine).is_ok_and(|m| m.is_file())
        || dunce::canonicalize(&directory).map_err(|_| invalid)? != directory
    {
        return Err(invalid.into());
    }
    let key: Vec<u16> = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Oh My GUI"
        .encode_utf16()
        .chain([0])
        .collect();
    let name: Vec<u16> = "UninstallString".encode_utf16().chain([0]).collect();
    let mut buffer = vec![0u16; 32768];
    let mut bytes = (buffer.len() * 2) as u32;
    // Read the per-user registration as UTF-16, including non-ASCII profile names.
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    let registered = &buffer[..buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len())];
    let path: Vec<u16> = engine.as_os_str().encode_wide().collect();
    let quoted = registered
        .strip_prefix(&[34])
        .and_then(|v| v.strip_suffix(&[34]));
    if result != 0 || quoted.unwrap_or(registered) != path.as_slice() {
        return Err(invalid.into());
    }
    Ok(directory)
}

fn remove() -> Result<(), String> {
    let directory = target()?;
    match crate::installer_shutdown::run(false) {
        Ok("closed") => {}
        Ok(_) => return Err("Save your work, quit Oh My GUI from the tray, then retry.".into()),
        Err(_) => return Err("Could not check running applications. Please retry.".into()),
    }
    let failure = "Windows could not finish removal. Close open app windows and retry.";
    let engine = env::current_exe()
        .map_err(|_| failure)?
        .with_file_name("remove-app.exe");
    fs::copy(directory.join("uninstall.exe"), &engine).map_err(|_| failure)?;
    // NSIS requires the unquoted _?= directory last. Running the temporary copy
    // in place makes status() wait for the real removal, including registration.
    let status = Command::new(&engine)
        .current_dir(engine.parent().ok_or(failure)?)
        .arg("/S")
        .raw_arg(format!("_?={}", directory.display()))
        .creation_flags(0x08000000)
        .status()
        .map_err(|_| failure)?;
    if !status.success()
        || ["OhMyGUI.exe", "uninstall.exe", "runtime/node.exe"]
            .iter()
            .any(|file| directory.join(file).try_exists().unwrap_or(true))
    {
        return Err(failure.into());
    }
    Ok(())
}

// Registered only by the dedicated --uninstaller process. The webview never
// supplies a path or command line.
#[tauri::command]
pub async fn removal_action(window: WebviewWindow, action: String) -> Result<String, String> {
    if window.label() != "main"
        || window.url().map_err(|e| e.to_string())?.host_str() != Some("tauri.localhost")
    {
        return Err("Uninstaller window required.".into());
    }
    let busy_state = window.state::<crate::InstallerBusy>();
    let busy = &busy_state.0;
    match action.as_str() {
        "ready" => crate::reveal_window(&window, "installer").map_err(|e| e.to_string())?,
        "drag" => window.start_dragging().map_err(|e| e.to_string())?,
        "close" if !busy.load(Ordering::SeqCst) => {
            window
                .state::<crate::InstallerCloseAllowed>()
                .0
                .store(true, Ordering::SeqCst);
            window.close().map_err(|e| e.to_string())?;
        }
        "check" => return target().map(|dir| dir.display().to_string()),
        "uninstall" if !busy.swap(true, Ordering::SeqCst) => {
            let result = tauri::async_runtime::spawn_blocking(remove).await;
            busy.store(false, Ordering::SeqCst);
            result.map_err(|e| e.to_string())??;
        }
        _ => return Err("This action is unavailable.".into()),
    }
    Ok(String::new())
}
