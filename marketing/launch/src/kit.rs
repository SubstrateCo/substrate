//! Shared drawing kit for every wireframe: fonts, text measuring, avatars, window chrome.
//!
//! Units: every app draws in LOGICAL pixels, close to real CSS pixels of the real app.
//! The video scales windows up (about 1.6x to 1.9x), so 14 px text here is ~24 px on screen.
use crate::cast::Person;
use fframes::{FFramesContext, FontStretch, FontStyle, Svgr};

pub const SANS: &str = "Geist";
pub const MONO: &str = "Geist Mono";

/// Font weights that exist in `media/`. Use only these numbers.
pub const REGULAR: u16 = 400;
pub const MEDIUM: u16 = 500;
pub const SEMIBOLD: u16 = 600;
pub const BOLD: u16 = 700;

/// A whole app window (terminal, Substrate): the app draws its own title bar.
pub const WIN_W: f32 = 1000.0;
pub const WIN_H: f32 = 562.0;
/// The browser chrome above a web app (tab strip + address bar).
pub const BROWSER_CHROME_H: f32 = 60.0;
/// The page area of a web app inside the browser window.
pub const PAGE_W: f32 = WIN_W;
pub const PAGE_H: f32 = WIN_H - BROWSER_CHROME_H;
/// The Substrate window. It fills the whole video frame at 1.6x.
pub const SUB_W: f32 = 1200.0;
pub const SUB_H: f32 = 675.0;

/// Width of `text` in logical pixels, measured with the real font. Works for any size,
/// including fractional ones. Falls back to an estimate if the font is missing.
pub fn tw(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16) -> f32 {
    measure(ctx, SANS, text, size, weight)
}

/// Same as [`tw`] for the monospace font.
pub fn tw_mono(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16) -> f32 {
    measure(ctx, MONO, text, size, weight)
}

fn measure(ctx: &FFramesContext<'_, '_>, family: &str, text: &str, size: f32, weight: u16) -> f32 {
    // Measure at a large size and scale down: glyph widths are whole pixels.
    const AT: usize = 200;
    let face = ctx
        .font_source
        .and_then(|fonts| fonts.resolve_font(family, weight, FontStyle::Normal, FontStretch::Normal));
    let Some(face) = face else {
        return text.chars().count() as f32 * size * 0.55;
    };
    let width: usize = text
        .chars()
        .map(|ch| face.resolve_char_width(AT, ch).unwrap_or(AT / 2))
        .sum();
    width as f32 * size / AT as f32
}

/// Word-wraps `text` into lines no wider than `max_width`.
pub fn wrap(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16, max_width: f32) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    for word in text.split(' ') {
        let candidate = if line.is_empty() { word.to_owned() } else { format!("{line} {word}") };
        if !line.is_empty() && tw(ctx, &candidate, size, weight) > max_width {
            lines.push(std::mem::take(&mut line));
            line = word.to_owned();
        } else {
            line = candidate;
        }
    }
    if !line.is_empty() {
        lines.push(line);
    }
    lines
}

/// The first part of `text` for a typing animation. `progress` runs 0.0 to 1.0.
pub fn typed(text: &str, progress: f32) -> &str {
    let total = text.chars().count();
    let shown = (total as f32 * progress.clamp(0.0, 1.0)).round() as usize;
    match text.char_indices().nth(shown) {
        Some((index, _)) => &text[..index],
        None => text,
    }
}

/// 0.0 to 1.0 as `t` goes from `start` to `end`, clamped. Linear; use for typing and reveals.
pub fn span(t: f32, start: f32, end: f32) -> f32 {
    if end <= start {
        return if t >= start { 1.0 } else { 0.0 };
    }
    ((t - start) / (end - start)).clamp(0.0, 1.0)
}

/// Smooth 0.0 to 1.0 (ease in and out) as `t` goes from `start` to `end`.
pub fn smooth(t: f32, start: f32, end: f32) -> f32 {
    let p = span(t, start, end);
    p * p * (3.0 - 2.0 * p)
}

/// Fast start, soft landing (ease out) as `t` goes from `start` to `end`.
pub fn ease_out(t: f32, start: f32, end: f32) -> f32 {
    let p = 1.0 - span(t, start, end);
    1.0 - p * p * p
}

/// Avatar images are head-and-shoulders portraits. They are enlarged by this factor so the
/// face fills the small circle. Use 1.0 for images that are already cropped to the face.
pub const AVATAR_ZOOM: f32 = 1.55;
/// Where the face sits in the image from top (0.0) to bottom (1.0); the zoom keeps it in view.
pub const AVATAR_FACE_Y: f32 = 0.34;

