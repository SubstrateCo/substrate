//! Substrate Messages: the `#team` channel where the agent answers the team.
//!
//! Draw `shell::frame(ctx, &Shell::new(App::Messages))` first, then [`page`] on top. The
//! page draws the "Messages" sidebar, the pane header, the bottom-anchored message list
//! and the composer. It never draws a record sheet: set [`View::sheet_w`] to
//! `shell::SHEET_W` and draw `shell::sheet(..)` yourself; the list and the composer re-wrap
//! in the remaining width.
//!
//! # View fields
//!
//! - `messages`: oldest first. The list is bottom-anchored: the newest message sits just
//!   above the composer and older ones move up and fade out under the pane header.
//!   Each [`Message`] has:
//!   - `kind`: [`MessageKind::Person`], [`MessageKind::Agent`] (with `reveal` 0..1 that
//!     streams the body word by word; chips pop in when reached; the row grows line by
//!     line), [`MessageKind::AgentPending`] (the private "Working" row: `label` such as
//!     "Working · 4s", `pulse` 0..1 loop for the live dot, `detail` muted body line) or
//!     [`MessageKind::Proposal`] (the approval card: `state`, `approve_hover`,
//!     `approve_press` 0..1 click feedback, `fold` 0..1 collapses the card to the resolved
//!     "Create task · Approved" line). Proposal fields whose label is a record type
//!     ("Task", "Contact", "Project", "Record") show their value as a primary record link.
//!     A value containing "→" is drawn with a small arrow icon.
//!   - `enter`: LINEAR 0..1. The row grows to its height first (older rows move up), then
//!     its content fades in, rises 5 px and pops slightly. Ease is applied here.
//!   - `highlight`: 0..1 row-selected tint with the 2 px primary bar at the left.
//!   - `compact`: a follow-up by the same author: no avatar and no byline.
//! - `draft`: composer content as spans (type with `Span::Text(kit::typed(..))`, then swap
//!   to `Span::Chip(ChipKind::Agent, AGENT_NAME)` for the finished mention). Empty shows
//!   the placeholder "Message #team" and dims Send.
//! - `caret`: draws the text caret after the draft and the focus ring (blink it yourself).
//! - `mention_picker`: 0..1 fades and slides in the "Agents" popover above the composer.
//! - `typing` + `typing_show` (0..1): "Priya is typing…" line above the composer.
//! - `unread`: sidebar unread counts by row label (channel name or person name).
//! - `sheet_w`: 0 or up to `shell::SHEET_W`; width kept free at the right for a sheet.
//!
//! # Anchors (window coordinates)
//!
//! - [`draft_origin`]: where draft text starts (x, baseline y).
//! - [`send_center`]: centre of the Send button.
//! - [`mention_row_center`]: centre of the highlighted row in the mention picker.
//! - [`approve_center`]: centre of the Approve button of the newest proposal.
//! - [`chip_center`]: centre of a record chip in a message (to open its sheet).
//! - [`message_rect`]: a message row's current rectangle.
//! - [`composer_rect`]: the composer box.
use super::shell::{self, ButtonKind, ChipKind, Dot, Icon, RowIcon, SidebarGroup, TaskStatus, Tone};
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, REGULAR, SANS, SEMIBOLD};
use fframes::{FFramesContext, Svgr};

// ---------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------

/// The client contact at Northwind Freight.
pub const CONTACT_NAME: &str = "Dale Whitfield";
/// The channel shown.
pub const CHANNEL: &str = "team";

/// A piece of message text: plain words or an inline record chip.
#[derive(Debug, Clone)]
pub enum Span {
    Text(String),
    Chip(ChipKind, String),
}

/// Plain text span.
pub fn text(s: &str) -> Span {
    Span::Text(s.to_owned())
}

/// Record chip span.
pub fn chip(kind: ChipKind, label: &str) -> Span {
    Span::Chip(kind, label.to_owned())
}

/// State of a proposal card.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProposalState {
    Pending,
    Approved,
}

/// What a message row shows.
#[derive(Debug, Clone)]
pub enum MessageKind {
    /// A person's message.
    Person { who: Person, time: String, body: Vec<Span> },
    /// The agent's reply. `reveal` 0..1 streams the body in.
    Agent { time: String, body: Vec<Span>, reveal: f32 },
    /// The agent working on a reply (only visible to the owner).
    AgentPending { label: String, pulse: f32, detail: String },
    /// The agent asking the owner to approve an action.
    Proposal {
        title: String,
        fields: Vec<(String, String)>,
        state: ProposalState,
        approve_hover: bool,
        approve_press: f32,
        fold: f32,
    },
}

/// One row of the list.
#[derive(Debug, Clone)]
pub struct Message {
    pub kind: MessageKind,
    /// Linear entrance progress 0..1.
    pub enter: f32,
    /// Highlight 0..1.
    pub highlight: f32,
    /// Follow-up by the same author: no avatar, no byline.
    pub compact: bool,
    /// The agent this row belongs to (agent rows only).
    pub agent: cast::Agent,
}

impl Message {
    fn new(kind: MessageKind) -> Self {
        Message { kind, enter: 1.0, highlight: 0.0, compact: false, agent: cast::AGENT }
    }
    /// A person's message, settled.
    pub fn person(who: Person, time: &str, body: Vec<Span>) -> Self {
        Message::new(MessageKind::Person { who, time: time.to_owned(), body })
    }
    /// An agent reply, settled and fully revealed.
    pub fn agent(time: &str, body: Vec<Span>) -> Self {
        Message::new(MessageKind::Agent { time: time.to_owned(), body, reveal: 1.0 })
    }
    /// The pending agent row.
    pub fn pending(label: &str, detail: &str) -> Self {
        Message::new(MessageKind::AgentPending { label: label.to_owned(), pulse: 0.0, detail: detail.to_owned() })
    }
    /// A pending proposal card.
    pub fn proposal(title: &str, fields: &[(&str, &str)]) -> Self {
        Message::new(MessageKind::Proposal {
            title: title.to_owned(),
            fields: fields.iter().map(|(l, v)| ((*l).to_owned(), (*v).to_owned())).collect(),
            state: ProposalState::Pending,
            approve_hover: false,
            approve_press: 0.0,
            fold: 0.0,
        })
    }
    /// Sets the agent the row belongs to.
    pub fn by(mut self, agent: cast::Agent) -> Self {
        self.agent = agent;
        self
    }
    /// Sets `enter`.
    pub fn enter(mut self, e: f32) -> Self {
        self.enter = e;
        self
    }
    /// Sets `highlight`.
    pub fn highlight(mut self, h: f32) -> Self {
        self.highlight = h;
        self
    }
    /// Marks the message as a follow-up.
    pub fn compact(mut self) -> Self {
        self.compact = true;
        self
    }
    /// Sets `reveal` on an agent reply (no effect on other kinds).
    pub fn reveal(mut self, r: f32) -> Self {
        if let MessageKind::Agent { reveal, .. } = &mut self.kind {
            *reveal = r;
        }
        self
    }
}

