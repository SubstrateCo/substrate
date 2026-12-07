//! Substrate Docs (a coming-soon app): the document editor with the "Launch plan" doc, whose
//! checklist links to live records (a task, a deal, a company) and whose "Notes" paragraph
//! the agent writes with a collaborator caret.
//!
//! Draw [`page`] over `shell::frame` with `shell::App::Docs` active. [`sheet_body`] is the
//! compact "Doc" record sheet body for `shell::sheet(ctx, "Doc", slide, body)`.
//!
//! `View` fields (all animatable by the director):
//! - `checks_done: f32` 0.0..3.0: the checklist items tick one by one. Item `i` animates
//!   while `checks_done` goes from `i` to `i + 1`: the SUCCESS check draws itself on the
//!   quiet box, the text fades to muted and a strike line runs across it.
//! - `task_status: TaskStatus`: the live status icon in the task chip (In progress -> In
//!   review).
//! - `deal_won: bool`: a small SUCCESS check after the deal chip.
//! - `agent_text: f32` 0..1: the agent writes the "Notes" paragraph word by word ([`notes_text`]).
//! - `agent_cursor: bool`: shows the agent's PRIMARY caret with its name flag at the end of
//!   the written text, and a PRIMARY ring on the agent's avatar in the header.
//!
//! Anchors (window coordinates): [`anchors`] gives the centre of each checkbox, the start of
//! the Notes paragraph (x, first baseline) and the agent caret (x, baseline).
//! [`share_button_center`] aims at the "Share" button.
use super::shell::{self, ButtonKind, ChipKind, Icon, RowIcon, SidebarGroup, TaskStatus};
use crate::cast;
use crate::kit::{self, MEDIUM, REGULAR};
use fframes::{FFramesContext, Svgr};

/// The document title.
pub const DOC_TITLE: &str = "Launch plan";
/// The task linked from the checklist.
pub const TASK_TITLE: &str = "Checkout retries fail after webhook timeout";
/// The real sentence of the intro paragraph.
pub const INTRO: &str = "Everything we need to ship Checkout v2 and close the quarter.";

/// The Notes paragraph the agent writes.
pub fn notes_text() -> String {
    format!(
        "Checkout fix is in review. {} signed for 40 seats. {} is waiting for SSO pricing.",
        cast::CLIENT_DEAL,
        cast::CLIENT_TALK
    )
}

/// The meta line under the title.
pub fn meta_text() -> String {
    format!("Edited by {} and {} · today", cast::YOU.first(), cast::AGENT_NAME)
}

#[derive(Debug, Clone)]
pub struct View {
    /// 0.0..3.0: checklist items ticked (fractional = item in progress).
    pub checks_done: f32,
    /// Live status of the task chip.
    pub task_status: TaskStatus,
    /// Adds a small success mark after the deal chip.
    pub deal_won: bool,
    /// 0..1: how much of the Notes paragraph the agent has written.
    pub agent_text: f32,
    /// Shows the agent's collaborator caret.
    pub agent_cursor: bool,
}

impl View {
    /// The doc at the start of the story: nothing checked, task in progress, no notes.
    pub fn story() -> Self {
        View { checks_done: 0.0, task_status: TaskStatus::InProgress, deal_won: false, agent_text: 0.0, agent_cursor: false }
    }

