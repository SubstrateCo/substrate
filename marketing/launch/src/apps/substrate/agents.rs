//! Substrate Agents page: the agent's Work view (what the agent is doing and has done).
//!
//! Draw `shell::frame` with `App::Agents` active, then [`page`] on top of it. For the video
//! beside Messages, pass [`sheet_body`] to `shell::sheet(ctx, "Work details", slide, ..)`.
//!
//! Layout (window coordinates, `kit::SUB_W` x `kit::SUB_H`):
//! - Page sidebar "Agents": Needs you (warning count), Routines, "Your agents" with the agent.
//! - Agent header `y 40..88` over the main pane: 32 px avatar with a status dot, name, inline
//!   status, and the "Messages | Work | Settings" control ([`segment_center`]).
//! - Work list `x 272..602` ([`LIST_X`], [`LIST_W`]): groups Needs you / In progress /
//!   Recent activity. [`work_row_center`] aims at a story row.
//! - Transcript pane `x 602..1200`: 48 px header "Work details" + status tag, then the turn
//!   timeline (20 px side padding, 16 px gaps). [`entry_center`] aims at an entry.
//!
//! `View` fields (all plain data; the director animates the `f32` ones):
//! - `selected`: selected work row, [`ROW_ONBOARD`], [`ROW_FIX`] or [`ROW_FIND`] (ROW_SELECTED).
//! - `onboard_state`, `fix_state`, `find_state`: [`WorkState`] of each story item. `Working`
//!   puts a row in "In progress", `NeedsYou` in "Needs you", `Done` in "Recent activity",
//!   `Hidden` removes it. `fix_state == Working` makes the agent "Working in #team".
//! - `approval_row` 0..1: entrance of the "Needs you" group (only drawn when an item is
//!   `NeedsYou`): the group opens, rows below slide down, the row fades in.
//! - `needs_you`: count on the sidebar "Needs you" pill (0 hides it).
//! - `progress` 0..[`ENTRIES`]: transcript entries reveal one by one (fade + short slide);
//!   the fractional part shows the next entry partially. Tool steps are single entries
//!   (indices [`E_STEP0`]..[`E_STEP0`]+4). The last entry ([`E_DONE`], "Worked for 48s") is
//!   only drawn when the fix is `Done`. When the revealed content is taller than the pane,
//!   it is bottom anchored and earlier entries scroll up under the pane header.
//! - `elapsed_s`: seconds shown in "Working · {elapsed}s" while working.
//! - `worked_s`: seconds shown in the final "Worked for {worked}s" line and done rows.
//! - `pulse` 0..1 (loop it): the pulsing primary dot of live work.
//!
//! The same `progress`, `fix_state`, `elapsed_s`, `pulse` drive [`sheet_body`].
//! [`sheet_entry_center`] gives entry centres in window coordinates with the sheet fully in.
use super::shell::{
    self, ButtonKind, ChipKind, Dot, Icon, RowIcon, SidebarGroup, TaskStatus, Tone, ACCENT, BORDER, BORDER_OPACITY,
    FOREGROUND, INSET, MUTED_FG, PANE_HEADER_H, PRIMARY, R_BLOCK, R_ROW, R_SM, ROW_SELECTED, ROW_SELECTED_FG, SUCCESS,
    SURFACE, WARNING,
};
use crate::cast;
use crate::kit::{self, MEDIUM, REGULAR, SANS, SEMIBOLD, SUB_H, SUB_W};
use fframes::{FFramesContext, Svgr};

// ---------------------------------------------------------------------------------------
// Story content
// ---------------------------------------------------------------------------------------

/// The channel the work came from.
pub const CHANNEL: &str = "team";
/// The task the agent fixes.
pub const TASK_TITLE: &str = "Checkout retries fail after webhook timeout";
/// The request that started the work.
pub const REQUEST_TEXT: &str = "what's the status of the checkout retry bug?";
const TEXT_A: &str = "The task is In progress with no fix yet. I'll find the cause and fix it.";
const TEXT_B: &str = "Fixed and in review. I replied in #team.";
const OUTPUT_LABEL: &str = "Moved task to In review";

const STEPS: [(Icon, &str, &str); 5] = [
    (Icon::FileSearch, "Read task: Checkout retries fail after webhook timeout", "0.4s"),
    (Icon::Search, "Searched code for the retry handler", "1.2s"),
    (Icon::Pencil, "Edited src/checkout/retry.ts", "3.1s"),
    (Icon::Terminal, "Ran tests: 42 pass", "8.4s"),
    (Icon::Terminal, "Opened pull request #1287", "1.9s"),
];

/// Work row: "Create onboarding task for {CLIENT_SIGNED}" (from SALES).
pub const ROW_ONBOARD: usize = 0;
/// Work row: "Fix checkout retry bug" (from ENGINEER).
pub const ROW_FIX: usize = 1;
/// Work row: "Find last contact with {CLIENT_TALK}" (from SUCCESS).
pub const ROW_FIND: usize = 2;