/// Everything the page draws.
#[derive(Debug, Clone)]
pub struct View {
    pub messages: Vec<Message>,
    pub draft: Vec<Span>,
    pub caret: bool,
    pub mention_picker: f32,
    pub typing: Option<Person>,
    pub typing_show: f32,
    pub unread: Vec<(String, u32)>,
    pub sheet_w: f32,
    /// Messages shown alongside a record keep their line breaks as it slides.
    pub beside_sheet: usize,
}

impl Default for View {
    fn default() -> Self {
        View::story()
    }
}

impl View {
    /// All 18 story messages, settled (the proposal approved and folded).
    pub fn story() -> Self {
        View::story_upto(STORY_LEN)
    }

    /// The first `n` story messages (1-based count), settled. With `n` <= 6 the proposal
    /// is still pending; later it is approved and folded.
    pub fn story_upto(n: usize) -> Self {
        let mut messages = story_messages();
        messages.truncate(n.min(STORY_LEN));
        if n >= 7 {
            for m in &mut messages {
                if let MessageKind::Proposal { state, fold, .. } = &mut m.kind {
                    *state = ProposalState::Approved;
                    *fold = 1.0;
                }
            }
        }
        View {
            messages,
            draft: Vec::new(),
            caret: false,
            mention_picker: 0.0,
            typing: None,
            typing_show: 0.0,
            unread: vec![("engineering".to_owned(), 3), (cast::SALES.name.to_owned(), 1)],
            sheet_w: 0.0,
            beside_sheet: 0,
        }
    }
}

/// Number of story messages.
pub const STORY_LEN: usize = 18;

/// The story's mention of the agent.
pub fn agent_mention() -> Span {
    chip(ChipKind::Agent, cast::AGENT_NAME)
}

/// A mention of one of the team's agents.
pub fn mention(agent: cast::Agent) -> Span {
    chip(ChipKind::Agent, agent.name)
}

/// The story messages 1..=18 (index 0 is message 1).
pub fn story_messages() -> Vec<Message> {
    use cast::*;
    let task = "Checkout retries fail after webhook timeout";
    vec![
        // 1
        Message::person(ENGINEER, "9:02 AM", vec![text(&format!("hey {}, what’s the status of the checkout retry bug?", YOU.first()))]),
        // 2
        Message::person(YOU, "9:02 AM", vec![agent_mention()]),
        // 3
        Message::agent(
            "9:03 AM",
            vec![
                text("It’s fixed and in review. I found the cause, opened the fix and moved "),
                chip(ChipKind::Task(TaskStatus::InReview), task),
                text(" to In review."),
            ],
        ),
        // 4
        Message::person(SALES, "9:04 AM", vec![text(&format!("{CLIENT_SIGNED} signed for 40 seats. can you create an onboarding task?"))]),
        // 5
        Message::person(YOU, "9:04 AM", vec![agent_mention()]),
        // 6
        Message::proposal(
            &format!("{AGENT_NAME} proposes"),
            &[("Action", "Create task"), ("Title", &format!("Onboard {CLIENT_SIGNED}")), ("Project", "Onboarding"), ("Description", "Set up 40 seats")],
        ),
        // 7
        Message::agent("9:05 AM", vec![text("Created "), chip(ChipKind::Task(TaskStatus::NotStarted), &format!("Onboard {CLIENT_SIGNED}")), text(".")]),
        // 8
        Message::person(SUCCESS, "9:06 AM", vec![text(&format!("when did we last talk to {CLIENT_TALK}?"))]),
        // 9
        Message::person(YOU, "9:06 AM", vec![agent_mention()]),
        // 10
        Message::agent(
            "9:06 AM",
            vec![
                text("Oct 14. "),
                chip(ChipKind::Contact, CONTACT_NAME),
                text(" asked for SSO pricing for 120 seats: "),
                chip(ChipKind::Email, "Re: SSO pricing"),
            ],
        ),
        // 11
        Message::person(ACCOUNTANT, "9:07 AM", vec![text("how much is all this costing us?")]),
        // 12
        Message::person(YOU, "9:07 AM", vec![text("Nothing. It’s all local subscriptions.")]),
        // 13
        Message::person(DESIGNER, "9:08 AM", vec![text("where’s the onboarding mockup file?")]),
        // 14
        Message::agent("9:08 AM", vec![text("Here: "), chip(ChipKind::File, "Onboarding mockups v3")]),
        // 15
        Message::person(FOUNDER, "9:08 AM", vec![text("can we move Thursday’s design review to 3?")]),
        // 16
        Message::agent("9:08 AM", vec![text("Moved. "), chip(ChipKind::Event, "Design review"), text(" is now Thursday at 3:00 PM.")]),
        // 17
        Message::person(ENGINEER, "9:09 AM", vec![text("is the export bug assigned to anyone?")]),
        // 18
        Message::agent(
            "9:09 AM",
            vec![
                text("Not yet. I created "),
                chip(ChipKind::Task(TaskStatus::NotStarted), "Export fails for large tables"),
                text(" and assigned it to "),
                chip(ChipKind::Person, ENGINEER.first()),
                text("."),
            ],
        ),
    ]
}

// ---------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------

/// Top padding of a full row.
const PAD_T: f32 = 8.0;
/// Bottom padding of a full row.
const PAD_B: f32 = 2.0;
/// Top / bottom padding of a compact row.
const PAD_T_COMPACT: f32 = 2.0;
const PAD_B_COMPACT: f32 = 2.0;
/// Byline height.
const BYLINE_H: f32 = 20.0;
/// Body line height (room for chips on consecutive lines).
pub const LINE_H: f32 = 23.0;
/// Baseline inside a body line.
const LINE_BASE: f32 = 16.0;
/// Avatar size.
const AVATAR: f32 = 36.0;
/// Row side padding.
const ROW_PAD_X: f32 = 16.0;
/// From the row's left edge to the content (padding + gutter + gap).
const GUTTER: f32 = ROW_PAD_X + AVATAR + 12.0;
/// Composer box height.
pub const COMPOSER_H: f32 = 84.0;
/// Space reserved above the composer for the typing line.
const TYPING_H: f32 = 20.0;
/// Max proposal card width.
const CARD_MAX_W: f32 = 720.0;
const CARD_HEAD_H: f32 = 40.0;
const CARD_PAD: f32 = 12.0;
const FIELD_H: f32 = 20.0;
const FIELD_GAP: f32 = 6.0;
const CARD_MT: f32 = 10.0;
const RESOLVED_H: f32 = 22.0;
/// Mention picker size.
const PICKER_W: f32 = 280.0;
const PICKER_HEAD_H: f32 = 28.0;
const PICKER_ROW_H: f32 = 36.0;