    /// The doc at the end of the story: all checked, task in review, deal won, notes written.
    pub fn done() -> Self {
        View { checks_done: 3.0, task_status: TaskStatus::InReview, deal_won: true, agent_text: 1.0, agent_cursor: false }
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

/// Body text size.
const BODY: f32 = 14.0;
/// Line height of body text (about 1.65).
const LH: f32 = 23.0;
/// Width of the document column.
const COL_W: f32 = 560.0;
/// Indent of checklist text (16 px box + 10 gap).
const CHECK_INDENT: f32 = 26.0;
/// Extra space between checklist items.
const ITEM_GAP: f32 = 8.0;

/// Left x of the document column.
fn col_x() -> f32 {
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    mx + ((mw - COL_W) / 2.0).round()
}

fn doc_top() -> f32 {
    let (_, my, _, _) = shell::main_rect(true, 0.0);
    my + shell::PANE_HEADER_H
}

// Baselines of the fixed blocks (window y).
fn title_baseline() -> f32 {
    doc_top() + 88.0
}
fn meta_baseline() -> f32 {
    title_baseline() + 26.0
}
fn intro_baseline() -> f32 {
    meta_baseline() + 36.0
}
fn week_heading_baseline() -> f32 {
    intro_baseline() + 2.0 * LH + 40.0
}
fn checklist_baseline() -> f32 {
    week_heading_baseline() + 34.0
}

// ---------------------------------------------------------------------------------------
// Inline text with record chips
// ---------------------------------------------------------------------------------------

/// A segment of rich text.
#[derive(Debug, Clone)]
enum Seg {
    Text(String),
    Chip(ChipKind, String),
    /// The small success mark after a won deal.
    Won,
}

#[derive(Debug, Clone)]
enum Atom {
    Word(String),
    Chip(ChipKind, String),
    Won,
}

#[derive(Debug, Clone)]
struct Placed {
    line: usize,
    x: f32,
    w: f32,
    atom: Atom,
}

const WON_W: f32 = 14.0;
/// Narrowest room in which a chip is shortened instead of moved to the next line.
const MIN_CHIP_W: f32 = 160.0;

fn atoms(segs: &[Seg]) -> Vec<Atom> {
    let mut out = Vec::new();
    for s in segs {
        match s {
            Seg::Text(t) => out.extend(t.split(' ').filter(|w| !w.is_empty()).map(|w| Atom::Word(w.to_owned()))),
            Seg::Chip(k, l) => out.push(Atom::Chip(*k, l.clone())),
            Seg::Won => out.push(Atom::Won),
        }
    }
    out
}

/// Lays atoms out in lines no wider than `max_w` (chips never break). Returns the placed
/// atoms (x relative to the block's left) and the number of lines.
fn layout(ctx: &FFramesContext<'_, '_>, atoms: &[Atom], max_w: f32) -> (Vec<Placed>, usize) {
    let space = kit::tw(ctx, " ", BODY, REGULAR);
    let mut placed = Vec::new();
    let mut line = 0;
    let mut x = 0.0;
    let mut prev_chip = false;
    for a in atoms {
        let gap = if x == 0.0 {
            0.0
        } else if prev_chip {
            4.0
        } else {
            space
        };
        // A chip that does not fit after the words before it is shortened with an
        // ellipsis when enough room is left, like the real truncating chip.
        let mut a = a.clone();
        if let Atom::Chip(k, l) = &a {
            let room = max_w - x - gap;
            if x > 0.0 && shell::chip_width(ctx, *k, l) > room && room >= MIN_CHIP_W {
                let label = shell::ellipsize(ctx, l, BODY, MEDIUM, room - shell::chip_width(ctx, *k, ""));
                a = Atom::Chip(*k, label);
            }
        }
        let a = &a;
        let w = match a {
            Atom::Word(t) => kit::tw(ctx, t, BODY, REGULAR),
            Atom::Chip(k, l) => shell::chip_width(ctx, *k, l),
            Atom::Won => WON_W,
        };
        let (px, nx) = if x > 0.0 && x + gap + w > max_w {
            line += 1;
            (0.0, w)
        } else {
            (x + gap, x + gap + w)
        };
        placed.push(Placed { line, x: px, w, atom: a.clone() });
        x = nx;
        prev_chip = matches!(a, Atom::Chip(..) | Atom::Won);
    }
    let lines = if placed.is_empty() { 0 } else { line + 1 };
    (placed, lines)
}

/// One run of consecutive words on a line.
struct Run {
    line: usize,
    x: f32,
    w: f32,
    text: String,
}

fn runs(placed: &[Placed]) -> Vec<Run> {
    let mut out: Vec<Run> = Vec::new();
    let mut joinable = false;
    for p in placed {
        match &p.atom {
            Atom::Word(t) => {
                match out.last_mut() {
                    Some(r) if joinable && r.line == p.line => {
                        r.text.push(' ');
                        r.text.push_str(t);
                        r.w = p.x + p.w - r.x;
                    }
                    _ => out.push(Run { line: p.line, x: p.x, w: p.w, text: t.clone() }),
                }
                joinable = true;
            }
            _ => joinable = false,
        }
    }
    out
}

/// Draws laid-out inline text at (`ox`, first baseline `b0`). `done` 0..1 mutes the text
/// and draws a strike line across it; `shown` limits how many atoms are drawn.
fn draw_inline<'a>(ctx: &FFramesContext<'a, '_>, placed: &[Placed], ox: f32, b0: f32, done: f32, shown: usize) -> Vec<Svgr<'a>> {
    let placed = &placed[..shown.min(placed.len())];
    let color = lerp_color(shell::FOREGROUND, shell::MUTED_FG, done);
    let bl = |line: usize| b0 + line as f32 * LH;
    let mut out: Vec<Svgr> = Vec::new();
    let text_runs = runs(placed);
    let total: f32 = text_runs.iter().map(|r| r.w).sum();
    let mut left = total * done;
    for r in &text_runs {
        let b = bl(r.line);
        // No kerning, so that the drawn text matches the measured widths (caret, strike).
        out.push(fframes::svgr!(<text x={ox + r.x} y={b} font-size={BODY} font-weight={REGULAR} font-kerning="none" fill={color.clone()}>{r.text.clone()}</text>));
        let sw = left.clamp(0.0, r.w);
        left -= r.w;
        if sw > 0.5 {
            out.push(fframes::svgr!(<line x1={ox + r.x} y1={b - 4.5} x2={ox + r.x + sw} y2={b - 4.5} stroke={shell::MUTED_FG} stroke-width="1.2" />));
        }
    }
    for p in placed {
        let b = bl(p.line);
        match &p.atom {
            Atom::Chip(k, l) => {
                let (c, _) = shell::chip(ctx, *k, l, ox + p.x, b);
                out.push(fframes::svgr!(<g opacity={1.0 - 0.3 * done}>{c}</g>));
            }
            Atom::Won => out.push(shell::icon(Icon::Check, ox + p.x, b - 12.0, WON_W, shell::SUCCESS, 1.0)),
            Atom::Word(_) => {}
        }
    }
    out
}

/// End of the drawn text (x relative to block, line) after `shown` atoms.
fn caret_at(placed: &[Placed], shown: usize) -> (f32, usize) {
    match shown.min(placed.len()).checked_sub(1).and_then(|i| placed.get(i)) {
        Some(p) => (p.x + p.w, p.line),
        None => (0.0, 0),
    }
}

fn lerp_color(a: &str, b: &str, t: f32) -> String {
    let parse = |s: &str| -> [f32; 3] {
        let h = s.trim_start_matches('#');
        let c = |i: usize| h.get(i..i + 2).and_then(|v| u8::from_str_radix(v, 16).ok()).unwrap_or(0) as f32;
        [c(0), c(2), c(4)]
    };
    let (ca, cb) = (parse(a), parse(b));
    let t = t.clamp(0.0, 1.0);
    let m = |i: usize| (ca[i] + (cb[i] - ca[i]) * t).round() as u8;
    format!("#{:02x}{:02x}{:02x}", m(0), m(1), m(2))
}

// ---------------------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------------------

fn items(view: &View) -> [Vec<Seg>; 3] {
    let mut deal = vec![Seg::Text("Close".into()), Seg::Chip(ChipKind::Deal, cast::CLIENT_DEAL.into())];
    if view.deal_won {
        deal.push(Seg::Won);
    }
    [
        vec![Seg::Text("Fix".into()), Seg::Chip(ChipKind::Task(view.task_status), TASK_TITLE.into())],
        deal,
        vec![Seg::Text("Send SSO pricing to".into()), Seg::Chip(ChipKind::Company, cast::CLIENT_TALK.into())],
    ]
}

fn item_progress(view: &View, i: usize) -> f32 {
    let p = (view.checks_done - i as f32).clamp(0.0, 1.0);
    p * p * (3.0 - 2.0 * p)
}

fn checkbox<'a>(x: f32, cy: f32, p: f32) -> Svgr<'a> {
    let y = cy - 8.0;
    let len = 12.6;
    let check = (p > 0.01).then(|| {
        fframes::svgr!(<path d={format!("M{} {} l3 3 l5.6 -6.6", x + 3.8, y + 8.4)} fill="none" stroke={shell::SUCCESS} stroke-width="1.8"
            stroke-linecap="round" stroke-linejoin="round" stroke-dasharray={len} stroke-dashoffset={len * (1.0 - p)} />)
    });
    fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width="15" height="15" rx={shell::R_SM} fill="#ffffff" fill-opacity="0.03"
            stroke={shell::CONTROL_BORDER} stroke-width="1" />
        <rect x={x + 0.5} y={y + 0.5} width="15" height="15" rx={shell::R_SM} fill={shell::SUCCESS} fill-opacity={0.1 * p}
            stroke={shell::SUCCESS} stroke-opacity={0.45 * p} stroke-width="1" />
        {check}
    </g>)
}

/// The checklist at (`x`, first baseline `b0`), `w` wide. Returns it, the checkbox centres
/// and the baseline of its last line.
fn checklist<'a>(ctx: &FFramesContext<'a, '_>, view: &View, x: f32, b0: f32, w: f32) -> (Svgr<'a>, [(f32, f32); 3], f32) {
    let mut b = b0;
    let mut last = b0;
    let mut centers = [(0.0, 0.0); 3];
    let mut parts: Vec<Svgr> = Vec::new();
    for (i, segs) in items(view).iter().enumerate() {
        let p = item_progress(view, i);
        let (placed, lines) = layout(ctx, &atoms(segs), w - CHECK_INDENT);
        let cy = b - 5.0;
        centers[i] = (x + 8.0, cy);
        parts.push(checkbox(x, cy, p));
        parts.extend(draw_inline(ctx, &placed, x + CHECK_INDENT, b, p, placed.len()));
        last = b + (lines.max(1) - 1) as f32 * LH;
        b = last + LH + ITEM_GAP;
    }
    (fframes::svgr!(<g>{parts}</g>), centers, last)
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

fn sidebar_groups() -> Vec<SidebarGroup<'static>> {
    vec![
        SidebarGroup {
            title: None,
            rows: vec![
                shell::row(RowIcon::Icon(Icon::FileText), "All docs"),
                shell::row(RowIcon::Icon(Icon::Clock), "Recent"),
                shell::row(RowIcon::Icon(Icon::Users), "Shared with me"),
            ],
        },
        SidebarGroup {
            title: Some("Pinned"),
            rows: vec![
                shell::row(RowIcon::Icon(Icon::FileText), DOC_TITLE).selected(),
                shell::row(RowIcon::Icon(Icon::FileText), "Checkout retry notes"),
                shell::row(RowIcon::Icon(Icon::FileText), "Q4 priorities"),
                shell::row(RowIcon::Icon(Icon::FileText), "Onboarding guide"),
            ],
        },
    ]
}