/// Transcript entries: why, agent text, tool line, 5 steps, output, agent text, done line.
pub const ENTRIES: usize = 11;
/// "Why this work started" block.
pub const E_WHY: usize = 0;
/// First agent text.
pub const E_TEXT_A: usize = 1;
/// Tool trace line ("5 actions · Completed").
pub const E_TOOLS: usize = 2;
/// First tool step (steps are `E_STEP0..E_STEP0 + 5`).
pub const E_STEP0: usize = 3;
/// Output line with the task chip.
pub const E_OUTPUT: usize = 8;
/// Second agent text.
pub const E_TEXT_B: usize = 9;
/// Final "Worked for 48s" line (only when done).
pub const E_DONE: usize = 10;

/// State of one work item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkState {
    Hidden,
    Working,
    NeedsYou,
    Done,
}

#[derive(Debug, Clone)]
pub struct View {
    pub selected: usize,
    pub onboard_state: WorkState,
    pub fix_state: WorkState,
    pub find_state: WorkState,
    pub approval_row: f32,
    pub needs_you: u32,
    pub progress: f32,
    pub elapsed_s: u32,
    pub worked_s: u32,
    pub pulse: f32,
}

impl View {
    /// The settled story: the fix is done and in review, its transcript complete.
    pub fn story() -> Self {
        View {
            selected: ROW_FIX,
            onboard_state: WorkState::Done,
            fix_state: WorkState::Done,
            find_state: WorkState::Done,
            approval_row: 0.0,
            needs_you: 0,
            progress: ENTRIES as f32,
            elapsed_s: 48,
            worked_s: 48,
            pulse: 0.0,
        }
    }

    /// The agent is working on the fix.
    pub fn working(&self) -> bool {
        self.fix_state == WorkState::Working
    }
}

impl Default for View {
    fn default() -> Self {
        View::story()
    }
}

// ---------------------------------------------------------------------------------------
// Layout constants
// ---------------------------------------------------------------------------------------

/// Left x of the work list.
pub const LIST_X: f32 = shell::CONTENT_X + shell::SIDEBAR_W;
/// Width of the work list.
pub const LIST_W: f32 = 330.0;
/// Left x of the transcript pane.
pub const PANE_X: f32 = LIST_X + LIST_W;
/// Width of the transcript pane.
pub const PANE_W: f32 = SUB_W - PANE_X;
/// Top of the body (below the agent header).
pub const BODY_Y: f32 = shell::CONTENT_Y + PANE_HEADER_H;
const WORK_ROW_H: f32 = 52.0;
const GROUP_TITLE_H: f32 = 28.0;
const GROUP_GAP: f32 = 12.0;
const LIST_PAD: f32 = 8.0;
const TL_PAD_X: f32 = 20.0;
const TL_PAD_Y: f32 = 16.0;

// ---------------------------------------------------------------------------------------
// Small parts
// ---------------------------------------------------------------------------------------

fn text<'a>(x: f32, y: f32, size: f32, weight: u16, fill: &str, s: &str) -> Svgr<'a> {
    fframes::svgr!(<text x={x} y={y} font-size={size} font-weight={weight} fill={fill.to_owned()}>{s.to_owned()}</text>)
}

/// The pulsing 6 px primary dot of live work, centred on (cx, cy).
fn pulse_dot<'a>(cx: f32, cy: f32, pulse: f32) -> Svgr<'a> {
    let p = pulse.rem_euclid(1.0);
    fframes::svgr!(<g>
        <circle cx={cx} cy={cy} r={3.0 + 4.0 * p} fill={PRIMARY} fill-opacity={0.35 * (1.0 - p)} />
        <circle cx={cx} cy={cy} r="3" fill={PRIMARY} />
    </g>)
}

/// The "Working · 12s" status tag (primary tone with a pulsing dot). Returns it and its width.
fn working_tag<'a>(ctx: &FFramesContext<'a, '_>, label: &str, x: f32, y: f32, pulse: f32) -> (Svgr<'a>, f32) {
    let w = 6.0 + 12.0 + kit::tw(ctx, label, 12.0, MEDIUM) + 6.0;
    let svg = fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={shell::TAG_H - 1.0} rx={R_ROW} fill={PRIMARY} fill-opacity="0.1"
            stroke={PRIMARY} stroke-opacity="0.4" stroke-width="1" />
        {pulse_dot(x + 10.0, y + shell::TAG_H / 2.0, pulse)}
        <text x={x + 18.0} y={shell::baseline(y + shell::TAG_H / 2.0, 12.0)} font-size="12" font-weight={MEDIUM} fill={PRIMARY}>{label.to_owned()}</text>
    </g>);
    (svg, w)
}