/// A person's avatar: their image from `media/` when `Person::avatar` is set, otherwise
/// initials on their color. `x`,`y` is the top-left corner; `radius` equal to `size / 2`
/// gives a circle, smaller values a rounded square (Slack uses about `size * 0.22`).
pub fn avatar<'a>(ctx: &FFramesContext<'a, '_>, person: &Person, x: f32, y: f32, size: f32, radius: f32) -> Svgr<'a> {
    let image = person.avatar.and_then(|file| ctx.get_image(file));
    if let Some(image) = image {
        let clip = format!("avatar-{}-{}-{}", person.initials(), x.round(), y.round());
        let clip_ref = format!("url(#{clip})");
        return fframes::svgr!(<g>
            <defs><clipPath id={clip}><rect x={x} y={y} width={size} height={size} rx={radius} /></clipPath></defs>
            <image href={image.href()} x={x - size * (AVATAR_ZOOM - 1.0) / 2.0} y={y - size * (AVATAR_ZOOM - 1.0) * AVATAR_FACE_Y} width={size * AVATAR_ZOOM} height={size * AVATAR_ZOOM} preserveAspectRatio="xMidYMid slice" clip-path={clip_ref} />
        </g>);
    }
    let font_size = size * 0.4;
    fframes::svgr!(<g>
        <rect x={x} y={y} width={size} height={size} rx={radius} fill={person.color} />
        <text x={x + size / 2.0} y={y + size / 2.0 + font_size * 0.36} text-anchor="middle"
            font-family={SANS} font-weight={SEMIBOLD} font-size={font_size} fill="#ffffff" fill-opacity="0.95">
            {person.initials()}
        </text>
    </g>)
}

/// One tab of the browser window.
#[derive(Debug, Clone, Copy)]
pub struct Tab {
    pub title: &'static str,
    /// Color of the small favicon dot.
    pub color: &'static str,
    /// Unread count shown on the tab; 0 hides it.
    pub unread: u32,
}

/// Dark browser chrome, `WIN_W` wide and `BROWSER_CHROME_H` high: traffic lights, tabs and
/// the address bar. Draw the web app's page below it, moved down by `BROWSER_CHROME_H`.
pub fn browser_chrome<'a>(ctx: &FFramesContext<'a, '_>, tabs: &[Tab], active: usize, url: &str) -> Svgr<'a> {
    browser_chrome_with(ctx, tabs, active, url, false)
}

/// Width of one tab when `count` tabs are open.
pub fn tab_width(count: usize) -> f32 {
    ((WIN_W - 76.0 - 40.0) / count.max(1) as f32).min(168.0)
}

/// Center of tab `index` in window coordinates, to aim the cursor.
pub fn tab_center(index: usize, count: usize) -> (f32, f32) {
    (76.0 + (index as f32 + 0.5) * tab_width(count), 17.0)
}

/// Center of the "new tab" plus button, right of the last tab.
pub fn new_tab_center(count: usize) -> (f32, f32) {
    (76.0 + count as f32 * tab_width(count) + 16.0, 17.0)
}

/// Where the address text starts (x, baseline y), and the middle of the address bar.
pub const URL_TEXT: (f32, f32) = (84.0, 49.0);
pub const URL_BAR_CENTER: (f32, f32) = (360.0, 45.0);

