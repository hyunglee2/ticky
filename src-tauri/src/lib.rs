mod autostart;
mod fullscreen;
mod kis;
mod naver;
mod search;
mod updater;
mod yahoo;

use std::{sync::Mutex, thread, time::Duration};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WindowEvent,
};

/// Areas of the window (in logical px, `[left, top, width, height]`) that should catch the mouse:
/// the Tickies, toolbar and any open card or panel. Everywhere else clicks pass through.
#[derive(Default)]
struct HitRegions(Mutex<Vec<[f64; 4]>>);

#[tauri::command]
fn set_hit_regions(state: tauri::State<HitRegions>, rects: Vec<[f64; 4]>) {
    if let Ok(mut regions) = state.0.lock() {
        *regions = rects;
    }
}

/// Let clicks pass through the window, or not.
///
/// On Windows this flips only `WS_EX_TRANSPARENT` and keeps `WS_EX_LAYERED` on for good.
/// tao's `set_ignore_cursor_events` adds and removes both flags and forces a frame change,
/// which makes Windows re-render the transparent window: a visible flash every time the
/// cursor enters or leaves a Ticky. Windows reads `WS_EX_TRANSPARENT` on each hit test, so
/// flipping it alone takes effect at once with no repaint.
#[cfg(windows)]
fn set_click_through(window: &tauri::WebviewWindow, through: bool) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TRANSPARENT,
    };
    let Ok(hwnd) = window.hwnd() else { return false };
    let hwnd = hwnd.0 as _;
    // SAFETY: plain style read/write on our own top-level window handle
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let mut next = ex | WS_EX_LAYERED as isize;
        if through {
            next |= WS_EX_TRANSPARENT as isize;
        } else {
            next &= !(WS_EX_TRANSPARENT as isize);
        }
        if next != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
        }
    }
    true
}

#[cfg(not(windows))]
fn set_click_through(window: &tauri::WebviewWindow, through: bool) -> bool {
    window.set_ignore_cursor_events(through).is_ok()
}

/// Is the window's centre on any monitor? Windows can park windows far off-screen
/// (e.g. at -16384,-16256) around sleep, lock or display changes.
fn is_on_screen(window: &tauri::WebviewWindow) -> bool {
    let (Ok(pos), Ok(size), Ok(monitors)) =
        (window.outer_position(), window.outer_size(), window.available_monitors())
    else {
        return true; // can't tell: leave it alone
    };
    let cx = pos.x + size.width as i32 / 2;
    let cy = pos.y + size.height as i32 / 2;
    monitors.iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        cx >= p.x && cx < p.x + s.width as i32 && cy >= p.y && cy < p.y + s.height as i32
    })
}

/// Watch the cursor and let the window ignore mouse events unless it is over a hit region.
/// Every ~2 s also re-dock the window if it has ended up off-screen.
fn start_click_through(app: AppHandle) {
    thread::spawn(move || {
        let mut ignoring: Option<bool> = None;
        let mut tick: u32 = 0;
        loop {
            thread::sleep(Duration::from_millis(40));
            let Some(window) = app.get_webview_window("main") else { continue };
            tick = tick.wrapping_add(1);
            if tick % 50 == 0 && window.is_visible().unwrap_or(false) && !is_on_screen(&window) {
                let _ = dock_to_bottom(&app, None);
            }
            let (Ok(cursor), Ok(origin), Ok(scale)) =
                (app.cursor_position(), window.inner_position(), window.scale_factor())
            else {
                continue;
            };
            let x = (cursor.x - origin.x as f64) / scale;
            let y = (cursor.y - origin.y as f64) / scale;
            let over = app
                .state::<HitRegions>()
                .0
                .lock()
                .map(|r| r.iter().any(|[l, t, w, h]| x >= *l && x <= l + w && y >= *t && y <= t + h))
                .unwrap_or(true);
            let ignore = !over;
            if ignoring != Some(ignore) && set_click_through(&window, ignore) {
                ignoring = Some(ignore);
            }
        }
    });
}