struct Geo {
    mx: f32,
    mw: f32,
    /// Content x of message bodies.
    cx: f32,
    /// Content width of message bodies.
    cw: f32,
    list_top: f32,
    list_bottom: f32,
    comp_x: f32,
    comp_y: f32,
    comp_w: f32,
}

fn geo(view: &View) -> Geo {
    let (mx, my, mw, mh) = shell::main_rect(true, view.sheet_w.clamp(0.0, shell::SHEET_W));
    let comp_y = my + mh - 12.0 - COMPOSER_H;
    Geo {
        mx,
        mw,
        cx: mx + GUTTER,
        cw: mw - GUTTER - ROW_PAD_X,
        list_top: my + shell::PANE_HEADER_H,
        list_bottom: comp_y - 4.0 - TYPING_H,
        comp_x: mx + 12.0,
        comp_y,
        comp_w: mw - 24.0,
    }
}

/// The composer box (x, y, w, h).
pub fn composer_rect(view: &View) -> (f32, f32, f32, f32) {
    let g = geo(view);
    (g.comp_x, g.comp_y, g.comp_w, COMPOSER_H)
}

/// Where draft text starts (x, baseline y).
pub fn draft_origin(view: &View) -> (f32, f32) {
    let g = geo(view);
    (g.comp_x + 12.0, g.comp_y + 26.0)
}

fn send_rect(ctx: &FFramesContext<'_, '_>, view: &View) -> (f32, f32, f32) {
    let g = geo(view);
    let w = 10.0 + 22.0 + kit::tw(ctx, "Send", 13.0, MEDIUM) + 10.0;
    (g.comp_x + g.comp_w - 6.0 - w, g.comp_y + COMPOSER_H - 6.0 - shell::BUTTON_H, w)
}

/// Centre of the Send button.
pub fn send_center(ctx: &FFramesContext<'_, '_>, view: &View) -> (f32, f32) {
    let (x, y, w) = send_rect(ctx, view);
    (x + w / 2.0, y + shell::BUTTON_H / 2.0)
}

fn picker_rect(view: &View) -> (f32, f32, f32, f32) {
    let g = geo(view);
    let w = PICKER_W.min(g.comp_w);
    let h = 4.0 + PICKER_HEAD_H + PICKER_ROW_H + 4.0;
    (g.comp_x, g.comp_y - 8.0 - h, w, h)
}

/// Centre of the highlighted row of the mention picker.
pub fn mention_row_center(view: &View) -> (f32, f32) {
    let (x, y, w, _) = picker_rect(view);
    (x + w / 2.0, y + 4.0 + PICKER_HEAD_H + PICKER_ROW_H / 2.0)
}

// ---------------------------------------------------------------------------------------
// Easing
// ---------------------------------------------------------------------------------------

fn clamp01(v: f32) -> f32 {
    v.clamp(0.0, 1.0)
}

fn smooth01(p: f32) -> f32 {
    let p = clamp01(p);
    p * p * (3.0 - 2.0 * p)
}

fn out_cubic(p: f32) -> f32 {
    let q = 1.0 - clamp01(p);
    1.0 - q * q * q
}

