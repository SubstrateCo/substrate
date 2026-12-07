//! Act 2: Substrate. The same questions arrive. The owner types only "@Substrate"; the
//! agent does the work in linked records and answers in the channel. Calm and steady.
use super::script::{self, Builder, Script};
use crate::apps::substrate::messages::{self, MessageKind, ProposalState, Span};
use crate::apps::substrate::shell::{self, App, Shell};
use crate::apps::substrate::{agents, crm, mail, tasks};
use crate::cast;
use crate::kit::{self, CursorKind};
use fframes::{AudioMap, Duration, FFramesContext, Frame, Overlap, Scene, Svgr};

/// The Substrate window fills the screen at this scale.
const S: f32 = 1.6;
/// Seconds this scene overlaps the end of act 1 (the old desktop collapsing).
const ENTER: f32 = 1.0;
/// The hand-over: the tools merge into the Substrate mark, the mark opens into the app.
const MARK_IN: f32 = 0.75;
const MARK_OPEN: f32 = 1.7;
const INTRO: f32 = 2.4;
/// The colors of the old tools, which merge into one.
const TOOL_COLORS: [&str; 7] = ["#e01e5a", "#5e6ad2", "#00a1e0", "#ea4335", "#fbbc04", "#4285f4", "#d97757"];

fn at(p: (f32, f32)) -> (f32, f32) {
    (p.0 * S, p.1 * S)
}

// Fixed points of the Messages page (window coordinates, from the wireframe).
const DRAFT: (f32, f32) = (330.0, 598.0);
const APPROVE: (f32, f32) = (383.0, 523.0);
const REST: (f32, f32) = (640.0, 250.0);

const MESSAGES: usize = 18;

