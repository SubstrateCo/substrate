//! Substrate Calendar: the week of Mon Dec 7 to Fri Dec 11, 2026 (today is Tue Dec 8), and
//! the "Event" record sheet for the story event "Design review" (Thu Dec 10).
//!
//! Draw `shell::frame` with `App::Calendar` active, then [`page`]. For the record sheet,
//! pass [`sheet_body`] to `shell::sheet(ctx, "Event", slide, body)`.
//!
//! `View` fields (all `f32` fields animate):
//! - `review_start` (13.0 = 1 PM, 15.0 = 3 PM): start hour of "Design review". The block
//!   follows it continuously; its time text (and the sheet's When value) snaps to 15 minutes.
//! - `moving` 0..1: lifted look while the event moves (stronger shadow, a dashed ghost
//!   outline at the original 1 PM slot).
//! - `agent_on_event` 0..1: the agent on the block (16 px agent avatar on the top-right
//!   corner, a primary "Moving" tag, primary block border).
//! - `flash` 0..1: row-selected tint on the block after it lands (fade it out yourself).
//! - `when_flash` 0..1: row-selected tint on the sheet's When row.
//! - `agent_working` 0..1: agent avatar and a primary "Working" tag at the right of the
//!   sheet's When row (on its second line, beside the time zone; the time is too wide to
//!   share its line).
//! - `selected`: the block shows the selected ring (the sheet is open on it).
//!
//! Anchors (window coordinates): [`story_center`] / [`story_rect`] for a given
//! `review_start`, [`hour_y`] for an hour line, [`column_x`] / [`COL_W`] for a day column,
//! [`now_y`] for the now line in Tuesday's column, [`today_button_center`],
//! [`view_toggle_center`]. In the sheet body (body-local): [`SHEET_WHEN_ROW_Y`].
use super::shell::{self, App, ButtonKind, Icon, RowIcon, SidebarGroup, Tone};
use crate::cast;
use crate::kit::{self, MEDIUM, REGULAR, SANS, SUB_H, SUB_W};
use fframes::{FFramesContext, Svgr};

/// The state of the Calendar page and its event sheet.
#[derive(Debug, Clone)]
pub struct View {
    /// Start hour of "Design review" (13.0 = 1 PM, 15.0 = 3 PM). Moves continuously.
    pub review_start: f32,
    /// 0..1: the block is lifted while it moves; a dashed ghost stays at 1 PM.
    pub moving: f32,
    /// 0..1: the agent on the block (avatar, "Moving" tag, primary border).
    pub agent_on_event: f32,
    /// 0..1: row-selected tint on the block after it lands.
    pub flash: f32,
    /// 0..1: row-selected tint on the sheet's When row.
    pub when_flash: f32,
    /// 0..1: agent avatar + "Working" tag on the sheet's When row.
    pub agent_working: f32,
    /// The story block is the selected event (the sheet is open on it).
    pub selected: bool,
}

impl View {
    /// The story's first state: Design review at 1 PM, no agent.
    pub fn story() -> Self {
        View {
            review_start: REVIEW_FROM,
            moving: 0.0,
            agent_on_event: 0.0,
            flash: 0.0,
            when_flash: 0.0,
            agent_working: 0.0,
            selected: false,
        }
    }
}

impl Default for View {
    fn default() -> Self {
        View::story()
    }
}

/// Where "Design review" starts (1 PM).
pub const REVIEW_FROM: f32 = 13.0;
/// Where the agent moves it (3 PM).
pub const REVIEW_TO: f32 = 15.0;
/// The story event's title.
pub const REVIEW_TITLE: &str = "Design review";

// ---------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------

/// Height of the page header with the period title.
pub const HEADER_H: f32 = 64.0;
/// Height of the day headings row.
pub const DAYS_H: f32 = 40.0;
/// Width of the hour gutter.
pub const GUTTER_W: f32 = 56.0;
/// Width of one day column.
pub const COL_W: f32 = 172.0;
/// Height of one hour.
pub const HOUR_H: f32 = 56.0;
/// The first hour line drawn with a label.
pub const FIRST_HOUR: f32 = 9.0;
/// The last hour line drawn with a label.
pub const LAST_HOUR: f32 = 17.0;
/// Number of day columns (Mon..Fri).
pub const DAYS: usize = 5;
/// Index of today's column (Tue 8).
pub const TODAY: usize = 1;
/// Index of the story event's column (Thu 10).
pub const REVIEW_DAY: usize = 3;
/// The time of the now line (10:20 AM).
pub const NOW_HOUR: f32 = 10.0 + 20.0 / 60.0;