/// Ease out with a small overshoot (ends exactly at 1).
fn out_back(p: f32) -> f32 {
    let p = clamp01(p);
    let c1 = 1.70158;
    let c3 = c1 + 1.0;
    let q = p - 1.0;
    1.0 + c3 * q * q * q + c1 * q * q
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Row entrance: (height factor, content opacity, content rise px, content scale).
fn enter_phases(enter: f32) -> (f32, f32, f32, f32) {
    let e = clamp01(enter);
    let grow = smooth01(e / 0.85);
    let c = clamp01((e - 0.3) / 0.7);
    let opacity = out_cubic(c);
    let rise = 5.0 * (1.0 - out_cubic(c));
    let scale = 0.97 + 0.03 * out_back(c);
    (grow, opacity, rise, scale)
}

// ---------------------------------------------------------------------------------------
// Inline layout (words and chips)
// ---------------------------------------------------------------------------------------

struct Tok {
    chip: Option<ChipKind>,
    text: String,
    w: f32,
    space_before: bool,
    x: f32,
    line: usize,
}

struct Inline {
    toks: Vec<Tok>,
    lines: usize,
    /// Index of the first token of each line.
    line_first: Vec<usize>,
}

fn tokenize(ctx: &FFramesContext<'_, '_>, spans: &[Span]) -> Vec<Tok> {
    let mut toks = Vec::new();
    let mut pending_space = false;
    for span in spans {
        match span {
            Span::Text(s) => {
                for (i, word) in s.split(' ').enumerate() {
                    if i > 0 {
                        pending_space = true;
                    }
                    if word.is_empty() {
                        continue;
                    }
                    toks.push(Tok {
                        chip: None,
                        text: word.to_owned(),
                        w: kit::tw(ctx, word, 14.0, REGULAR),
                        space_before: pending_space,
                        x: 0.0,
                        line: 0,
                    });
                    pending_space = false;
                }
            }
            Span::Chip(kind, label) => {
                toks.push(Tok {
                    chip: Some(*kind),
                    text: label.clone(),
                    w: shell::chip_width(ctx, *kind, label),
                    space_before: pending_space,
                    x: 0.0,
                    line: 0,
                });
                pending_space = false;
            }
        }
    }
    toks
}

/// Gap between two neighbouring tokens.
fn tok_gap(a: &Tok, b: &Tok, space_w: f32) -> f32 {
    let near_chip = a.chip.is_some() || b.chip.is_some();
    match (b.space_before, near_chip) {
        (true, true) => 4.0,
        (true, false) => space_w,
        (false, true) => 2.0,
        (false, false) => 0.0,
    }
}

/// Lays `spans` out in lines no wider than `max_w`. Chips and words never split; a token
/// glued to the previous one (no space, such as "." after a chip) wraps with it.
fn layout_inline(ctx: &FFramesContext<'_, '_>, spans: &[Span], max_w: f32) -> Inline {
    let mut toks = tokenize(ctx, spans);
    let space_w = kit::tw(ctx, " ", 14.0, REGULAR);
    let gaps: Vec<f32> = (0..toks.len()).map(|k| if k == 0 { 0.0 } else { tok_gap(&toks[k - 1], &toks[k], space_w) }).collect();
    let mut groups: Vec<(usize, usize)> = Vec::new();
    for k in 0..toks.len() {
        match groups.last_mut() {
            Some(g) if !toks[k].space_before => g.1 = k + 1,
            _ => groups.push((k, k + 1)),
        }
    }
    let mut x = 0.0;
    let mut line = 0;
    let mut line_first = vec![0];
    let mut line_empty = true;
    for (s, e) in groups {
        let mut gw = toks[s].w;
        for k in s + 1..e {
            gw += gaps[k] + toks[k].w;
        }
        if !line_empty && x + gaps[s] + gw > max_w {
            line += 1;
            x = 0.0;
            line_first.push(s);
        } else if !line_empty {
            x += gaps[s];
        }
        let mut px = x;
        for k in s..e {
            if k > s {
                px += gaps[k];
            }
            toks[k].x = px;
            toks[k].line = line;
            px += toks[k].w;
        }
        x = px;
        line_empty = false;
    }
    Inline { toks, lines: line + 1, line_first }
}

/// Body height while `shown` tokens are revealed: each later line grows in as its first
/// token arrives.
fn body_height(inl: &Inline, shown: f32) -> f32 {
    let mut h = LINE_H;
    for k in 1..inl.lines {
        let first = inl.line_first.get(k).copied().unwrap_or(0) as f32;
        h += LINE_H * smooth01(shown - first + 0.6);
    }
    h
}

/// Draws the tokens with the body's top-left at (x0, top). Token `i` is visible by
/// `shown - i` (0..1): words fade in, chips fade and pop.
fn draw_inline<'a>(ctx: &FFramesContext<'a, '_>, inl: &Inline, x0: f32, top: f32, fill: &str, shown: f32) -> Vec<Svgr<'a>> {
    let mut out = Vec::new();
    // Words between chips on one line form a run: one <text> so the font sets the word
    // spacing, one <tspan> per word so each can fade in on its own.
    // No kerning, so the drawn run matches its measured width and the chips after it sit
    // where the layout put them.
    let mut run: Vec<Svgr<'a>> = Vec::new();
    let mut run_start: Option<(f32, f32)> = None;
    let mut run_end = 0.0_f32;
    let flush = |run: &mut Vec<Svgr<'a>>, start: &mut Option<(f32, f32)>, _end: f32, out: &mut Vec<Svgr<'a>>| {
        if let Some((x, b)) = start.take() {
            let parts = std::mem::take(run);
            out.push(fframes::svgr!(<text x={x} y={b} font-size="14" font-weight={REGULAR} font-kerning="none" fill={fill.to_owned()}>{parts}</text>));
        }
    };
    for (i, tok) in inl.toks.iter().enumerate() {
        let v = clamp01(shown - i as f32);
        let x = x0 + tok.x;
        let b = top + tok.line as f32 * LINE_H + LINE_BASE;
        match tok.chip {
            Some(kind) => {
                flush(&mut run, &mut run_start, run_end, &mut out);
                if v <= 0.001 {
                    continue;
                }
                let (c, w) = shell::chip(ctx, kind, &tok.text, x, b);
                if v < 1.0 {
                    let s = 0.85 + 0.15 * out_back(v);
                    let (ox, oy) = (x + w / 2.0, b - 5.0);
                    out.push(fframes::svgr!(<g opacity={out_cubic(v)} transform={format!("translate({ox} {oy}) scale({s}) translate({} {})", -ox, -oy)}>{c}</g>));
                } else {
                    out.push(c);
                }
            }
            None => {
                let new_line = run_start.is_some() && i > 0 && inl.toks[i - 1].line != tok.line;
                if new_line {
                    flush(&mut run, &mut run_start, run_end, &mut out);
                }
                let content = if run_start.is_some() && tok.space_before { format!(" {}", tok.text) } else { tok.text.clone() };
                if run_start.is_none() {
                    run_start = Some((x, b));
                }
                run_end = x + tok.w;
                run.push(fframes::svgr!(<tspan fill-opacity={v}>{content}</tspan>));
            }
        }
    }
    flush(&mut run, &mut run_start, run_end, &mut out);
    out
}

// ---------------------------------------------------------------------------------------
// Row layout
// ---------------------------------------------------------------------------------------

struct RowGeo {
    index: usize,
    /// Settled height for the current reveal / fold.
    full_h: f32,
    /// Current height (grows with `enter`).
    h: f32,
    top: f32,
    inline: Option<Inline>,
    shown: f32,
}

fn head_tail(compact: bool) -> (f32, f32) {
    if compact {
        (PAD_T_COMPACT, PAD_B_COMPACT)
    } else {
        (PAD_T + BYLINE_H, PAD_B)
    }
}

fn card_height(n_fields: usize) -> f32 {
    let n = n_fields as f32;
    CARD_HEAD_H + CARD_PAD + n * FIELD_H + (n - 1.0).max(0.0) * FIELD_GAP + 10.0 + shell::BUTTON_H + CARD_PAD
}

fn proposal_area(n_fields: usize, fold: f32) -> f32 {
    lerp(CARD_MT + card_height(n_fields), RESOLVED_H, smooth01(fold))
}

fn rows(ctx: &FFramesContext<'_, '_>, view: &View, g: &Geo) -> Vec<RowGeo> {
    let mut out: Vec<RowGeo> = view
        .messages
        .iter()
        .enumerate()
        .map(|(index, m)| {
            let wrap_w = if index < view.beside_sheet {
                g.cw - (shell::SHEET_W - view.sheet_w)
            } else {
                g.cw
            };
            let (inline, shown, full_h) = match &m.kind {
                MessageKind::Person { body, .. } => {
                    let inl = layout_inline(ctx, body, wrap_w);
                    let (hd, tl) = head_tail(m.compact);
                    let n = inl.toks.len() as f32;
                    let h = hd + body_height(&inl, n) + tl;
                    (Some(inl), n, h)
                }
                MessageKind::Agent { body, reveal, .. } => {
                    let inl = layout_inline(ctx, body, wrap_w);
                    let (hd, tl) = head_tail(m.compact);
                    let n = inl.toks.len() as f32;
                    let shown = clamp01(*reveal) * n;
                    let h = hd + lerp(LINE_H, body_height(&inl, n), smooth01(*reveal * 2.0)) + tl;
                    (Some(inl), shown, h)
                }
                MessageKind::AgentPending { .. } => (None, 0.0, PAD_T + BYLINE_H + LINE_H + PAD_B),
                MessageKind::Proposal { fields, fold, .. } => (None, 0.0, PAD_T + BYLINE_H + proposal_area(fields.len(), *fold) + PAD_B),
            };
            let (grow, ..) = enter_phases(m.enter);
            let h = if matches!(m.kind, MessageKind::Proposal { .. }) && index < view.beside_sheet {
                lerp(PAD_T + BYLINE_H + LINE_H + PAD_B, full_h, grow)
            } else {
                full_h * grow
            };
            RowGeo { index, full_h, h, top: 0.0, inline, shown }
        })
        .collect();
    // Start at the top like the desktop log. Scroll only once the rows
    // and the day separator fill the viewport.
    let height = out.iter().map(|row| row.h).sum::<f32>();
    let mut bottom = (g.list_top + 48.0 + height).min(g.list_bottom);
    for r in out.iter_mut().rev() {
        r.top = bottom - r.h;
        bottom = r.top;
    }
    out
}

/// A message row's current rectangle (x, y, w, h), or `None` for a bad index.
pub fn message_rect(ctx: &FFramesContext<'_, '_>, view: &View, index: usize) -> Option<(f32, f32, f32, f32)> {
    let g = geo(view);
    let r = rows(ctx, view, &g).into_iter().find(|r| r.index == index)?;
    Some((g.mx, r.top, g.mw, r.h))
}

/// Centre of the chip labelled `label` in message `index` (0-based), settled position.
pub fn chip_center(ctx: &FFramesContext<'_, '_>, view: &View, index: usize, label: &str) -> Option<(f32, f32)> {
    let g = geo(view);
    let rs = rows(ctx, view, &g);
    let r = rs.iter().find(|r| r.index == index)?;
    let m = view.messages.get(index)?;
    let inl = r.inline.as_ref()?;
    let tok = inl.toks.iter().find(|t| t.chip.is_some() && t.text == label)?;
    let (hd, _) = head_tail(m.compact);
    let b = r.top + hd + tok.line as f32 * LINE_H + LINE_BASE;
    Some((g.cx + tok.x + tok.w / 2.0, b - 5.0))
}

struct CardGeo {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    approve_x: f32,
    approve_w: f32,
    buttons_y: f32,
}

fn card_geo(ctx: &FFramesContext<'_, '_>, g: &Geo, row_top: f32, n_fields: usize) -> CardGeo {
    let x = g.cx;
    let y = row_top + PAD_T + BYLINE_H + CARD_MT;
    let w = CARD_MAX_W.min(g.cw);
    let n = n_fields as f32;
    let buttons_y = y + CARD_HEAD_H + CARD_PAD + n * FIELD_H + (n - 1.0).max(0.0) * FIELD_GAP + 10.0;
    CardGeo {
        x,
        y,
        w,
        h: card_height(n_fields),
        approve_x: x + CARD_PAD,
        approve_w: 20.0 + kit::tw(ctx, "Approve", 13.0, MEDIUM),
        buttons_y,
    }
}

/// Centre of the Approve button of the newest proposal (settled position).
pub fn approve_center(ctx: &FFramesContext<'_, '_>, view: &View) -> Option<(f32, f32)> {
    let g = geo(view);
    let rs = rows(ctx, view, &g);
    let (i, n) = view.messages.iter().enumerate().rev().find_map(|(i, m)| match &m.kind {
        MessageKind::Proposal { fields, .. } => Some((i, fields.len())),
        _ => None,
    })?;
    let r = rs.iter().find(|r| r.index == i)?;
    let c = card_geo(ctx, &g, r.top, n);
    Some((c.approve_x + c.approve_w / 2.0, c.buttons_y + shell::BUTTON_H / 2.0))
}

// ---------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------

/// The byline name; returns it and its width.
fn byline_name<'a>(ctx: &FFramesContext<'a, '_>, name: &str, x: f32, top: f32, max_w: f32) -> (Svgr<'a>, f32) {
    let label = shell::ellipsize(ctx, name, 14.0, SEMIBOLD, max_w);
    let w = kit::tw(ctx, &label, 14.0, SEMIBOLD);
    (fframes::svgr!(<text x={x} y={top + PAD_T + 15.0} font-size="14" font-weight={SEMIBOLD} font-kerning="none" fill={shell::FOREGROUND}>{label}</text>), w)
}