/// The status tag of the fix work: "Working · {elapsed}s" or "Done".
fn status_tag<'a>(ctx: &FFramesContext<'a, '_>, view: &View, x: f32, y: f32) -> (Svgr<'a>, f32) {
    match view.fix_state {
        WorkState::Working => working_tag(ctx, &format!("Working · {}s", view.elapsed_s), x, y, view.pulse),
        WorkState::NeedsYou => shell::tag_icon(ctx, "Needs you", x, y, Tone::Warning, Some(Icon::Hand)),
        _ => shell::tag_icon(ctx, "Done", x, y, Tone::Success, Some(Icon::Check)),
    }
}

fn smooth(v: f32) -> f32 {
    let v = v.clamp(0.0, 1.0);
    v * v * (3.0 - 2.0 * v)
}

// ---------------------------------------------------------------------------------------
// Sidebar and header
// ---------------------------------------------------------------------------------------

fn agent_dot(view: &View) -> Option<Dot> {
    if view.working() {
        Some(Dot::Unread)
    } else if view.needs_you > 0 {
        Some(Dot::NeedsYou)
    } else {
        None
    }
}

fn sidebar<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let groups = vec![
        SidebarGroup {
            title: None,
            rows: vec![
                shell::row(RowIcon::Icon(Icon::Hand), "Needs you").unread(view.needs_you).warn(),
                shell::row(RowIcon::Icon(Icon::Repeat), "Routines"),
            ],
        },
        SidebarGroup {
            title: Some("Your agents"),
            rows: vec![shell::row(RowIcon::Agent(agent_dot(view)), cast::AGENT_NAME).selected()],
        },
    ];
    shell::sidebar(ctx, "Agents", &groups)
}

const SEGMENTS: [&str; 3] = ["Messages", "Work", "Settings"];
const SEG_H: f32 = 28.0;
const SEG_PAD: f32 = 10.0;

fn segment_layout(ctx: &FFramesContext<'_, '_>) -> (f32, Vec<(f32, f32)>) {
    let widths: Vec<f32> = SEGMENTS.iter().map(|s| kit::tw(ctx, s, 13.0, MEDIUM) + 2.0 * SEG_PAD).collect();
    let total: f32 = widths.iter().sum::<f32>() + 4.0;
    let x0 = SUB_W - 16.0 - total;
    let mut x = x0 + 2.0;
    let segs = widths
        .iter()
        .map(|w| {
            let s = (x, *w);
            x += w;
            s
        })
        .collect();
    (x0, segs)
}

/// Centre of segment `i` (0 Messages, 1 Work, 2 Settings) in the agent header.
pub fn segment_center(ctx: &FFramesContext<'_, '_>, i: usize) -> (f32, f32) {
    let (_, segs) = segment_layout(ctx);
    let (x, w) = segs.get(i).copied().unwrap_or((0.0, 0.0));
    (x + w / 2.0, shell::CONTENT_Y + PANE_HEADER_H / 2.0)
}

