//! Substrate Tasks: the "Projects" sidebar, the "Checkout v2" project page with its status
//! board, and the body of the task record sheet for the story task.
//!
//! Draw `shell::frame` with `App::Tasks` active, then [`page`] on top. For the record sheet,
//! pass [`sheet_body`] to `shell::sheet(ctx, "Task", slide, body)`.
//!
//! `View` fields (all progress fields run 0.0 to 1.0 unless noted):
//! - `status`: the story task's status (`InProgress` in the story start). The board puts the
//!   story card in this status's column; the sheet shows it in the Status row.
//! - `move_anim`: the story card moves from the `status` column to the next status column
//!   (In progress -> In review). It lifts (shadow, small scale), glides on a slight arc and
//!   lands at the top of the target column. Cards below its old slot close the gap, the
//!   target column makes room, and the column counts and the card's status icon switch at
//!   0.5. Eased inside; pass linear progress. At 1.0 it looks exactly like `status` = the
//!   next status with `move_anim` = 0.0.
//! - `agent_on_card`: the agent works on the story card: a 16 px agent avatar and a primary
//!   "Working" tag fade in on its meta row, and the card gets a 1 px primary border.
//! - `flash`: tints the story card with ROW_SELECTED (use 1 -> 0 after it lands).
//! - `hover_card`: row-hover tint on the story card. `selected`: selected card (sheet open).
//! - Sheet only: `status_flash` tints the Status row; `agent_working` shows the agent avatar
//!   and a "Working" tag at the right of the Status row; `subtasks_done` (0.0 to 3.0) ticks
//!   the three subtasks to Completed one by one and updates the "n/3" count; `discussion`
//!   fades in the agent's discussion message.
//!
//! Anchors (window coordinates): [`story_card_center`], [`story_card_rect`],
//! [`new_task_center`], [`column_rect`]. Sheet body (body-local): [`SHEET_STATUS_ROW_Y`].
use super::shell::{self, ButtonKind, Icon, RowIcon, SidebarGroup, TaskStatus, Tone};
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, REGULAR, SANS, SEMIBOLD, SUB_H};
use fframes::{FFramesContext, Svgr};

/// The story task's title.
pub const STORY_TITLE: &str = "Checkout retries fail after webhook timeout";
/// The project.
pub const PROJECT: &str = "Checkout v2";
/// The project description.
pub const PROJECT_DESCRIPTION: &str = "Rebuild of the checkout and payment flow.";
/// Due date on the card and in the sheet.
pub const DUE_SHORT: &str = "Dec 11";
pub const DUE_LONG: &str = "Fri, Dec 11";

#[derive(Debug, Clone)]
pub struct View {
    pub status: TaskStatus,
    pub move_anim: f32,
    pub agent_on_card: f32,
    pub flash: f32,
    pub hover_card: bool,
    pub selected: bool,
    pub status_flash: f32,
    pub agent_working: f32,
    pub subtasks_done: f32,
    pub discussion: f32,
}

impl View {
    /// The story start: the task is in progress, two of three subtasks are done.
    pub fn story() -> Self {
        View {
            status: TaskStatus::InProgress,
            move_anim: 0.0,
            agent_on_card: 0.0,
            flash: 0.0,
            hover_card: false,
            selected: false,
            status_flash: 0.0,
            agent_working: 0.0,
            subtasks_done: 2.0,
            discussion: 0.0,
        }
    }
}

impl Default for View {
    fn default() -> Self {
        View::story()
    }
}

// ---------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------

const PAD_X: f32 = 24.0;
const HEADER_TOP: f32 = shell::CONTENT_Y + 20.0;
const TABS_Y: f32 = shell::CONTENT_Y + 74.0;
const TABS_H: f32 = 36.0;
const TOOLBAR_Y: f32 = TABS_Y + TABS_H + 12.0;
const TOOLBAR_H: f32 = 32.0;
const BOARD_X_PAD: f32 = 16.0;
const BOARD_Y: f32 = TOOLBAR_Y + TOOLBAR_H + 12.0;
const BOARD_BOTTOM: f32 = SUB_H - 16.0;
const COL_GAP: f32 = 12.0;
const COL_PAD: f32 = 10.0;
const COL_HEAD_H: f32 = 24.0;
const CARD_GAP: f32 = 8.0;
const CARD_PAD: f32 = 12.0;
const CARD_TITLE: f32 = 13.0;
const CARD_LINE_H: f32 = 18.0;
const CARD_META_H: f32 = 20.0;

