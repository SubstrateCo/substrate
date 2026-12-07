//! Google Calendar, week view (dark theme). Web app: draws the PAGE only,
//! `kit::PAGE_W` x `kit::PAGE_H`, origin at the page's top-left.
//!
//! `View` fields (all can be animated):
//! - `review_start: f32`: start hour of the story event "Design review" (Thursday).
//!   13.0 = 1 PM (the start), 15.0 = 3 PM (after the move). The block's y follows the value
//!   continuously; its time text ("1 – 2pm", "3 – 4pm") snaps to 15-minute steps.
//! - `dragging: f32` 0 to 1: lifted look while dragged (a bit larger, stronger shadow) and a
//!   faint ghost outline left at the 1 PM slot.
//! - `hover_review: bool`: hover look on the story block (lighter fill, small shadow).
//! - `toast: f32` 0 to 1: the "Event saved" snackbar with "Undo" at the bottom-left
//!   (0 hidden, 1 settled; in between it slides up and fades in).
//!
//! Anchors (page coordinates):
//! - [`review_center`]: center of the story block for a given `review_start`.
//! - [`review_rect`]: `(x, y, w, h)` of the story block for a given `review_start`.
//! - [`hour_y`]: y of an hour line (for example `hour_y(15.0)`), [`col_x`]: left edge of a
//!   day column (0 = Mon ... 4 = Fri), [`COL_W`]: column width.
//! - [`undo_center`]: center of the snackbar's "Undo" action when `toast` is 1.
//! - [`CREATE_CENTER`]: center of the "Create" button.
use crate::cast;
use crate::kit::{self, BOLD, MEDIUM, PAGE_H, PAGE_W, REGULAR, SANS, SEMIBOLD};
use fframes::{FFramesContext, Svgr};

#[derive(Debug, Clone)]
pub struct View {
    /// Start hour of "Design review" on Thursday (13.0 = 1 PM).
    pub review_start: f32,
    /// 0 resting, 1 lifted (being dragged).
    pub dragging: f32,
    pub hover_review: bool,
    /// 0 hidden, 1 settled "Event saved" snackbar.
    pub toast: f32,
}

impl Default for View {
    fn default() -> Self {
        Self { review_start: 13.0, dragging: 0.0, hover_review: false, toast: 0.0 }
    }
}

// Palette (Google Calendar dark theme).
const PAGE_BG: &str = "#1b1c1e";
const CARD_BG: &str = "#131314";
const LINE: &str = "#2f3134";
const TEXT: &str = "#e3e3e3";
const TEXT_2: &str = "#c4c7c5";
const TEXT_3: &str = "#8e918f";
const BLUE: &str = "#8ab4f8";
const ON_BLUE: &str = "#062e6f";
const NOW_RED: &str = "#ea4335";
// Google event colors.
const PEACOCK: &str = "#039be5";
const BASIL: &str = "#0b8043";
const LAVENDER: &str = "#7986cb";
const GRAPE: &str = "#8e24aa";
const BANANA: &str = "#f6bf26";

// Layout.
const TOP_H: f32 = 64.0;
const CARD_X: f32 = 196.0;
const CARD_Y: f32 = 64.0;
const CARD_RIGHT: f32 = PAGE_W - 12.0;
const CARD_BOTTOM: f32 = PAGE_H - 8.0;
const HEAD_BOTTOM: f32 = 140.0;
/// Hour at the top edge of the time grid (just under the header).
const GRID_T0: f32 = 8.5;
pub const HOUR_H: f32 = 38.0;
pub const COL_X0: f32 = 260.0;
pub const COL_W: f32 = 144.0;
/// Thursday, the story event's day.
const THU: usize = 3;
/// Today: Tuesday.
const TODAY: usize = 1;
/// The current time (10:40 AM), for the red line.
const NOW_HOUR: f32 = 10.0 + 40.0 / 60.0;
pub const CREATE_CENTER: (f32, f32) = (62.0, 100.0);