const MAIN_X: f32 = shell::CONTENT_X + shell::SIDEBAR_W;
const HEADER_Y: f32 = shell::CONTENT_Y;
const DAYS_Y: f32 = HEADER_Y + HEADER_H;
const GRID_Y: f32 = DAYS_Y + DAYS_H;
const GRID_X: f32 = MAIN_X + GUTTER_W;
const GRID_R: f32 = GRID_X + COL_W * DAYS as f32;
/// The 9 AM line sits this far below the day headings.
const FIRST_HOUR_OFFSET: f32 = 24.0;

/// y of the line for `hour` (fractional hours give positions inside the hour).
pub fn hour_y(hour: f32) -> f32 {
    GRID_Y + FIRST_HOUR_OFFSET + (hour - FIRST_HOUR) * HOUR_H
}

/// Left x of day column `day` (0 = Mon 7 .. 4 = Fri 11).
pub fn column_x(day: usize) -> f32 {
    GRID_X + COL_W * day as f32
}

/// y of the now line in Tuesday's column.
pub fn now_y() -> f32 {
    hour_y(NOW_HOUR)
}

/// An event block's rectangle (x, y, w, h) in column `day` from `start` to `end` hours.
fn block_rect(day: usize, start: f32, end: f32) -> (f32, f32, f32, f32) {
    let x = column_x(day) + 2.0;
    let y = hour_y(start) + 1.0;
    (x, y, COL_W - 6.0, (end - start) * HOUR_H - 2.0)
}

/// The story block's rectangle (x, y, w, h) when it starts at `review_start`.
pub fn story_rect(review_start: f32) -> (f32, f32, f32, f32) {
    block_rect(REVIEW_DAY, review_start, review_start + 1.0)
}

/// Centre of the story block when it starts at `review_start`.
pub fn story_center(review_start: f32) -> (f32, f32) {
    let (x, y, w, h) = story_rect(review_start);
    (x + w / 2.0, y + h / 2.0)
}

// ---------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------

/// Calendar colors (shell tokens only): your calendar, Team, Meetings.
const CAL_YOU: &str = shell::SUCCESS;
const CAL_TEAM: &str = shell::WARNING;
const CAL_MEETINGS: &str = shell::MUTED_FG;

const DAY_NAMES: [&str; DAYS] = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const DAY_NUMS: [&str; DAYS] = ["7", "8", "9", "10", "11"];
const DAY_LONG: [&str; DAYS] = ["Mon, Dec 7", "Tue, Dec 8", "Wed, Dec 9", "Thu, Dec 10", "Fri, Dec 11"];

#[derive(Clone, Copy)]
enum Body {
    /// A real title.
    Title(&'static str),
    /// Two skeleton bars (fractions of the block's text width).
    Skeleton(f32, f32),
}

struct Event {
    day: usize,
    start: f32,
    end: f32,
    body: Body,
    color: &'static str,
}

fn events() -> Vec<Event> {
    let mut list: Vec<Event> = (0..DAYS)
        .map(|day| Event { day, start: 9.5, end: 10.0, body: Body::Title("Standup"), color: CAL_TEAM })
        .collect();
    list.extend([
        Event { day: 0, start: 11.0, end: 12.0, body: Body::Skeleton(0.62, 0.38), color: CAL_MEETINGS },
        Event { day: 1, start: 11.0, end: 12.0, body: Body::Title("Forecast call"), color: CAL_YOU },
        Event { day: 2, start: 13.5, end: 15.0, body: Body::Skeleton(0.7, 0.42), color: CAL_TEAM },
        Event { day: 3, start: 11.0, end: 12.0, body: Body::Skeleton(0.55, 0.36), color: CAL_YOU },
        Event { day: 4, start: 14.0, end: 15.0, body: Body::Skeleton(0.66, 0.4), color: CAL_MEETINGS },
    ]);
    list
}

/// Ended events (before today's now line) are drawn quieter, like the real app.
fn ended(day: usize, end: f32) -> bool {
    day < TODAY || (day == TODAY && end <= NOW_HOUR)
}

/// "1:00" and whether it is PM, for minutes since midnight.
fn clock(minutes: i32) -> (String, bool) {
    let h24 = (minutes / 60).rem_euclid(24);
    let m = minutes.rem_euclid(60);
    let h12 = match h24 % 12 {
        0 => 12,
        h => h,
    };
    (format!("{h12}:{m:02}"), h24 >= 12)
}

fn meridiem(pm: bool) -> &'static str {
    if pm { "PM" } else { "AM" }
}