/// The conversation in Substrate, in order. The owner points the team at the agent once;
/// after that people ask the agent themselves.
pub fn story() -> Vec<messages::Message> {
    use cast::*;
    use messages::{Message, agent_mention, chip, text};
    use shell::{ChipKind, TaskStatus};
    let task = "Checkout retries fail after webhook timeout";
    vec![
        // 0
        Message::person(YOU, "9:16 AM", vec![text("need something? just ask "), agent_mention()]),
        // 1
        Message::person(ENGINEER, "9:17 AM", vec![agent_mention(), text(" what's the status of the checkout retry bug?")]),
        // 2
        Message::agent(
            "9:17 AM",
            vec![text("Fixed and in review. I found the cause, opened the fix and moved "), chip(ChipKind::Task(TaskStatus::InReview), task), text(" to In review.")],
        ),
        // 3
        Message::person(SALES, "9:18 AM", vec![agent_mention(), text(&format!(" update the {CLIENT_DEAL} deal, they signed for 40 seats"))]),
        // 4
        Message::proposal(
            &format!("{AGENT_NAME} proposes"),
            &[("Action", "Move deal"), ("Deal", CLIENT_DEAL), ("Stage", "Negotiation \u{2192} Won"), ("Amount", "$36,000 \u{2192} $48,000")],
        ),
        // 5
        Message::agent("9:18 AM", vec![text("Done. "), chip(ChipKind::Deal, CLIENT_DEAL), text(" is Won at $48,000.")]),
        // 6
        Message::person(SUCCESS, "9:19 AM", vec![agent_mention(), text(&format!(" when did we last talk to {CLIENT_TALK}?"))]),
        // 7
        Message::agent(
            "9:19 AM",
            vec![text("Oct 14. "), chip(ChipKind::Contact, messages::CONTACT_NAME), text(" asked for SSO pricing for 120 seats: "), chip(ChipKind::Email, "Re: SSO pricing")],
        ),
        // 8
        Message::person(ACCOUNTANT, "9:20 AM", vec![text("how much is all this costing us?")]),
        // 9
        Message::person(YOU, "9:20 AM", vec![text("Nothing. It's all local subscriptions.")]),
        // 10: which subscriptions. The agent runs in the harness each owner already uses
        // (packages/contracts/src/harness-runtime/kinds.ts: claude, codex, opencode).
        Message::person(ENGINEER, "9:20 AM", vec![agent_mention(), text(" which ones? I'm on Codex")]),
        // 11
        Message::agent("9:20 AM", vec![text("Whichever you already have. I run on Claude Code, Codex or OpenCode.")]),
        // 12
        Message::person(DESIGNER, "9:21 AM", vec![agent_mention(), text(" where's the onboarding mockup file?")]),
        // 13
        Message::agent("9:21 AM", vec![text("Here: "), chip(ChipKind::File, "Onboarding mockups v3")]),
        // 12
        Message::person(FOUNDER, "9:21 AM", vec![agent_mention(), text(" move Thursday's design review to 3?")]),
        // 13
        Message::agent("9:21 AM", vec![text("Moved. "), chip(ChipKind::Event, "Design review"), text(" is now Thursday at 3:00 PM.")]),
        // 14
        Message::person(ENGINEER, "9:22 AM", vec![agent_mention(), text(" is the export bug assigned to anyone?")]),
        // 15
        Message::agent(
            "9:22 AM",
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

/// The settled conversation at the end, for the outro.
pub fn final_view() -> messages::View {
    let mut list = story();
    for message in &mut list {
        if let MessageKind::Proposal { state, fold, .. } = &mut message.kind {
            *state = ProposalState::Approved;
            *fold = 1.0;
        }
    }
    messages::View { messages: list, unread: Vec::new(), ..messages::View::default() }
}

/// What the owner types to point the team at the agent, before the mention.
const HINT: &str = "need something? just ask ";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SheetKind {
    Work,
    Task,
    Deal,
    Email,
}

#[derive(Debug, Clone, Copy)]
struct SheetSpan {
    kind: SheetKind,
    start: f32,
    end: f32,
}

#[derive(Debug)]
pub struct Act2 {
    script: Script,
    /// When each story message appears.
    arrivals: [f32; MESSAGES],
    /// When the agent's private "Working" row appears before a reply (or never).
    pending: [f32; MESSAGES],
    /// The owner's hint: (typing starts, mention picked, sent).
    hint: (f32, f32, f32),
    /// (typing starts, sent) of the hand-typed cost answer.
    joke: (f32, f32),
    sheets: Vec<SheetSpan>,
    /// (time, app) each time the agent touches an app.
    touches: Vec<(f32, App)>,
}

fn write_script() -> Act2 {
    let mut b = Builder::new(at((760.0, 420.0)), (960.0, 540.0, 1.0));
    let mut arrivals = [f32::INFINITY; MESSAGES];
    let mut pending = [f32::INFINITY; MESSAGES];
    let mut sheets = Vec::new();
    let mut touches = Vec::new();
    // The hand-over from act 1 is silent.
    b.wait(INTRO + 0.3);

    // ---- The owner points everyone at the agent, once.
    b.look(at((520.0, 560.0)), 1.25, 0.7);
    b.click_at(at(DRAFT), CursorKind::Text);
    b.pause(0.2);
    let hint_start = b.t;
    b.type_text("hint", HINT, 15.0);
    b.type_text("hint", "@Sub", 9.0);
    b.pause(0.35);
    b.enter();
    let picked = b.t;
    b.pause(0.35);
    b.enter();
    let hint = (hint_start, picked, b.t);
    arrivals[0] = b.t;
    b.look((960.0, 540.0), 1.0, 0.8);
    b.move_to(at(REST), CursorKind::Arrow);
    b.wait(0.5);

    // ---- The checkout bug again. This time the asker asks the agent.
    arrivals[1] = b.t;
    let asked = b.t;
    pending[2] = asked + 0.4;
    sheets.push(SheetSpan { kind: SheetKind::Work, start: asked + 0.6, end: asked + 2.7 });
    sheets.push(SheetSpan { kind: SheetKind::Task, start: asked + 2.7, end: asked + 5.2 });
    touches.push((asked + 0.6, App::Agents));
    touches.push((asked + 2.7, App::Tasks));
    arrivals[2] = asked + 4.0;
    b.t = asked + 5.5;

    // ---- The deal. The agent proposes; the owner approves with one click.
    arrivals[3] = b.t;
    let asked = b.t;
    pending[4] = asked + 0.4;
    arrivals[4] = asked + 1.2;
    b.t = asked + 1.5;
    b.move_to(at(APPROVE), CursorKind::Hand);
    b.cue("approve_hover");
    b.pause(0.25);
    b.click();
    b.cue("approve");
    let click = b.t;
    b.move_to(at(REST), CursorKind::Arrow);
    sheets.push(SheetSpan { kind: SheetKind::Deal, start: click + 0.4, end: click + 3.4 });
    touches.push((click + 0.4, App::Crm));
    pending[5] = click + 0.6;
    arrivals[5] = click + 2.3;
    b.t = click + 3.7;

    // ---- The client. Found in mail.
    arrivals[6] = b.t;
    let asked = b.t;
    pending[7] = asked + 0.4;
    sheets.push(SheetSpan { kind: SheetKind::Email, start: asked + 0.5, end: asked + 3.5 });
    touches.push((asked + 0.5, App::Mail));
    arrivals[7] = asked + 2.4;
    b.t = asked + 3.8;

    // ---- The accountant. The one thing the owner types.
    arrivals[8] = b.t;
    b.wait(1.0);
    b.look(at((560.0, 540.0)), 1.22, 0.6);
    b.click_at(at(DRAFT), CursorKind::Text);
    b.pause(0.2);
    let joke_start = b.t;
    b.type_text("joke", "Nothing. It's all local subscriptions.", 15.0);
    b.pause(0.4);
    b.enter();
    let joke = (joke_start, b.t);
    arrivals[9] = b.t;
    b.look((960.0, 540.0), 1.0, 0.8);
    b.move_to(at(REST), CursorKind::Arrow);
    b.wait(0.8);

    // ---- Which subscriptions? Any of the common harnesses.
    arrivals[10] = b.t;
    arrivals[11] = b.t + 0.6;
    b.wait(2.4);

    // ---- The same pile-up. Nobody has to move.
    for (question, answer, app, gap) in [(12, 13, App::Files, 0.95), (14, 15, App::Calendar, 0.85), (16, 17, App::Tasks, 0.8)] {
        arrivals[question] = b.t;
        arrivals[answer] = b.t + 0.5;
        touches.push((b.t + 0.3, app));
        b.wait(gap);
    }
    b.wait(1.5);

    Act2 { script: b.finish(), arrivals, pending, hint, joke, sheets, touches }
}

impl Default for Act2 {
    fn default() -> Self {
        write_script()
    }
}

/// 0 → 1 quickly at `start`, then back to 0 over `decay` seconds.
fn flash(t: f32, start: f32, decay: f32) -> f32 {
    if t < start {
        return 0.0;
    }
    kit::span(t, start, start + 0.12) * (1.0 - kit::smooth(t, start + 0.25, start + 0.25 + decay))
}

impl Act2 {
    pub fn seconds(&self) -> f32 {
        self.script.end
    }

    pub fn script(&self) -> &Script {
        &self.script
    }

    /// The sheet shown at `t` and how far it is slid in.
    fn sheet(&self, t: f32) -> Option<(SheetSpan, f32)> {
        let span = self.sheets.iter().filter(|span| t >= span.start && t < span.end + 0.4).next_back()?;
        // Two sheets back to back (work -> task) stay in place; only the content changes.
        let follows = self.sheets.iter().any(|other| (other.end - span.start).abs() < 0.01);
        let followed = self.sheets.iter().any(|other| (other.start - span.end).abs() < 0.01);
        let slide_in = if follows { 1.0 } else { kit::ease_out(t, span.start, span.start + 0.5) };
        let slide_out = if followed { 0.0 } else { kit::smooth(t, span.end, span.end + 0.4) };
        if followed && t >= span.end {
            return None;
        }
        Some((*span, slide_in * (1.0 - slide_out)))
    }

    fn messages_view(&self, t: f32, sheet_w: f32) -> messages::View {
        let s = &self.script;
        let mut list = Vec::new();
        for (index, mut message) in story().into_iter().enumerate() {
            let (arrive, pending) = (self.arrivals[index], self.pending[index]);
            if t >= arrive {
                let had_pending = pending.is_finite();
                // A reply that replaces the "Working" row is already in place: it only streams.
                message.enter = if had_pending { 1.0 } else { kit::span(t, arrive, arrive + 0.45) };
                match &mut message.kind {
                    MessageKind::Agent { reveal, .. } => *reveal = kit::span(t, arrive, arrive + 0.9),
                    MessageKind::Person { who, .. } if who.name != cast::YOU.name => {
                        message.highlight = 1.0 - kit::smooth(t, arrive + 0.8, arrive + 2.0);
                    }
                    MessageKind::Proposal { state, approve_hover, approve_press, fold, .. } => {
                        *approve_hover = s.after("approve_hover", t);
                        *approve_press = s.ramp("approve", t, 0.0, 0.3);
                        if s.after("approve", t) {
                            *state = ProposalState::Approved;
                        }
                        *fold = kit::smooth(t, s.at("approve") + 0.3, s.at("approve") + 0.75);
                    }
                    _ => {}
                }
                list.push(message);
            } else if t >= pending {
                let working = t - pending;
                let detail = match index {
                    2 => match working {
                        w if w < 0.8 => "Reading task: Checkout retries fail after webhook timeout",
                        w if w < 1.5 => "Searching code for the retry handler",
                        w if w < 2.3 => "Running tests: 42 pass",
                        w if w < 3.0 => "Opening pull request #1287",
                        _ => "Moving the task to In review",
                    },
                    4 => "Reading deal: Halcyon Labs",
                    5 => "Moving the deal to Won",
                    _ => match working {
                        w if w < 1.1 => "Searching mail and interactions",
                        _ => "Reading: Re: SSO pricing",
                    },
                };
                // The clock runs fast: the label counts real work time.
                let seconds = 1 + (working * if index == 2 { 12.0 } else { 3.0 }) as u32;
                let mut row = messages::Message::pending(&format!("Working · {seconds}s"), detail);
                if let MessageKind::AgentPending { pulse, .. } = &mut row.kind {
                    *pulse = (t * 1.1).fract();
                }
                row.enter = kit::span(t, pending, pending + 0.4);
                list.push(row);
            }
        }

        // The composer.
        let mut draft: Vec<Span> = Vec::new();
        let mut picker = 0.0;
        let mut caret = false;
        let (start, picked, sent) = self.hint;
        if t >= start - 0.3 && t < sent {
            caret = true;
        }
        if t >= start && t < picked {
            let typed = s.typed("hint", t);
            if !typed.is_empty() {
                draft.push(Span::Text(typed.to_owned()));
                // The picker opens when the "@" is typed.
                if typed.len() > HINT.len() {
                    picker = 1.0;
                }
            }
        } else if t >= picked && t < sent {
            draft.push(Span::Text(HINT.to_owned()));
            draft.push(messages::agent_mention());
        }
        if t >= self.joke.0 - 0.3 && t < self.joke.1 {
            caret = true;
            let typed = s.typed("joke", t);
            if !typed.is_empty() {
                draft.push(Span::Text(typed.to_owned()));
            }
        }

        // Someone is typing shortly before each question.
        let typing = story().into_iter().zip(self.arrivals).find_map(|(message, arrive)| match message.kind {
            MessageKind::Person { who, .. } if who.name != cast::YOU.name && t >= arrive - 1.1 && t < arrive => {
                Some((who, kit::span(t, arrive - 1.1, arrive - 0.9)))
            }
            _ => None,
        });

        messages::View {
            messages: list,
            draft,
            caret: caret && (s.typing_now(t) || (t * 1.8).fract() < 0.6),
            mention_picker: picker,
            typing: typing.map(|(who, _)| who),
            typing_show: typing.map_or(0.0, |(_, show)| show),
            unread: Vec::new(),
            sheet_w,
        }
    }

    fn sheet_layer<'a>(&self, ctx: &FFramesContext<'a, '_>, t: f32) -> (Svgr<'a>, f32) {
        let Some((span, slide)) = self.sheet(t) else {
            return (Svgr::empty(), 0.0);
        };
        let local = t - span.start;
        let (title, body) = match span.kind {
            SheetKind::Work => {
                let run = kit::span(local, 0.2, 1.9);
                let view = agents::View {
                    selected: agents::ROW_FIX,
                    fix_state: agents::WorkState::Working,
                    deal_state: agents::WorkState::Hidden,
                    find_state: agents::WorkState::Hidden,
                    progress: run * (agents::ENTRIES as f32 - 1.0),
                    elapsed_s: 1 + (local * 20.0) as u32,
                    pulse: (t * 1.1).fract(),
                    ..agents::View::story()
                };
                ("Work details", agents::sheet_body(ctx, &view))
            }
            SheetKind::Task => {
                let changed = local >= 0.9;
                let view = tasks::View {
                    status: if changed { shell::TaskStatus::InReview } else { shell::TaskStatus::InProgress },
                    agent_working: kit::span(local, 0.1, 0.3) * (1.0 - kit::span(local, 1.1, 1.3)),
                    subtasks_done: 2.0 + kit::span(local, 0.3, 0.8),
                    status_flash: flash(local, 0.9, 0.9),
                    discussion: kit::span(local, 1.1, 1.5),
                    ..tasks::View::story()
                };
                ("Task", tasks::sheet_body(ctx, &view))
            }
            SheetKind::Deal => {
                let stage = kit::span(local, 0.9, 1.3);
                let view = crm::SheetView {
                    amount: if local >= 0.5 { crm::AMOUNT_AFTER.to_owned() } else { crm::AMOUNT_BEFORE.to_owned() },
                    amount_flash: flash(local, 0.5, 0.8),
                    stage: if stage >= 1.0 { crm::TO_STAGE } else { crm::FROM_STAGE },
                    stage_anim: if stage >= 1.0 { 0.0 } else { stage },
                    won: stage >= 1.0,
                    stage_flash: flash(local, 1.3, 0.8),
                    agent_working: kit::span(local, 0.1, 0.3) * (1.0 - kit::span(local, 1.5, 1.7)),
                    discussion: kit::span(local, 1.6, 2.0),
                    ..crm::SheetView::story()
                };
                ("Deal", crm::sheet_body(ctx, &view))
            }
            SheetKind::Email => {
                let view = mail::View {
                    agent_reading: kit::span(local, 0.2, 1.3),
                    date_flash: flash(local, 1.3, 1.2),
                    linked: kit::span(local, 1.4, 2.0),
                    ..mail::View::story()
                };
                ("Email", mail::sheet_body(ctx, &view))
            }
        };
        // Content of a sheet that replaces another one fades in.
        let fade = kit::span(local, 0.0, 0.3);
        let body = fframes::svgr!(<g opacity={fade}>{body}</g>);
        (shell::sheet(ctx, title, slide, body), slide)
    }
}

impl Act2 {
    /// The tools fly into one point, the Substrate mark lands there, then it opens.
    fn intro<'a>(&self, t: f32) -> Svgr<'a> {
        if t > INTRO + 0.3 {
            return Svgr::empty();
        }
        let dots: Vec<Svgr> = TOOL_COLORS
            .iter()
            .enumerate()
            .map(|(i, color)| {
                let start = 0.1 + i as f32 * 0.05;
                let p = kit::smooth(t, start, MARK_IN + 0.1);
                let angle = i as f32 / TOOL_COLORS.len() as f32 * std::f32::consts::TAU - 0.6 + p * 1.9;
                let radius = (1.0 - p) * (520.0 + i as f32 * 26.0);
                let show = kit::span(t, start, start + 0.2) * (1.0 - kit::span(t, MARK_IN, MARK_IN + 0.14));
                fframes::svgr!(<circle cx={960.0 + angle.cos() * radius} cy={540.0 + angle.sin() * radius} r={(26.0 - p * 12.0).max(0.5)} fill={*color} opacity={show} />)
            })
            .collect();
        // The mark lands with a small overshoot, breathes, then grows past the screen.
        let land = kit::ease_out(t, MARK_IN, MARK_IN + 0.35);
        let overshoot = (kit::span(t, MARK_IN, MARK_IN + 0.5) * std::f32::consts::PI).sin() * 0.12;
        let open = kit::span(t, MARK_OPEN, INTRO);
        let size = 190.0 * (0.4 + 0.6 * land + overshoot) * (1.0 + open * open * 22.0);
        let ring = kit::span(t, MARK_IN + 0.05, MARK_IN + 0.9);
        let mark_show = land * (1.0 - kit::span(t, MARK_OPEN + 0.25, MARK_OPEN + 0.6));
        fframes::svgr!(<g>
            <g>{dots}</g>
            <circle cx="960" cy="540" r={(110.0 + ring * 260.0).max(0.5)} fill="none" stroke={shell::PRIMARY} stroke-width="3" opacity={(1.0 - ring) * 0.6 * land} />
            <g opacity={mark_show}>{shell::logo_mark(960.0 - size / 2.0, 540.0 - size / 2.0, size)}</g>
        </g>)
    }
}

impl Scene for Act2 {
    fn duration(&self) -> Duration<'_> {
        // The overlap with act 1 is added on top of this.
        Duration::Seconds(self.script.end - ENTER)
    }

    fn overlap(&self) -> Overlap {
        Overlap::Previous(ENTER)
    }

    fn name(&self) -> &'static str {
        "Act2"
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::from(script::tracks(&self.script.sounds, true))
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        let s = &self.script;
        let (sheet, slide) = self.sheet_layer(ctx, t);
        let view = self.messages_view(t, shell::SHEET_W * slide);

        let mut shell_state = Shell::new(App::Messages);
        shell_state.highlight = self
            .touches
            .iter()
            .map(|(touched, app)| (*app, kit::span(t, *touched, *touched + 0.25) * (1.0 - kit::smooth(t, *touched + 1.0, *touched + 2.4))))
            .filter(|(_, glow)| *glow > 0.01)
            .collect();

        let (cx, cy, zoom) = s.camera(t);
        let (x, y, kind, press) = s.cursor(t);
        // The window opens out of the mark.
        let open = kit::ease_out(t, MARK_OPEN + 0.1, INTRO + 0.2);
        let arrive = 0.8 + 0.2 * open;
        let intro = self.intro(t);
        let half = (960.0 / zoom, 540.0 / zoom);
        let (cx, cy) = (cx.clamp(half.0, 1920.0 - half.0), cy.clamp(half.1, 1080.0 - half.1));

        fframes::svgr!(<g>
            <g opacity={kit::span(t, MARK_OPEN + 0.1, MARK_OPEN + 0.55)} transform={format!("translate(960 540) scale({arrive}) translate(-960 -540)")}>
                <g transform={format!("translate({} {}) scale({zoom})", 960.0 - cx * zoom, 540.0 - cy * zoom)}>
                    <g transform={format!("scale({S})")}>
                        {shell::frame(ctx, &shell_state)}
                        {messages::page(ctx, &view)}
                        {sheet}
                    </g>
                    {super::desktop::cursor(x, y, kind, press)}
                </g>
            </g>
            {intro}
        </g>)
    }
}
