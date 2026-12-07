//! Substrate Mail (coming-soon app): an inbox that is native to Substrate. Built only from
//! `super::shell` parts, in window coordinates (`kit::SUB_W` x `kit::SUB_H`). Draw it over
//! `shell::frame` with `App::Mail` active.
//!
//! Layout: page sidebar "Mail" (Inbox, Sent, Drafts, Archive; "Shared inboxes": sales@,
//! support@), a thread list ([`LIST_X`], [`LIST_W`] wide) and the reading pane at its right.
//! Under the message, "Linked records" ties the mail to the company, the contact and the
//! call; a reply box with "Reply" and "Ask {AGENT_NAME}" sits at the bottom.
//!
//! `View` fields (all f32 are 0..1 progress):
//! - `filter: String`: text of the filter pill in the list header ("" hides the pill; cut it
//!   with `kit::typed` to type it).
//! - `filtered`: 0 shows the whole inbox, 1 only the three threads that match `filter`
//!   (others fade, matches slide up; the matched word gets a soft primary highlight).
//! - `selected: Option<usize>`: index in the VISIBLE list (the filtered list when
//!   `filtered >= 0.5`). The story mail is [`STORY_INDEX`] unfiltered and
//!   [`STORY_FILTERED_INDEX`] filtered.
//! - `open`: reading pane content fades and slides in; 0 shows "Select a thread".
//! - `agent_reading`: 0..0.15 the agent avatar and a "Reading" tag fade in (pane header
//!   top-right); 0.15..0.9 a soft primary highlight sweeps over the two real body lines.
//! - `linked`: reveals the "Linked records" rows one by one.
//! - `date_flash` (sheet only): tints the Date row with ROW_SELECTED (the answer).
//! - `unread: u32`: the Inbox count in the sidebar.
//!
//! [`sheet_body`] draws the compact "Email" record for `shell::sheet(ctx, "Email", slide, ..)`.
//!
//! Anchors: [`story_row_center`] (`filtered` interpolates), [`STORY_ROW_CENTER`],
//! [`STORY_ROW_CENTER_FILTERED`], [`filter_tool_center`], [`reply_button_center`],
//! [`ask_agent_button_center`], [`linked_row_center`], [`sheet_date_row_center`] (absolute,
//! sheet fully in).
//!
//! Icons not in the shell (Reply, Archive, ListFilter) are drawn here in the same lucide style.
use super::shell::{self, ButtonKind, ChipKind, Icon, RowIcon, SidebarGroup, Tone};
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, REGULAR, SANS, SEMIBOLD, SUB_H, SUB_W};
use fframes::{FFramesContext, Svgr};

/// The client contact at Northwind (not in `cast`).
pub const DALE: &str = "Dale Whitfield";
/// The story mail's date.
pub const STORY_DATE: &str = "Oct 14, 3:42 PM";
/// The two real lines of the story mail.
pub const BODY: [&str; 2] = [
    "Thanks for the call today. Could you send the SSO pricing for 120 seats?",
    "We would like to start the rollout next month.",
];
/// The interaction the mail links to.
pub const CALL: &str = "Call with Dale Whitfield";

/// Index of the story mail in the unfiltered list.
pub const STORY_INDEX: usize = 5;
/// Index of the story mail in the filtered list.
pub const STORY_FILTERED_INDEX: usize = 1;

/// Thread list pane: left x, width.
pub const LIST_X: f32 = shell::CONTENT_X + shell::SIDEBAR_W;
pub const LIST_W: f32 = 300.0;
/// Top of the first thread row.
pub const LIST_TOP: f32 = shell::CONTENT_Y + shell::PANE_HEADER_H + 8.0;
/// Height of a thread row.
pub const THREAD_ROW_H: f32 = 68.0;
const ROW_X: f32 = LIST_X + 8.0;
const ROW_W: f32 = LIST_W - 16.0;
const ROW_TEXT_X: f32 = ROW_X + 22.0;
const ROW_RIGHT: f32 = ROW_X + ROW_W - 12.0;

/// Reading pane: left x, width.
pub const PANE_X: f32 = LIST_X + LIST_W;
pub const PANE_W: f32 = SUB_W - PANE_X;
const MSG_X: f32 = PANE_X + 24.0;
const MSG_RIGHT: f32 = SUB_W - 24.0;
const MSG_TOP: f32 = shell::CONTENT_Y + shell::PANE_HEADER_H + 20.0;
const BODY_X: f32 = MSG_X + 48.0;
const BODY_TOP: f32 = MSG_TOP + 60.0;
const LINE_H: f32 = 22.0;
const LINKED_TOP: f32 = BODY_TOP + 2.0 * LINE_H + 70.0;
const REPLY_H: f32 = 88.0;
const REPLY_Y: f32 = SUB_H - 16.0 - REPLY_H;