/// Useful points of the page (window coordinates).
#[derive(Debug, Clone, Copy)]
pub struct Anchors {
    /// Centre of each checkbox.
    pub checkboxes: [(f32, f32); 3],
    /// Start of the Notes paragraph: x and first baseline.
    pub notes_start: (f32, f32),
    /// The agent caret: x and baseline of its line.
    pub agent_caret: (f32, f32),
}

struct Notes {
    placed: Vec<Placed>,
    shown: usize,
    heading_b: f32,
    b0: f32,
}

fn notes(ctx: &FFramesContext<'_, '_>, view: &View, checklist_last: f32) -> Notes {
    let heading_b = checklist_last + 46.0;
    let (placed, _) = layout(ctx, &atoms(&[Seg::Text(notes_text())]), COL_W);
    let shown = (placed.len() as f32 * view.agent_text.clamp(0.0, 1.0)).round() as usize;
    Notes { placed, shown, heading_b, b0: heading_b + 36.0 }
}

/// Anchor points of the page for `view`.
pub fn anchors(ctx: &FFramesContext<'_, '_>, view: &View) -> Anchors {
    let (_, centers, last) = checklist(ctx, view, col_x(), checklist_baseline(), COL_W);
    let n = notes(ctx, view, last);
    let (cx, cl) = caret_at(&n.placed, n.shown);
    Anchors { checkboxes: centers, notes_start: (col_x(), n.b0), agent_caret: (col_x() + cx, n.b0 + cl as f32 * LH) }
}

