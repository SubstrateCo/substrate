//! The user's desktop in the first half: a browser window with tabs, a terminal window,
//! notification toasts, the app switcher, the cursor, and the stress effects.
use crate::cast::Person;
use crate::kit::{self, CursorKind, MEDIUM, REGULAR, SANS, SEMIBOLD};
use fframes::{FFramesContext, Svgr};

/// Windows are drawn at this scale of their logical pixels.
pub const S: f32 = 1.6;
/// Top-left of the browser window on the desktop.
pub const BROWSER: (f32, f32) = (110.0, 50.0);
/// Top-left of the terminal window on the desktop.
pub const TERMINAL: (f32, f32) = (210.0, 130.0);

/// A point of the browser chrome (tabs, address bar) on the desktop.
pub fn chrome(p: (f32, f32)) -> (f32, f32) {
    (BROWSER.0 + p.0 * S, BROWSER.1 + p.1 * S)
}

/// A point of the web page in the browser on the desktop.
pub fn page(p: (f32, f32)) -> (f32, f32) {
    (BROWSER.0 + p.0 * S, BROWSER.1 + (p.1 + kit::BROWSER_CHROME_H) * S)
}

/// A point of the terminal window on the desktop.
pub fn term(p: (f32, f32)) -> (f32, f32) {
    (TERMINAL.0 + p.0 * S, TERMINAL.1 + p.1 * S)
}

pub fn wallpaper<'a>() -> Svgr<'a> {
    fframes::svgr!(<g>
        <defs>
            <radialGradient id="desk-glow" cx="0.3" cy="0.2" r="0.9">
                <stop offset="0" stop-color="#1b2230" />
                <stop offset="0.55" stop-color="#0e1117" />
                <stop offset="1" stop-color="#07080a" />
            </radialGradient>
        </defs>
        <rect x="-1920" y="-1080" width="5760" height="3240" fill="#07080a" />
        <rect x="0" y="0" width="1920" height="1080" fill="url(#desk-glow)" />
    </g>)
}

/// A window at `origin`, scaled, with `dim` (0.0 to 1.0) darkening it when it is behind.
pub fn place<'a>(id: &str, origin: (f32, f32), dim: f32, content: Svgr<'a>) -> Svgr<'a> {
    let shade = (dim > 0.01).then(|| {
        fframes::svgr!(<rect x="0" y="0" width={kit::WIN_W} height={kit::WIN_H} rx="10" fill="#000000" fill-opacity={dim * 0.5} />)
    });
    fframes::svgr!(<g transform={format!("translate({} {}) scale({S})", origin.0, origin.1)}>
        {kit::window(id, content)}
        {shade}
    </g>)
}

/// An empty page while a site loads: dark, with a thin progress bar under the address bar.
pub fn loading_page<'a>(progress: f32) -> Svgr<'a> {
    fframes::svgr!(<g>
        <rect width={kit::PAGE_W} height={kit::PAGE_H} fill="#17181a" />
        <rect x="0" y="0" width={(kit::PAGE_W * progress).max(0.5)} height="2" fill="#7aaeef" />
    </g>)
}

/// The start page of a new tab.
pub fn new_tab_page<'a>() -> Svgr<'a> {
    fframes::svgr!(<g>
        <rect width={kit::PAGE_W} height={kit::PAGE_H} fill="#17181a" />
        <rect x="300" y="190" width="400" height="36" rx="18" fill="#232528" />
        <rect x="320" y="205" width="150" height="6" rx="3" fill="#3a3d41" />
    </g>)
}

/// What a notification is about. It sets the app label and the accent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToastKind {
    /// A chat message from a teammate.
    Chat,
    /// An email. `bad` news is red, good news is green.
    MailBad,
    MailGood,
    /// A calendar reminder.
    Reminder,
}

/// One system notification, drawn in screen space at the top right.
#[derive(Debug, Clone)]
pub struct Toast {
    pub kind: ToastKind,
    /// The sender's avatar, for chat and mail from people in the cast.
    pub who: Option<Person>,
    pub title: String,
    pub text: String,
    /// 0.0 hidden to 1.0 shown.
    pub show: f32,
    /// Slot from the top; fractional while the stack moves.
    pub slot: f32,
}

/// Top of the first toast: below the clock and the mode pill.
const TOAST_TOP: f32 = 104.0;