/// Centre of the story row, unfiltered.
pub const STORY_ROW_CENTER: (f32, f32) = (ROW_X + ROW_W / 2.0, LIST_TOP + THREAD_ROW_H * (STORY_INDEX as f32 + 0.5));
/// Centre of the story row, filtered.
pub const STORY_ROW_CENTER_FILTERED: (f32, f32) =
    (ROW_X + ROW_W / 2.0, LIST_TOP + THREAD_ROW_H * (STORY_FILTERED_INDEX as f32 + 0.5));

/// Centre of the story row while `filtered` goes 0..1.
pub fn story_row_center(filtered: f32) -> (f32, f32) {
    let f = filter_ease(filtered);
    (STORY_ROW_CENTER.0, lerp(STORY_ROW_CENTER.1, STORY_ROW_CENTER_FILTERED.1, f))
}

/// Centre of the filter tool in the list header.
pub fn filter_tool_center() -> (f32, f32) {
    (LIST_X + LIST_W - 12.0 - shell::BUTTON_H / 2.0, shell::CONTENT_Y + 10.0 + shell::BUTTON_H / 2.0)
}

/// Centre of the outline "Reply" button in the reply box.
pub fn reply_button_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let w = 20.0 + kit::tw(ctx, "Reply", 13.0, MEDIUM);
    (MSG_RIGHT - 10.0 - w / 2.0, REPLY_Y + REPLY_H - 10.0 - shell::BUTTON_H / 2.0)
}

/// Centre of the ghost "Ask {AGENT_NAME}" button in the reply box.
pub fn ask_agent_button_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let w = 42.0 + kit::tw(ctx, &ask_label(), 13.0, MEDIUM);
    (MSG_X + 10.0 + w / 2.0, REPLY_Y + REPLY_H - 10.0 - shell::BUTTON_H / 2.0)
}

/// Centre of linked record row `i` (0 company, 1 contact, 2 interaction) in the page.
pub fn linked_row_center(i: usize) -> (f32, f32) {
    let y = LINKED_TOP + shell::SECTION_H + 4.0 + i as f32 * shell::PROP_ROW_H;
    (BODY_X + 160.0, y + shell::PROP_ROW_H / 2.0)
}

/// Centre of the Date row of [`sheet_body`] in window coordinates (sheet fully in).
pub fn sheet_date_row_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let l = sheet_layout(ctx);
    let (ox, oy) = shell::sheet_body_origin();
    (ox + shell::SHEET_BODY_W / 2.0, oy + l.props_y + 2.0 * shell::PROP_ROW_H + shell::PROP_ROW_H / 2.0)
}

/// Everything the Mail page and the Email sheet can show.
#[derive(Debug, Clone)]
pub struct View {
    /// Filter pill text in the list header ("" hides it).
    pub filter: String,
    /// 0 whole inbox, 1 only the threads matching `filter`.
    pub filtered: f32,
    /// Selected row in the visible list.
    pub selected: Option<usize>,
    /// Reading pane content in (0 shows the empty state).
    pub open: f32,
    /// Agent presence and the reading sweep.
    pub agent_reading: f32,
    /// Linked records reveal.
    pub linked: f32,
    /// Sheet only: highlight on the Date row.
    pub date_flash: f32,
    /// Inbox unread count.
    pub unread: u32,
}

impl View {
    /// The story: inbox, story mail selected and open, linked records shown.
    pub fn story() -> Self {
        View {
            filter: String::new(),
            filtered: 0.0,
            selected: Some(STORY_INDEX),
            open: 1.0,
            agent_reading: 0.0,
            linked: 1.0,
            date_flash: 0.0,
            unread: 2,
        }
    }

    /// The filtered state ("northwind"), story mail selected and open.
    pub fn filtered() -> Self {
        View { filter: "northwind".to_owned(), filtered: 1.0, selected: Some(STORY_FILTERED_INDEX), ..View::story() }
    }
}

impl Default for View {
    fn default() -> Self {
        View::story()
    }
}