fn share_x(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    let tools_x = mx + mw - 12.0 - (shell::BUTTON_H + 4.0) + 4.0;
    let share_w = 20.0 + kit::tw(ctx, "Share", 13.0, MEDIUM);
    (tools_x - 4.0 - share_w, share_w)
}

/// Centre of the "Share" button in the pane header.
pub fn share_button_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let (x, w) = share_x(ctx);
    (x + w / 2.0, shell::CONTENT_Y + shell::PANE_HEADER_H / 2.0)
}

fn header<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let (mx, my, mw, _) = shell::main_rect(true, 0.0);
    let base = shell::pane_header(ctx, mx, my, mw, Some(Icon::FileText), DOC_TITLE, &[Icon::MoreHorizontal]);
    let (sx, _) = share_x(ctx);
    let (share, _) = shell::button(ctx, "Share", sx, my + 10.0, ButtonKind::Ghost, None);
    // Collaborators: overlapping 22 px avatars, the agent's rounded square on top.
    let size = 22.0;
    let step = 18.0;
    let ax = sx - 10.0 - (size + 2.0 * step);
    let ay = my + (shell::PANE_HEADER_H - size) / 2.0;
    let mut av: Vec<Svgr> = Vec::new();
    for (i, p) in [cast::YOU, cast::ENGINEER].iter().enumerate() {
        let x = ax + i as f32 * step;
        av.push(fframes::svgr!(<circle cx={x + size / 2.0} cy={ay + size / 2.0} r={size / 2.0 + 2.0} fill={shell::SURFACE} />));
        av.push(shell::person_avatar(ctx, p, x, ay, size));
    }
    let gx = ax + 2.0 * step;
    av.push(fframes::svgr!(<rect x={gx - 2.0} y={ay - 2.0} width={size + 4.0} height={size + 4.0} rx="7" fill={shell::SURFACE} />));
    av.push(shell::agent_avatar(gx, ay, size, None));
    if view.agent_cursor {
        av.push(fframes::svgr!(<rect x={gx - 1.25} y={ay - 1.25} width={size + 2.5} height={size + 2.5} rx="6.4" fill="none"
            stroke={shell::PRIMARY} stroke-width="1.5" />));
    }
    fframes::svgr!(<g>{base}{av}{share}</g>)
}