/// Y of the time `hour` (13.0 = 1 PM) in the week grid.
pub fn hour_y(hour: f32) -> f32 {
    HEAD_BOTTOM + (hour - GRID_T0) * HOUR_H
}

/// Left edge of day column `day` (0 = Mon ... 4 = Fri).
pub fn col_x(day: usize) -> f32 {
    COL_X0 + day as f32 * COL_W
}

/// `(x, y, w, h)` of an event block in a column.
fn block_rect(day: usize, start: f32, end: f32) -> (f32, f32, f32, f32) {
    (col_x(day) + 2.0, hour_y(start) + 0.5, COL_W - 10.0, (end - start) * HOUR_H - 1.5)
}

/// `(x, y, w, h)` of the story block when it starts at `review_start`.
pub fn review_rect(review_start: f32) -> (f32, f32, f32, f32) {
    block_rect(THU, review_start, review_start + 1.0)
}

/// Center of the story block when it starts at `review_start`.
pub fn review_center(review_start: f32) -> (f32, f32) {
    let (x, y, w, h) = review_rect(review_start);
    (x + w / 2.0, y + h / 2.0)
}

const TOAST_X: f32 = 16.0;
const TOAST_H: f32 = 44.0;
const TOAST_Y: f32 = PAGE_H - 16.0 - TOAST_H;

/// Center of the snackbar's "Undo" action (snackbar settled).
pub fn undo_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let (undo_x, undo_w, _) = toast_layout(ctx);
    (undo_x + undo_w / 2.0, TOAST_Y + TOAST_H / 2.0)
}

/// `(undo text x, undo text width, toast width)`.
fn toast_layout(ctx: &FFramesContext<'_, '_>) -> (f32, f32, f32) {
    let label_w = kit::tw(ctx, "Event saved", 13.5, REGULAR);
    let undo_w = kit::tw(ctx, "Undo", 13.5, MEDIUM);
    let undo_x = TOAST_X + 18.0 + label_w + 40.0;
    (undo_x, undo_w, undo_x + undo_w + 18.0 - TOAST_X)
}

/// Lucide-style stroke icon on a 24x24 grid, drawn `size` px wide at (`x`, `y`).
fn icon<'a>(d: &'static str, x: f32, y: f32, size: f32, color: &'static str, stroke: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<path d={d} transform={format!("translate({x} {y}) scale({s})")} fill="none" stroke={color}
        stroke-width={stroke / s} stroke-linecap="round" stroke-linejoin="round" />)
}

const MENU: &str = "M4 6h16M4 12h16M4 18h16";
const CHEV_L: &str = "M15 18l-6-6 6-6";
const CHEV_R: &str = "M9 18l6-6-6-6";
const CHEV_D: &str = "M6 9l6 6 6-6";
const CHEV_U: &str = "M18 15l-6-6-6 6";
const SEARCH: &str = "M19 11a8 8 0 1 1-16 0a8 8 0 1 1 16 0M21 21l-4.3-4.3";
const CHECK: &str = "M20 6L9 17l-5-5";

/// `text` cut with an ellipsis to fit `max` px.
fn fit(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16, max: f32) -> String {
    if kit::tw(ctx, text, size, weight) <= max {
        return text.to_owned();
    }
    let mut cut = text.to_owned();
    while !cut.is_empty() && kit::tw(ctx, &format!("{cut}…"), size, weight) > max {
        cut.pop();
    }
    format!("{}…", cut.trim_end())
}

/// "1", "1:15" and "am"/"pm" for an hour value.
fn clock(hour: f32) -> (String, &'static str) {
    let minutes = (hour * 60.0).round() as i32;
    let h = (minutes / 60).rem_euclid(24);
    let m = minutes.rem_euclid(60);
    let meridiem = if h < 12 { "am" } else { "pm" };
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    let text = if m == 0 { h12.to_string() } else { format!("{h12}:{m:02}") };
    (text, meridiem)
}