/// The four board statuses, in column order.
const BOARD: [TaskStatus; 4] = [TaskStatus::NotStarted, TaskStatus::InProgress, TaskStatus::InReview, TaskStatus::Completed];

fn board_index(s: TaskStatus) -> Option<usize> {
    BOARD.iter().position(|b| *b == s)
}

fn col_w() -> f32 {
    let (_, _, mw, _) = shell::main_rect(true, 0.0);
    (mw - 2.0 * BOARD_X_PAD - 3.0 * COL_GAP) / 4.0
}

/// Board column `i` (0 Not started .. 3 Completed) as (x, y, w, h).
pub fn column_rect(i: usize) -> (f32, f32, f32, f32) {
    let (mx, _, _, _) = shell::main_rect(true, 0.0);
    let w = col_w();
    (mx + BOARD_X_PAD + i as f32 * (w + COL_GAP), BOARD_Y, w, BOARD_BOTTOM - BOARD_Y)
}

fn card_w() -> f32 {
    col_w() - 2.0 * COL_PAD
}

fn title_w() -> f32 {
    card_w() - 2.0 * CARD_PAD - 16.0 - 8.0
}

fn cards_top(i: usize) -> f32 {
    column_rect(i).1 + COL_PAD + COL_HEAD_H + 10.0
}

fn card_h(lines: usize) -> f32 {
    CARD_PAD + lines as f32 * CARD_LINE_H + 8.0 + CARD_META_H + CARD_PAD
}

/// Centre of the primary "New task" button.
pub fn new_task_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    let w = 10.0 + 22.0 + kit::tw(ctx, "New task", 13.0, MEDIUM) + 10.0;
    (mx + mw - PAD_X - w / 2.0, HEADER_TOP + 14.0)
}

// ---------------------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------------------