/// Windows' "Text size" accessibility setting as a factor (1.0 = 100% … 2.25 = 225%).
/// WebView2 doesn't apply it to page text, so the UI reads it and scales its text itself.
#[tauri::command]
fn text_scale() -> f64 {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Accessibility") {
            if let Ok(percent) = key.get_value::<u32, _>("TextScaleFactor") {
                return (percent as f64 / 100.0).clamp(1.0, 2.25);
            }
        }
    }
    1.0 // not set = Windows default 100%
}

/// Show the window if hidden, hide it if shown.
fn toggle_window(app: &AppHandle) {
    // shown or hidden by hand: the full-screen watcher leaves it as the user put it
    app.state::<fullscreen::FullscreenHide>().forget();
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

/// Dock the window along the bottom of the screen, full width, just above the taskbar, so the
/// Tickies can wander the whole bottom edge. `height` is in logical px; `None` keeps the current one.
fn dock_to_bottom(app: &AppHandle, height: Option<f64>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window("main") else { return Ok(()) };
    // the monitor picked in the settings, if it's plugged in; otherwise the one it's on
    // (an off-screen window may have no current monitor: then the primary one)
    let chosen = app.state::<MonitorChoice>().0.lock().ok().and_then(|c| c.clone());
    let picked = chosen.and_then(|name| {
        window.available_monitors().ok()?.into_iter().find(|m| m.name().is_some_and(|n| *n == name))
    });
    let monitor = match picked {
        Some(m) => Some(m),
        None if is_on_screen(&window) => window.current_monitor()?,
        None => None,
    };
    let Some(monitor) = monitor.or(window.primary_monitor()?) else { return Ok(()) };
    let work = monitor.work_area();
    let h = match height {
        Some(h) => (h * monitor.scale_factor()).round().max(1.0) as u32,
        None => window.outer_size()?.height,
    };
    let h = h.min(work.size.height);
    window.set_size(PhysicalSize::new(work.size.width, h))?;
    window.set_position(PhysicalPosition::new(
        work.position.x,
        work.position.y + work.size.height as i32 - h as i32,
    ))?;
    Ok(())
}

/// Open the settings window in the middle of the screen (or bring it to the front if it's open).
/// A plain, framed window of its own: the Tickies' window is a transparent click-through strip,
/// which is no place for forms. Async so creating the window can't deadlock on Windows.
#[tauri::command]
async fn open_settings(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, "settings", tauri::WebviewUrl::App("index.html?view=settings".into()))
        .title("ticky 설정")
        .inner_size(600.0, 460.0)
        .min_inner_size(520.0, 400.0)
        .center()
        .focused(true)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// 괴롭히기: a transparent window over the whole screen (work area) the Tickies are on, where
/// one Ticky shows up big in the middle. Replaces any one already open. When it's gone,
/// "ticky:tease-closed" tells the Tickies' window to bring that Ticky back.
#[tauri::command]
async fn open_tease(app: AppHandle, symbol: String, mode: Option<String>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("tease") {
        let _ = w.destroy();
    }
    let main = app.get_webview_window("main").ok_or("no main window")?;
    let monitor = main.current_monitor().ok().flatten()
        .or(main.primary_monitor().ok().flatten())
        .ok_or("no monitor")?;
    let work = monitor.work_area();
    let scale = monitor.scale_factor();
    // symbols are plain tickers / codes; keep it that way in the URL
    let symbol: String = symbol.chars().filter(|c| c.is_ascii_alphanumeric() || ".-^=".contains(*c)).collect();
    // the same window hosts 꾸미기 (dress-up)
    let view = if mode.as_deref() == Some("dress") { "dress" } else { "tease" };
    let url = format!("index.html?view={view}&s={symbol}");
    let w = tauri::WebviewWindowBuilder::new(&app, "tease", tauri::WebviewUrl::App(url.into()))
        .title("ticky")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .inner_size(work.size.width as f64 / scale, work.size.height as f64 / scale)
        .position(work.position.x as f64 / scale, work.position.y as f64 / scale)
        .focused(true)
        .build()
        .map_err(|e| e.to_string())?;
    let handle = app.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::Destroyed = e {
            let _ = handle.emit("ticky:tease-closed", ());
        }
    });
    Ok(())
}