/// "1:00 – 2:00 PM" for a one hour event starting at `start` hours, snapped to 15 minutes.
pub fn time_range(start: f32) -> String {
    let start_min = ((start * 4.0).round() * 15.0) as i32;
    let (a, a_pm) = clock(start_min);
    let (b, b_pm) = clock(start_min + 60);
    if a_pm == b_pm {
        format!("{a} – {b} {}", meridiem(b_pm))
    } else {
        format!("{a} {} – {b} {}", meridiem(a_pm), meridiem(b_pm))
    }
}

fn range_text(start: f32, end: f32) -> String {
    let (a, a_pm) = clock((start * 60.0).round() as i32);
    let (b, b_pm) = clock((end * 60.0).round() as i32);
    if a_pm == b_pm {
        format!("{a} – {b} {}", meridiem(b_pm))
    } else {
        format!("{a} {} – {b} {}", meridiem(a_pm), meridiem(b_pm))
    }
}

/// The sheet's When value: "Thu, Dec 10 · 1:00 – 2:00 PM".
pub fn when_text(review_start: f32) -> String {
    format!("{} · {}", DAY_LONG[REVIEW_DAY], time_range(review_start))
}

// ---------------------------------------------------------------------------------------
// Small drawing helpers
// ---------------------------------------------------------------------------------------

/// A lucide path icon not in the shell (same stroke rules as `shell::icon`).
fn path_icon<'a>(d: &'static str, x: f32, y: f32, size: f32, color: &str) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale({s})")} fill="none" stroke={color.to_owned()}
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={d} /></g>)
}

const CHEVRON_LEFT: &str = "m15 18-6-6 6-6";
const CHEVRON_RIGHT: &str = "m9 18 6-6-6-6";

/// A 28 px ghost icon button with a custom path.
fn ghost_path_button<'a>(d: &'static str, x: f32, y: f32) -> Svgr<'a> {
    path_icon(d, x + 6.0, y + 6.0, 16.0, shell::MUTED_FG)
}

/// A rounded rect path with only the right corners rounded.
fn right_rounded(x: f32, y: f32, w: f32, h: f32, r: f32) -> String {
    let r = r.min(h / 2.0).min(w / 2.0).max(0.0);
    format!(
        "M{x} {y} H{} A{r} {r} 0 0 1 {} {} V{} A{r} {r} 0 0 1 {} {} H{x} Z",
        x + w - r,
        x + w,
        y + r,
        y + h - r,
        x + w - r,
        y + h
    )
}

/// Width of the colored left edge of an event block.
const EDGE_W: f32 = 3.0;

/// An event block: neutral card with a colored left edge and a hairline border.
/// `edge_o` is the edge opacity, `flash` a row-selected tint, `border` (color, opacity, width).
fn block_shape<'a>(x: f32, y: f32, w: f32, h: f32, edge: &str, edge_o: f32, flash: f32, border: (&str, f32, f32)) -> Svgr<'a> {
    let h = h.max(1.0);
    let inner = right_rounded(x + EDGE_W, y, w - EDGE_W, h, shell::R_ROW);
    let tint = (flash > 0.001).then(|| {
        let d = right_rounded(x + EDGE_W, y, w - EDGE_W, h, shell::R_ROW);
        fframes::svgr!(<path d={d} fill={shell::ROW_SELECTED} fill-opacity={flash.clamp(0.0, 1.0)} />)
    });
    let (bc, bo, bw) = border;
    fframes::svgr!(<g>
        <rect x={x} y={y} width={w} height={h} rx={shell::R_ROW} fill={shell::CARD} />
        <rect x={x} y={y} width={w} height={h} rx={shell::R_ROW} fill={edge.to_owned()} fill-opacity={edge_o} />
        <path d={inner} fill={shell::CARD} />
        {tint}
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={shell::R_ROW} fill="none"
            stroke={bc.to_owned()} stroke-opacity={bo} stroke-width={bw} />
    </g>)
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

fn sidebar_groups() -> Vec<SidebarGroup<'static>> {
    vec![
        SidebarGroup {
            title: None,
            rows: vec![
                shell::row(RowIcon::Icon(Icon::CalendarDays), "Calendar").selected(),
                shell::row(RowIcon::Icon(Icon::Settings), "Settings"),
            ],
        },
        SidebarGroup {
            title: Some("Calendars"),
            rows: vec![shell::row(RowIcon::None, ""), shell::row(RowIcon::None, ""), shell::row(RowIcon::None, "")],
        },
    ]
}