#[derive(Clone)]
enum Title {
    Real(&'static str),
    /// Skeleton title: widths of the bars as fractions of the title width.
    Skel(&'static [f32]),
}

#[derive(Clone)]
struct Card {
    title: Title,
    status: TaskStatus,
    priority: u8,
    due: Option<&'static str>,
    who: Person,
}

fn card_lines(ctx: &FFramesContext<'_, '_>, card: &Card) -> Vec<String> {
    match card.title {
        Title::Real(t) => {
            let mut lines = kit::wrap(ctx, t, CARD_TITLE, MEDIUM, title_w());
            if lines.len() > 2 {
                let rest = lines[1..].join(" ");
                lines.truncate(1);
                lines.push(shell::ellipsize(ctx, &rest, CARD_TITLE, MEDIUM, title_w()));
            }
            lines
        }
        Title::Skel(bars) => bars.iter().map(|_| String::new()).collect(),
    }
}

fn story_card() -> Card {
    Card { title: Title::Real(STORY_TITLE), status: TaskStatus::InProgress, priority: 3, due: Some(DUE_SHORT), who: cast::YOU }
}

/// The other cards of each column, top to bottom (the story card is not in these lists).
fn column_cards(i: usize) -> Vec<Card> {
    let s = BOARD[i];
    let sk = |bars: &'static [f32], priority: u8, who: Person| Card { title: Title::Skel(bars), status: s, priority, due: None, who };
    match i {
        0 => vec![
            Card { title: Title::Real("Export fails for large tables"), status: s, priority: 2, due: Some("Dec 9"), who: cast::ENGINEER },
            sk(&[0.9, 0.5], 1, cast::DESIGNER),
            sk(&[0.75], 2, cast::FOUNDER),
        ],
        1 => vec![
            Card { title: Title::Real("Cache invoice PDFs on first render"), status: s, priority: 2, due: Some("Dec 14"), who: cast::SALES },
            sk(&[0.85, 0.4], 1, cast::ENGINEER),
        ],
        2 => vec![sk(&[0.95, 0.55], 2, cast::DESIGNER), sk(&[0.7], 1, cast::YOU)],
        _ => vec![sk(&[0.8, 0.45], 1, cast::SUCCESS), sk(&[0.65], 2, cast::YOU), sk(&[0.9, 0.3], 1, cast::ENGINEER)],
    }
}

/// Visual state of a card beyond its data.
#[derive(Default, Clone, Copy)]
struct CardFx {
    agent: f32,
    flash: f32,
    hover: bool,
    selected: bool,
    lift: f32,
}

fn draw_card<'a>(ctx: &FFramesContext<'a, '_>, card: &Card, x: f32, y: f32, fx: CardFx) -> Svgr<'a> {
    let w = card_w();
    let lines = card_lines(ctx, card);
    let h = card_h(lines.len());
    let tx = x + CARD_PAD + 16.0 + 8.0;
    let title_svg: Vec<Svgr> = match card.title {
        Title::Real(_) => lines
            .iter()
            .enumerate()
            .map(|(l, line)| {
                let b = shell::baseline(y + CARD_PAD + CARD_LINE_H * (l as f32 + 0.5), CARD_TITLE);
                fframes::svgr!(<text x={tx} y={b} font-size={CARD_TITLE} font-weight={MEDIUM} fill={shell::FOREGROUND}>{line.clone()}</text>)
            })
            .collect(),
        Title::Skel(bars) => bars
            .iter()
            .enumerate()
            .map(|(l, f)| shell::skeleton(tx, y + CARD_PAD + CARD_LINE_H * (l as f32 + 0.5) - 3.0, title_w() * f, 6.0))
            .collect(),
    };
    let status_svg = shell::status_icon(card.status, x + CARD_PAD, y + CARD_PAD + 1.0, 16.0);
    // Meta row: priority, due date ... agent + Working, assignee.
    let my = y + CARD_PAD + lines.len() as f32 * CARD_LINE_H + 8.0;
    let mcy = my + CARD_META_H / 2.0;
    let prio = shell::priority_icon(card.priority, x + CARD_PAD, mcy - 7.0, 14.0);
    let due = match card.due {
        Some(d) => fframes::svgr!(<text x={x + CARD_PAD + 20.0} y={shell::baseline(mcy, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{d}</text>),
        None => shell::skeleton(x + CARD_PAD + 20.0, mcy - 2.5, 34.0, 5.0),
    };
    let right = x + w - CARD_PAD;
    let assignee = shell::person_avatar(ctx, &card.who, right - 20.0, mcy - 10.0, 20.0);
    let agent = (fx.agent > 0.001).then(|| {
        let a = kit::smooth(fx.agent, 0.0, 1.0);
        let (tag, tag_w) = shell::tag(ctx, "Working", 0.0, 0.0, Tone::Primary);
        let tag_x = right - 20.0 - 6.0 - tag_w;
        let av_x = tag_x - 4.0 - 16.0;
        let dx = (1.0 - a) * 6.0;
        fframes::svgr!(<g opacity={a} transform={format!("translate({dx} 0)")}>
            {shell::agent_avatar(av_x, mcy - 8.0, 16.0, None)}
            <g transform={format!("translate({tag_x} {})", mcy - shell::TAG_H / 2.0)}>{tag}</g>
        </g>)
    });
    let bg = if fx.selected { shell::ROW_SELECTED } else { shell::SURFACE };
    let flash = (fx.flash > 0.001).then(|| {
        fframes::svgr!(<rect x={x} y={y} width={w} height={h} rx={shell::R_BLOCK} fill={shell::ROW_SELECTED} fill-opacity={fx.flash.clamp(0.0, 1.0)} />)
    });
    let hover = fx.hover.then(|| {
        fframes::svgr!(<rect x={x} y={y} width={w} height={h} rx={shell::R_BLOCK} fill={shell::ROW_HOVER} fill-opacity={shell::ROW_HOVER_OPACITY} />)
    });
    let primary_border = (fx.agent > 0.001).then(|| {
        fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={shell::R_BLOCK} fill="none"
            stroke={shell::PRIMARY} stroke-opacity={fx.agent.clamp(0.0, 1.0)} stroke-width="1" />)
    });
    let shadow = (fx.lift > 0.001).then(|| {
        let l = fx.lift.clamp(0.0, 1.0);
        fframes::svgr!(<g>
            <rect x={x - 2.0} y={y + 6.0} width={w + 4.0} height={h + 2.0} rx={shell::R_BLOCK + 2.0} fill="#000000" fill-opacity={0.22 * l} />
            <rect x={x - 6.0} y={y + 12.0} width={w + 12.0} height={h + 4.0} rx={shell::R_BLOCK + 6.0} fill="#000000" fill-opacity={0.14 * l} />
        </g>)
    });
    fframes::svgr!(<g>
        {shadow}
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={shell::R_BLOCK} fill={bg}
            stroke={shell::BORDER} stroke-opacity={shell::BORDER_OPACITY} stroke-width="1" />
        {flash}
        {hover}
        {primary_border}
        {status_svg}
        {title_svg}
        {prio}
        {due}
        {agent}
        {assignee}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Board geometry with the move
// ---------------------------------------------------------------------------------------

/// From / to column of the story card and the eased travel 0..1.
fn story_move(view: &View) -> Option<(usize, usize, f32)> {
    let from = board_index(view.status)?;
    let to = (from + 1).min(BOARD.len() - 1);
    let m = if to == from { 0.0 } else { view.move_anim.clamp(0.0, 1.0) };
    Some((from, to, kit::smooth(m, 0.0, 1.0)))
}

fn story_height(ctx: &FFramesContext<'_, '_>) -> f32 {
    card_h(card_lines(ctx, &story_card()).len())
}

/// The story card's rect (x, y, w, h) for `view`, without the lift scale.
pub fn story_card_rect(ctx: &FFramesContext<'_, '_>, view: &View) -> Option<(f32, f32, f32, f32)> {
    let (from, to, e) = story_move(view)?;
    let (fx, _, _, _) = column_rect(from);
    let (tx, _, _, _) = column_rect(to);
    let x = fx + (tx - fx) * e + COL_PAD;
    let arc = -8.0 * (std::f32::consts::PI * e).sin();
    let y = cards_top(from) + (cards_top(to) - cards_top(from)) * e + arc;
    Some((x, y, card_w(), story_height(ctx)))
}

/// Centre of the story card (aim the cursor here), or the board centre if it is not shown.
pub fn story_card_center(ctx: &FFramesContext<'_, '_>, view: &View) -> (f32, f32) {
    match story_card_rect(ctx, view) {
        Some((x, y, w, h)) => (x + w / 2.0, y + h / 2.0),
        None => {
            let (x, y, w, h) = column_rect(1);
            (x + w / 2.0, y + h / 2.0)
        }
    }
}

fn board<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let mv = story_move(view);
    let raw_m = view.move_anim.clamp(0.0, 1.0);
    let past_mid = raw_m >= 0.5;
    let story_slot = story_height(ctx) + CARD_GAP;
    let mut out: Vec<Svgr> = Vec::new();
    for i in 0..BOARD.len() {
        let (cx, cy, cw, ch) = column_rect(i);
        let others = column_cards(i);
        // Where the story card counts (and takes room) in this column.
        let (room, has_story) = match mv {
            Some((from, to, e)) if from != to => {
                if i == from {
                    (1.0 - e, !past_mid)
                } else if i == to {
                    (e, past_mid)
                } else {
                    (0.0, false)
                }
            }
            Some((from, _, _)) => (if i == from { 1.0 } else { 0.0 }, i == from),
            None => (0.0, false),
        };
        let count = others.len() + usize::from(has_story);
        let s = BOARD[i];
        let label_x = cx + COL_PAD + 22.0;
        let head_cy = cy + COL_PAD + COL_HEAD_H / 2.0;
        let label_w = kit::tw(ctx, s.label(), 14.0, MEDIUM);
        out.push(fframes::svgr!(<g>
            <rect x={cx} y={cy} width={cw} height={ch} rx={shell::R_BLOCK} fill={shell::INSET} />
            {shell::status_icon(s, cx + COL_PAD, head_cy - 8.0, 16.0)}
            <text x={label_x} y={shell::baseline(head_cy, 14.0)} font-size="14" font-weight={MEDIUM} fill={shell::FOREGROUND}>{s.label()}</text>
            <text x={label_x + label_w + 8.0} y={shell::baseline(head_cy, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{count.to_string()}</text>
            {shell::icon(Icon::Plus, cx + cw - COL_PAD - 18.0, head_cy - 7.0, 14.0, shell::MUTED_FG, 1.0)}
        </g>));
        let mut y = cards_top(i) + room * story_slot;
        for card in &others {
            out.push(draw_card(ctx, card, cx + COL_PAD, y, CardFx::default()));
            y += card_h(card_lines(ctx, card).len()) + CARD_GAP;
        }
    }
    // The story card on top of everything.
    if let (Some((x, y, w, h)), Some((from, to, e))) = (story_card_rect(ctx, view), mv) {
        let status = if from != to && past_mid { BOARD[to] } else { BOARD[from] };
        let lift = (std::f32::consts::PI * e).sin();
        let card = Card { status, ..story_card() };
        let fx = CardFx { agent: view.agent_on_card, flash: view.flash, hover: view.hover_card, selected: view.selected, lift };
        let sc = 1.0 + 0.03 * lift;
        let (ox, oy) = (x + w / 2.0, y + h / 2.0);
        let rot = -1.2 * lift;
        out.push(fframes::svgr!(<g transform={format!("translate({ox} {oy}) rotate({rot}) scale({sc}) translate({} {})", -ox, -oy)}>
            {draw_card(ctx, &card, x, y, fx)}
        </g>));
    }
    fframes::svgr!(<g>{out}</g>)
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

fn sidebar_groups() -> Vec<SidebarGroup<'static>> {
    vec![SidebarGroup {
        title: None,
        rows: vec![
            shell::row(RowIcon::Icon(Icon::FolderKanban), PROJECT).selected(),
            shell::row(RowIcon::Icon(Icon::FolderKanban), "Onboarding"),
            shell::row(RowIcon::Icon(Icon::FolderKanban), "Mobile app"),
            shell::row(RowIcon::Icon(Icon::FolderKanban), "Website"),
        ],
    }]
}

fn header<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    let x = mx + PAD_X;
    let title_cy = HEADER_TOP + 14.0;
    let (btn, btn_w) = shell::button(ctx, "New task", 0.0, 0.0, ButtonKind::Primary, Some(Icon::Plus));
    let btn_x = mx + mw - PAD_X - btn_w;
    // Line tabs.
    let tabs = ["Tasks", "Archived", "Discussions", "Settings"];
    let mut tx = x;
    let mut tab_svgs: Vec<Svgr> = Vec::new();
    for (i, t) in tabs.iter().enumerate() {
        let w = kit::tw(ctx, t, 14.0, MEDIUM);
        let active = i == 0;
        let fill = if active { shell::FOREGROUND } else { shell::MUTED_FG };
        tab_svgs.push(fframes::svgr!(<text x={tx} y={shell::baseline(TABS_Y + TABS_H / 2.0, 14.0)} font-size="14" font-weight={MEDIUM} fill={fill}>{*t}</text>));
        if active {
            tab_svgs.push(fframes::svgr!(<rect x={tx} y={TABS_Y + TABS_H - 2.0} width={w} height="2" rx="1" fill={shell::FOREGROUND} />));
        }
        tx += w + 24.0;
    }
    fframes::svgr!(<g>
        {shell::icon(Icon::FolderKanban, x, title_cy - 12.0, 24.0, shell::MUTED_FG, 1.0)}
        <text x={x + 34.0} y={shell::baseline(title_cy, 20.0)} font-size="20" font-weight={MEDIUM} fill={shell::FOREGROUND}>{PROJECT}</text>
        <text x={x + 34.0} y={shell::baseline(title_cy + 26.0, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>{PROJECT_DESCRIPTION}</text>
        <g transform={format!("translate({btn_x} {})", HEADER_TOP)}>{btn}</g>
        {tab_svgs}
        {shell::hairline(mx, TABS_Y + TABS_H - 0.5, mx + mw, TABS_Y + TABS_H - 0.5)}
    </g>)
}

fn toolbar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    let x = mx + PAD_X;
    let y = TOOLBAR_Y;
    let cy = y + TOOLBAR_H / 2.0;
    let search_w = 240.0;
    // Filter chip: an applied "Active" scope filter.
    let chip_x = x + search_w + 12.0;
    let chip_label = "Active";
    let chip_w = 8.0 + 14.0 + 6.0 + kit::tw(ctx, chip_label, 13.0, MEDIUM) + 6.0 + 12.0 + 8.0;
    let chip_h = shell::BUTTON_H;
    let chip_y = cy - chip_h / 2.0;
    // List / Board toggle (Board active).
    let seg = |label: &str| 8.0 + 16.0 + 6.0 + kit::tw(ctx, label, 13.0, MEDIUM) + 10.0;
    let list_w = seg("List");
    let board_w = seg("Board");
    let tog_w = list_w + board_w + 4.0;
    let tog_x = mx + mw - PAD_X - tog_w;
    let tog_y = cy - chip_h / 2.0;
    let seg_svg = |label: &'static str, ic: Icon, sx: f32, w: f32, active: bool| {
        let fg = if active { shell::ACCENT_FG } else { shell::MUTED_FG };
        let bg = active.then(|| fframes::svgr!(<rect x={sx} y={tog_y + 2.0} width={w} height={chip_h - 4.0} rx={shell::R_SM} fill={shell::ACCENT} />));
        fframes::svgr!(<g>
            {bg}
            {shell::icon(ic, sx + 8.0, cy - 8.0, 16.0, fg, 1.0)}
            <text x={sx + 30.0} y={shell::baseline(cy, 13.0)} font-size="13" font-weight={MEDIUM} fill={fg}>{label}</text>
        </g>)
    };
    fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={search_w - 1.0} height={TOOLBAR_H - 1.0} rx={shell::R_ROW} fill="#ffffff" fill-opacity="0.03"
            stroke={shell::CONTROL_BORDER} stroke-width="1" />
        <text x={x + 12.0} y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>"Search tasks"</text>
        <rect x={chip_x + 0.5} y={chip_y + 0.5} width={chip_w - 1.0} height={chip_h - 1.0} rx={shell::R_ROW} fill={shell::ACCENT}
            stroke={shell::BORDER} stroke-opacity={shell::BORDER_OPACITY} stroke-width="1" />
        {shell::icon(Icon::ListTodo, chip_x + 8.0, cy - 7.0, 14.0, shell::ACCENT_FG, 0.7)}
        <text x={chip_x + 28.0} y={shell::baseline(cy, 13.0)} font-size="13" font-weight={MEDIUM} fill={shell::ACCENT_FG}>{chip_label}</text>
        {shell::icon(Icon::X, chip_x + chip_w - 8.0 - 12.0, cy - 6.0, 12.0, shell::ACCENT_FG, 0.6)}
        <rect x={tog_x + 0.5} y={tog_y + 0.5} width={tog_w - 1.0} height={chip_h - 1.0} rx={shell::R_ROW} fill="none"
            stroke={shell::CONTROL_BORDER} stroke-width="1" />
        {seg_svg("List", Icon::ListTodo, tog_x + 2.0, list_w, false)}
        {seg_svg("Board", Icon::LayoutDashboard, tog_x + 2.0 + list_w, board_w, true)}
    </g>)
}

/// The Tasks page (sidebar + project page with the board), in window coordinates. Draw it
/// over `shell::frame` with `App::Tasks` active.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={SANS}>
        {shell::sidebar(ctx, "Projects", &sidebar_groups())}
        {header(ctx)}
        {toolbar(ctx)}
        {board(ctx, view)}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Sheet body
// ---------------------------------------------------------------------------------------

/// Top of the Status property row in the sheet body (body-local y).
pub const SHEET_STATUS_ROW_Y: f32 = 140.0;
const SUBTASK_H: f32 = 26.0;

/// The task sheet body (body-local coordinates, `shell::SHEET_BODY_W` wide). Pass it to
/// `shell::sheet(ctx, "Task", slide, body)`.
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let mut parts: Vec<Svgr> = Vec::new();

    // Breadcrumb.
    parts.push(shell::icon(Icon::FolderKanban, 0.0, 3.0, 14.0, shell::MUTED_FG, 1.0));
    parts.push(fframes::svgr!(<text x="20" y={shell::baseline(10.0, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{PROJECT}</text>));

    // Title, up to two lines.
    let mut y = 32.0;
    let mut title_lines = kit::wrap(ctx, STORY_TITLE, 18.0, MEDIUM, w);
    if title_lines.len() > 2 {
        let rest = title_lines[1..].join(" ");
        title_lines.truncate(1);
        title_lines.push(shell::ellipsize(ctx, &rest, 18.0, MEDIUM, w));
    }
    for line in &title_lines {
        parts.push(fframes::svgr!(<text x="0" y={shell::baseline(y + 12.0, 18.0)} font-size="18" font-weight={MEDIUM} fill={shell::FOREGROUND}>{line.clone()}</text>));
        y += 24.0;
    }

    // Description: the real first sentence, then a skeleton line.
    y += 9.0;
    let desc = "After a webhook timeout, the retry runs against a locked cart.";
    let desc_lines = kit::wrap(ctx, desc, 14.0, REGULAR, w);
    for (l, line) in desc_lines.iter().take(2).enumerate() {
        let b = shell::baseline(y + 10.0 + l as f32 * 20.0, 14.0);
        parts.push(fframes::svgr!(<text x="0" y={b} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{line.clone()}</text>));
    }
    if desc_lines.len() < 2 {
        parts.push(shell::skeleton(0.0, y + 27.0, w * 0.55, 6.0));
    }

    // Properties.
    let py = SHEET_STATUS_ROW_Y;
    let flash = (view.status_flash > 0.001).then(|| {
        fframes::svgr!(<rect x="-8" y={py} width={w + 16.0} height={shell::PROP_ROW_H} rx={shell::R_ROW} fill={shell::ROW_SELECTED} fill-opacity={view.status_flash.clamp(0.0, 1.0)} />)
    });
    parts.push(fframes::svgr!(<g>{flash}</g>));
    let status_val = fframes::svgr!(<g>
        {shell::status_icon(view.status, 0.0, 8.0, 16.0)}
        <text x="24" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{view.status.label()}</text>
    </g>);
    parts.push(shell::property_row(ctx, 0.0, py, w, "Status", status_val));
    if view.agent_working > 0.001 {
        let a = kit::smooth(view.agent_working, 0.0, 1.0);
        let (tag, tag_w) = shell::tag(ctx, "Working", 0.0, 0.0, Tone::Primary);
        let tag_x = w - tag_w;
        let dx = (1.0 - a) * 6.0;
        let cy = py + shell::PROP_ROW_H / 2.0;
        parts.push(fframes::svgr!(<g opacity={a} transform={format!("translate({dx} 0)")}>
            {shell::agent_avatar(tag_x - 6.0 - 16.0, cy - 8.0, 16.0, None)}
            <g transform={format!("translate({tag_x} {})", cy - shell::TAG_H / 2.0)}>{tag}</g>
        </g>));
    }
    let prio_val = fframes::svgr!(<g>
        {shell::priority_icon(3, 0.0, 8.0, 16.0)}
        <text x="24" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>"High"</text>
    </g>);
    parts.push(shell::property_row(ctx, 0.0, py + 32.0, w, "Priority", prio_val));
    let you = shell::ellipsize(ctx, cast::YOU.name, 14.0, REGULAR, w - shell::PROP_LABEL_W - 28.0);
    let assignee_val = fframes::svgr!(<g>
        {shell::person_avatar(ctx, &cast::YOU, 0.0, 6.0, 20.0)}
        <text x="28" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{you}</text>
    </g>);
    parts.push(shell::property_row(ctx, 0.0, py + 64.0, w, "Assignee", assignee_val));
    parts.push(shell::property_row(ctx, 0.0, py + 96.0, w, "Due date", shell::prop_text(DUE_LONG)));

    // Subtasks.
    let mut y = py + 128.0 + 10.0;
    parts.push(shell::hairline(0.0, y + 0.5, w, y + 0.5));
    y += 8.0;
    let done = view.subtasks_done.clamp(0.0, 3.0);
    let count = format!("{}/3", done.floor() as u32);
    parts.push(shell::section_title(ctx, 0.0, y, "Subtasks", Some(&count)));
    parts.push(shell::icon(Icon::Plus, w - 16.0, y + 7.0, 14.0, shell::MUTED_FG, 1.0));
    y += shell::SECTION_H + 2.0;
    let subtasks = [
        ("Reproduce the timeout", TaskStatus::NotStarted),
        ("Key each retry attempt", TaskStatus::NotStarted),
        ("Add a regression test", TaskStatus::InProgress),
    ];
    for (i, (label, open)) in subtasks.iter().enumerate() {
        let p = (done - i as f32).clamp(0.0, 1.0);
        let ry = y + i as f32 * SUBTASK_H;
        let cy = ry + SUBTASK_H / 2.0;
        let text_fill = if p >= 1.0 { shell::MUTED_FG } else { shell::FOREGROUND };
        // The check pops in: the open icon fades out while the completed icon scales up.
        let pop = 0.7 + 0.3 * kit::ease_out(p, 0.0, 1.0);
        let done_icon = (p > 0.001).then(|| {
            fframes::svgr!(<g opacity={p} transform={format!("translate({} {cy}) scale({pop}) translate({} {})", 8.0, -8.0, -cy)}>
                {shell::status_icon(TaskStatus::Completed, 0.0, cy - 8.0, 16.0)}
            </g>)
        });
        parts.push(fframes::svgr!(<g>
            <g opacity={1.0 - p}>{shell::status_icon(*open, 0.0, cy - 8.0, 16.0)}</g>
            {done_icon}
            <text x="26" y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={text_fill}>{*label}</text>
        </g>));
    }
    y += 3.0 * SUBTASK_H + 8.0;

    // Linked records.
    parts.push(shell::hairline(0.0, y + 0.5, w, y + 0.5));
    y += 8.0;
    parts.push(shell::section_title(ctx, 0.0, y, "Linked records", Some("2")));
    y += shell::SECTION_H + 6.0;
    let (doc, doc_w) = shell::chip(ctx, shell::ChipKind::Doc, "Checkout retry notes", 0.0, y + 15.0);
    let (chan, _) = shell::chip(ctx, shell::ChipKind::Channel, "team", doc_w + 8.0, y + 15.0);
    parts.push(doc);
    parts.push(chan);
    y += shell::CHIP_H + 12.0;

    // Discussion.
    parts.push(shell::hairline(0.0, y + 0.5, w, y + 0.5));
    y += 8.0;
    parts.push(shell::section_title(ctx, 0.0, y, "Discussion", None));
    y += shell::SECTION_H + 4.0;
    let d = kit::smooth(view.discussion, 0.0, 1.0);
    if d < 0.999 {
        parts.push(fframes::svgr!(<text x="0" y={shell::baseline(y + 10.0, 13.0)} font-size="13" font-weight={REGULAR} fill={shell::MUTED_FG} opacity={1.0 - d}>"No messages yet"</text>));
    }
    if d > 0.001 {
        let name_w = kit::tw(ctx, shell::acting().name, 14.0, SEMIBOLD);
        let (agent_tag, tag_w) = shell::tag(ctx, "Agent", 0.0, 0.0, Tone::Neutral);
        let dy = (1.0 - d) * 8.0;
        let name_cy = y + 9.0;
        parts.push(fframes::svgr!(<g opacity={d} transform={format!("translate(0 {dy})")}>
            {shell::agent_avatar(0.0, y, 24.0, None)}
            <text x="34" y={shell::baseline(name_cy, 14.0)} font-size="14" font-weight={SEMIBOLD} fill={shell::FOREGROUND}>{shell::acting().name}</text>
            <g transform={format!("translate({} {})", 34.0 + name_w + 6.0, name_cy - shell::TAG_H / 2.0)}>{agent_tag}</g>
            <text x={34.0 + name_w + 6.0 + tag_w + 6.0} y={shell::baseline(name_cy, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>"now"</text>
            <text x="34" y={shell::baseline(y + 30.0, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>"Opened the fix and moved this to In review."</text>
        </g>));
    }

    fframes::svgr!(<g font-family={SANS}>{parts}</g>)
}