// ---------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
enum Sender {
    Person(Person),
    Contact(&'static str),
    /// Skeleton row: widths of name, subject and snippet bars as fractions.
    Skeleton(f32, f32, f32),
}

#[derive(Debug, Clone)]
struct Thread {
    from: Sender,
    date: &'static str,
    subject: String,
    snippet: String,
    unread: bool,
}

fn story_subject() -> String {
    format!("Re: SSO pricing for {}", cast::CLIENT_TALK)
}

fn dale_address() -> String {
    format!("dale@{}.com", cast::CLIENT_TALK.to_lowercase().replace(' ', ""))
}

fn ask_label() -> String {
    format!("Ask {}", shell::acting().name)
}

fn threads() -> Vec<Thread> {
    let skel = |date, a, b, c, unread| Thread { from: Sender::Skeleton(a, b, c), date, subject: String::new(), snippet: String::new(), unread };
    vec![
        skel("10:24 AM", 0.42, 0.8, 0.92, true),
        skel("Yesterday", 0.34, 0.66, 0.84, true),
        skel("Dec 3", 0.5, 0.72, 0.88, false),
        Thread {
            from: Sender::Person(cast::SUCCESS),
            date: "Nov 2",
            subject: format!("{} onboarding", cast::CLIENT_TALK),
            snippet: "Kickoff notes and next steps for the rollout.".to_owned(),
            unread: false,
        },
        skel("Oct 28", 0.4, 0.6, 0.9, false),
        Thread { from: Sender::Contact(DALE), date: "Oct 14", subject: story_subject(), snippet: BODY[0].to_owned(), unread: false },
        skel("Oct 9", 0.46, 0.7, 0.8, false),
        Thread {
            from: Sender::Contact(DALE),
            date: "Sep 30",
            subject: format!("Intro: {} and {}", cast::CLIENT_TALK, cast::COMPANY),
            snippet: "Great to meet you. Sharing our current setup before the call.".to_owned(),
            unread: false,
        },
    ]
}

fn sender_name(s: &Sender) -> &'static str {
    match s {
        Sender::Person(p) => p.name,
        Sender::Contact(n) => n,
        Sender::Skeleton(..) => "",
    }
}

fn matches(t: &Thread, filter: &str) -> bool {
    if matches!(t.from, Sender::Skeleton(..)) {
        return false;
    }
    let f = filter.trim().to_lowercase();
    f.is_empty()
        || t.subject.to_lowercase().contains(&f)
        || t.snippet.to_lowercase().contains(&f)
        || sender_name(&t.from).to_lowercase().contains(&f)
}

/// Thread indices of the visible list.
fn visible(view: &View, all: &[Thread]) -> Vec<usize> {
    if view.filtered >= 0.5 {
        (0..all.len()).filter(|&i| matches(&all[i], &view.filter)).collect()
    } else {
        (0..all.len()).collect()
    }
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Movement of the matching rows: starts once the other rows are mostly gone.
fn filter_ease(f: f32) -> f32 {
    kit::smooth(f, 0.25, 1.0)
}

// ---------------------------------------------------------------------------------------
// Local icons (same style as shell icons)
// ---------------------------------------------------------------------------------------

const REPLY: &[&str] = &["m9 17-5-5 5-5", "M20 18v-2a4 4 0 0 0-4-4H4"];
const ARCHIVE: &[&str] = &[
    "M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z",
    "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8",
    "M10 12h4",
];
const LIST_FILTER: &[&str] = &["M3 6h18", "M7 12h10", "M10 18h4"];

fn path_icon<'a>(paths: &[&'static str], x: f32, y: f32, size: f32, color: &str, opacity: f32) -> Svgr<'a> {
    let s = size / 24.0;
    let parts: Vec<Svgr> = paths.iter().map(|d| fframes::svgr!(<path d={*d} />)).collect();
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale({s})")} opacity={opacity}
        fill="none" stroke={color.to_owned()} stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        {parts}
    </g>)
}

fn ghost_tool<'a>(paths: &[&'static str], x: f32, y: f32) -> Svgr<'a> {
    path_icon(paths, x + 6.0, y + 6.0, 16.0, shell::MUTED_FG, 1.0)
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

/// The Mail page (sidebar, thread list, reading pane) in window coordinates.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={SANS}>
        {mail_sidebar(ctx, view)}
        {thread_list(ctx, view)}
        {reading_pane(ctx, view)}
    </g>)
}