/// 인형뽑기 게임 방법: a transparent window over the whole screen the Tickies are on, with the popup
/// in the middle. A new window takes a while to load, so it's made ahead of time, hidden
/// (prepare_claw_intro), and only shown and hidden after that.
fn claw_intro_window(app: &AppHandle, count: u32) -> Result<tauri::WebviewWindow, String> {
    if let Some(w) = app.get_webview_window("clawintro") {
        return Ok(w);
    }
    let url = format!("index.html?view=clawintro&s={count}");
    tauri::WebviewWindowBuilder::new(app, "clawintro", tauri::WebviewUrl::App(url.into()))
        .title("ticky")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .inner_size(400.0, 300.0)
        .build()
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn prepare_claw_intro(app: AppHandle) -> Result<(), String> {
    claw_intro_window(&app, 0).map(|_| ())?;
    claw_clock_window(&app).map(|_| ())
}

/// 인형뽑기 미션 countdown: a small see-through window in the middle of the screen that the
/// mouse goes straight through and that never takes the focus (the game keeps the keys).
/// Made ahead of time with the 게임 방법 window, hidden in between.
fn claw_clock_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    if let Some(w) = app.get_webview_window("clawclock") {
        return Ok(w);
    }
    let w = tauri::WebviewWindowBuilder::new(app, "clawclock", tauri::WebviewUrl::App("index.html?view=clawclock".into()))
        .title("ticky")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .inner_size(CLOCK_SIZE, CLOCK_SIZE)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = w.set_ignore_cursor_events(true);
    Ok(w)
}
const CLOCK_SIZE: f64 = 170.0;

/// Show the countdown in the middle of the screen the Tickies are on, without focus. The page counts
/// down to `deadline` (ms since the epoch) on its own and draws nothing once it's past, so a late
/// or repeated call can't leave a stale clock up.
#[tauri::command]
async fn show_claw_clock(app: AppHandle, deadline: f64) -> Result<(), String> {
    let w = claw_clock_window(&app)?;
    let main = app.get_webview_window("main").ok_or("no main window")?;
    let monitor = main.current_monitor().ok().flatten()
        .or(main.primary_monitor().ok().flatten())
        .ok_or("no monitor")?;
    let work = monitor.work_area();
    let size = (CLOCK_SIZE * monitor.scale_factor()).round() as i32;
    let _ = w.set_size(PhysicalSize::new(size as u32, size as u32));
    let _ = w.set_position(PhysicalPosition::new(
        work.position.x + (work.size.width as i32 - size) / 2,
        work.position.y + (work.size.height as i32 - size) / 2,
    ));
    let _ = w.emit("ticky:claw-clock", deadline);
    // on top of the Tickies' window too (it comes to the front when it takes the keys), every second
    raise_quietly(&w);
    Ok(())
}

#[tauri::command]
fn hide_claw_clock(app: AppHandle) {
    if let Some(w) = app.get_webview_window("clawclock") {
        let _ = w.emit("ticky:claw-clock", 0.0); // (draws nothing, even if a late show puts it back up)
        let _ = w.hide();
    }
}

