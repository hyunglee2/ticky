//! Updates: a while after start, and then every few hours, ask GitHub Releases whether a newer
//! ticky is out (latest.json, signed with the key whose public half is in tauri.conf.json).
//! When there is one, the corner logo's menu offers it ("ticky:update" tells the UI); choosing it
//! downloads the installer, checks its signature and runs it, which closes ticky and opens the
//! new version.

use std::{sync::Mutex, thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

const FIRST_CHECK: Duration = Duration::from_secs(30);
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// the newer version found, if any
#[derive(Default)]
pub struct UpdateState(Mutex<Option<String>>);

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        thread::sleep(FIRST_CHECK);
        loop {
            if let Some(version) = tauri::async_runtime::block_on(newer(&app)) {
                if let Ok(mut found) = app.state::<UpdateState>().0.lock() {
                    *found = Some(version.clone());
                }
                let _ = app.emit("ticky:update", version);
            }
            thread::sleep(EVERY);
        }
    });
}

async fn newer(app: &AppHandle) -> Option<String> {
    let update = app.updater().ok()?.check().await.ok()??;
    Some(update.version)
}

/// the newer version already found (the UI asks on start, in case it missed the event)
#[tauri::command]
pub fn update_version(app: AppHandle) -> Option<String> {
    app.state::<UpdateState>().0.lock().ok()?.clone()
}

/// 업데이트: fetch, verify and run the new installer. On Windows the installer takes over from here.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("이미 최신 버전이에요")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}