fn toolbar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let y = doc_top() + 8.0;
    let mut x = col_x() - 6.0;
    let mut parts: Vec<Svgr> = Vec::new();
    for (i, ic) in [Icon::Bold, Icon::Italic, Icon::Code, Icon::Link, Icon::ListTodo].iter().enumerate() {
        if i == 3 {
            parts.push(shell::hairline(x + 3.5, y + 7.0, x + 3.5, y + 21.0));
            x += 8.0;
        }
        let (b, _) = shell::button(ctx, "", x, y, ButtonKind::Ghost, Some(*ic));
        parts.push(b);
        x += shell::BUTTON_H + 2.0;
    }
    fframes::svgr!(<g opacity="0.8">{parts}</g>)
}

fn agent_caret<'a>(ctx: &FFramesContext<'a, '_>, x: f32, b: f32) -> Svgr<'a> {
    let name = cast::AGENT_NAME;
    // A flag on the caret's own line, over the empty space ahead of the text, so it
    // never covers what the agent already wrote.
    let fw = kit::tw(ctx, name, 11.0, MEDIUM) + 12.0;
    let fh = 15.0;
    let top = b - 19.0;
    fframes::svgr!(<g>
        <rect x={x} y={top} width="1.6" height="23" rx="0.8" fill={shell::PRIMARY} />
        <rect x={x} y={top} width={fw} height={fh} rx="4" fill={shell::PRIMARY} />
        <rect x={x} y={top + fh - 5.0} width="5" height="5" fill={shell::PRIMARY} />
        <text x={x + 6.0} y={shell::baseline(top + fh / 2.0, 11.0)} font-size="11" font-weight={MEDIUM} fill={shell::PRIMARY_FG}>{name}</text>
    </g>)
}