/// [`browser_chrome`] with the address bar focused: a blue ring and a caret after `url`,
/// for typing an address.
pub fn browser_chrome_with<'a>(ctx: &FFramesContext<'a, '_>, tabs: &[Tab], active: usize, url: &str, url_focus: bool) -> Svgr<'a> {
    let tab_w = tab_width(tabs.len());
    let plus = new_tab_center(tabs.len());
    let url_fill = if url_focus { "#e6e7e9" } else { "#9b9fa3" };
    let caret_x = URL_TEXT.0 + tw(ctx, url, 11.0, REGULAR) + 1.0;
    let tab_items: Vec<Svgr> = tabs
        .iter()
        .enumerate()
        .map(|(i, tab)| {
            let x = 76.0 + i as f32 * tab_w;
            let is_active = i == active;
            let title_fill = if is_active { "#f7faff" } else { "#adb7c9" };
            let max_title = tab_w - if tab.unread > 0 { 69.0 } else { 55.0 };
            let mut title = tab.title.to_owned();
            while title.chars().count() > 3 && tw(ctx, &title, 11.5, MEDIUM) > max_title {
                title.pop();
            }
            if title.len() < tab.title.len() {
                title.pop();
                title.push('…');
            }
            let symbol = match tab.title {
                "Slack" => "M-1 -3.5 L-2 3.5 M2 -3.5 L1 3.5 M-3.5 -1 H3.5 M-3.5 1.5 H3.5",
                "Linear" => "M-3 -1 L1 3 M-1 -3 L3 1",
                title if title.contains("Gmail") => "M-3 2.5 V-2.5 L0 0 L3 -2.5 V2.5",
                title if title.contains("Drive") => "M0 -3.5 L3.5 2.5 H-3.5 Z",
                title if title.contains("Calendar") => "M-3 -2.5 H3 V3 H-3 Z M-3 -1 H3",
                "Salesforce" => "M-3 1.5 Q-5 -2 -2 -1.5 Q0 -5 2 -1 Q5 -1 3 1.5 Z",
                _ => "M-3 0 H3 M0 -3 V3",
            };
            let badge = (tab.unread > 0).then(|| {
                let label = if tab.unread > 99 { "99+".to_owned() } else { tab.unread.to_string() };
                let w = tw(ctx, &label, 9.0, BOLD) + 9.0;
                fframes::svgr!(<g>
                    <rect x={x + tab_w - 12.0 - w} y="10.5" width={w} height="13" rx="6.5" fill="#e5484d" />
                    <text x={x + tab_w - 12.0 - w / 2.0} y="20.3" text-anchor="middle" font-family={SANS} font-weight={BOLD} font-size="9" fill="#ffffff">{label}</text>
                </g>)
            });
            fframes::svgr!(<g>
                {is_active.then(|| fframes::svgr!(<path d={format!("M{} 30 V11 a7 7 0 0 1 7 -7 H{} a7 7 0 0 1 7 7 V30 Z", x, x + tab_w - 11.0)} fill="#2a3344" />))}
                <rect x={x + 9.5} y="10.5" width="13" height="13" rx="4" fill={tab.color} />
                <path transform={format!("translate({} 17)", x + 16.0)} d={symbol} fill="none" stroke="#ffffff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
                {(tab.unread == 0).then(|| fframes::svgr!(<path d={format!("M{} 14 l6 6 m0 -6 l-6 6", x + tab_w - 21.0)} stroke={title_fill} stroke-opacity="0.7" stroke-linecap="round" />))}
                <text x={x + 28.0} y="21" font-family={SANS} font-weight={MEDIUM} font-size="11.5" fill={title_fill}>{title}</text>
                {badge}
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <rect x="0" y="0" width={WIN_W} height={BROWSER_CHROME_H} fill="#121927" />
        <circle cx="20" cy="17" r="5.5" fill="#ff5f57" />
        <circle cx="38" cy="17" r="5.5" fill="#febc2e" />
        <circle cx="56" cy="17" r="5.5" fill="#28c840" />
        {tab_items}
        <rect x="0" y="30" width={WIN_W} height="30" fill="#2a3344" />
        <path d="M17 45 l5 -5 M17 45 l5 5 M17 45 h10" stroke="#8b8e93" stroke-width="1.4" fill="none" stroke-linecap="round" />
        <path d="M51 45 l-5 -5 M51 45 l-5 5 M51 45 h-10" stroke="#55585c" stroke-width="1.4" fill="none" stroke-linecap="round" />
        <path d={format!("M{} {} h9 M{} {} v9", plus.0 - 4.5, plus.1, plus.0, plus.1 - 4.5)} stroke="#8b8e93" stroke-width="1.4" fill="none" stroke-linecap="round" />
        <rect x="68" y="35" width={WIN_W - 68.0 - 16.0} height="20" rx="10" fill="#101725" />
        <g stroke="#a7b6cb" stroke-width="1" fill="none">
            <rect x="74" y="44" width="6" height="5" rx="1" />
            <path d="M75 44 v-2 a2 2 0 0 1 4 0 v2" />
        </g>
        {url_focus.then(|| fframes::svgr!(<g>
            <rect x="68" y="35" width={WIN_W - 68.0 - 16.0} height="20" rx="10" fill="none" stroke="#7aaeef" stroke-width="1.2" />
            <rect x={caret_x} y="39.5" width="1.1" height="12" fill="#e6e7e9" />
        </g>))}
        <text x="84" y="49" font-family={SANS} font-weight={REGULAR} font-size="11" fill={url_fill}>{url.to_owned()}</text>
        <rect x="0" y={BROWSER_CHROME_H - 0.5} width={WIN_W} height="0.5" fill="#ffffff" fill-opacity="0.08" />
    </g>)
}

/// The window body: rounded corners, a hairline border and a shadow around `content`,
/// which is drawn at (0, 0) and clipped to `WIN_W` x `WIN_H`. `id` must be unique per window
/// on screen.
pub fn window<'a>(id: &str, content: Svgr<'a>) -> Svgr<'a> {
    let clip = format!("win-clip-{id}");
    let clip_ref = format!("url(#{clip})");
    fframes::svgr!(<g>
        <defs><clipPath id={clip}><rect x="0" y="0" width={WIN_W} height={WIN_H} rx="10" /></clipPath></defs>
        <rect x="-1" y="6" width={WIN_W + 2.0} height={WIN_H} rx="12" fill="#000000" fill-opacity="0.28" />
        <rect x="-6" y="14" width={WIN_W + 12.0} height={WIN_H} rx="18" fill="#000000" fill-opacity="0.16" />
        <g clip-path={clip_ref}>{content}</g>
        <rect x="0.5" y="0.5" width={WIN_W - 1.0} height={WIN_H - 1.0} rx="10" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1" />
    </g>)
}

