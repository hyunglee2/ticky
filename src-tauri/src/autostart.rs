//! 컴퓨터를 켜면 티키도 출근: start with Windows through the user's own Run key
//! (HKCU\…\Run, no admin rights). The installer's uninstaller removes the same value.
//!
//! Only an installed (release) build registers itself; a dev build would point Windows at
//! `target\debug`, so there the switch is shown but can't be turned on.
//!
//! The Microsoft Store build (feature "store") runs as an MSIX package, where a write to the Run key
//! never reaches Windows. There the package declares a StartupTask (msix/Package.appxmanifest) and
//! this turns that on and off; Windows uninstalls it along with the package.

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const VALUE: &str = "ticky";

#[derive(serde::Serialize)]
pub struct AutostartState {
    on: bool,
    /// false in a dev build
    available: bool,
}

#[tauri::command]
pub fn get_autostart() -> AutostartState {
    AutostartState { on: is_on(), available: !cfg!(debug_assertions) }
}

#[tauri::command]
pub fn set_autostart(on: bool) -> Result<AutostartState, String> {
    if !cfg!(debug_assertions) {
        write(on)?;
    }
    Ok(get_autostart())
}

/// the command line Windows runs at sign-in
#[cfg(not(feature = "store"))]
fn command() -> Option<String> {
    std::env::current_exe().ok().map(|p| format!("\"{}\"", p.display()))
}

#[cfg(all(windows, not(feature = "store")))]
fn is_on() -> bool {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN_KEY) else { return false };
    // only if it starts this copy (not one left from an older install somewhere else)
    match (key.get_value::<String, _>(VALUE), command()) {
        (Ok(v), Some(c)) => v.eq_ignore_ascii_case(&c),
        _ => false,
    }
}

#[cfg(all(windows, not(feature = "store")))]
fn write(on: bool) -> Result<(), String> {
    use winreg::{enums::{HKEY_CURRENT_USER, KEY_SET_VALUE}, RegKey};
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(RUN_KEY, KEY_SET_VALUE)
        .map_err(|e| e.to_string())?;
    if on {
        let cmd = command().ok_or("no exe path")?;
        key.set_value(VALUE, &cmd).map_err(|e| e.to_string())
    } else {
        match key.delete_value(VALUE) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

#[cfg(not(windows))]
fn is_on() -> bool {
    false
}

#[cfg(not(windows))]
fn write(_on: bool) -> Result<(), String> {
    Err("Windows only".into())
}

/// the StartupTask's id, as in msix/Package.appxmanifest
#[cfg(all(windows, feature = "store"))]
const TASK_ID: &str = "tickyStartup";

#[cfg(all(windows, feature = "store"))]
fn startup_task() -> windows::core::Result<windows::ApplicationModel::StartupTask> {
    windows::ApplicationModel::StartupTask::GetAsync(&windows::core::HSTRING::from(TASK_ID))?.join()
}

#[cfg(all(windows, feature = "store"))]
fn enabled(state: windows::ApplicationModel::StartupTaskState) -> bool {
    use windows::ApplicationModel::StartupTaskState as S;
    state == S::Enabled || state == S::EnabledByPolicy
}

/// WinRT waits on a thread of its own, not on the window's thread the command came in on
#[cfg(all(windows, feature = "store"))]
fn off_thread<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    std::thread::spawn(f).join().expect("startup task thread")
}

#[cfg(all(windows, feature = "store"))]
fn is_on() -> bool {
    off_thread(|| startup_task().and_then(|t| t.State()).map(enabled).unwrap_or(false))
}

#[cfg(all(windows, feature = "store"))]
fn write(on: bool) -> Result<(), String> {
    off_thread(move || {
        let task = startup_task().map_err(|e| e.to_string())?;
        if !on {
            return task.Disable().map_err(|e| e.to_string());
        }
        // turned off by the user in Windows settings (시작 앱): only they can turn it back on there
        let state = task.RequestEnableAsync().and_then(|op| op.join()).map_err(|e| e.to_string())?;
        if enabled(state) { Ok(()) } else { Err("Windows 설정 > 앱 > 시작 프로그램에서 ticky를 켜 주세요".into()) }
    })
}