/// The Docs page: page sidebar and the editor, in window coordinates. Draw it over
/// `shell::frame` with `App::Docs` active.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let x = col_x();
    let title = fframes::svgr!(<text x={x} y={title_baseline()} font-size="26" font-weight={MEDIUM} fill={shell::FOREGROUND}>{DOC_TITLE}</text>);
    let meta = fframes::svgr!(<text x={x} y={meta_baseline()} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{meta_text()}</text>);

    let ib = intro_baseline();
    let intro = fframes::svgr!(<g>
        <text x={x} y={ib} font-size={BODY} font-weight={REGULAR} fill={shell::FOREGROUND}>{INTRO}</text>
        {shell::skeleton(x, ib + LH - 8.0, COL_W * 0.94, 6.0)}
        {shell::skeleton(x, ib + 2.0 * LH - 8.0, COL_W * 0.58, 6.0)}
    </g>);

    let week = fframes::svgr!(<text x={x} y={week_heading_baseline()} font-size="16" font-weight={MEDIUM} fill={shell::FOREGROUND}>"This week"</text>);
    let (list, _, last) = checklist(ctx, view, x, checklist_baseline(), COL_W);

    let n = notes(ctx, view, last);
    let notes_heading = fframes::svgr!(<text x={x} y={n.heading_b} font-size="16" font-weight={MEDIUM} fill={shell::FOREGROUND}>"Notes"</text>);
    let written = draw_inline(ctx, &n.placed, x, n.b0, 0.0, n.shown);
    let (cx, cl) = caret_at(&n.placed, n.shown);
    let caret = view.agent_cursor.then(|| agent_caret(ctx, x + cx + if n.shown > 0 { 1.0 } else { 0.0 }, n.b0 + cl as f32 * LH));
    // The paragraph takes the lines written so far (one line while the caret waits in it).
    let lines = if n.shown > 0 { cl + 1 } else if view.agent_cursor { 1 } else { 0 };
    let sk_b = n.b0 + lines as f32 * LH + if lines > 0 { 12.0 } else { 0.0 };
    let rest = fframes::svgr!(<g>
        {shell::skeleton(x, sk_b - 8.0, COL_W * 0.88, 6.0)}
        {shell::skeleton(x, sk_b + LH - 8.0, COL_W * 0.72, 6.0)}
        {shell::skeleton(x, sk_b + 2.0 * LH - 8.0, COL_W * 0.4, 6.0)}
    </g>);

    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::sidebar(ctx, "Docs", &sidebar_groups())}
        {header(ctx, view)}
        {toolbar(ctx)}
        {title}
        {meta}
        {intro}
        {week}
        {list}
        {notes_heading}
        {written}
        {rest}
        {caret}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Sheet
// ---------------------------------------------------------------------------------------

/// The "Doc" sheet body (body-local coordinates, `shell::SHEET_BODY_W` wide): title, meta,
/// the checklist, Owner / Updated, and the linked records. Uses `checks_done`,
/// `task_status` and `deal_won`.
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let title = fframes::svgr!(<text x="0" y="20" font-size="18" font-weight={MEDIUM} fill={shell::FOREGROUND}>{DOC_TITLE}</text>);
    let meta = fframes::svgr!(<text x="0" y="42" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{meta_text()}</text>);
    let (list, _, last) = checklist(ctx, view, 0.0, 80.0, w);

    let mut y = last + 22.0;
    let owner = fframes::svgr!(<g>
        {shell::person_avatar(ctx, &cast::YOU, 0.0, 6.0, 20.0)}
        <text x="28" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>
            {shell::ellipsize(ctx, cast::YOU.name, 14.0, REGULAR, w - shell::PROP_LABEL_W - 28.0)}
        </text>
    </g>);
    let props = fframes::svgr!(<g>
        {shell::property_row(ctx, 0.0, y, w, "Owner", owner)}
        {shell::property_row(ctx, 0.0, y + shell::PROP_ROW_H, w, "Updated", shell::prop_text("Today"))}
    </g>);
    y += 2.0 * shell::PROP_ROW_H + 20.0;
    let section = shell::section_title(ctx, 0.0, y, "Linked records", Some("3"));
    y += shell::SECTION_H + 4.0;

    let rows: [(Svgr, &str, &str); 3] = [
        (shell::status_icon(view.task_status, 0.0, 0.0, 16.0), TASK_TITLE, "Task"),
        (shell::icon(Icon::Handshake, 0.0, 0.0, 16.0, shell::MUTED_FG, 1.0), cast::CLIENT_DEAL, "Deal"),
        (shell::icon(Icon::Building2, 0.0, 0.0, 16.0, shell::MUTED_FG, 1.0), cast::CLIENT_TALK, "Company"),
    ];
    let mut linked: Vec<Svgr> = Vec::new();
    for (i, (ic, label, kind)) in rows.into_iter().enumerate() {
        let ry = y + i as f32 * shell::ROW_H;
        let cy = ry + shell::ROW_H / 2.0;
        let kind_w = kit::tw(ctx, kind, 12.0, REGULAR);
        let label = shell::ellipsize(ctx, label, 14.0, REGULAR, w - 24.0 - kind_w - 16.0);
        linked.push(fframes::svgr!(<g>
            <g transform={format!("translate(0 {})", cy - 8.0)}>{ic}</g>
            <text x="24" y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{label}</text>
            <text x={w} y={shell::baseline(cy, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{kind}</text>
        </g>));
    }

    fframes::svgr!(<g font-family={kit::SANS}>
        {title}
        {meta}
        {list}
        {props}
        {section}
        {linked}
    </g>)
}