/// Cover the screen the Tickies are on and show the 게임 방법 (count: Tickies for the 미션, 0 = none).
#[tauri::command]
async fn show_claw_intro(app: AppHandle, count: u32) -> Result<(), String> {
    let w = claw_intro_window(&app, count)?;
    let main = app.get_webview_window("main").ok_or("no main window")?;
    let monitor = main.current_monitor().ok().flatten()
        .or(main.primary_monitor().ok().flatten())
        .ok_or("no monitor")?;
    let work = monitor.work_area();
    let _ = w.set_size(PhysicalSize::new(work.size.width, work.size.height));
    let _ = w.set_position(PhysicalPosition::new(work.position.x, work.position.y));
    let _ = w.emit("ticky:claw-intro", count);
    let _ = w.show();
    let _ = w.set_focus();
    Ok(())
}

/// 미션 성공: the same window, showing the results screen (clear: the round's numbers, passed through)
#[tauri::command]
async fn show_claw_clear(app: AppHandle, clear: serde_json::Value) -> Result<(), String> {
    let w = claw_intro_window(&app, 0)?;
    let main = app.get_webview_window("main").ok_or("no main window")?;
    let monitor = main.current_monitor().ok().flatten()
        .or(main.primary_monitor().ok().flatten())
        .ok_or("no monitor")?;
    let work = monitor.work_area();
    let _ = w.set_size(PhysicalSize::new(work.size.width, work.size.height));
    let _ = w.set_position(PhysicalPosition::new(work.position.x, work.position.y));
    let _ = w.emit("ticky:claw-clear", clear);
    let _ = w.show();
    let _ = w.set_focus();
    Ok(())
}

#[tauri::command]
fn hide_claw_intro(app: AppHandle) {
    if let Some(w) = app.get_webview_window("clawintro") {
        let _ = w.hide();
    }
}