fn byline_time<'a>(time: &str, x: f32, top: f32) -> Svgr<'a> {
    fframes::svgr!(<text x={x} y={top + PAD_T + 15.0} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{time.to_owned()}</text>)
}

/// Agent name and "Agent" tag; returns them and the x after the tag.
fn agent_byline<'a>(ctx: &FFramesContext<'a, '_>, g: &Geo, top: f32) -> (Svgr<'a>, f32) {
    let (name, nw) = byline_name(ctx, shell::acting().name, g.cx, top, g.cw * 0.4);
    let (tag, tw) = shell::tag(ctx, "Agent", g.cx + nw + 8.0, top + PAD_T, Tone::Neutral);
    (fframes::svgr!(<g>{name}{tag}</g>), g.cx + nw + 8.0 + tw)
}

/// The lock with "Only visible to you"; returns it and the x after it.
fn private_note<'a>(ctx: &FFramesContext<'a, '_>, x: f32, top: f32) -> (Svgr<'a>, f32) {
    let cy = top + PAD_T + BYLINE_H / 2.0;
    let label = "Only visible to you";
    let w = kit::tw(ctx, label, 12.0, REGULAR);
    (
        fframes::svgr!(<g>
            {shell::icon(Icon::LockKeyhole, x, cy - 6.5, 12.0, shell::MUTED_FG, 1.0)}
            <text x={x + 16.0} y={top + PAD_T + 15.0} font-size="12" font-weight={REGULAR} font-kerning="none" fill={shell::MUTED_FG}>{label}</text>
        </g>),
        x + 16.0 + w,
    )
}

fn row_ring(highlight: f32) -> &'static str {
    if highlight > 0.5 {
        shell::ROW_SELECTED
    } else {
        shell::SURFACE
    }
}