fn page_sidebar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let groups = sidebar_groups();
    let rx = shell::sidebar_row_x();
    let rw = shell::sidebar_row_w();
    let cals = [(cast::YOU.name, CAL_YOU), ("Team", CAL_TEAM), ("Meetings", CAL_MEETINGS)];
    let rows: Vec<Svgr> = cals
        .iter()
        .enumerate()
        .map(|(i, (name, color))| {
            let cy = shell::sidebar_row_y(&groups, 1, i) + shell::ROW_H / 2.0;
            let label = shell::ellipsize(ctx, name, 14.0, REGULAR, rw - 40.0);
            fframes::svgr!(<g>
                <rect x={rx + 11.0} y={cy - 5.0} width="10" height="10" rx="2.5" fill={color.to_owned()} />
                <text x={rx + 32.0} y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>{label}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        {shell::sidebar(ctx, "Calendar", &groups)}
        {rows}
    </g>)
}

const VIEWS: [&str; 3] = ["Agenda", "Week", "Month"];
const ACTIVE_VIEW: usize = 1;
const SEG_H: f32 = 28.0;
const SEG_PAD: f32 = 2.0;

fn seg_widths(ctx: &FFramesContext<'_, '_>) -> [f32; 3] {
    VIEWS.map(|v| kit::tw(ctx, v, 13.0, MEDIUM) + 20.0)
}

fn header_controls_y() -> f32 {
    HEADER_Y + (HEADER_H - SEG_H) / 2.0
}

/// Left x of the view toggle.
fn seg_x(ctx: &FFramesContext<'_, '_>) -> f32 {
    let total: f32 = seg_widths(ctx).iter().sum::<f32>() + 2.0 * SEG_PAD;
    SUB_W - 20.0 - total
}

/// Centre of the view toggle's Week segment.
pub fn view_toggle_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let w = seg_widths(ctx);
    (seg_x(ctx) + SEG_PAD + w[0] + w[1] / 2.0, header_controls_y() + SEG_H / 2.0)
}

fn today_button_x(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let w = 20.0 + kit::tw(ctx, "Today", 13.0, MEDIUM);
    let prev_x = seg_x(ctx) - 12.0 - 2.0 * shell::BUTTON_H - 2.0;
    (prev_x - 8.0 - w, w)
}

/// Centre of the "Today" button.
pub fn today_button_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let (x, w) = today_button_x(ctx);
    (x + w / 2.0, header_controls_y() + shell::BUTTON_H / 2.0)
}

fn header<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let y = header_controls_y();
    let sx = seg_x(ctx);
    let widths = seg_widths(ctx);
    let total: f32 = widths.iter().sum::<f32>() + 2.0 * SEG_PAD;
    let mut segs: Vec<Svgr> = Vec::new();
    let mut cx = sx + SEG_PAD;
    for (i, label) in VIEWS.iter().enumerate() {
        let w = widths[i];
        let active = i == ACTIVE_VIEW;
        if active {
            segs.push(fframes::svgr!(<rect x={cx} y={y + SEG_PAD} width={w} height={SEG_H - 2.0 * SEG_PAD} rx={shell::R_SM} fill={shell::ACCENT} />));
        }
        let fg = if active { shell::ACCENT_FG } else { shell::MUTED_FG };
        segs.push(fframes::svgr!(<text x={cx + w / 2.0} y={shell::baseline(y + SEG_H / 2.0, 13.0)} text-anchor="middle"
            font-size="13" font-weight={MEDIUM} fill={fg}>{label.to_owned()}</text>));
        cx += w;
    }
    let next_x = sx - 12.0 - shell::BUTTON_H;
    let prev_x = next_x - 2.0 - shell::BUTTON_H;
    let (today_x, _) = today_button_x(ctx);
    let (today, _) = shell::button(ctx, "Today", today_x, y, ButtonKind::Outline, None);
    fframes::svgr!(<g>
        <text x={MAIN_X + 20.0} y={shell::baseline(HEADER_Y + HEADER_H / 2.0, 26.0)} font-size="26" font-weight={MEDIUM} fill={shell::FOREGROUND}>"December 2026"</text>
        {today}
        {ghost_path_button(CHEVRON_LEFT, prev_x, y)}
        {ghost_path_button(CHEVRON_RIGHT, next_x, y)}
        <rect x={sx + 0.5} y={y + 0.5} width={total - 1.0} height={SEG_H - 1.0} rx={shell::R_ROW}
            fill="#ffffff" fill-opacity="0.03" stroke={shell::CONTROL_BORDER} stroke-width="1" />
        {segs}
        {shell::hairline(MAIN_X, DAYS_Y - 0.5, SUB_W, DAYS_Y - 0.5)}
    </g>)
}

