use std::{fs, io::Write, path::Path};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const LOCALES: [&str; 6] = ["en", "de", "zh-CN", "ru", "es", "fr"];

fn language(app: &AppHandle) -> Option<String> {
    let path = app.path().app_data_dir().ok()?.join("interface-language");
    fs::read_to_string(path).ok().filter(|value| LOCALES.contains(&value.as_str()))
}

// WebView origins differ between the installer, app and uninstaller.
pub fn language_script(app: &AppHandle) -> String {
    format!("window.__OMG_LANGUAGE__={};", json!(language(app)))
}

#[tauri::command]
pub fn set_interface_language(window: tauri::WebviewWindow, app: AppHandle, language: String) -> Result<(), String> {
    if window.label() != "main" { return Err("Main window required".into()); }
    if !LOCALES.contains(&language.as_str()) { return Err("Unsupported language".into()); }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).and_then(|_| fs::write(dir.join("interface-language"), language))
        .map_err(|e| e.to_string())
}

fn set_enabled(path: &Path, enabled: bool) -> std::io::Result<()> {
    if enabled {
        if let Some(directory) = path.parent() {
            fs::create_dir_all(directory)?;
        }
        fs::File::create(path)?;
    } else if let Err(error) = fs::remove_file(path) {
        if error.kind() != std::io::ErrorKind::NotFound {
            return Err(error);
        }
    }
    Ok(())
}

fn reply(app: &AppHandle, data: Value) {
    if let Ok(mut child) = app.state::<crate::Backend>().child.lock() {
        if let Some(input) = child.stdin.as_mut() {
            let _ = writeln!(input, "notification {data}");
        }
    }
}