fn draw_row<'a>(ctx: &FFramesContext<'a, '_>, g: &Geo, m: &Message, r: &RowGeo) -> Svgr<'a> {
    if r.h < 0.5 {
        return Svgr::empty();
    }
    let top = r.top;
    let _acting = shell::act_as(m.agent);
    let (_, opacity, rise, scale) = enter_phases(m.enter);
    let ax = g.mx + ROW_PAD_X;
    let ay = top + PAD_T + 2.0;
    let (hd, _) = head_tail(m.compact);
    let content: Svgr<'a> = match &m.kind {
        MessageKind::Person { who, time, .. } => {
            let body = r.inline.as_ref().map(|inl| draw_inline(ctx, inl, g.cx, top + hd, shell::FOREGROUND, r.shown)).unwrap_or_default();
            if m.compact {
                fframes::svgr!(<g>{body}</g>)
            } else {
                let (name, nw) = byline_name(ctx, who.name, g.cx, top, g.cw * 0.6);
                fframes::svgr!(<g>
                    {shell::person_avatar(ctx, who, ax, ay, AVATAR)}
                    {name}
                    {byline_time(time, g.cx + nw + 8.0, top)}
                    {body}
                </g>)
            }
        }
        MessageKind::Agent { time, .. } => {
            let body = r.inline.as_ref().map(|inl| draw_inline(ctx, inl, g.cx, top + hd, shell::FOREGROUND, r.shown)).unwrap_or_default();
            if m.compact {
                fframes::svgr!(<g>{body}</g>)
            } else {
                let (by, bx) = agent_byline(ctx, g, top);
                fframes::svgr!(<g>
                    {shell::agent_avatar_on(ax, ay, AVATAR, None, row_ring(m.highlight))}
                    {by}
                    {byline_time(time, bx + 8.0, top)}
                    {body}
                </g>)
            }
        }
        MessageKind::AgentPending { label, pulse, detail } => {
            let (by, bx) = agent_byline(ctx, g, top);
            let (note, nx) = private_note(ctx, bx + 10.0, top);
            let cy = top + PAD_T + BYLINE_H / 2.0;
            let dx = nx + 14.0;
            let p = pulse.rem_euclid(1.0);
            let detail = shell::ellipsize(ctx, detail, 14.0, REGULAR, g.cw);
            fframes::svgr!(<g>
                {shell::agent_avatar_on(ax, ay, AVATAR, Some(Dot::Unread), row_ring(m.highlight))}
                {by}
                {note}
                <circle cx={dx + 3.0} cy={cy} r={3.0 + 5.0 * p} fill={shell::PRIMARY} fill-opacity={0.35 * (1.0 - p)} />
                <circle cx={dx + 3.0} cy={cy} r="3" fill={shell::PRIMARY} />
                <text x={dx + 12.0} y={top + PAD_T + 15.0} font-size="12" font-weight={REGULAR} fill={shell::PRIMARY}>{label.clone()}</text>
                <text x={g.cx} y={top + hd + LINE_BASE} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>{detail}</text>
            </g>)
        }
        MessageKind::Proposal { title, fields, state, approve_hover, approve_press, fold } => {
            let (by, bx) = agent_byline(ctx, g, top);
            let (note, _) = private_note(ctx, bx + 10.0, top);
            let dot = (*state == ProposalState::Pending).then_some(Dot::NeedsYou);
            let card = draw_proposal(ctx, g, m, r, title, fields, *state, *approve_hover, *approve_press, *fold);
            fframes::svgr!(<g>
                {shell::agent_avatar_on(ax, ay, AVATAR, dot, row_ring(m.highlight))}
                {by}
                {note}
                {card}
            </g>)
        }
    };

    let hl = clamp01(m.highlight);
    let highlight = (hl > 0.001).then(|| {
        fframes::svgr!(<g>
            <rect x={g.mx} y={top} width={g.mw} height={r.h} fill={shell::ROW_SELECTED} opacity={hl} />
            <rect x={g.mx} y={top} width="2" height={r.h} fill={shell::PRIMARY} opacity={hl} />
        </g>)
    });
    let (ox, oy) = (g.mx + ROW_PAD_X, top + r.full_h / 2.0);
    let tf = format!("translate({} {}) scale({scale}) translate({} {})", ox, oy + rise, -ox, -oy);
    let body = fframes::svgr!(<g opacity={opacity} transform={tf}>{content}</g>);
    if m.enter < 1.0 {
        let id = format!("substrate-messages-row-{}", r.index);
        let url = format!("url(#{id})");
        fframes::svgr!(<g>
            <defs><clipPath id={id}><rect x={g.mx} y={top} width={g.mw} height={r.h} /></clipPath></defs>
            <g clip-path={url}>{highlight}{body}</g>
        </g>)
    } else {
        fframes::svgr!(<g>{highlight}{body}</g>)
    }
}

/// A rect path with only the top corners rounded.
fn round_top<'a>(x: f32, y: f32, w: f32, h: f32, r: f32, fill: &str, opacity: f32) -> Svgr<'a> {
    let d = format!("M{} {} H{} A{r} {r} 0 0 1 {} {} V{} H{} V{} A{r} {r} 0 0 1 {} {} Z", x + r, y, x + w - r, x + w, y + r, y + h, x, y + r, x + r, y);
    fframes::svgr!(<path d={d} fill={fill.to_owned()} fill-opacity={opacity} />)
}

/// Lucide arrow-right, `size` px at (x, y), muted.
fn arrow_right<'a>(x: f32, y: f32, size: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale({s})")} fill="none" stroke={shell::MUTED_FG} stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12h14" />
        <path d="m12 5 7 7-7 7" />
    </g>)
}

fn is_record_label(label: &str) -> bool {
    matches!(label, "Task" | "Contact" | "Project" | "Record")
}

/// A field value; "a → b" draws an arrow icon between the parts.
fn field_value<'a>(ctx: &FFramesContext<'a, '_>, label: &str, value: &str, x: f32, b: f32, max_w: f32) -> Svgr<'a> {
    let (fill, weight) = if is_record_label(label) { (shell::PRIMARY, MEDIUM) } else { (shell::FOREGROUND, REGULAR) };
    let parts: Vec<&str> = value.split('→').map(str::trim).collect();
    if parts.len() < 2 {
        let v = shell::ellipsize(ctx, value, 14.0, weight, max_w);
        return fframes::svgr!(<text x={x} y={b} font-size="14" font-weight={weight} fill={fill}>{v}</text>);
    }
    let mut px = x;
    let mut out = Vec::new();
    for (i, part) in parts.iter().enumerate() {
        if i > 0 {
            out.push(arrow_right(px + 6.0, b - 11.0, 14.0));
            px += 26.0;
        }
        // The old value is muted, the new one foreground.
        let f = if i + 1 < parts.len() { shell::MUTED_FG } else { fill };
        out.push(fframes::svgr!(<text x={px} y={b} font-size="14" font-weight={weight} font-kerning="none" fill={f}>{(*part).to_owned()}</text>));
        px += kit::tw(ctx, part, 14.0, weight);
    }
    fframes::svgr!(<g>{out}</g>)
}