/// First run: the market picker, in a small transparent window in the middle of the screen
/// (the Tickies' window is only a strip along the bottom).
#[tauri::command]
async fn open_welcome(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("welcome") {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, "welcome", tauri::WebviewUrl::App("index.html?view=welcome".into()))
        .title("ticky")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .resizable(false)
        .inner_size(820.0, 320.0) // room for the largest text size
        .center()
        .focused(true)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn close_welcome(app: AppHandle) {
    if let Some(w) = app.get_webview_window("welcome") {
        let _ = w.destroy();
    }
}

#[tauri::command]
fn close_tease(app: AppHandle) {
    if let Some(w) = app.get_webview_window("tease") {
        let _ = w.destroy();
    }
}

/// Open the KIS Developers portal (where the app key is issued) in the default browser.
#[tauri::command]
fn open_kis_portal() {
    #[cfg(windows)]
    let _ = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", "https://apiportal.koreainvestment.com"])
        .spawn();
}

/// Which monitor the Tickies live on (its system name, e.g. `\.DISPLAY2`); `None` = wherever
/// the window is (the primary monitor to begin with).
#[derive(Default)]
struct MonitorChoice(Mutex<Option<String>>);

#[derive(serde::Serialize)]
struct MonitorItem {
    name: String,
    primary: bool,
    width: u32,
    height: u32,
}

/// The monitors plugged in, left to right, for the settings' picker.
#[tauri::command]
fn list_monitors(app: AppHandle) -> Vec<MonitorItem> {
    let Some(window) = app.get_webview_window("main") else { return vec![] };
    let primary = window.primary_monitor().ok().flatten().and_then(|m| m.name().cloned());
    let mut list: Vec<_> = window.available_monitors().unwrap_or_default();
    list.sort_by_key(|m| (m.position().x, m.position().y));
    list.into_iter()
        .filter_map(|m| {
            let name = m.name()?.clone();
            let size = m.size();
            Some(MonitorItem { primary: primary.as_ref() == Some(&name), name, width: size.width, height: size.height })
        })
        .collect()
}

/// Move the Tickies to another monitor (or `None`: back to the primary one), keeping their height.
#[tauri::command]
fn set_monitor(app: AppHandle, name: Option<String>) {
    let Some(window) = app.get_webview_window("main") else { return };
    let height = match (window.outer_size(), window.scale_factor()) {
        (Ok(size), Ok(scale)) => Some(size.height as f64 / scale),
        _ => None,
    };
    let name = name.or_else(|| window.primary_monitor().ok().flatten().and_then(|m| m.name().cloned()));
    if let Ok(mut choice) = app.state::<MonitorChoice>().0.lock() {
        *choice = name;
    }
    let _ = dock_to_bottom(&app, height);
}

#[derive(serde::Serialize)]
struct LogoDrop {
    name: String,
    primary: bool,
}

/// The corner logo is being dragged: wait for the mouse button to come up (anywhere on any
/// screen, since the cursor soon leaves this strip), then say which monitor it was let go on.
/// `None` if that's the monitor the Tickies are on already (or nothing could be told).
#[tauri::command]
async fn await_logo_drop(app: AppHandle) -> Option<LogoDrop> {
    // the logo itself rides along under the cursor, in a tiny window of its own (the Tickies'
    // strip can't draw outside itself)
    if let Some(old) = app.get_webview_window("drag") {
        let _ = old.destroy();
    }
    let follower = tauri::WebviewWindowBuilder::new(&app, "drag", tauri::WebviewUrl::App("index.html?view=drag".into()))
        .title("ticky")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .inner_size(64.0, 64.0)
        .build()
        .ok();
    if let Some(w) = &follower {
        let _ = w.set_ignore_cursor_events(true);
    }
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let start = std::time::Instant::now();
        let mut shown = false;
        while mouse_held() && start.elapsed() < std::time::Duration::from_secs(30) {
            let place = follower.as_ref().and_then(|w| Some((w, handle.cursor_position().ok()?, w.outer_size().ok()?)));
            if let Some((w, cursor, size)) = place {
                // the logo's middle on the cursor
                let _ = w.set_position(PhysicalPosition::new(
                    cursor.x as i32 - size.width as i32 / 2,
                    cursor.y as i32 - size.height as i32 / 2,
                ));
                if !shown {
                    show_quietly(w);
                    shown = true;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(12));
        }
        if let Some(w) = follower {
            let _ = w.destroy();
        }
        let window = handle.get_webview_window("main")?;
        let cursor = handle.cursor_position().ok()?;
        let target = window.available_monitors().ok()?.into_iter().find(|m| {
            let (p, s) = (m.position(), m.size());
            cursor.x >= p.x as f64 && cursor.x < p.x as f64 + s.width as f64
                && cursor.y >= p.y as f64 && cursor.y < p.y as f64 + s.height as f64
        })?;
        let name = target.name()?.clone();
        let here = window.current_monitor().ok().flatten().and_then(|m| m.name().cloned());
        if here.as_ref() == Some(&name) {
            return None;
        }
        let primary = window.primary_monitor().ok().flatten().and_then(|m| m.name().cloned());
        Some(LogoDrop { primary: primary.as_ref() == Some(&name), name })
    })
    .await
    .ok()
    .flatten()
}

/// Show a window and put it on top of the other always-on-top windows, without taking the focus.
#[cfg(windows)]
fn raise_quietly(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    };
    let Ok(hwnd) = window.hwnd() else { return };
    // SAFETY: re-stacking our own top-level window
    unsafe {
        SetWindowPos(hwnd.0 as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }
}

#[cfg(not(windows))]
fn raise_quietly(window: &tauri::WebviewWindow) {
    let _ = window.show();
}

/// Show a window without taking the focus from whatever has it.
#[cfg(windows)]
fn show_quietly(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
    let Ok(hwnd) = window.hwnd() else { return };
    // SAFETY: showing our own top-level window
    unsafe {
        ShowWindow(hwnd.0 as _, SW_SHOWNOACTIVATE);
    }
}

#[cfg(not(windows))]
fn show_quietly(window: &tauri::WebviewWindow) {
    let _ = window.show();
}