fn mail_sidebar<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let groups = vec![
        SidebarGroup {
            title: None,
            rows: vec![
                shell::row(RowIcon::Icon(Icon::Inbox), "Inbox").selected().unread(view.unread),
                shell::row(RowIcon::Icon(Icon::Send), "Sent"),
                shell::row(RowIcon::Icon(Icon::Pencil), "Drafts"),
                // Archive: the shell has no Archive icon; drawn below.
                shell::row(RowIcon::None, ""),
            ],
        },
        SidebarGroup {
            title: Some("Shared inboxes"),
            rows: vec![shell::row(RowIcon::Icon(Icon::AtSign), "sales@"), shell::row(RowIcon::Icon(Icon::AtSign), "support@")],
        },
    ];
    let ay = shell::sidebar_row_y(&groups, 0, 3) + shell::ROW_H / 2.0;
    let ax = shell::sidebar_row_x();
    fframes::svgr!(<g>
        {shell::sidebar(ctx, "Mail", &groups)}
        {path_icon(ARCHIVE, ax + 8.0, ay - 8.0, 16.0, shell::MUTED_FG, 1.0)}
        <text x={ax + 32.0} y={shell::baseline(ay, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>"Archive"</text>
    </g>)
}

fn thread_list<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let all = threads();
    let f = filter_ease(view.filtered);
    let vis = visible(view, &all);
    let selected_thread = view.selected.and_then(|i| vis.get(i).copied());
    let mut match_rank = 0usize;
    let mut rows: Vec<Svgr> = Vec::new();
    for (i, t) in all.iter().enumerate() {
        let is_match = matches(t, &view.filter);
        let y_u = LIST_TOP + i as f32 * THREAD_ROW_H;
        let (y, opacity) = if is_match {
            let y_f = LIST_TOP + match_rank as f32 * THREAD_ROW_H;
            match_rank += 1;
            (lerp(y_u, y_f, f), 1.0)
        } else {
            (y_u + 6.0 * kit::smooth(view.filtered, 0.0, 0.3), 1.0 - kit::smooth(view.filtered, 0.0, 0.3))
        };
        if opacity <= 0.001 {
            continue;
        }
        let hl = if is_match && !view.filter.trim().is_empty() { view.filtered.clamp(0.0, 1.0) } else { 0.0 };
        rows.push(thread_row(ctx, t, y, opacity, selected_thread == Some(i), &view.filter, hl));
    }

    // Header: icon, title, filter pill, filter tool.
    let hx = LIST_X;
    let hy = shell::CONTENT_Y;
    let title_x = hx + 40.0;
    let (tool_cx, tool_cy) = filter_tool_center();
    let tool_x = tool_cx - shell::BUTTON_H / 2.0;
    let pill = (!view.filter.is_empty()).then(|| {
        let px = title_x + kit::tw(ctx, "Inbox", 14.0, MEDIUM) + 10.0;
        let max_text = tool_x - 8.0 - px - 44.0;
        let text = shell::ellipsize(ctx, &view.filter, 12.0, MEDIUM, max_text);
        let w = 24.0 + kit::tw(ctx, &text, 12.0, MEDIUM) + 22.0;
        let cy = hy + shell::PANE_HEADER_H / 2.0;
        fframes::svgr!(<g>
            <rect x={px + 0.5} y={cy - 11.5} width={w - 1.0} height="23" rx={shell::R_ROW} fill={shell::ACCENT}
                stroke={shell::BORDER} stroke-opacity={shell::BORDER_OPACITY} stroke-width="1" />
            {shell::icon(Icon::Search, px + 7.0, cy - 6.0, 12.0, shell::ACCENT_FG, 0.7)}
            <text x={px + 24.0} y={shell::baseline(cy, 12.0)} font-size="12" font-weight={MEDIUM} fill={shell::ACCENT_FG}>{text}</text>
            {shell::icon(Icon::X, px + w - 17.0, cy - 5.0, 10.0, shell::ACCENT_FG, 0.7)}
        </g>)
    });
    let clip_h = SUB_H - LIST_TOP + 8.0;
    fframes::svgr!(<g>
        <defs><clipPath id="mail-list-clip"><rect x={LIST_X} y={LIST_TOP - 8.0} width={LIST_W} height={clip_h} /></clipPath></defs>
        {shell::pane_header(ctx, hx, hy, LIST_W, Some(Icon::Inbox), "Inbox", &[])}
        {pill}
        {ghost_tool(LIST_FILTER, tool_x, tool_cy - shell::BUTTON_H / 2.0)}
        <g clip-path="url(#mail-list-clip)">{rows}</g>
        {shell::hairline(PANE_X - 0.5, shell::CONTENT_Y, PANE_X - 0.5, SUB_H)}
    </g>)
}

/// A soft primary highlight behind the first match of `filter` in `text` drawn at x / centre cy.
fn match_highlight<'a>(ctx: &FFramesContext<'a, '_>, text: &str, filter: &str, x: f32, cy: f32, size: f32, weight: u16, amount: f32) -> Option<Svgr<'a>> {
    if amount <= 0.001 {
        return None;
    }
    let f = filter.trim().to_lowercase();
    if f.is_empty() {
        return None;
    }
    let lower = text.to_lowercase();
    let at = lower.find(&f)?;
    if lower.len() != text.len() || !text.is_char_boundary(at) || !text.is_char_boundary(at + f.len()) {
        return None;
    }
    let pre = kit::tw(ctx, &text[..at], size, weight);
    let word = kit::tw(ctx, &text[at..at + f.len()], size, weight);
    Some(fframes::svgr!(<rect x={x + pre - 1.5} y={cy - size * 0.5 - 2.5} width={word + 3.0} height={size + 5.0} rx="3.5"
        fill={shell::PRIMARY} fill-opacity={0.22 * amount} />))
}