#[allow(clippy::too_many_arguments)]
fn draw_proposal<'a>(
    ctx: &FFramesContext<'a, '_>,
    g: &Geo,
    m: &Message,
    r: &RowGeo,
    title: &str,
    fields: &[(String, String)],
    state: ProposalState,
    hover: bool,
    press: f32,
    fold: f32,
) -> Svgr<'a> {
    let c = card_geo(ctx, g, r.top, fields.len());
    let f = smooth01(fold);
    let card_o = clamp01(1.0 - f * 1.6);
    let line_o = clamp01((f - 0.45) / 0.55);
    let visible_h = lerp(c.h, RESOLVED_H - 4.0, f).max(0.5);

    let card = (card_o > 0.001).then(|| {
        let head_b = shell::baseline(c.y + CARD_HEAD_H / 2.0, 14.0);
        let title = shell::ellipsize(ctx, title, 14.0, MEDIUM, c.w - 52.0);
        let fy0 = c.y + CARD_HEAD_H + CARD_PAD;
        let field_svgs: Vec<Svgr> = fields
            .iter()
            .enumerate()
            .map(|(i, (label, value))| {
                let fy = fy0 + i as f32 * (FIELD_H + FIELD_GAP);
                let b = fy + 15.0;
                let label_s = shell::ellipsize(ctx, label, 14.0, REGULAR, shell::PROP_LABEL_W - 8.0);
                let vx = c.x + CARD_PAD + shell::PROP_LABEL_W + 12.0;
                fframes::svgr!(<g>
                    <text x={c.x + CARD_PAD} y={b} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>{label_s}</text>
                    {field_value(ctx, label, value, vx, b, c.x + c.w - CARD_PAD - vx)}
                </g>)
            })
            .collect();
        let (approve, aw) = shell::button(ctx, "Approve", c.approve_x, c.buttons_y, ButtonKind::Primary, None);
        let (decline, _) = shell::button(ctx, "Decline", c.approve_x + aw + 8.0, c.buttons_y, ButtonKind::Outline, None);
        let p = clamp01(press);
        let dip = (1.0 - (p * 2.0 - 0.5).abs() * 2.0).clamp(0.0, 1.0);
        let s = 1.0 - 0.05 * dip;
        let (acx, acy) = (c.approve_x + aw / 2.0, c.buttons_y + shell::BUTTON_H / 2.0);
        let hover_o = if hover { 0.14 } else { 0.0 } + 0.1 * dip;
        let hover_svg = (hover_o > 0.001).then(|| {
            fframes::svgr!(<rect x={c.approve_x} y={c.buttons_y} width={aw} height={shell::BUTTON_H} rx={shell::R_ROW} fill="#ffffff" fill-opacity={hover_o} />)
        });
        let buttons_o = if state == ProposalState::Approved { 0.5 } else { 1.0 };
        let id = format!("substrate-messages-card-{}", r.index);
        let url = format!("url(#{id})");
        let clip_h = visible_h;
        fframes::svgr!(<g opacity={card_o}>
            <defs><clipPath id={id}><rect x={c.x - 1.0} y={c.y - 1.0} width={c.w + 2.0} height={clip_h + 2.0} rx={shell::R_BLOCK} /></clipPath></defs>
            <g clip-path={url}>
                <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={shell::R_BLOCK} fill={shell::CARD} />
                {round_top(c.x, c.y, c.w, CARD_HEAD_H, shell::R_BLOCK, shell::WARNING, 0.1)}
                <line x1={c.x} y1={c.y + CARD_HEAD_H - 0.5} x2={c.x + c.w} y2={c.y + CARD_HEAD_H - 0.5} stroke={shell::WARNING} stroke-opacity="0.5" stroke-width="1" />
                {shell::icon(Icon::Lightbulb, c.x + 12.0, c.y + 12.0, 16.0, shell::WARNING, 1.0)}
                <text x={c.x + 38.0} y={head_b} font-size="14" font-weight={MEDIUM} fill={shell::FOREGROUND}>{title}</text>
                {field_svgs}
                <g opacity={buttons_o}>
                    <g transform={format!("translate({acx} {acy}) scale({s}) translate({} {})", -acx, -acy)}>{approve}{hover_svg}</g>
                    {decline}
                </g>
                <rect x={c.x + 0.5} y={c.y + 0.5} width={c.w - 1.0} height={c.h - 1.0} rx={shell::R_BLOCK} fill="none" stroke={shell::WARNING} stroke-opacity="0.5" stroke-width="1" />
            </g>
        </g>)
    });

    let resolved = (line_o > 0.001).then(|| {
        let action = fields.iter().find(|(l, _)| l == "Action").map(|(_, v)| v.clone()).unwrap_or_else(|| title.to_owned());
        let verdict = match state {
            ProposalState::Approved => "Approved",
            ProposalState::Pending => "Waiting",
        };
        let y = r.top + PAD_T + BYLINE_H + 4.0;
        let label = format!("{action} · {verdict}");
        fframes::svgr!(<g opacity={line_o}>
            {shell::icon(Icon::Check, g.cx, y + 2.0, 14.0, shell::SUCCESS, 1.0)}
            <text x={g.cx + 20.0} y={y + 13.0} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{label}</text>
        </g>)
    });
    let _ = m;
    fframes::svgr!(<g>{card}{resolved}</g>)
}

// ---------------------------------------------------------------------------------------
// Sidebar, header, composer
// ---------------------------------------------------------------------------------------

fn unread_of(view: &View, label: &str) -> u32 {
    view.unread.iter().find(|(l, _)| l == label).map(|(_, n)| *n).unwrap_or(0)
}

fn sidebar_rows<'s>(view: &View, labels: &[(RowIcon, &'s str, bool)]) -> Vec<shell::SidebarRow<'s>> {
    labels
        .iter()
        .map(|(icon, label, selected)| {
            let mut r = shell::row(*icon, label);
            let n = unread_of(view, label);
            if *selected {
                r = r.selected();
            } else if n > 0 {
                r = r.bold().unread(n);
            }
            r
        })
        .collect()
}

fn draw_sidebar<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let hash = RowIcon::Icon(Icon::Hash);
    let channels = [(hash, "general", false), (hash, CHANNEL, true), (hash, "engineering", false), (hash, "sales", false)];
    let people = [cast::ENGINEER, cast::SALES, cast::SUCCESS, cast::DESIGNER];
    let mut dms: Vec<(RowIcon, &str, bool)> = cast::AGENTS.iter().map(|agent| (RowIcon::Agent(None), agent.name, false)).collect();
    dms.extend(people.iter().map(|p| (RowIcon::Person(*p), p.name, false)));
    let groups = vec![
        SidebarGroup { title: Some("Channels"), rows: sidebar_rows(view, &channels) },
        SidebarGroup { title: Some("Direct messages"), rows: sidebar_rows(view, &dms) },
    ];
    shell::sidebar(ctx, "Messages", &groups)
}

fn draw_header<'a>(ctx: &FFramesContext<'a, '_>, g: &Geo) -> Svgr<'a> {
    let (_, my, _, _) = shell::main_rect(true, 0.0);
    let tools = [Icon::Search, Icon::MoreHorizontal];
    let header = shell::pane_header(ctx, g.mx, my, g.mw, Some(Icon::Hash), CHANNEL, &tools);
    // Members button left of the tools: Users icon and the member count.
    let tools_x = g.mx + g.mw - 12.0 - tools.len() as f32 * (shell::BUTTON_H + 4.0) + 4.0;
    let count = cast::EVERYONE.len().to_string();
    let cw = kit::tw(ctx, &count, 12.0, MEDIUM);
    let bw = 6.0 + 16.0 + 5.0 + cw + 8.0;
    let bx = tools_x - 4.0 - bw;
    let by = my + 10.0;
    fframes::svgr!(<g>
        {header}
        {shell::icon(Icon::Users, bx + 6.0, by + 6.0, 16.0, shell::MUTED_FG, 1.0)}
        <text x={bx + 27.0} y={shell::baseline(by + 14.0, 12.0)} font-size="12" font-weight={MEDIUM} fill={shell::MUTED_FG}>{count}</text>
    </g>)
}