/// "1 – 2pm" or "11:45am – 12:45pm", snapped to 15 minutes.
fn range_label(start: f32, end: f32) -> String {
    let snap = |h: f32| (h * 4.0).round() / 4.0;
    let (a, am) = clock(snap(start));
    let (b, bm) = clock(snap(end));
    if am == bm { format!("{a} – {b}{bm}") } else { format!("{a}{am} – {b}{bm}") }
}

fn hour_label(h: u32) -> String {
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    format!("{h12} {}", if h < 12 { "AM" } else { "PM" })
}

/// The app glyph: a rounded square with four colored sides and today's day number.
fn glyph<'a>(x: f32, y: f32) -> Svgr<'a> {
    let s = 28.0;
    let r = 6.0;
    let top = format!("M{x} {} A{r} {r} 0 0 1 {} {y} H{} A{r} {r} 0 0 1 {} {}", y + r, x + r, x + s - r, x + s, y + r);
    let right = format!("M{} {} V{}", x + s, y + r, y + s - r);
    let bottom = format!("M{} {} A{r} {r} 0 0 1 {} {} H{} A{r} {r} 0 0 1 {x} {}", x + s, y + s - r, x + s - r, y + s, x + r, y + s - r);
    let left = format!("M{x} {} V{}", y + s - r, y + r);
    fframes::svgr!(<g fill="none" stroke-width="2.5" stroke-linecap="round">
        <rect x={x} y={y} width={s} height={s} rx={r} fill="#1f2a3d" stroke="none" />
        <path d={top} stroke="#4285f4" />
        <path d={right} stroke="#fbbc04" />
        <path d={bottom} stroke="#34a853" />
        <path d={left} stroke="#ea4335" />
        <text x={x + s / 2.0} y={y + s / 2.0 + 5.0} text-anchor="middle" font-size="14" font-weight={BOLD} fill={BLUE} stroke="none">"8"</text>
    </g>)
}

/// An outlined pill button with a label and an optional trailing chevron.
fn pill<'a>(ctx: &FFramesContext<'a, '_>, x: f32, label: &'static str, caret: bool) -> (Svgr<'a>, f32) {
    let text_w = kit::tw(ctx, label, 13.5, MEDIUM);
    let w = if caret { 16.0 + text_w + 6.0 + 16.0 + 12.0 } else { 16.0 + text_w + 16.0 };
    let chevron = caret.then(|| icon(CHEV_D, x + 16.0 + text_w + 6.0, 24.0, 16.0, TEXT_2, 1.8));
    let svg = fframes::svgr!(<g>
        <rect x={x + 0.5} y="16.5" width={w - 1.0} height="31" rx="15.5" fill="none" stroke="#5f6368" stroke-width="1" />
        <text x={x + 16.0} y="36.8" font-size="13.5" font-weight={MEDIUM} fill={TEXT}>{label}</text>
        {chevron}
    </g>);
    (svg, w)
}

fn top_bar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let (today, today_w) = pill(ctx, CARD_X, "Today", false);
    let nav_x = CARD_X + today_w + 12.0;
    let avatar_x = PAGE_W - 24.0 - 32.0;
    let week_w = 16.0 + kit::tw(ctx, "Week", 13.5, MEDIUM) + 6.0 + 16.0 + 12.0;
    let week_x = avatar_x - 16.0 - week_w;
    let (week, _) = pill(ctx, week_x, "Week", true);
    fframes::svgr!(<g>
        {icon(MENU, 16.0, 20.0, 24.0, TEXT_2, 1.8)}
        {glyph(58.0, 18.0)}
        <text x="96" y="39" font-size="19" font-weight={REGULAR} fill={TEXT}>"Calendar"</text>
        {today}
        {icon(CHEV_L, nav_x, 21.0, 22.0, TEXT_2, 1.8)}
        {icon(CHEV_R, nav_x + 34.0, 21.0, 22.0, TEXT_2, 1.8)}
        <text x={nav_x + 74.0} y="39.5" font-size="20" font-weight={REGULAR} fill={TEXT}>"December 2026"</text>
        {icon(SEARCH, week_x - 44.0, 21.0, 22.0, TEXT_2, 1.8)}
        {week}
        {kit::avatar(ctx, &cast::YOU, avatar_x, 16.0, 32.0, 16.0)}
    </g>)
}