/// Is either mouse button down? (Asked of the system, so it works outside this window too.)
#[cfg(windows)]
fn mouse_held() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // SAFETY: reads the button state, nothing else
    unsafe { (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0 || (GetAsyncKeyState(VK_RBUTTON as i32) as u16 & 0x8000) != 0 }
}

#[cfg(not(windows))]
fn mouse_held() -> bool {
    false
}

/// 인형뽑기 keys, asked of the system: the Tickies' window often doesn't have the keyboard focus
/// (Windows keeps it with the app the user was in), so the page can't count on key events.
#[derive(serde::Serialize, Default)]
struct ClawKeys {
    left: bool,
    right: bool,
    /// Space, Enter or ↓
    drop: bool,
    quit: bool,
}

#[tauri::command]
fn claw_keys() -> ClawKeys {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            GetAsyncKeyState, VK_DOWN, VK_ESCAPE, VK_LEFT, VK_RETURN, VK_RIGHT, VK_SPACE,
        };
        // SAFETY: reads key states, nothing else
        let down = |k: u16| unsafe { (GetAsyncKeyState(k as i32) as u16 & 0x8000) != 0 };
        ClawKeys {
            left: down(VK_LEFT),
            right: down(VK_RIGHT),
            drop: down(VK_SPACE) || down(VK_RETURN) || down(VK_DOWN),
            quit: down(VK_ESCAPE),
        }
    }
    #[cfg(not(windows))]
    ClawKeys::default()
}

/// 인형뽑기 starting: try to take the keyboard focus, so the arrow keys don't also go to the app behind
#[tauri::command]
fn claw_focus(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_focus();
    }
}

/// 티키 종료: from the corner logo's menu (the tray menu has the same)
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Called by the UI whenever what's on screen needs a different height (cards, panels, size setting).
#[tauri::command]
fn dock_bottom(app: AppHandle, height: f64) {
    let _ = dock_to_bottom(&app, Some(height));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // one ticky at a time: launching it again just brings the Tickies forward
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
            }
        }))
        .manage(HitRegions::default())
        .manage(MonitorChoice::default())
        .manage(fullscreen::FullscreenHide::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(kis::KisState::default())
        .manage(naver::UsCodes::default())
        .manage(updater::UpdateState::default())
        .invoke_handler(tauri::generate_handler![
            set_hit_regions,
            text_scale,
            dock_bottom,
            list_monitors,
            set_monitor,
            await_logo_drop,
            quit_app,
            claw_keys,
            claw_focus,
            prepare_claw_intro,
            show_claw_intro,
            show_claw_clear,
            hide_claw_intro,
            show_claw_clock,
            hide_claw_clock,
            autostart::get_autostart,
            autostart::set_autostart,
            open_settings,
            open_tease,
            close_tease,
            open_welcome,
            open_kis_portal,
            fullscreen::set_fullscreen_hide,
            close_welcome,
            yahoo::fetch_yahoo_quotes,
            kis::fetch_kis_quotes,
            kis::kis_status,
            kis::kis_connect,
            kis::kis_disconnect,
            naver::fetch_naver_quotes,
            naver::fetch_naver_us_quotes,
            search::search_stocks,
            updater::update_version,
            updater::install_update
        ])
        .setup(|app| {
            let toggle = MenuItem::with_id(app, "toggle", "보이기 / 숨기기", true, None::<&str>)?;
            let reset = MenuItem::with_id(app, "reset", "위치 초기화", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&toggle, &reset, &quit])?;

            let mut tray = TrayIconBuilder::with_id("ticky-tray")
                .tooltip("ticky")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle" => toggle_window(app),
                    "reset" => {
                        let _ = dock_to_bottom(app, None);
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            dock_to_bottom(app.handle(), None)?;
            start_click_through(app.handle().clone());
            fullscreen::start(app.handle().clone());
            // the Store build is updated by the Store
            #[cfg(not(feature = "store"))]
            updater::start(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