fn draw_composer<'a>(ctx: &FFramesContext<'a, '_>, view: &View, g: &Geo) -> Svgr<'a> {
    let (x, y, w, h) = (g.comp_x, g.comp_y, g.comp_w, COMPOSER_H);
    let (tx, tb) = draft_origin(view);
    let empty = view.draft.iter().all(|s| matches!(s, Span::Text(t) if t.is_empty()));
    let inl = layout_inline(ctx, &view.draft, w - 24.0);
    let text_svg: Vec<Svgr> = if empty {
        vec![fframes::svgr!(<text x={tx} y={tb} font-size="14" font-weight={REGULAR} fill={shell::MUTED_FG}>{format!("Message #{CHANNEL}")}</text>)]
    } else {
        let n = inl.toks.len() as f32;
        draw_inline(ctx, &inl, tx, tb - LINE_BASE, shell::FOREGROUND, n)
    };
    let caret = view.caret.then(|| {
        let end = inl.toks.last().map(|t| {
            let gap = if t.chip.is_some() { 4.0 } else { 1.0 };
            t.x + t.w + gap
        });
        let cx = tx + if empty { 0.0 } else { end.unwrap_or(0.0) };
        fframes::svgr!(<rect x={cx} y={tb - 14.5} width="1.5" height="19" rx="0.75" fill={shell::FOREGROUND} />)
    });
    let focus = view.caret.then(|| {
        fframes::svgr!(<rect x={x - 1.5} y={y - 1.5} width={w + 3.0} height={h + 3.0} rx={shell::R_BLOCK + 1.5} fill="none" stroke={shell::PRIMARY} stroke-opacity="0.22" stroke-width="3" />)
    });
    let border = if view.caret { shell::PRIMARY } else { shell::CONTROL_BORDER };
    let border_o = if view.caret { 0.75 } else { 1.0 };
    let by = y + h - 6.0 - shell::BUTTON_H;
    let tools: Vec<Svgr> = [Icon::Bold, Icon::Italic, Icon::Code, Icon::Smile, Icon::Paperclip, Icon::Mic]
        .iter()
        .enumerate()
        .map(|(i, ic)| shell::button(ctx, "", x + 6.0 + i as f32 * (shell::BUTTON_H + 2.0), by, ButtonKind::Ghost, Some(*ic)).0)
        .collect();
    let (sx, sy, _) = send_rect(ctx, view);
    let (send, _) = shell::button(ctx, "Send", sx, sy, ButtonKind::Primary, Some(Icon::Send));
    let send_o = if empty { 0.5 } else { 1.0 };
    fframes::svgr!(<g>
        {focus}
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={shell::R_BLOCK} fill={shell::CARD} stroke={border} stroke-opacity={border_o} stroke-width="1" />
        {text_svg}
        {caret}
        {tools}
        <g opacity={send_o}>{send}</g>
    </g>)
}

fn draw_picker<'a>(view: &View) -> Svgr<'a> {
    let p = clamp01(view.mention_picker);
    if p <= 0.001 {
        return Svgr::empty();
    }
    let e = out_cubic(p);
    let (x, y, w, h) = picker_rect(view);
    let dy = 6.0 * (1.0 - e);
    let s = 0.98 + 0.02 * e;
    let (ox, oy) = (x, y + h);
    let row_y = y + 4.0 + PICKER_HEAD_H;
    let cy = row_y + PICKER_ROW_H / 2.0;
    fframes::svgr!(<g opacity={e} transform={format!("translate({ox} {}) scale({s}) translate({} {})", oy + dy, -ox, -oy)}>
        <rect x={x - 2.0} y={y + 6.0} width={w + 4.0} height={h} rx="11" fill="#000000" fill-opacity="0.22" />
        <rect x={x - 6.0} y={y + 12.0} width={w + 12.0} height={h} rx="14" fill="#000000" fill-opacity="0.14" />
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={shell::R_BLOCK} fill={shell::POPOVER}
            stroke={shell::BORDER} stroke-opacity="0.12" stroke-width="1" />
        <text x={x + 12.0} y={shell::baseline(y + 4.0 + PICKER_HEAD_H / 2.0, 12.0)} font-size="12" font-weight={MEDIUM} fill={shell::MUTED_FG}>"Agents"</text>
        <rect x={x + 4.0} y={row_y} width={w - 8.0} height={PICKER_ROW_H} rx={shell::R_ROW} fill={shell::ACCENT} />
        {shell::agent_avatar_on(x + 12.0, cy - 10.0, 20.0, None, shell::ACCENT)}
        <text x={x + 40.0} y={shell::baseline(cy, 14.0)} font-size="14" font-weight={MEDIUM} fill={shell::ACCENT_FG}>{cast::AGENT_NAME}</text>
        <text x={x + w - 12.0} y={shell::baseline(cy, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>"Your agent"</text>
    </g>)
}

fn draw_typing<'a>(view: &View, g: &Geo) -> Svgr<'a> {
    let show = clamp01(view.typing_show);
    let Some(who) = view.typing else {
        return Svgr::empty();
    };
    if show <= 0.001 {
        return Svgr::empty();
    }
    let b = g.comp_y - 9.0;
    fframes::svgr!(<g opacity={out_cubic(show)}>
        <text x={g.mx + ROW_PAD_X} y={b} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>
            <tspan font-weight={MEDIUM} fill={shell::FOREGROUND}>{who.first()}</tspan>" is typing…"
        </text>
    </g>)
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

/// The Messages page (sidebar + main pane) in window coordinates, drawn over `shell::frame`.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let g = geo(view);
    let rs = rows(ctx, view, &g);
    let day = rs.first().filter(|row| row.top > g.list_top).map(|row| {
        let mid = g.mx + g.mw / 2.0;
        let y = row.top - 13.0;
        let gap = kit::tw(ctx, "Today", 12.0, MEDIUM) / 2.0 + 12.0;
        fframes::svgr!(<g>
            {shell::hairline(g.mx + ROW_PAD_X, y, mid - gap, y)}
            <text x={mid} y={y + 4.0} text-anchor="middle" font-size="12" font-weight={MEDIUM} fill={shell::MUTED_FG}>"Today"</text>
            {shell::hairline(mid + gap, y, g.mx + g.mw - ROW_PAD_X, y)}
        </g>)
    });
    let row_svgs: Vec<Svgr> = rs
        .iter()
        .filter(|r| r.top + r.h > g.list_top && r.top < g.list_bottom + 1.0)
        .filter_map(|r| view.messages.get(r.index).map(|m| draw_row(ctx, &g, m, r)))
        .collect();
    let clip_h = g.comp_y - 2.0 - g.list_top;
    fframes::svgr!(<g font-family={SANS}>
        <defs>
            <clipPath id="substrate-messages-list"><rect x={g.mx} y={g.list_top} width={g.mw} height={clip_h} /></clipPath>
            <linearGradient id="substrate-messages-fade" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color={shell::SURFACE} stop-opacity="1" />
                <stop offset="1" stop-color={shell::SURFACE} stop-opacity="0" />
            </linearGradient>
        </defs>
        {draw_sidebar(ctx, view)}
        <g clip-path="url(#substrate-messages-list)">{day}{row_svgs}</g>
        <rect x={g.mx} y={g.list_top} width={g.mw} height="16" fill="url(#substrate-messages-fade)" />
        {draw_header(ctx, &g)}
        {draw_typing(view, &g)}
        {draw_composer(ctx, view, &g)}
        {draw_picker(view)}
    </g>)
}