fn create_button<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let x = 12.0;
    let y = 76.0;
    let w = 16.0 + 24.0 + 12.0 + kit::tw(ctx, "Create", 14.0, MEDIUM) + 22.0;
    let px = x + 16.0;
    let py = y + 12.0;
    let arm = |x2: f32, y2: f32, color: &'static str| {
        fframes::svgr!(<path d={format!("M{} {} L{} {}", px + 12.0, py + 12.0, px + x2, py + y2)} stroke={color} stroke-width="2.6" stroke-linecap="round" fill="none" />)
    };
    fframes::svgr!(<g>
        <rect x={x} y={y + 2.0} width={w} height="48" rx="16" fill="#000000" fill-opacity="0.35" />
        <rect x={x} y={y} width={w} height="48" rx="16" fill="#2b2d30" />
        {arm(12.0, 4.5, "#ea4335")}
        {arm(19.5, 12.0, "#4285f4")}
        {arm(12.0, 19.5, "#34a853")}
        {arm(4.5, 12.0, "#fbbc04")}
        <text x={x + 52.0} y={y + 29.0} font-size="14" font-weight={MEDIUM} fill={TEXT}>"Create"</text>
    </g>)
}

fn mini_month<'a>() -> Svgr<'a> {
    let cell = 24.0;
    let cx0 = 32.0;
    let letters: Vec<Svgr> = ["S", "M", "T", "W", "T", "F", "S"]
        .iter()
        .enumerate()
        .map(|(i, l)| {
            fframes::svgr!(<text x={cx0 + i as f32 * cell} y="184" text-anchor="middle" font-size="10.5" font-weight={MEDIUM} fill={TEXT_3}>{*l}</text>)
        })
        .collect();
    // December 2026 starts on a Tuesday: the grid begins on Sunday, Nov 29.
    let days: Vec<Svgr> = (0..35)
        .map(|i| {
            let (num, inside) = match i {
                0 => (29, false),
                1 => (30, false),
                n if n - 1 <= 31 => (n - 1, true),
                n => (n - 32, false),
            };
            let cx = cx0 + (i % 7) as f32 * cell;
            let base = 206.0 + (i / 7) as f32 * 22.0;
            let today = inside && num == 8;
            let fill = if today { ON_BLUE } else if inside { TEXT_2 } else { "#6f7378" };
            let weight = if today { SEMIBOLD } else { REGULAR };
            let circle = today.then(|| fframes::svgr!(<circle cx={cx} cy={base - 4.0} r="10.5" fill={BLUE} />));
            fframes::svgr!(<g>
                {circle}
                <text x={cx} y={base} text-anchor="middle" font-size="11" font-weight={weight} fill={fill}>{num.to_string()}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <text x="22" y="160" font-size="12.5" font-weight={MEDIUM} fill={TEXT}>"December 2026"</text>
        {icon(CHEV_L, 138.0, 147.0, 16.0, TEXT_2, 1.8)}
        {icon(CHEV_R, 164.0, 147.0, 16.0, TEXT_2, 1.8)}
        {letters}
        {days}
    </g>)
}

fn my_calendars<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let rows: Vec<Svgr> = [(cast::YOU.name, PEACOCK), ("Team", BASIL), ("Birthdays", BANANA)]
        .iter()
        .enumerate()
        .map(|(i, (name, color))| {
            let cy = 356.0 + i as f32 * 26.0;
            let label = fit(ctx, name, 12.5, REGULAR, CARD_X - 48.0 - 14.0);
            fframes::svgr!(<g>
                <rect x="22" y={cy - 7.0} width="14" height="14" rx="2.5" fill={*color} />
                {icon(CHECK, 23.5, cy - 5.5, 11.0, "#131314", 2.2)}
                <text x="48" y={cy + 4.5} font-size="12.5" font-weight={REGULAR} fill={TEXT_2}>{label}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <text x="22" y="332" font-size="13" font-weight={MEDIUM} fill={TEXT}>"My calendars"</text>
        {icon(CHEV_U, 164.0, 319.0, 16.0, TEXT_2, 1.8)}
        {rows}
    </g>)
}

fn day_header<'a>() -> Svgr<'a> {
    let names = ["MON", "TUE", "WED", "THU", "FRI"];
    let cols: Vec<Svgr> = (0..5)
        .map(|i| {
            let cx = col_x(i) + COL_W / 2.0;
            let today = i == TODAY;
            let name_fill = if today { BLUE } else { TEXT_2 };
            let num_fill = if today { ON_BLUE } else { TEXT };
            let circle = today.then(|| fframes::svgr!(<circle cx={cx} cy="111" r="21" fill={BLUE} />));
            fframes::svgr!(<g>
                <text x={cx} y="88" text-anchor="middle" font-size="11" font-weight={MEDIUM} fill={name_fill} letter-spacing="0.6">{names[i]}</text>
                {circle}
                <text x={cx} y="119.5" text-anchor="middle" font-size="24" font-weight={REGULAR} fill={num_fill}>{(7 + i).to_string()}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>{cols}</g>)
}

fn grid_lines<'a>() -> Svgr<'a> {
    let hours: Vec<Svgr> = (9..=18u32)
        .map(|h| {
            let y = hour_y(h as f32);
            let label = (h <= 17).then(|| {
                fframes::svgr!(<text x={COL_X0 - 14.0} y={y + 4.0} text-anchor="end" font-size="11" font-weight={REGULAR} fill={TEXT_3}>{hour_label(h)}</text>)
            });
            fframes::svgr!(<g>
                <rect x={COL_X0 - 8.0} y={y - 0.5} width={CARD_RIGHT - COL_X0 + 8.0} height="1" fill={LINE} />
                {label}
            </g>)
        })
        .collect();
    let cols: Vec<Svgr> = (0..5)
        .map(|i| fframes::svgr!(<rect x={col_x(i) - 0.5} y={HEAD_BOTTOM - 14.0} width="1" height={CARD_BOTTOM - HEAD_BOTTOM + 14.0} fill={LINE} />))
        .collect();
    fframes::svgr!(<g>
        <rect x={COL_X0 - 8.0} y={HEAD_BOTTOM - 0.5} width={CARD_RIGHT - COL_X0 + 8.0} height="1" fill={LINE} />
        {hours}
        {cols}
    </g>)
}

enum Label {
    /// One line: "Standup, 9:30am".
    Short(&'static str),
    /// Title and time on two lines.
    Full(&'static str),
    /// Skeleton bars.
    Skeleton,
}

struct Event {
    day: usize,
    start: f32,
    end: f32,
    color: &'static str,
    label: Label,
}

fn events() -> Vec<Event> {
    let mut list: Vec<Event> = (0..5)
        .map(|day| Event { day, start: 9.5, end: 10.0, color: PEACOCK, label: Label::Short("Standup") })
        .collect();
    list.extend([
        Event { day: 0, start: 11.0, end: 12.0, color: LAVENDER, label: Label::Skeleton },
        Event { day: 1, start: 11.0, end: 12.0, color: BASIL, label: Label::Full("Forecast call") },
        Event { day: 1, start: 14.5, end: 15.5, color: PEACOCK, label: Label::Skeleton },
        Event { day: 2, start: 10.5, end: 11.5, color: BASIL, label: Label::Skeleton },
        Event { day: 2, start: 14.0, end: 15.5, color: LAVENDER, label: Label::Skeleton },
        Event { day: 3, start: 10.5, end: 11.5, color: PEACOCK, label: Label::Skeleton },
        Event { day: 4, start: 13.0, end: 14.0, color: BASIL, label: Label::Skeleton },
    ]);
    list
}

/// Text or skeleton bars inside an event block at (`x`, `y`) of width `w`.
fn block_content<'a>(ctx: &FFramesContext<'a, '_>, label: &Label, x: f32, y: f32, w: f32, start: f32, end: f32) -> Svgr<'a> {
    let inner = w - 14.0;
    match label {
        Label::Short(title) => {
            let (time, meridiem) = clock(start);
            let text = fit(ctx, &format!("{title}, {time}{meridiem}"), 11.0, SEMIBOLD, inner);
            fframes::svgr!(<text x={x + 7.0} y={y + 13.0} font-size="11" font-weight={SEMIBOLD} fill="#ffffff">{text}</text>)
        }
        Label::Full(title) => {
            let title = fit(ctx, title, 12.5, SEMIBOLD, inner);
            let time = fit(ctx, &range_label(start, end), 11.0, REGULAR, inner);
            fframes::svgr!(<g>
                <text x={x + 7.0} y={y + 15.5} font-size="12.5" font-weight={SEMIBOLD} fill="#ffffff">{title}</text>
                <text x={x + 7.0} y={y + 30.0} font-size="11" font-weight={REGULAR} fill="#ffffff" fill-opacity="0.85">{time}</text>
            </g>)
        }
        Label::Skeleton => fframes::svgr!(<g>
            <rect x={x + 7.0} y={y + 9.0} width={inner * 0.62} height="5" rx="2.5" fill="#ffffff" fill-opacity="0.55" />
            <rect x={x + 7.0} y={y + 21.0} width={inner * 0.38} height="4" rx="2" fill="#ffffff" fill-opacity="0.32" />
        </g>),
    }
}

fn event_block<'a>(ctx: &FFramesContext<'a, '_>, event: &Event) -> Svgr<'a> {
    let (x, y, w, h) = block_rect(event.day, event.start, event.end);
    // Past events (before today's "now") are faded, as in Google Calendar.
    let past = event.day < TODAY || (event.day == TODAY && event.end <= NOW_HOUR);
    let opacity = if past { 0.55 } else { 1.0 };
    fframes::svgr!(<g opacity={opacity}>
        <rect x={x} y={y} width={w} height={h} rx="5" fill={event.color} />
        {block_content(ctx, &event.label, x, y, w, event.start, event.end)}
    </g>)
}

fn story_block<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let d = view.dragging.clamp(0.0, 1.0);
    let (x, y, w, h) = review_rect(view.review_start);
    let (gx, gy, gw, gh) = review_rect(13.0);
    let ghost = (d > 0.0 && (view.review_start - 13.0).abs() > 0.01).then(|| {
        fframes::svgr!(<g opacity={d}>
            <rect x={gx + 0.5} y={gy + 0.5} width={gw - 1.0} height={gh - 1.0} rx="5" fill={GRAPE} fill-opacity="0.18"
                stroke="#b46ac9" stroke-opacity="0.8" stroke-width="1" stroke-dasharray="4 3" />
        </g>)
    });
    let hover = if view.hover_review { 1.0f32 } else { 0.0 };
    let lift = d.max(hover * 0.35);
    let scale = 1.0 + 0.04 * d;
    let (cx, cy) = (x + w / 2.0, y + h / 2.0);
    let transform = format!("translate({} {}) scale({scale})", cx * (1.0 - scale), cy * (1.0 - scale));
    let shadow = (lift > 0.0).then(|| {
        fframes::svgr!(<g>
            <rect x={x - 1.0} y={y + 2.0 + 4.0 * lift} width={w + 2.0} height={h} rx="7" fill="#000000" fill-opacity={0.18 + 0.22 * lift} />
            <rect x={x + 1.0} y={y + 1.0 + 1.5 * lift} width={w - 2.0} height={h} rx="5" fill="#000000" fill-opacity={0.3 * lift} />
        </g>)
    });
    let highlight = (lift > 0.0).then(|| fframes::svgr!(<rect x={x} y={y} width={w} height={h} rx="5" fill="#ffffff" fill-opacity={0.08 * lift} />));
    let title = fit(ctx, "Design review", 12.5, SEMIBOLD, w - 14.0);
    let time = fit(ctx, &range_label(view.review_start, view.review_start + 1.0), 11.0, REGULAR, w - 14.0);
    fframes::svgr!(<g>
        {ghost}
        <g transform={transform}>
            {shadow}
            <rect x={x} y={y} width={w} height={h} rx="5" fill={GRAPE} />
            {highlight}
            <text x={x + 7.0} y={y + 15.5} font-size="12.5" font-weight={SEMIBOLD} fill="#ffffff">{title}</text>
            <text x={x + 7.0} y={y + 30.0} font-size="11" font-weight={REGULAR} fill="#ffffff" fill-opacity="0.88">{time}</text>
        </g>
    </g>)
}

fn now_line<'a>() -> Svgr<'a> {
    let x = col_x(TODAY);
    let y = hour_y(NOW_HOUR);
    fframes::svgr!(<g>
        <rect x={x} y={y - 1.0} width={COL_W} height="2" fill={NOW_RED} />
        <circle cx={x} cy={y} r="6" fill={NOW_RED} />
    </g>)
}

fn toast<'a>(ctx: &FFramesContext<'a, '_>, progress: f32) -> Option<Svgr<'a>> {
    if progress <= 0.0 {
        return None;
    }
    let p = progress.clamp(0.0, 1.0);
    let (undo_x, _, w) = toast_layout(ctx);
    let dy = (1.0 - p) * 16.0;
    let base = TOAST_Y + TOAST_H / 2.0 + 4.8;
    Some(fframes::svgr!(<g opacity={p} transform={format!("translate(0 {dy})")}>
        <rect x={TOAST_X} y={TOAST_Y + 3.0} width={w} height={TOAST_H} rx="8" fill="#000000" fill-opacity="0.4" />
        <rect x={TOAST_X} y={TOAST_Y} width={w} height={TOAST_H} rx="8" fill="#303134" />
        <text x={TOAST_X + 18.0} y={base} font-size="13.5" font-weight={REGULAR} fill={TEXT}>"Event saved"</text>
        <text x={undo_x} y={base} font-size="13.5" font-weight={MEDIUM} fill={BLUE}>"Undo"</text>
    </g>))
}

pub fn render<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let blocks: Vec<Svgr> = events().iter().map(|event| event_block(ctx, event)).collect();
    let card_w = CARD_RIGHT - CARD_X;
    let card_h = CARD_BOTTOM - CARD_Y;
    fframes::svgr!(<g font-family={SANS}>
        <rect width={PAGE_W} height={PAGE_H} fill={PAGE_BG} />
        <defs>
            <clipPath id="gcal-grid-clip">
                <rect x={CARD_X} y={CARD_Y} width={card_w} height={card_h} rx="16" />
            </clipPath>
        </defs>
        {top_bar(ctx)}
        {create_button(ctx)}
        {mini_month()}
        {my_calendars(ctx)}
        <rect x={CARD_X} y={CARD_Y} width={card_w} height={card_h} rx="16" fill={CARD_BG} />
        <rect x={CARD_X + 0.5} y={TOP_H + 0.5} width={card_w - 1.0} height={card_h - 1.0} rx="15.5" fill="none" stroke="#ffffff" stroke-opacity="0.05" />
        {day_header()}
        <g clip-path="url(#gcal-grid-clip)">
            {grid_lines()}
            {blocks}
            {now_line()}
            {story_block(ctx, view)}
        </g>
        {toast(ctx, view.toast)}
    </g>)
}