fn thread_row<'a>(ctx: &FFramesContext<'a, '_>, t: &Thread, y: f32, opacity: f32, selected: bool, filter: &str, hl: f32) -> Svgr<'a> {
    let c1 = y + 17.0;
    let c2 = y + 36.0;
    let c3 = y + 54.0;
    let bg = selected.then(|| fframes::svgr!(<rect x={ROW_X} y={y} width={ROW_W} height={THREAD_ROW_H - 2.0} rx={shell::R_ROW} fill={shell::ROW_SELECTED} />));
    let dot = t.unread.then(|| fframes::svgr!(<circle cx={ROW_X + 11.0} cy={c1} r="3.5" fill={shell::PRIMARY} />));
    let name_fg = if selected { shell::ROW_SELECTED_FG } else { shell::FOREGROUND };
    let date_w = kit::tw(ctx, t.date, 12.0, REGULAR);
    let date = fframes::svgr!(<text x={ROW_RIGHT} y={shell::baseline(c1, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{t.date}</text>);
    let text_w = ROW_RIGHT - ROW_TEXT_X;
    let content = match t.from {
        Sender::Skeleton(a, b, c) => fframes::svgr!(<g>
            {shell::skeleton(ROW_TEXT_X, c1 - 3.0, (text_w - date_w - 16.0) * a, 6.0)}
            {shell::skeleton(ROW_TEXT_X, c2 - 3.0, text_w * b, 6.0)}
            {shell::skeleton(ROW_TEXT_X, c3 - 2.5, text_w * c, 5.0)}
        </g>),
        ref s => {
            let weight = if t.unread { SEMIBOLD } else { MEDIUM };
            let name = shell::ellipsize(ctx, sender_name(s), 14.0, weight, text_w - date_w - 10.0);
            let subject = shell::ellipsize(ctx, &t.subject, 14.0, REGULAR, text_w);
            let snippet = shell::ellipsize(ctx, &t.snippet, 13.0, REGULAR, text_w);
            let subject_fg = if selected { shell::ROW_SELECTED_FG } else { shell::FOREGROUND };
            fframes::svgr!(<g>
                <text x={ROW_TEXT_X} y={shell::baseline(c1, 14.0)} font-size="14" font-weight={weight} fill={name_fg}>{name}</text>
                {match_highlight(ctx, &subject, filter, ROW_TEXT_X, c2, 14.0, REGULAR, hl)}
                {match_highlight(ctx, &snippet, filter, ROW_TEXT_X, c3, 13.0, REGULAR, hl)}
                <text x={ROW_TEXT_X} y={shell::baseline(c2, 14.0)} font-size="14" font-weight={REGULAR} fill={subject_fg}>{subject}</text>
                <text x={ROW_TEXT_X} y={shell::baseline(c3, 13.0)} font-size="13" font-weight={REGULAR} fill={shell::MUTED_FG}>{snippet}</text>
            </g>)
        }
    };
    fframes::svgr!(<g opacity={opacity}>{bg}{dot}{content}{date}</g>)
}

/// Initials circle on MUTED for a contact who is not in `cast`.
fn contact_avatar<'a>(name: &str, x: f32, y: f32, size: f32) -> Svgr<'a> {
    let initials: String = name.split(' ').filter_map(|w| w.chars().next()).take(2).collect::<String>().to_uppercase();
    let fs = size * 0.38;
    fframes::svgr!(<g>
        <circle cx={x + size / 2.0} cy={y + size / 2.0} r={size / 2.0} fill={shell::MUTED} />
        <circle cx={x + size / 2.0} cy={y + size / 2.0} r={size / 2.0 - 0.5} fill="none" stroke={shell::BORDER} stroke-opacity={shell::BORDER_OPACITY} stroke-width="1" />
        <text x={x + size / 2.0} y={shell::baseline(y + size / 2.0, fs)} text-anchor="middle" font-size={fs} font-weight={MEDIUM} fill={shell::FOREGROUND}>{initials}</text>
    </g>)
}

fn sender_avatar<'a>(ctx: &FFramesContext<'a, '_>, s: &Sender, x: f32, y: f32, size: f32) -> Svgr<'a> {
    match s {
        Sender::Person(p) => shell::person_avatar(ctx, p, x, y, size),
        Sender::Contact(n) => contact_avatar(n, x, y, size),
        Sender::Skeleton(..) => fframes::svgr!(<circle cx={x + size / 2.0} cy={y + size / 2.0} r={size / 2.0} fill={shell::MUTED} />),
    }
}

/// The agent's presence: avatar + "Reading" tag, right edge at `right`, centred on `cy`.
fn reading_presence<'a>(ctx: &FFramesContext<'a, '_>, right: f32, cy: f32, ring: &str, opacity: f32) -> (Option<Svgr<'a>>, f32) {
    if opacity <= 0.001 {
        return (None, 0.0);
    }
    let tag_w = 12.0 + kit::tw(ctx, "Reading", 12.0, MEDIUM);
    let tx = right - tag_w;
    let (tag, _) = shell::tag(ctx, "Reading", tx, cy - shell::TAG_H / 2.0, Tone::Primary);
    let ax = tx - 8.0 - 20.0;
    let svg = fframes::svgr!(<g opacity={opacity}>
        {shell::agent_avatar_on(ax, cy - 10.0, 20.0, Some(shell::Dot::Unread), ring)}
        {tag}
    </g>);
    (Some(svg), right - ax)
}

/// The two real body lines (wrapped to `max_w`) with the reading sweep. Returns the drawing
/// and the number of visual lines.
fn body_lines<'a>(ctx: &FFramesContext<'a, '_>, x: f32, top: f32, max_w: f32, reading: f32) -> (Svgr<'a>, usize) {
    let lines: Vec<String> = BODY.iter().flat_map(|p| kit::wrap(ctx, p, 14.0, REGULAR, max_w)).collect();
    let widths: Vec<f32> = lines.iter().map(|l| kit::tw(ctx, l, 14.0, REGULAR)).collect();
    let total: f32 = widths.iter().sum();
    let sweep = kit::span(reading, 0.15, 0.9);
    let mut covered = sweep * total;
    let mut parts: Vec<Svgr> = Vec::new();
    for (i, (line, w)) in lines.iter().zip(widths.iter()).enumerate() {
        let cy = top + LINE_H * i as f32 + LINE_H / 2.0;
        let fill = covered.clamp(0.0, *w);
        covered -= w;
        if reading > 0.001 && fill > 0.5 {
            parts.push(fframes::svgr!(<rect x={x - 3.0} y={cy - 9.0} width={fill + 6.0} height="18" rx="4" fill={shell::PRIMARY} fill-opacity="0.16" />));
            if sweep < 1.0 && fill < *w {
                parts.push(fframes::svgr!(<rect x={x + fill + 2.0} y={cy - 8.0} width="2" height="16" rx="1" fill={shell::PRIMARY} fill-opacity="0.85" />));
            }
        }
        parts.push(fframes::svgr!(<text x={x} y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{line.clone()}</text>));
    }
    let n = lines.len();
    (fframes::svgr!(<g>{parts}</g>), n)
}