pub fn toasts<'a>(ctx: &FFramesContext<'a, '_>, toasts: &[Toast]) -> Svgr<'a> {
    let items: Vec<Svgr> = toasts
        .iter()
        .filter(|toast| toast.show > 0.001)
        .map(|toast| {
            let (w, h) = (540.0, 108.0);
            let x = 1920.0 - 28.0 - w + (1.0 - toast.show) * (w + 60.0);
            let y = TOAST_TOP + toast.slot * (h + 14.0);
            let (app, accent) = match toast.kind {
                ToastKind::Chat => ("Slack", "#8b8e93"),
                ToastKind::MailBad => ("Mail", "#ff6467"),
                ToastKind::MailGood => ("Mail", "#5bc99e"),
                ToastKind::Reminder => ("Calendar", "#f3b94c"),
            };
            let mut text = toast.text.clone();
            while text.chars().count() > 4 && kit::tw(ctx, &text, 24.0, REGULAR) > w - 128.0 {
                text.pop();
            }
            if text.len() < toast.text.len() {
                text.push('…');
            }
            let icon = match toast.who {
                Some(who) => kit::avatar(ctx, &who, 22.0, 24.0, 60.0, 14.0),
                None => fframes::svgr!(<g>
                    <rect x="22" y="24" width="60" height="60" rx="14" fill={accent} fill-opacity="0.18" />
                    <rect x="38" y="42" width="28" height="26" rx="5" fill="none" stroke={accent} stroke-width="3" />
                    <path d="M38 51 h28 M45 37 v8 M59 37 v8" stroke={accent} stroke-width="3" stroke-linecap="round" fill="none" />
                </g>),
            };
            let strong = toast.kind != ToastKind::Chat;
            fframes::svgr!(<g transform={format!("translate({x} {y})")} opacity={toast.show.min(1.0)}>
                <rect x="-4" y="6" width={w + 8.0} height={h} rx="24" fill="#000000" fill-opacity="0.35" />
                <rect x="0" y="0" width={w} height={h} rx="22" fill="#26282c" stroke={if strong { accent } else { "#ffffff" }} stroke-opacity={if strong { 0.75 } else { 0.14 }} stroke-width={if strong { 2.5 } else { 1.5 }} />
                {icon}
                <text x="100" y="46" font-family={SANS} font-weight={SEMIBOLD} font-size="25" fill="#f2f3f4">{toast.title.clone()}</text>
                <text x={w - 24.0} y="44" text-anchor="end" font-family={SANS} font-weight={MEDIUM} font-size="19" fill={accent}>{app}</text>
                <text x="100" y="82" font-family={SANS} font-weight={REGULAR} font-size="24" fill="#c3c5c8">{text}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>{items}</g>)
}

/// Which telling of the day this is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    OldWay,
    Rewind,
    Substrate,
}

/// "9:02 AM" for minutes since midnight.
pub fn clock_label(minutes: f32) -> String {
    let total = minutes.round().max(0.0) as u32;
    let (hour, minute) = ((total / 60) % 24, total % 60);
    let shown = match hour % 12 {
        0 => 12,
        other => other,
    };
    format!("{shown}:{minute:02} {}", if hour < 12 { "AM" } else { "PM" })
}

/// The day's clock in one pill at the top right of the screen: a mark for which telling
/// this is, then the time. The clock is the timeline of the story: the same day is told
/// twice. `label` (0.0 to 1.0) opens the pill to name the telling, at the start of each.
pub fn hud<'a>(ctx: &FFramesContext<'a, '_>, minutes: f32, mode: Mode, show: f32, label: f32) -> Svgr<'a> {
    if show <= 0.001 {
        return Svgr::empty();
    }
    let (name, dot) = match mode {
        Mode::OldWay => ("the old way", "#ff6467"),
        Mode::Rewind => ("rewind", "#f3b94c"),
        Mode::Substrate => ("with Substrate", "#7aaeef"),
    };
    let clock = clock_label(minutes);
    let label = label.clamp(0.0, 1.0);
    let clock_w = kit::tw(ctx, "12:00 PM", 30.0, SEMIBOLD);
    let name_w = (kit::tw(ctx, name, 26.0, MEDIUM) + 34.0) * label;
    let pill_w = 62.0 + clock_w + 28.0 + name_w;
    let x = 1920.0 - 28.0 - pill_w;
    let marker = if mode == Mode::Rewind {
        fframes::svgr!(<path d={format!("M{} 60 l13 -9 v18 Z M{} 60 l13 -9 v18 Z", x + 20.0, x + 36.0)} fill={dot} />)
    } else {
        fframes::svgr!(<circle cx={x + 34.0} cy="60" r="8" fill={dot} />)
    };
    let name_x = x + 62.0 + clock_w + 26.0;
    fframes::svgr!(<g opacity={show}>
        <rect x={x} y="32" width={pill_w} height="56" rx="28" fill="#17181a" fill-opacity="0.94" stroke={dot} stroke-opacity="0.5" stroke-width="1.5" />
        {marker}
        <text x={x + 62.0 + clock_w / 2.0} y="71" text-anchor="middle" font-family={SANS} font-weight={SEMIBOLD} font-size="30" fill="#f2f3f4">{clock}</text>
        <g opacity={((label - 0.5) * 2.0).clamp(0.0, 1.0)}>
            <rect x={name_x - 14.0} y="46" width="1.5" height="28" fill="#ffffff" fill-opacity="0.2" />
            <text x={name_x} y="69" font-family={SANS} font-weight={MEDIUM} font-size="26" fill="#c9cbce">{name}</text>
        </g>
    </g>)
}

/// How open the pill's label is at `t` seconds into a telling: open at first, then it
/// closes to the mark and the clock.
pub fn hud_label(t: f32) -> f32 {
    1.0 - kit::smooth(t, 2.6, 3.3)
}

/// Tape-rewind streaks over the picture, `phase` moving with time.
pub fn rewind_streaks<'a>(strength: f32, phase: f32) -> Svgr<'a> {
    if strength <= 0.001 {
        return Svgr::empty();
    }
    let bands: Vec<Svgr> = (0..7)
        .map(|i| {
            let y = ((phase * (0.7 + i as f32 * 0.23) + i as f32 * 0.171).fract()) * 1160.0 - 40.0;
            let h = 6.0 + (i % 3) as f32 * 14.0;
            fframes::svgr!(<rect x="0" y={y} width="1920" height={h} fill="#ffffff" opacity={0.05 + (i % 2) as f32 * 0.06} />)
        })
        .collect();
    fframes::svgr!(<g opacity={strength}>
        <rect x="0" y="0" width="1920" height="1080" fill="#0b1422" opacity="0.28" />
        {bands}
    </g>)
}

/// The app switcher in the middle of the screen. `selected` 0 = browser, 1 = terminal.
pub fn switcher<'a>(show: f32, selected: usize) -> Svgr<'a> {
    if show <= 0.001 {
        return Svgr::empty();
    }
    let sel_x = if selected == 0 { 772.0 } else { 972.0 };
    fframes::svgr!(<g opacity={show}>
        <rect x="740" y="430" width="440" height="220" rx="40" fill="#1d1f22" fill-opacity="0.94" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2" />
        <rect x={sel_x} y="452" width="176" height="176" rx="30" fill="#ffffff" fill-opacity="0.12" />
        // browser
        <rect x="800" y="480" width="120" height="120" rx="28" fill="#2b5fb8" />
        <circle cx="860" cy="540" r="34" fill="none" stroke="#ffffff" stroke-width="6" />
        <path d="M826 540 h68 M860 506 c-18 20 -18 48 0 68 M860 506 c18 20 18 48 0 68" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" />
        // terminal
        <rect x="1000" y="480" width="120" height="120" rx="28" fill="#111214" stroke="#ffffff" stroke-opacity="0.25" stroke-width="2" />
        <path d="M1030 518 l22 22 l-22 22 M1064 566 h28" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" />
    </g>)
}

/// The red pressure at the edges of the screen, `stress` 0.0 to 1.0.
pub fn vignette<'a>(stress: f32, pulse: f32) -> Svgr<'a> {
    if stress <= 0.005 {
        return Svgr::empty();
    }
    // Slow start: the red is barely there until the pile-up.
    let strength = (stress.powf(1.6) * (0.82 + 0.18 * pulse)).min(1.0);
    fframes::svgr!(<g>
        <defs>
            <radialGradient id="stress-vignette" cx="0.5" cy="0.5" r="0.75">
                <stop offset="0" stop-color="#ff1f2d" stop-opacity="0" />
                <stop offset="0.45" stop-color="#ff1f2d" stop-opacity="0.04" />
                <stop offset="0.8" stop-color="#e00b1c" stop-opacity="0.5" />
                <stop offset="1" stop-color="#8f0010" stop-opacity="0.92" />
            </radialGradient>
        </defs>
        <rect x="0" y="0" width="1920" height="1080" fill="url(#stress-vignette)" opacity={strength} />
        <rect x="0" y="0" width="1920" height="1080" fill="#ff1f2d" opacity={strength * strength * 0.1} />
    </g>)
}

/// Camera transform: the desktop point `center` goes to the middle of the screen at `zoom`.
/// The view never leaves the desktop.
pub fn camera(center: (f32, f32), zoom: f32, shake: (f32, f32)) -> String {
    let zoom = zoom.max(1.0);
    let half = (960.0 / zoom, 540.0 / zoom);
    let cx = center.0.clamp(half.0, 1920.0 - half.0);
    let cy = center.1.clamp(half.1, 1080.0 - half.1);
    format!("translate({} {}) scale({zoom})", 960.0 - cx * zoom + shake.0, 540.0 - cy * zoom + shake.1)
}

pub fn cursor<'a>(x: f32, y: f32, kind: CursorKind, press: f32) -> Svgr<'a> {
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale(1.7)")}>
        {kit::cursor_with(kind, 0.0, 0.0, press)}
    </g>)
}