fn day_headings<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let cy = DAYS_Y + DAYS_H / 2.0;
    let parts: Vec<Svgr> = (0..DAYS)
        .map(|d| {
            let name = DAY_NAMES[d];
            let name_w = kit::tw(ctx, name, 12.0, REGULAR);
            let gap = 6.0;
            let circle = 24.0;
            let x = column_x(d) + (COL_W - name_w - gap - circle) / 2.0;
            let nx = x + name_w + gap + circle / 2.0;
            let today = d == TODAY;
            let disc = today.then(|| fframes::svgr!(<circle cx={nx} cy={cy} r={circle / 2.0} fill={shell::PRIMARY} />));
            let num_fg = if today { shell::PRIMARY_FG } else { shell::FOREGROUND };
            fframes::svgr!(<g>
                <text x={x} y={shell::baseline(cy, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{name}</text>
                {disc}
                <text x={nx} y={shell::baseline(cy, 13.0)} text-anchor="middle" font-size="13" font-weight={MEDIUM} fill={num_fg}>{DAY_NUMS[d]}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        {parts}
        {shell::hairline(MAIN_X, GRID_Y - 0.5, SUB_W, GRID_Y - 0.5)}
    </g>)
}

fn grid<'a>() -> Svgr<'a> {
    let mut parts: Vec<Svgr> = Vec::new();
    // Column lines (one at each column's left, one closing the last column).
    for d in 0..=DAYS {
        let x = column_x(d) - 0.5;
        parts.push(shell::hairline(x, DAYS_Y, x, SUB_H));
    }
    // Hour lines and labels.
    let mut h = FIRST_HOUR;
    while h <= LAST_HOUR + 0.01 {
        let y = hour_y(h).round() - 0.5;
        parts.push(shell::hairline(GRID_X, y, GRID_R, y));
        let hi = h as i32;
        let label = format!("{} {}", match hi % 12 { 0 => 12, v => v }, if hi >= 12 { "PM" } else { "AM" });
        parts.push(fframes::svgr!(<text x={GRID_X - 8.0} y={y + 4.0} text-anchor="end" font-size="11" font-weight={REGULAR} fill={shell::MUTED_FG}>{label}</text>));
        h += 1.0;
    }
    fframes::svgr!(<g>{parts}</g>)
}

fn event_block<'a>(ctx: &FFramesContext<'a, '_>, e: &Event) -> Svgr<'a> {
    let (x, y, w, h) = block_rect(e.day, e.start, e.end);
    let done = ended(e.day, e.end);
    let edge_o = if done { 0.45 } else { 0.85 };
    let title_fg = if done { shell::MUTED_FG } else { shell::FOREGROUND };
    let shape = block_shape(x, y, w, h, e.color, edge_o, 0.0, (shell::BORDER, shell::BORDER_OPACITY, 1.0));
    let tx = x + EDGE_W + 7.0;
    let text_w = w - (tx - x) - 8.0;
    let content = match e.body {
        Body::Title(title) => {
            let compact = e.end - e.start < 0.75;
            if compact {
                let cy = y + h / 2.0;
                let (t, _) = clock((e.start * 60.0).round() as i32);
                let time = format!("{t} {}", meridiem(e.start >= 12.0));
                let title_w = kit::tw(ctx, title, 12.0, MEDIUM);
                fframes::svgr!(<g>
                    <text x={tx} y={shell::baseline(cy, 12.0)} font-size="12" font-weight={MEDIUM} fill={title_fg}>{title}</text>
                    <text x={tx + title_w + 6.0} y={shell::baseline(cy, 11.0)} font-size="11" font-weight={REGULAR} fill={shell::MUTED_FG}>{time}</text>
                </g>)
            } else {
                let time = shell::ellipsize(ctx, &range_text(e.start, e.end), 11.0, REGULAR, text_w);
                let title = shell::ellipsize(ctx, title, 12.0, MEDIUM, text_w);
                fframes::svgr!(<g>
                    <text x={tx} y={y + 17.0} font-size="12" font-weight={MEDIUM} fill={title_fg}>{title}</text>
                    <text x={tx} y={y + 32.0} font-size="11" font-weight={REGULAR} fill={shell::MUTED_FG}>{time}</text>
                </g>)
            }
        }
        Body::Skeleton(a, b) => {
            let o = if done { 0.6 } else { 1.0 };
            fframes::svgr!(<g opacity={o}>
                {shell::skeleton(tx, y + 11.0, text_w * a, 5.0)}
                {shell::skeleton(tx, y + 25.0, text_w * b, 4.0)}
            </g>)
        }
    };
    fframes::svgr!(<g>{shape}{content}</g>)
}

fn now_line<'a>() -> Svgr<'a> {
    let y = now_y();
    let x = column_x(TODAY);
    fframes::svgr!(<g>
        <rect x={x} y={y - 0.75} width={COL_W} height="1.5" fill={shell::PRIMARY} />
        <circle cx={x} cy={y} r="4" fill={shell::PRIMARY} />
    </g>)
}

fn story_block<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let moving = view.moving.clamp(0.0, 1.0);
    let agent = view.agent_on_event.clamp(0.0, 1.0);
    let (x, y0, w, h) = story_rect(view.review_start);
    let lift = 2.0 * moving;
    let y = y0 - lift;

    // Ghost outline at the original slot while moving.
    let ghost = (moving > 0.001).then(|| {
        let (gx, gy, gw, gh) = story_rect(REVIEW_FROM);
        fframes::svgr!(<rect x={gx + 0.5} y={gy + 0.5} width={gw - 1.0} height={gh - 1.0} rx={shell::R_ROW}
            fill="none" stroke={shell::MUTED_FG} stroke-opacity={0.55 * moving} stroke-width="1" stroke-dasharray="4 3" />)
    });
    // Shadow: always a little, stronger while lifted.
    let shadow = fframes::svgr!(<g>
        <rect x={x - 1.0} y={y + 2.0 + 4.0 * moving} width={w + 2.0} height={h} rx={shell::R_ROW + 1.0} fill="#000000" fill-opacity={0.18 + 0.22 * moving} />
        <rect x={x - 4.0} y={y + 6.0 + 8.0 * moving} width={w + 8.0} height={h} rx={shell::R_ROW + 4.0} fill="#000000" fill-opacity={0.16 * moving} />
    </g>);

    let border = if agent > 0.001 {
        (shell::PRIMARY, 0.9 * agent, 1.0 + 0.5 * agent)
    } else if view.selected {
        (shell::FOREGROUND, 0.35, 1.5)
    } else {
        (shell::BORDER, shell::BORDER_OPACITY, 1.0)
    };
    let shape = block_shape(x, y, w, h, shell::PRIMARY, 1.0, view.flash, border);

    // Agent presence: avatar on the top-right corner, "Moving" tag left of it.
    let av = 16.0;
    let av_x = x + w - av + 6.0;
    let av_y = y - 6.0;
    let tag_w = 12.0 + kit::tw(ctx, "Moving", 12.0, MEDIUM);
    let tag_x = av_x - 4.0 - tag_w;
    let tag_y = av_y + av / 2.0 - shell::TAG_H / 2.0;

    let tx = x + EDGE_W + 7.0;
    let full_w = w - (tx - x) - 8.0;
    let title_w = if agent > 0.001 { (tag_x - 6.0 - tx).min(full_w) } else { full_w };
    let title = shell::ellipsize(ctx, REVIEW_TITLE, 12.0, MEDIUM, title_w);
    let time = shell::ellipsize(ctx, &time_range(view.review_start), 11.0, REGULAR, full_w);

    let presence = (agent > 0.001).then(|| {
        let (t, _) = shell::tag(ctx, "Moving", tag_x, tag_y, Tone::Primary);
        let slide = (1.0 - agent) * 4.0;
        fframes::svgr!(<g opacity={agent} transform={format!("translate(0 {slide})")}>
            <rect x={tag_x} y={tag_y} width={tag_w} height={shell::TAG_H} rx={shell::R_ROW} fill={shell::SURFACE} />
            {t}
            <rect x={av_x - 2.0} y={av_y - 2.0} width={av + 4.0} height={av + 4.0} rx="5" fill={shell::SURFACE} />
            {shell::agent_avatar(av_x, av_y, av, None)}
        </g>)
    });

    fframes::svgr!(<g>
        {ghost}
        {shadow}
        {shape}
        <text x={tx} y={y + 17.0} font-size="12" font-weight={MEDIUM} fill={shell::FOREGROUND}>{title}</text>
        <text x={tx} y={y + 32.0} font-size="11" font-weight={REGULAR} fill={shell::MUTED_FG}>{time}</text>
        {presence}
    </g>)
}

/// The Calendar page (sidebar + week view) in window coordinates, drawn over
/// `shell::frame` with `App::Calendar` active.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let blocks: Vec<Svgr> = events().iter().map(|e| event_block(ctx, e)).collect();
    let clip_h = SUB_H - GRID_Y;
    fframes::svgr!(<g font-family={SANS}>
        {page_sidebar(ctx)}
        {header(ctx)}
        {day_headings(ctx)}
        <defs><clipPath id="substrate-calendar-grid-clip"><rect x={MAIN_X} y={GRID_Y} width={SUB_W - MAIN_X} height={clip_h} /></clipPath></defs>
        <g clip-path="url(#substrate-calendar-grid-clip)">
            {grid()}
            {blocks}
            {now_line()}
            {story_block(ctx, view)}
        </g>
    </g>)
}

/// The shell state for the Calendar page.
pub fn shell_state() -> shell::Shell {
    shell::Shell::new(App::Calendar)
}

// ---------------------------------------------------------------------------------------
// Sheet body
// ---------------------------------------------------------------------------------------

/// Top y of the When row in the sheet body (body-local).
pub const SHEET_WHEN_ROW_Y: f32 = 64.0;
/// Height of the When row (two lines: time, time zone).
pub const SHEET_WHEN_ROW_H: f32 = 52.0;

fn row_text<'a>(x: f32, text: String, fill: &str) -> Svgr<'a> {
    fframes::svgr!(<text x={x} y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={fill.to_owned()}>{text}</text>)
}

/// The body of the "Event" sheet for Design review (body-local coordinates, `SHEET_BODY_W` wide).
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let value_w = w - shell::PROP_LABEL_W;
    let working = view.agent_working.clamp(0.0, 1.0);

    // Title and calendar line.
    let title = fframes::svgr!(<text x="0" y="20" font-size="18" font-weight={MEDIUM} fill={shell::FOREGROUND}>{REVIEW_TITLE}</text>);
    let cal_line = fframes::svgr!(<g>
        <rect x="0" y="37" width="10" height="10" rx="2.5" fill={CAL_MEETINGS} />
        <text x="18" y={shell::baseline(42.0, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>"Meetings"</text>
    </g>);

    // When (with flash and agent presence).
    let y = SHEET_WHEN_ROW_Y;
    let flash = (view.when_flash > 0.001).then(|| {
        fframes::svgr!(<rect x="-8" y={y} width={w + 16.0} height={SHEET_WHEN_ROW_H} rx={shell::R_ROW} fill={shell::ROW_SELECTED} fill-opacity={view.when_flash.clamp(0.0, 1.0)} />)
    });
    // Two lines like the real sheet: the time, then the time zone. The agent sits at the
    // right of the second line (the time is too wide to share its line).
    let tag_label = "Working";
    let tag_w = 12.0 + kit::tw(ctx, tag_label, 12.0, MEDIUM);
    let av = 16.0;
    let presence_w = av + 4.0 + tag_w;
    let when = shell::ellipsize(ctx, &when_text(view.review_start), 14.0, REGULAR, value_w);
    let line2_cy = 37.0;
    let zone_max = if working > 0.001 { value_w - presence_w - 8.0 } else { value_w };
    let zone = shell::ellipsize(ctx, "Times in Pacific Time", 12.0, REGULAR, zone_max);
    let presence = (working > 0.001).then(|| {
        let px = value_w - presence_w;
        let (t, _) = shell::tag(ctx, tag_label, px + av + 4.0, line2_cy - shell::TAG_H / 2.0, Tone::Primary);
        let slide = (1.0 - working) * 6.0;
        fframes::svgr!(<g opacity={working} transform={format!("translate({slide} 0)")}>
            {shell::agent_avatar(px, line2_cy - av / 2.0, av, None)}
            {t}
        </g>)
    });
    let when_val = fframes::svgr!(<g>
        {row_text(0.0, when, shell::FOREGROUND)}
        <text x="0" y={shell::baseline(line2_cy, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{zone}</text>
        {presence}
    </g>);

    // Meeting link.
    let join_w = kit::tw(ctx, "Join call", 14.0, REGULAR);
    let meeting_val = fframes::svgr!(<g>
        {shell::icon(Icon::Video, 0.0, 8.0, 16.0, shell::MUTED_FG, 1.0)}
        {row_text(24.0, "Join call".to_owned(), shell::PRIMARY)}
        {shell::icon(Icon::ArrowUpRight, 24.0 + join_w + 3.0, 9.0, 14.0, shell::PRIMARY, 1.0)}
    </g>);

    // Guests: three overlapping avatars.
    let guests = [cast::FOUNDER, cast::DESIGNER, cast::YOU];
    let guest_svgs: Vec<Svgr> = guests
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let gx = i as f32 * 14.0;
            fframes::svgr!(<g>
                <circle cx={gx + 10.0} cy="16" r="12" fill={shell::SURFACE} />
                {shell::person_avatar(ctx, p, gx, 6.0, 20.0)}
            </g>)
        })
        .collect();
    let guests_val = fframes::svgr!(<g>
        {guest_svgs}
        <text x={2.0 * 14.0 + 20.0 + 8.0} y={shell::baseline(16.0, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>"3 guests"</text>
    </g>);

    let props = fframes::svgr!(<g>
        {flash}
        {shell::property_row(ctx, 0.0, y, w, "When", when_val)}
        {shell::property_row(ctx, 0.0, y + SHEET_WHEN_ROW_H, w, "Location", shell::prop_text("Meeting room 2"))}
        {shell::property_row(ctx, 0.0, y + SHEET_WHEN_ROW_H + 32.0, w, "Meeting", meeting_val)}
        {shell::property_row(ctx, 0.0, y + SHEET_WHEN_ROW_H + 64.0, w, "Guests", guests_val)}
    </g>);

    // Linked records.
    let ly = y + SHEET_WHEN_ROW_H + 96.0 + 24.0;
    let linked = [(Icon::File, "Onboarding mockups v3", "File"), (Icon::Hash, "team", "Channel")];
    let linked_rows: Vec<Svgr> = linked
        .iter()
        .enumerate()
        .map(|(i, (ic, label, kind))| {
            let ry = ly + shell::SECTION_H + 4.0 + i as f32 * 32.0;
            let kind_w = kit::tw(ctx, kind, 12.0, REGULAR);
            let label = shell::ellipsize(ctx, label, 14.0, REGULAR, w - 24.0 - kind_w - 16.0);
            fframes::svgr!(<g>
                {shell::icon(*ic, 0.0, ry + 8.0, 16.0, shell::MUTED_FG, 1.0)}
                <text x="24" y={ry + shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{label}</text>
                <text x={w} y={ry + shell::PROP_BASELINE} text-anchor="end" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{kind.to_owned()}</text>
            </g>)
        })
        .collect();
    let linked_sec = shell::section_title(ctx, 0.0, ly, "Linked records", Some("2"));

    // Interactions: one skeleton row.
    let iy = ly + shell::SECTION_H + 4.0 + 64.0 + 20.0;
    let card_y = iy + shell::SECTION_H + 6.0;
    let inter = fframes::svgr!(<g>
        {shell::section_title(ctx, 0.0, iy, "Interactions", None)}
        <rect x="0.5" y={card_y + 0.5} width={w - 1.0} height="55" rx={shell::R_BLOCK} fill={shell::CARD}
            stroke={shell::BORDER} stroke-opacity={shell::BORDER_OPACITY} stroke-width="1" />
        {shell::icon(Icon::Clock, 12.0, card_y + 12.0, 16.0, shell::MUTED_FG, 1.0)}
        {shell::skeleton(38.0, card_y + 16.0, w * 0.42, 6.0)}
        {shell::skeleton(38.0, card_y + 33.0, w * 0.62, 5.0)}
    </g>);

    fframes::svgr!(<g font-family={SANS}>
        {title}
        {cal_line}
        {props}
        {linked_sec}
        {linked_rows}
        {inter}
    </g>)
}