/// The linked record rows: (label, chip kind, chip label).
fn linked_items() -> [(&'static str, ChipKind, &'static str); 3] {
    [("Company", ChipKind::Company, cast::CLIENT_TALK), ("Contact", ChipKind::Contact, DALE), ("Interaction", ChipKind::Interaction, CALL)]
}

/// "Linked records" section at (x, y), `w` wide. Rows reveal with `linked`.
fn linked_block<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, w: f32, linked: f32) -> Svgr<'a> {
    let items = linked_items();
    let title_o = kit::smooth(linked, 0.0, 0.2);
    let shown = items.iter().enumerate().filter(|(i, _)| linked > *i as f32 * 0.25 + 0.05).count();
    let count = shown.to_string();
    let rows: Vec<Svgr> = items
        .iter()
        .enumerate()
        .map(|(i, (label, kind, text))| {
            let start = i as f32 * 0.25;
            let e = kit::ease_out(linked, start, start + 0.5);
            let ry = y + shell::SECTION_H + 4.0 + i as f32 * shell::PROP_ROW_H;
            let (c, _) = shell::chip(ctx, *kind, text, 0.0, shell::PROP_BASELINE);
            fframes::svgr!(<g opacity={e} transform={format!("translate(0 {})", (1.0 - e) * 8.0)}>
                {shell::property_row(ctx, x, ry, w, label, c)}
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <g opacity={title_o}>{shell::section_title(ctx, x, y, "Linked records", Some(count.as_str()))}</g>
        {rows}
    </g>)
}

fn reading_pane<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let all = threads();
    let vis = visible(view, &all);
    let thread = view.selected.and_then(|i| vis.get(i)).and_then(|&i| all.get(i).map(|t| (i, t.clone())));
    let open = if thread.is_some() { view.open.clamp(0.0, 1.0) } else { 0.0 };
    let presence = kit::smooth(view.agent_reading, 0.0, 0.15) * open;
    let hy = shell::CONTENT_Y;
    let more_x = PANE_X + PANE_W - 40.0;
    let archive_x = more_x - 32.0;
    let reply_x = archive_x - 32.0;
    let (presence_svg, _) = reading_presence(ctx, reply_x - 12.0, hy + shell::PANE_HEADER_H / 2.0, shell::SURFACE, presence);

    let empty = (open < 0.999).then(|| {
        let cx = PANE_X + PANE_W / 2.0;
        let cy = (shell::CONTENT_Y + shell::PANE_HEADER_H + SUB_H) / 2.0;
        fframes::svgr!(<g opacity={1.0 - open}>
            {shell::icon(Icon::Mail, cx - 12.0, cy - 32.0, 24.0, shell::MUTED_FG, 0.8)}
            <text x={cx} y={shell::baseline(cy + 10.0, 14.0)} text-anchor="middle" font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>"Select a thread"</text>
        </g>)
    });

    let content = thread.map(|(idx, t)| {
        let is_story = idx == STORY_INDEX;
        let title = if t.subject.is_empty() { String::new() } else { shell::ellipsize(ctx, &t.subject, 14.0, MEDIUM, reply_x - 140.0 - (PANE_X + 16.0)) };
        let title_svg = fframes::svgr!(<text x={PANE_X + 16.0} y={shell::baseline(hy + shell::PANE_HEADER_H / 2.0, 14.0)} font-size="14" font-weight={MEDIUM} fill={shell::FOREGROUND}>{title}</text>);
        // Byline.
        let name = sender_name(&t.from);
        let name_w = kit::tw(ctx, name, 14.0, SEMIBOLD);
        let c1 = MSG_TOP + 9.0;
        let c2 = MSG_TOP + 28.0;
        let date_text = if is_story { STORY_DATE } else { t.date };
        let date_w = kit::tw(ctx, date_text, 12.0, REGULAR);
        let addr = if is_story || matches!(t.from, Sender::Contact(_)) { dale_address() } else { String::new() };
        let addr = shell::ellipsize(ctx, &addr, 12.0, REGULAR, MSG_RIGHT - date_w - 16.0 - (BODY_X + name_w + 8.0));
        let byline = if name.is_empty() {
            fframes::svgr!(<g>{shell::skeleton(BODY_X, c1 - 3.0, 140.0, 6.0)}</g>)
        } else {
            fframes::svgr!(<g>
                <text x={BODY_X} y={shell::baseline(c1, 14.0)} font-size="14" font-weight={SEMIBOLD} fill={shell::FOREGROUND}>{name}</text>
                <text x={BODY_X + name_w + 8.0} y={shell::baseline(c1, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{addr}</text>
            </g>)
        };
        let to = format!("to {}", cast::YOU.name);
        let body = if is_story {
            let (lines, n) = body_lines(ctx, BODY_X, BODY_TOP, MSG_RIGHT - BODY_X, view.agent_reading);
            let sy = BODY_TOP + n as f32 * LINE_H + 14.0;
            let bw = MSG_RIGHT - BODY_X;
            fframes::svgr!(<g>
                {lines}
                {shell::skeleton(BODY_X, sy, bw * 0.86, 6.0)}
                {shell::skeleton(BODY_X, sy + 16.0, bw * 0.62, 6.0)}
                {shell::skeleton(BODY_X, sy + 32.0, bw * 0.3, 6.0)}
            </g>)
        } else {
            let bw = MSG_RIGHT - BODY_X;
            fframes::svgr!(<g>
                {shell::skeleton(BODY_X, BODY_TOP + 8.0, bw * 0.9, 6.0)}
                {shell::skeleton(BODY_X, BODY_TOP + 24.0, bw * 0.74, 6.0)}
                {shell::skeleton(BODY_X, BODY_TOP + 40.0, bw * 0.52, 6.0)}
            </g>)
        };
        let linked = is_story.then(|| linked_block(ctx, BODY_X, LINKED_TOP, MSG_RIGHT - BODY_X, view.linked));
        let reply = reply_box(ctx, if name.is_empty() { "Reply" } else { name });
        let slide = (1.0 - open) * 10.0;
        fframes::svgr!(<g opacity={open}>
            {title_svg}
            <g transform={format!("translate(0 {slide})")}>
                {sender_avatar(ctx, &t.from, MSG_X, MSG_TOP, 36.0)}
                {byline}
                <text x={MSG_RIGHT} y={shell::baseline(c1, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{date_text}</text>
                <text x={BODY_X} y={shell::baseline(c2, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{to}</text>
                {body}
                {linked}
            </g>
            {reply}
        </g>)
    });

    fframes::svgr!(<g>
        {shell::pane_header(ctx, PANE_X, hy, PANE_W, None, "", &[Icon::MoreHorizontal])}
        {ghost_tool(REPLY, reply_x, hy + 10.0)}
        {ghost_tool(ARCHIVE, archive_x, hy + 10.0)}
        {presence_svg}
        {empty}
        {content}
    </g>)
}

fn reply_box<'a>(ctx: &FFramesContext<'a, '_>, to_name: &str) -> Svgr<'a> {
    let x = MSG_X;
    let w = MSG_RIGHT - MSG_X;
    let y = REPLY_Y;
    let placeholder = format!("Reply to {to_name}");
    let by = y + REPLY_H - 10.0 - shell::BUTTON_H;
    let (ask, _) = shell::button(ctx, &ask_label(), x + 10.0, by, ButtonKind::Ghost, Some(Icon::Bot));
    let reply_w = 20.0 + kit::tw(ctx, "Reply", 13.0, MEDIUM);
    let (reply, _) = shell::button(ctx, "Reply", MSG_RIGHT - 10.0 - reply_w, by, ButtonKind::Outline, None);
    fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={REPLY_H - 1.0} rx={shell::R_BLOCK} fill={shell::CARD}
            stroke={shell::CONTROL_BORDER} stroke-width="1" />
        <text x={x + 14.0} y={shell::baseline(y + 24.0, 14.0)} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>{placeholder}</text>
        {ask}
        {reply}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Sheet body
// ---------------------------------------------------------------------------------------

struct SheetLayout {
    subject: Vec<String>,
    sender_y: f32,
    body_y: f32,
    body_lines: usize,
    skel_y: f32,
    props_y: f32,
    linked_y: f32,
}

fn sheet_layout(ctx: &FFramesContext<'_, '_>) -> SheetLayout {
    let w = shell::SHEET_BODY_W;
    let subject = kit::wrap(ctx, &story_subject(), 18.0, MEDIUM, w);
    let sender_y = subject.len() as f32 * 24.0 + 18.0;
    let body_y = sender_y + 32.0 + 16.0;
    let body_lines = BODY.iter().map(|p| kit::wrap(ctx, p, 14.0, REGULAR, w - 6.0).len()).sum::<usize>();
    let skel_y = body_y + body_lines as f32 * LINE_H + 10.0;
    let props_y = skel_y + 16.0 + 6.0 + 16.0;
    let linked_y = props_y + 3.0 * shell::PROP_ROW_H + 16.0;
    SheetLayout { subject, sender_y, body_y, body_lines, skel_y, props_y, linked_y }
}

/// The "Email" record sheet body (local coordinates, `shell::SHEET_BODY_W` wide).
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let l = sheet_layout(ctx);
    let subject: Vec<Svgr> = l
        .subject
        .iter()
        .enumerate()
        .map(|(i, s)| fframes::svgr!(<text x="0" y={20.0 + i as f32 * 24.0} font-size="18" font-weight={MEDIUM} fill={shell::FOREGROUND}>{s.clone()}</text>))
        .collect();
    let presence = kit::smooth(view.agent_reading, 0.0, 0.15);
    let (presence_svg, pw) = reading_presence(ctx, w, l.sender_y + 16.0, shell::SURFACE, presence);
    let name_max = w - 40.0 - if pw > 0.0 { pw + 8.0 } else { 0.0 };
    let name = shell::ellipsize(ctx, DALE, 14.0, SEMIBOLD, name_max);
    let (lines, _) = body_lines(ctx, 0.0, l.body_y, w - 6.0, view.agent_reading);
    let _ = l.body_lines;

    let flash = view.date_flash.clamp(0.0, 1.0);
    let flash_svg = (flash > 0.001).then(|| {
        let fy = l.props_y + 2.0 * shell::PROP_ROW_H;
        fframes::svgr!(<g>
            <rect x="-8" y={fy} width={w + 16.0} height={shell::PROP_ROW_H} rx={shell::R_ROW} fill={shell::ROW_SELECTED} opacity={flash} />
            <rect x="-8" y={fy + 6.0} width="2" height={shell::PROP_ROW_H - 12.0} rx="1" fill={shell::PRIMARY} opacity={flash} />
            <g opacity={flash}>{shell::agent_avatar_on(w - 20.0, fy + 6.0, 20.0, None, shell::ROW_SELECTED)}</g>
        </g>)
    });
    let to_val = fframes::svgr!(<g>
        {shell::person_avatar(ctx, &cast::YOU, 0.0, 6.0, 20.0)}
        <text x="28" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{cast::YOU.name}</text>
    </g>);
    let from_val = fframes::svgr!(<g>
        {contact_avatar(DALE, 0.0, 6.0, 20.0)}
        <text x="28" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={shell::FOREGROUND}>{DALE}</text>
    </g>);
    let date_fg = if flash > 0.5 { shell::ROW_SELECTED_FG } else { shell::FOREGROUND };
    let date_val = fframes::svgr!(<text x="0" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={date_fg}>{STORY_DATE}</text>);
    fframes::svgr!(<g font-family={SANS}>
        {subject}
        {contact_avatar(DALE, 0.0, l.sender_y, 32.0)}
        <text x="42" y={shell::baseline(l.sender_y + 8.0, 14.0)} font-size="14" font-weight={SEMIBOLD} fill={shell::FOREGROUND}>{name}</text>
        <text x="42" y={shell::baseline(l.sender_y + 25.0, 12.0)} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{STORY_DATE}</text>
        {presence_svg}
        {lines}
        {shell::skeleton(0.0, l.skel_y, w * 0.82, 6.0)}
        {shell::skeleton(0.0, l.skel_y + 16.0, w * 0.5, 6.0)}
        {flash_svg}
        {shell::property_row(ctx, 0.0, l.props_y, w, "From", from_val)}
        {shell::property_row(ctx, 0.0, l.props_y + shell::PROP_ROW_H, w, "To", to_val)}
        {shell::property_row(ctx, 0.0, l.props_y + 2.0 * shell::PROP_ROW_H, w, "Date", date_val)}
        {linked_block(ctx, 0.0, l.linked_y, w, view.linked)}
    </g>)
}