fn agent_header<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let x = LIST_X;
    let y = shell::CONTENT_Y;
    let cy = y + PANE_HEADER_H / 2.0;
    let name_x = x + 16.0 + 32.0 + 12.0;
    let name_w = kit::tw(ctx, cast::AGENT_NAME, 14.0, MEDIUM);
    let sx = name_x + name_w + 12.0;
    let sb = shell::baseline(cy, 12.0);
    let status: Vec<Svgr> = if view.working() {
        let w1 = kit::tw(ctx, "Working", 12.0, MEDIUM);
        let w2 = kit::tw(ctx, " in ", 12.0, REGULAR);
        vec![
            text(sx, sb, 12.0, MEDIUM, PRIMARY, "Working"),
            text(sx + w1, sb, 12.0, REGULAR, MUTED_FG, " in "),
            text(sx + w1 + w2, sb, 12.0, MEDIUM, FOREGROUND, &format!("#{CHANNEL}")),
        ]
    } else if view.needs_you > 0 {
        vec![
            shell::icon(Icon::CircleAlert, sx, cy - 7.0, 14.0, WARNING, 1.0),
            text(sx + 20.0, sb, 12.0, MEDIUM, WARNING, "Needs you"),
        ]
    } else {
        vec![text(sx, sb, 12.0, REGULAR, MUTED_FG, "Idle")]
    };
    let (seg_x, segs) = segment_layout(ctx);
    let seg_total = segs.iter().map(|s| s.1).sum::<f32>() + 4.0;
    let seg_y = cy - SEG_H / 2.0;
    let seg_items: Vec<Svgr> = segs
        .iter()
        .enumerate()
        .map(|(i, (sx_, sw))| {
            let active = i == 1;
            let bg = active.then(|| {
                fframes::svgr!(<rect x={*sx_} y={seg_y + 2.0} width={*sw} height={SEG_H - 4.0} rx={R_SM} fill={ACCENT}
                    stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />)
            });
            let (fill, weight) = if active { (FOREGROUND, MEDIUM) } else { (MUTED_FG, MEDIUM) };
            fframes::svgr!(<g>
                {bg}
                <text x={sx_ + sw / 2.0} y={shell::baseline(cy, 13.0)} text-anchor="middle" font-size="13" font-weight={weight} fill={fill}>{SEGMENTS[i]}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        {shell::agent_avatar(x + 16.0, y + 8.0, 32.0, agent_dot(view))}
        {text(name_x, shell::baseline(cy, 14.0), 14.0, MEDIUM, FOREGROUND, cast::AGENT_NAME)}
        {status}
        <rect x={seg_x + 0.5} y={seg_y + 0.5} width={seg_total - 1.0} height={SEG_H - 1.0} rx={R_ROW} fill="#ffffff" fill-opacity="0.03"
            stroke={BORDER} stroke-opacity="0.12" stroke-width="1" />
        {seg_items}
        {shell::hairline(x, y + PANE_HEADER_H - 0.5, SUB_W, y + PANE_HEADER_H - 0.5)}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Work list
// ---------------------------------------------------------------------------------------

struct Item {
    index: usize,
    title: String,
    from: &'static str,
    time: &'static str,
    state: WorkState,
}

fn items(view: &View) -> [Item; 3] {
    [
        Item {
            index: ROW_ONBOARD,
            title: format!("Create onboarding task for {}", cast::CLIENT_SIGNED),
            from: cast::SALES.first(),
            time: "now",
            state: view.onboard_state,
        },
        Item { index: ROW_FIX, title: "Fix checkout retry bug".to_owned(), from: cast::ENGINEER.first(), time: "2m", state: view.fix_state },
        Item {
            index: ROW_FIND,
            title: format!("Find last contact with {}", cast::CLIENT_TALK),
            from: cast::SUCCESS.first(),
            time: "9m",
            state: view.find_state,
        },
    ]
}

/// One placed list element.
enum Placed {
    Title(&'static str, f32, f32),
    Row(usize, f32, f32),
    Skeleton(f32),
}

/// Groups and rows of the list with their top y and opacity.
fn list_layout(view: &View) -> Vec<Placed> {
    let its = items(view);
    let mut out = Vec::new();
    let mut y = BODY_Y + LIST_PAD;
    let groups: [(&'static str, WorkState); 3] =
        [("Needs you", WorkState::NeedsYou), ("In progress", WorkState::Working), ("Recent activity", WorkState::Done)];
    for (title, state) in groups {
        let rows: Vec<usize> = its.iter().filter(|it| it.state == state).map(|it| it.index).collect();
        let skeletons = if state == WorkState::Done { 2 } else { 0 };
        if rows.is_empty() && skeletons == 0 {
            continue;
        }
        let (grow, alpha) = if state == WorkState::NeedsYou {
            let a = view.approval_row.clamp(0.0, 1.0);
            (smooth(a), a)
        } else {
            (1.0, 1.0)
        };
        if grow <= 0.001 {
            continue;
        }
        let slide = (1.0 - grow) * -10.0;
        out.push(Placed::Title(title, y + slide, alpha));
        let mut ry = y + GROUP_TITLE_H;
        for r in rows {
            out.push(Placed::Row(r, ry + slide, alpha));
            ry += WORK_ROW_H;
        }
        for _ in 0..skeletons {
            out.push(Placed::Skeleton(ry));
            ry += WORK_ROW_H;
        }
        y += (ry - y + GROUP_GAP) * grow;
    }
    out
}

/// Centre of story row `index` ([`ROW_ONBOARD`], [`ROW_FIX`], [`ROW_FIND`]); `None` when hidden.
pub fn work_row_center(view: &View, index: usize) -> Option<(f32, f32)> {
    list_layout(view).iter().find_map(|p| match p {
        Placed::Row(i, y, _) if *i == index => Some((LIST_X + LIST_W / 2.0, y + WORK_ROW_H / 2.0)),
        _ => None,
    })
}

/// Centre of the selected work row.
pub fn selected_row_center(view: &View) -> Option<(f32, f32)> {
    work_row_center(view, view.selected)
}

fn glyph<'a>(state: WorkState, cx: f32, cy: f32, pulse: f32) -> Svgr<'a> {
    match state {
        WorkState::Working => pulse_dot(cx, cy, pulse),
        WorkState::NeedsYou => shell::icon(Icon::Hand, cx - 8.0, cy - 8.0, 16.0, WARNING, 1.0),
        _ => shell::icon(Icon::Check, cx - 8.0, cy - 8.0, 16.0, SUCCESS, 1.0),
    }
}

fn work_list<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let its = items(view);
    let rx = LIST_X + LIST_PAD;
    let rw = LIST_W - 2.0 * LIST_PAD;
    let parts: Vec<Svgr> = list_layout(view)
        .into_iter()
        .map(|p| match p {
            Placed::Title(t, y, a) => fframes::svgr!(<g opacity={a}>
                {text(rx + 8.0, shell::baseline(y + GROUP_TITLE_H / 2.0, 12.0), 12.0, MEDIUM, MUTED_FG, t)}
            </g>),
            Placed::Skeleton(y) => fframes::svgr!(<g>
                {shell::skeleton(rx + 13.0, y + 10.0, 14.0, 14.0)}
                {shell::skeleton(rx + 36.0, y + 14.0, 150.0, 6.0)}
                {shell::skeleton(rx + 36.0, y + 33.0, 196.0, 5.0)}
                {shell::skeleton(rx + rw - 30.0, y + 14.5, 20.0, 5.0)}
            </g>),
            Placed::Row(i, y, a) => {
                let Some(it) = its.iter().find(|it| it.index == i) else { return Svgr::empty() };
                let selected = i == view.selected;
                let bg = selected.then(|| fframes::svgr!(<rect x={rx} y={y} width={rw} height={WORK_ROW_H} rx={R_ROW} fill={ROW_SELECTED} />));
                let c1 = y + 18.0;
                let c2 = y + 36.0;
                let time_w = kit::tw(ctx, it.time, 12.0, REGULAR);
                let title_fill = if selected { ROW_SELECTED_FG } else { FOREGROUND };
                let title = shell::ellipsize(ctx, &it.title, 14.0, MEDIUM, rw - 36.0 - time_w - 18.0);
                let status = match it.state {
                    WorkState::Working => format!("Working · {}s", view.elapsed_s),
                    WorkState::NeedsYou => "Needs your approval".to_owned(),
                    _ => "Completed".to_owned(),
                };
                let sub = shell::ellipsize(ctx, &format!("From {} in #{CHANNEL} · {status}", it.from), 12.0, REGULAR, rw - 36.0 - 10.0);
                fframes::svgr!(<g opacity={a}>
                    {bg}
                    {glyph(it.state, rx + 20.0, c1, view.pulse)}
                    {text(rx + 36.0, shell::baseline(c1, 14.0), 14.0, MEDIUM, title_fill, &title)}
                    <text x={rx + rw - 10.0} y={shell::baseline(c1, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={MUTED_FG}>{it.time}</text>
                    {text(rx + 36.0, shell::baseline(c2, 12.0), 12.0, REGULAR, MUTED_FG, &sub)}
                </g>)
            }
        })
        .collect();
    fframes::svgr!(<g>
        {parts}
        {shell::hairline(PANE_X - 0.5, BODY_Y, PANE_X - 0.5, SUB_H)}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Transcript timeline
// ---------------------------------------------------------------------------------------

const LINE_H: f32 = 20.0;
const QUOTE_PAD: f32 = 12.0;

/// Top y and height of each entry, relative to the timeline top, for width `w`.
fn timeline_layout(ctx: &FFramesContext<'_, '_>, w: f32) -> Vec<(f32, f32)> {
    let quote_lines = kit::wrap(ctx, REQUEST_TEXT, 14.0, REGULAR, w - 2.0 * QUOTE_PAD).len() as f32;
    let a_lines = kit::wrap(ctx, TEXT_A, 14.0, REGULAR, w - 30.0).len() as f32;
    let b_lines = kit::wrap(ctx, TEXT_B, 14.0, REGULAR, w - 30.0).len() as f32;
    let mut out = Vec::with_capacity(ENTRIES);
    let mut y = 0.0;
    for i in 0..ENTRIES {
        let h = match i {
            E_WHY => 24.0 + QUOTE_PAD + LINE_H + 6.0 + LINE_H * quote_lines + QUOTE_PAD - 2.0,
            E_TEXT_A => 20.0 + LINE_H * a_lines,
            E_TEXT_B => 20.0 + LINE_H * b_lines,
            _ => LINE_H,
        };
        if i > 0 {
            y += if (E_STEP0..E_STEP0 + STEPS.len()).contains(&i) { 8.0 } else { 16.0 };
        }
        out.push((y, h));
        y += h;
    }
    out
}

fn reveal(view: &View, i: usize) -> f32 {
    if i == E_DONE && view.fix_state != WorkState::Done {
        return 0.0;
    }
    (view.progress - i as f32).clamp(0.0, 1.0)
}

/// How far the timeline scrolls up so its revealed bottom stays in `avail` px.
fn scroll_offset(view: &View, layout: &[(f32, f32)], avail: f32) -> f32 {
    let mut bottom: f32 = 0.0;
    for (i, (y, h)) in layout.iter().enumerate() {
        let v = smooth(reveal(view, i));
        if v > 0.0 {
            bottom = bottom.max(y + h * v);
        }
    }
    (bottom - avail).max(0.0)
}

fn agent_text<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, w: f32, body: &str) -> Svgr<'a> {
    let lines: Vec<Svgr> = kit::wrap(ctx, body, 14.0, REGULAR, w - 30.0)
        .into_iter()
        .enumerate()
        .map(|(l, line)| text(x + 30.0, shell::baseline(y + 20.0 + LINE_H * l as f32 + LINE_H / 2.0, 14.0), 14.0, REGULAR, FOREGROUND, &line))
        .collect();
    fframes::svgr!(<g>
        <rect x={x} y={y + 2.0} width="20" height="20" rx={R_ROW} fill={ACCENT} />
        {shell::icon(Icon::Bot, x + 4.0, y + 6.0, 12.0, shell::ACCENT_FG, 1.0)}
        {text(x + 30.0, shell::baseline(y + 8.0, 12.0), 12.0, MEDIUM, MUTED_FG, "Agent")}
        {lines}
    </g>)
}

fn why_block<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, w: f32, h: f32) -> Svgr<'a> {
    let by = y + 24.0;
    let bh = h - 24.0;
    let c1 = by + QUOTE_PAD + LINE_H / 2.0;
    let name = cast::ENGINEER.name;
    let name_x = x + QUOTE_PAD + 28.0;
    let name_w = kit::tw(ctx, name, 14.0, SEMIBOLD);
    let in_x = name_x + name_w + 6.0;
    let in_w = kit::tw(ctx, "in", 12.0, REGULAR);
    let (chip, _) = shell::chip(ctx, ChipKind::Channel, CHANNEL, in_x + in_w + 6.0, c1 + 5.0);
    let lines: Vec<Svgr> = kit::wrap(ctx, REQUEST_TEXT, 14.0, REGULAR, w - 2.0 * QUOTE_PAD)
        .into_iter()
        .enumerate()
        .map(|(l, line)| {
            let cy = by + QUOTE_PAD + LINE_H + 6.0 + LINE_H * l as f32 + LINE_H / 2.0;
            text(x + QUOTE_PAD, shell::baseline(cy, 14.0), 14.0, REGULAR, FOREGROUND, &line)
        })
        .collect();
    fframes::svgr!(<g>
        {text(x, shell::baseline(y + 8.0, 12.0), 12.0, MEDIUM, MUTED_FG, "Why this work started")}
        <rect x={x + 0.5} y={by + 0.5} width={w - 1.0} height={bh - 1.0} rx={R_BLOCK} fill={INSET}
            stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
        {shell::person_avatar(ctx, &cast::ENGINEER, x + QUOTE_PAD, c1 - 10.0, 20.0)}
        {text(name_x, shell::baseline(c1, 14.0), 14.0, SEMIBOLD, FOREGROUND, name)}
        {text(in_x, shell::baseline(c1, 12.0), 12.0, REGULAR, MUTED_FG, "in")}
        {chip}
        {lines}
    </g>)
}

/// Index of the running step (0..5) while working, if the last revealed entry is a step.
fn running_step(view: &View) -> Option<usize> {
    if !view.working() || view.progress <= 0.0 {
        return None;
    }
    let last = view.progress.ceil() as usize - 1;
    (E_STEP0..E_STEP0 + STEPS.len()).contains(&last).then(|| last - E_STEP0)
}

fn tools_line<'a>(ctx: &FFramesContext<'a, '_>, view: &View, x: f32, y: f32) -> Svgr<'a> {
    let shown = (0..STEPS.len()).filter(|s| reveal(view, E_STEP0 + s) > 0.0).count().max(1);
    let running = view.working() && (running_step(view).is_some() || reveal(view, E_STEP0) <= 0.0);
    let label = format!(
        "{} {} · {}",
        shown,
        if shown == 1 { "action" } else { "actions" },
        if running { "1 running" } else { "Completed" }
    );
    let lw = kit::tw(ctx, &label, 14.0, REGULAR);
    let cy = y + LINE_H / 2.0;
    fframes::svgr!(<g>
        {shell::icon(Icon::Wrench, x, cy - 8.0, 16.0, MUTED_FG, 1.0)}
        {text(x + 24.0, shell::baseline(cy, 14.0), 14.0, REGULAR, MUTED_FG, &label)}
        {shell::icon(Icon::ChevronDown, x + 24.0 + lw + 4.0, cy - 8.0, 16.0, MUTED_FG, 1.0)}
    </g>)
}

fn step_line<'a>(ctx: &FFramesContext<'a, '_>, view: &View, s: usize, x: f32, y: f32, w: f32) -> Svgr<'a> {
    let (ic, label, dur) = STEPS[s.min(STEPS.len() - 1)];
    let cy = y + LINE_H / 2.0;
    let running = running_step(view) == Some(s);
    let dur_w = if running { 10.0 } else { kit::tw(ctx, dur, 12.0, REGULAR) };
    let tx = x + 24.0 + 24.0;
    let label = shell::ellipsize(ctx, label, 14.0, REGULAR, x + w - dur_w - 12.0 - tx);
    let right = if running {
        pulse_dot(x + w - 5.0, cy, view.pulse)
    } else {
        fframes::svgr!(<text x={x + w} y={shell::baseline(cy, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={MUTED_FG} fill-opacity="0.7">{dur}</text>)
    };
    let fill = if running { FOREGROUND } else { MUTED_FG };
    let top = if s == 0 { y - 4.0 } else { y - 8.0 };
    fframes::svgr!(<g>
        <line x1={x + 7.5} y1={top} x2={x + 7.5} y2={y + LINE_H} stroke={BORDER} stroke-opacity="0.14" stroke-width="1" />
        {shell::icon(ic, x + 24.0, cy - 8.0, 16.0, fill, 1.0)}
        {text(tx, shell::baseline(cy, 14.0), 14.0, REGULAR, fill, &label)}
        {right}
    </g>)
}

fn output_line<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, w: f32) -> Svgr<'a> {
    let cy = y + LINE_H / 2.0;
    let lw = kit::tw(ctx, OUTPUT_LABEL, 12.0, MEDIUM);
    let chip_x = x + 22.0 + lw + 6.0;
    let kind = ChipKind::Task(TaskStatus::InReview);
    let label = shell::ellipsize(ctx, TASK_TITLE, 14.0, MEDIUM, x + w - chip_x - 26.0);
    let (chip, _) = shell::chip(ctx, kind, &label, chip_x, cy + 5.0);
    fframes::svgr!(<g>
        {shell::icon(Icon::CornerDownRight, x + 1.0, cy - 7.0, 14.0, MUTED_FG, 1.0)}
        {text(x + 22.0, shell::baseline(cy, 12.0), 12.0, MEDIUM, PRIMARY, OUTPUT_LABEL)}
        {chip}
    </g>)
}

fn done_line<'a>(view: &View, x: f32, y: f32) -> Svgr<'a> {
    let cy = y + LINE_H / 2.0;
    fframes::svgr!(<g>
        {shell::icon(Icon::Check, x + 1.0, cy - 7.0, 14.0, SUCCESS, 1.0)}
        {text(x + 22.0, shell::baseline(cy, 12.0), 12.0, REGULAR, MUTED_FG, &format!("Worked for {}s", view.worked_s))}
    </g>)
}

fn entry<'a>(ctx: &FFramesContext<'a, '_>, view: &View, i: usize, x: f32, y: f32, w: f32, h: f32) -> Svgr<'a> {
    match i {
        E_WHY => why_block(ctx, x, y, w, h),
        E_TEXT_A => agent_text(ctx, x, y, w, TEXT_A),
        E_TOOLS => tools_line(ctx, view, x, y),
        E_OUTPUT => output_line(ctx, x, y, w),
        E_TEXT_B => agent_text(ctx, x, y, w, TEXT_B),
        E_DONE => done_line(view, x, y),
        _ => step_line(ctx, view, i - E_STEP0, x, y, w),
    }
}

/// The timeline at (x, y), `w` wide, clipped to `clip_top..clip_bottom` (absolute y in the
/// same coordinates), bottom anchored when it overflows. `id` makes clip ids unique.
#[allow(clippy::too_many_arguments)]
fn timeline<'a>(
    ctx: &FFramesContext<'a, '_>,
    view: &View,
    x: f32,
    y: f32,
    w: f32,
    clip_top: f32,
    clip_bottom: f32,
    id: &str,
) -> Svgr<'a> {
    let layout = timeline_layout(ctx, w);
    let offset = scroll_offset(view, &layout, clip_bottom - TL_PAD_Y - y);
    let parts: Vec<Svgr> = layout
        .iter()
        .enumerate()
        .filter_map(|(i, (ey, eh))| {
            let v = smooth(reveal(view, i));
            (v > 0.001).then(|| {
                let dy = (1.0 - v) * 8.0;
                fframes::svgr!(<g opacity={v} transform={format!("translate(0 {dy})")}>
                    {entry(ctx, view, i, x, y + ey, w, *eh)}
                </g>)
            })
        })
        .collect();
    let clip_id = format!("substrate-agents-tl-{id}");
    let fade_id = format!("substrate-agents-fade-{id}");
    let fade = (offset > 0.5).then(|| {
        let o = (offset / 24.0).clamp(0.0, 1.0);
        fframes::svgr!(<rect x={x - TL_PAD_X} y={clip_top} width={w + 2.0 * TL_PAD_X} height="24" fill={format!("url(#{fade_id})")} opacity={o} />)
    });
    fframes::svgr!(<g>
        <defs>
            <clipPath id={clip_id.clone()}><rect x={x - TL_PAD_X} y={clip_top} width={w + 2.0 * TL_PAD_X} height={(clip_bottom - clip_top).max(0.5)} /></clipPath>
            <linearGradient id={fade_id} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color={SURFACE} stop-opacity="1" />
                <stop offset="1" stop-color={SURFACE} stop-opacity="0" />
            </linearGradient>
        </defs>
        <g clip-path={format!("url(#{clip_id})")}>
            <g transform={format!("translate(0 {})", -offset)}>{parts}</g>
        </g>
        {fade}
    </g>)
}

const PANE_TL_Y: f32 = BODY_Y + PANE_HEADER_H + TL_PAD_Y;

fn transcript_pane<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let y = BODY_Y;
    let cy = y + PANE_HEADER_H / 2.0;
    let title_w = kit::tw(ctx, "Work details", 14.0, MEDIUM);
    let (tag, _) = status_tag(ctx, view, PANE_X + 16.0 + title_w + 10.0, cy - shell::TAG_H / 2.0);
    let (more, _) = shell::button(ctx, "", SUB_W - 12.0 - shell::BUTTON_H, y + 10.0, ButtonKind::Ghost, Some(Icon::MoreHorizontal));
    let (file, _) = shell::button(ctx, "", SUB_W - 16.0 - 2.0 * shell::BUTTON_H, y + 10.0, ButtonKind::Ghost, Some(Icon::FileText));
    fframes::svgr!(<g>
        {text(PANE_X + 16.0, shell::baseline(cy, 14.0), 14.0, MEDIUM, FOREGROUND, "Work details")}
        {tag}
        {file}
        {more}
        {shell::hairline(PANE_X, y + PANE_HEADER_H - 0.5, SUB_W, y + PANE_HEADER_H - 0.5)}
        {timeline(ctx, view, PANE_X + TL_PAD_X, PANE_TL_Y, PANE_W - 2.0 * TL_PAD_X, y + PANE_HEADER_H, SUB_H, "page")}
    </g>)
}

/// Centre of transcript entry `i` in the page (window coordinates), with the current scroll.
pub fn entry_center(ctx: &FFramesContext<'_, '_>, view: &View, i: usize) -> (f32, f32) {
    let w = PANE_W - 2.0 * TL_PAD_X;
    let layout = timeline_layout(ctx, w);
    let offset = scroll_offset(view, &layout, SUB_H - TL_PAD_Y - PANE_TL_Y);
    let (ey, eh) = layout.get(i).copied().unwrap_or((0.0, 0.0));
    (PANE_X + TL_PAD_X + w / 2.0, PANE_TL_Y + ey + eh / 2.0 - offset)
}

// ---------------------------------------------------------------------------------------
// Page and sheet
// ---------------------------------------------------------------------------------------

/// The Agents page (sidebar + agent header + work list + transcript), over `shell::frame`.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={SANS}>
        {sidebar(ctx, view)}
        {agent_header(ctx, view)}
        {work_list(ctx, view)}
        {transcript_pane(ctx, view)}
    </g>)
}