/// A mouse pointer with its tip at (`x`, `y`).
pub fn cursor<'a>(x: f32, y: f32) -> Svgr<'a> {
    cursor_with(CursorKind::Arrow, x, y, 0.0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CursorKind {
    /// The normal pointer.
    Arrow,
    /// The pointing hand over links and buttons.
    Hand,
    /// The text cursor over inputs.
    Text,
}

/// A mouse cursor with its hot spot at (`x`, `y`). `press` (0.0 to 1.0) is the click
/// feedback: the cursor shrinks a little and a ring expands and fades around the hot spot.
pub fn cursor_with<'a>(kind: CursorKind, x: f32, y: f32, press: f32) -> Svgr<'a> {
    let press = press.clamp(0.0, 1.0);
    // Down fast, back up slowly.
    let dip = (1.0 - (press * 2.0 - 0.5).abs() * 2.0).clamp(0.0, 1.0) * 0.14;
    let scale = 1.0 - dip;
    let ring = (press > 0.0 && press < 1.0).then(|| {
        fframes::svgr!(<circle cx="0" cy="0" r={(3.0 + press * 11.0).max(0.5)} fill="none" stroke="#ffffff" stroke-width="1.4" stroke-opacity={(1.0 - press) * 0.7} />)
    });
    let shape = match kind {
        CursorKind::Arrow => fframes::svgr!(<path d="M0 0 L0 15.5 L4.2 11.8 L6.9 18 L9.4 16.9 L6.7 10.8 L12 10.5 Z" fill="#ffffff" stroke="#111111" stroke-width="1.1" stroke-linejoin="round" />),
        CursorKind::Hand => fframes::svgr!(<path d="M-1.6 0.4 a1.7 1.7 0 0 1 3.4 0 V7 l1 0.1 a1.6 1.6 0 0 1 3 0.5 l0.5 0.1 a1.6 1.6 0 0 1 2.9 0.6 a1.6 1.6 0 0 1 2.6 1.3 V14 c0 3.6 -2.2 5.6 -5.6 5.6 H4 c-2.2 0 -3.4 -1 -4.6 -2.8 L-4.2 11.6 a1.6 1.6 0 0 1 2.6 -1.7 Z" fill="#ffffff" stroke="#111111" stroke-width="1.1" stroke-linejoin="round" />),
        CursorKind::Text => fframes::svgr!(<g>
            <path d="M-3 -8 h2 a1 1 0 0 1 1 1 a1 1 0 0 1 1 -1 h2 M0 -7 V7 M-3 8 h2 a1 1 0 0 0 1 -1 a1 1 0 0 0 1 1 h2" fill="none" stroke="#111111" stroke-width="3" stroke-linecap="round" />
            <path d="M-3 -8 h2 a1 1 0 0 1 1 1 a1 1 0 0 1 1 -1 h2 M0 -7 V7 M-3 8 h2 a1 1 0 0 0 1 -1 a1 1 0 0 0 1 1 h2" fill="none" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round" />
        </g>),
    };
    fframes::svgr!(<g transform={format!("translate({x} {y})")}>
        {ring}
        <g transform={format!("scale({scale})")}>{shape}</g>
    </g>)
}