pub fn dispatch(app: &AppHandle, value: Value) {
    #[cfg(windows)]
    if value["kind"] == "working" {
        #[link(name = "kernel32")]
        extern "system" { fn SetThreadExecutionState(flags: u32) -> u32; }
        // ES_SYSTEM_REQUIRED resets only the idle sleep timer, leaving the display alone.
        unsafe { SetThreadExecutionState(1); }
        return;
    }
    let Ok(path) = app
        .path()
        .app_data_dir()
        .map(|dir| dir.join("agent-notifications"))
    else {
        if let Some(id) = value["id"].as_str() {
            reply(
                app,
                json!({ "id": id, "error": "Could not locate desktop preferences." }),
            );
        }
        return;
    };
    if let Some(id) = value["id"].as_str().map(str::to_owned) {
        let enabled = value["enabled"].as_bool();
        let handle = app.clone();
        platform::permission(enabled == Some(true), move |permission| {
            if let Some(enabled) = enabled {
                if (!enabled || permission == "granted") && set_enabled(&path, enabled).is_err() {
                    reply(
                        &handle,
                        json!({ "id": id, "error": "Could not save notification preferences." }),
                    );
                    return;
                }
            }
            reply(
                &handle,
                json!({
                    "id": id,
                    "enabled": path.is_file() && permission == "granted",
                    "permission": permission,
                }),
            );
        });
        return;
    }

    let messages = match language(app).as_deref() {
        Some("de") => ["Der Agent ist fertig.", "Ein Chat wartet auf deine Antwort. Öffne das Menü im Infobereich.", "Der Agent hat wegen eines Fehlers angehalten. Details findest du in Oh My GUI."],
        Some("zh-CN") => ["智能体已完成本轮任务。", "有对话需要你回复，请打开托盘菜单查看。", "任务因错误而中止。请打开 Oh My GUI 查看详情。"],
        Some("ru") => ["Агент завершил работу.", "В чате нужен ваш ответ. Откройте меню в трее.", "Работа остановлена из-за ошибки. Откройте Oh My GUI для просмотра подробностей."],
        Some("es") => ["El agente ha terminado su turno.", "Un chat necesita tu respuesta. Abre el menú de la bandeja del sistema.", "El agente se ha detenido por un error. Abre Oh My GUI para ver los detalles."],
        Some("fr") => ["L’agent a terminé son tour.", "Une conversation attend votre réponse. Ouvrez le menu de la zone de notification.", "Une erreur a interrompu le tour. Ouvrez Oh My GUI pour en savoir plus."],
        _ => ["The agent finished a turn.", "A chat needs your input. Open the tray to find it.", "A turn stopped with an error. Open Oh My GUI to review it."],
    };
    let body = match value["kind"].as_str() {
        Some("turn-complete") => messages[0],
        Some("question") => messages[1],
        Some("permission") => match language(app).as_deref() {
            Some("de") => "Ein Chat wartet auf deine Freigabe. Öffne das Menü im Infobereich.",
            Some("zh-CN") => "有对话正在等待你的批准，请打开托盘菜单查看。",
            Some("ru") => "В чате требуется ваше разрешение. Откройте меню в трее.",
            Some("es") => "Un chat necesita tu aprobación. Abre el menú de la bandeja del sistema.",
            Some("fr") => "Une conversation attend votre autorisation. Ouvrez le menu de la zone de notification.",
            _ => "A chat needs your approval. Open the tray to review it.",
        },
        Some("turn-failed") => messages[2],
        _ => return,
    };
    let focused = app.get_webview_window("main").is_some_and(|window| {
        window.is_visible().unwrap_or(false)
            && !window.is_minimized().unwrap_or(false)
            && window.is_focused().unwrap_or(false)
    });
    if path.is_file() && (!focused || value["backgroundChat"] == true) {
        platform::show(app, body, value["sound"] == true);
        #[cfg(windows)]
        if !focused && value["taskbar"] != false {
            if let Some(window) = app.get_webview_window("main") {
                if window.is_visible().unwrap_or(false) {
                    let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
                }
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::AppHandle;
    use tauri_plugin_notification::NotificationExt;

    pub fn permission(_request: bool, done: impl FnOnce(&'static str)) {
        done("granted");
    }

    pub fn show(app: &AppHandle, body: &str, sound: bool) {
        let mut notification = app
            .notification()
            .builder()
            .title("Oh My GUI")
            .body(body);
        if sound {
            notification = notification.sound(if cfg!(windows) { "Default" } else { "message-new-instant" });
        }
        if let Err(error) = notification.show() {
            eprintln!("Could not send desktop notification: {error}");
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::AppHandle;
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSBundle, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent,
        UNNotificationRequest, UNNotificationSound, UNUserNotificationCenter,
    };

    pub fn permission(request: bool, done: impl Fn(&'static str) + 'static) {
        if NSBundle::mainBundle().bundleIdentifier().is_none() {
            done("unavailable");
            return;
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        if request {
            let callback = RcBlock::new(
                move |allowed: Bool, error: *mut objc2_foundation::NSError| {
                    done(if !error.is_null() {
                        "unavailable"
                    } else if allowed.as_bool() {
                        "granted"
                    } else {
                        "denied"
                    });
                },
            );
            center.requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
                &callback,
            );
        } else {
            let callback = RcBlock::new(
                move |settings: std::ptr::NonNull<
                    objc2_user_notifications::UNNotificationSettings,
                >| {
                    let status = unsafe { settings.as_ref() }.authorizationStatus();
                    done(match status {
                        UNAuthorizationStatus::Authorized | UNAuthorizationStatus::Provisional => {
                            "granted"
                        }
                        UNAuthorizationStatus::NotDetermined => "prompt",
                        _ => "denied",
                    });
                },
            );
            center.getNotificationSettingsWithCompletionHandler(&callback);
        }
    }

    pub fn show(_app: &AppHandle, body: &'static str, sound: bool) {
        permission(false, move |permission| {
            if permission != "granted" {
                return;
            }
            let content = UNMutableNotificationContent::new();
            content.setTitle(&NSString::from_str("Oh My GUI"));
            content.setBody(&NSString::from_str(body));
            if sound {
                content.setSound(Some(&UNNotificationSound::defaultSound()));
            }
            let id = NSString::from_str(&uuid::Uuid::new_v4().to_string());
            let request =
                UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
            UNUserNotificationCenter::currentNotificationCenter()
                .addNotificationRequest_withCompletionHandler(&request, None);
        });
    }
}