/// Height of the sheet body header (subject + status row) above the timeline.
const SHEET_HEAD_H: f32 = 68.0;

/// Height of the sheet body area (from the body origin to the window bottom).
fn sheet_body_h() -> f32 {
    SUB_H - shell::sheet_body_origin().1
}

/// The "Work details" sheet body (body-local coordinates, `shell::SHEET_BODY_W` wide): the
/// subject, the status tag and the same transcript, driven by the same fields as the page.
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let (tag, tag_w) = status_tag(ctx, view, 0.0, 28.0);
    let from = shell::ellipsize(
        ctx,
        &format!("From {} in #{CHANNEL}", cast::ENGINEER.first()),
        12.0,
        REGULAR,
        w - tag_w - 10.0,
    );
    fframes::svgr!(<g font-family={SANS}>
        {text(0.0, shell::baseline(10.0, 16.0), 16.0, MEDIUM, FOREGROUND, "Fix checkout retry bug")}
        {tag}
        {text(tag_w + 10.0, shell::baseline(28.0 + shell::TAG_H / 2.0, 12.0), 12.0, REGULAR, MUTED_FG, &from)}
        {shell::hairline(0.0, SHEET_HEAD_H - 12.5, w, SHEET_HEAD_H - 12.5)}
        {timeline(ctx, view, 0.0, SHEET_HEAD_H + 4.0, w, SHEET_HEAD_H - 12.0, sheet_body_h(), "sheet")}
    </g>)
}

/// Centre of transcript entry `i` in the sheet (window coordinates, sheet fully in).
pub fn sheet_entry_center(ctx: &FFramesContext<'_, '_>, view: &View, i: usize) -> (f32, f32) {
    let w = shell::SHEET_BODY_W;
    let layout = timeline_layout(ctx, w);
    let top = SHEET_HEAD_H + 4.0;
    let offset = scroll_offset(view, &layout, sheet_body_h() - TL_PAD_Y - top);
    let (ox, oy) = shell::sheet_body_origin();
    let (ey, eh) = layout.get(i).copied().unwrap_or((0.0, 0.0));
    (ox + w / 2.0, oy + top + ey + eh / 2.0 - offset)
}
