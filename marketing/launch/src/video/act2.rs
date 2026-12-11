//! Act 2: the same day again, in Substrate. The same people ask the same things at the
//! same times. Each asks the agent. The agent does the work in linked records, stops for
//! approval on the one message that matters, and the owner leaves on time.
use super::desktop::{self, Mode, Toast, ToastKind};
use super::script::{self, Builder, Script, Sound};
use crate::apps::substrate::messages::{self, MessageKind, ProposalState, Span};
use crate::apps::substrate::shell::{self, App, Shell};
use crate::apps::substrate::{agents, mail, tasks};
use crate::cast;
use crate::kit::{self, CursorKind};
use fframes::{AudioMap, Duration, FFramesContext, Frame, Scene, Svgr};

/// The Substrate window fills the screen at this scale.
const S: f32 = 1.6;

fn at(p: (f32, f32)) -> (f32, f32) {
    (p.0 * S, p.1 * S)
}

// Fixed points of the Messages page (window coordinates, from the wireframe).
const DRAFT: (f32, f32) = (330.0, 598.0);
const APPROVE: (f32, f32) = (383.0, 527.0);
const REST: (f32, f32) = (640.0, 250.0);

const MESSAGES: usize = 17;
/// The cost answer, the one thing the owner types.
const JOKE: &str = "Nothing. It's all local subscriptions.";

/// The conversation in Substrate, in order. Message 5 is the approval; 16 is the agent's
/// note at the end of the day.
pub fn story() -> Vec<messages::Message> {
    use cast::*;
    use messages::{Message, chip, mention, text};
    use shell::{ChipKind, TaskStatus};
    let client = CLIENT_TALK.split(' ').next().unwrap_or(CLIENT_TALK);
    vec![
        // 0
        Message::person(ENGINEER, "9:02 AM", vec![mention(AGENT_ENG), text(" what's the status of the checkout retry bug?")]),
        // 1
        Message::agent(
            "9:06 AM",
            vec![
                text("Fixed and in review. I found the cause, opened the fix and moved "),
                chip(ChipKind::Task(TaskStatus::InReview), "Checkout retries fail after webhook timeout"),
                text(" to In review."),
            ],
        )
        .by(AGENT_ENG),
        // 2
        Message::person(SALES, "10:38 AM", vec![mention(AGENT_SALES), text(&format!(" update the {CLIENT_DEAL} deal, they signed for 40 seats"))]),
        // 3
        Message::agent("10:38 AM", vec![text("Done. "), chip(ChipKind::Deal, CLIENT_DEAL), text(" is Won at $48,000.")]).by(AGENT_SALES),
        // 4: the one that matters. This time it is caught.
        Message::person(SUCCESS, "11:55 AM", vec![mention(AGENT_SALES), text(&format!(" {client} needs the SSO pricing by 5 today or they walk"))]),
        // 5
        Message::proposal(
            &format!("{} proposes", AGENT_SALES.name),
            &[("Action", "Send email"), ("Contact", messages::CONTACT_NAME), ("Offer", "120 seats at $14 per seat"), ("Discount", "10% in year one")],
        )
        .by(AGENT_SALES),
        // 6
        Message::agent("11:57 AM", vec![text("Sent. "), chip(ChipKind::Email, "Re: SSO pricing"), text(" Pricing for 120 seats, with the year-one discount.")]).by(AGENT_SALES),
        // 7
        Message::person(ACCOUNTANT, "1:15 PM", vec![text("how much is all this costing us?")]),
        // 8
        Message::person(YOU, "1:15 PM", vec![text(JOKE)]),
        // 9
        Message::person(ENGINEER, "1:16 PM", vec![mention(AGENT_ENG), text(" which ones? I'm on Codex")]),
        // 10: the agent runs in the harness each owner already uses
        // (packages/contracts/src/harness-runtime/kinds.ts: claude, codex, opencode).
        Message::agent("1:16 PM", vec![text("Whichever you already have. We run on Claude Code, Codex or OpenCode.")]).by(AGENT_ENG),
        // 11
        Message::person(DESIGNER, "2:40 PM", vec![mention(AGENT_OPS), text(" where's the onboarding mockup file?")]),
        // 12
        Message::agent("2:40 PM", vec![text("Here: "), chip(ChipKind::File, "Onboarding mockups v3")]).by(AGENT_OPS),
        // 13
        Message::person(FOUNDER, "3:10 PM", vec![mention(AGENT_OPS), text(" move Thursday's design review to 3?")]),
        // 14
        Message::agent("3:10 PM", vec![text("Moved. "), chip(ChipKind::Event, "Design review"), text(" is now Thursday at 3:00 PM.")]).by(AGENT_OPS),
        // 15: the mirror of the 5:01 mail in the first telling.
        Message::agent("4:12 PM", vec![chip(ChipKind::Company, CLIENT_TALK), text(" signed for 120 seats. I moved "), chip(ChipKind::Deal, CLIENT_TALK), text(" to Won.")]).by(AGENT_SALES),
        // 16
        Message::agent("6:01 PM", vec![text("All six requests are done. "), text(client), text(" signed. Nothing left to review.")]).by(AGENT_OPS),
    ]
}

/// The settled conversation at the end of the day.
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SheetKind {
    Work,
    Task,
    Email,
}

#[derive(Debug, Clone, Copy)]
struct SheetSpan {
    kind: SheetKind,
    start: f32,
    end: f32,
}

#[derive(Debug, Clone)]
struct Notice {
    at: f32,
    kind: ToastKind,
    title: &'static str,
    text: &'static str,
}

#[derive(Debug)]
pub struct Act2 {
    script: Script,
    /// When each story message appears.
    arrivals: [f32; MESSAGES],
    /// When the agent's private "Working" row appears before a reply (or never).
    pending: [f32; MESSAGES],
    /// (typing starts, sent) of the hand-typed cost answer.
    joke: (f32, f32),
    sheets: Vec<SheetSpan>,
    /// (time, app) each time the agent touches an app.
    touches: Vec<(f32, App)>,
    /// (script time, minutes since midnight): the day's clock, linear between points.
    clock: Vec<(f32, f32)>,
    notices: Vec<Notice>,
}

fn write_script() -> Act2 {
    let mut b = Builder::new(at(REST), (960.0, 540.0, 1.0));
    let mut arrivals = [f32::INFINITY; MESSAGES];
    let mut pending = [f32::INFINITY; MESSAGES];
    let mut sheets = Vec::new();
    let mut touches = Vec::new();
    let mut clock: Vec<(f32, f32)> = Vec::new();
    let mut notices: Vec<Notice> = Vec::new();
    let time = |b: &Builder, clock: &mut Vec<(f32, f32)>, hour: u32, minute: u32| clock.push((b.t, (hour * 60 + minute) as f32));

    // ---- 9:02. The checkout bug is already asked: the rewind lands on it.
    time(&b, &mut clock, 9, 2);
    arrivals[0] = -1.0;
    b.wait(0.9);
    let asked = b.t;
    pending[1] = asked;
    sheets.push(SheetSpan { kind: SheetKind::Work, start: asked + 0.3, end: asked + 2.4 });
    sheets.push(SheetSpan { kind: SheetKind::Task, start: asked + 2.4, end: asked + 4.9 });
    touches.push((asked + 0.3, App::Agents));
    touches.push((asked + 2.4, App::Tasks));
    arrivals[1] = asked + 3.7;
    b.t = asked + 5.2;
    time(&b, &mut clock, 9, 6);

    // ---- 10:38. The deal.
    b.wait(0.25);
    time(&b, &mut clock, 10, 38);
    arrivals[2] = b.t;
    pending[3] = b.t + 0.4;
    arrivals[3] = b.t + 1.5;
    touches.push((b.t + 0.6, App::Crm));
    b.wait(2.7);
    time(&b, &mut clock, 10, 39);

    // ---- 11:55. The customer. The agent drafts the reply and stops.
    b.wait(0.25);
    time(&b, &mut clock, 11, 55);
    arrivals[4] = b.t;
    let asked = b.t;
    pending[5] = asked + 0.4;
    touches.push((asked + 0.5, App::Mail));
    arrivals[5] = asked + 2.0;
    b.t = asked + 2.0;
    b.cue("proposal");
    // Nothing moves. The decision is the owner's.
    b.wait(1.5);
    b.hurry = 0.5;
    b.move_to(at(APPROVE), CursorKind::Hand);
    b.cue("approve_hover");
    b.wait(0.7);
    b.click();
    b.cue("approve");
    b.hurry = 1.0;
    let click = b.t;
    sheets.push(SheetSpan { kind: SheetKind::Email, start: asked + 0.5, end: click + 2.4 });
    pending[6] = click + 0.5;
    arrivals[6] = click + 1.4;
    b.move_to(at(REST), CursorKind::Arrow);
    b.t = click + 2.8;
    time(&b, &mut clock, 11, 58);

    // ---- 1:15. The accountant. The one thing the owner types.
    b.wait(0.25);
    time(&b, &mut clock, 13, 15);
    arrivals[7] = b.t;
    b.wait(0.9);
    b.click_at(at(DRAFT), CursorKind::Text);
    b.pause(0.2);
    let joke_start = b.t;
    b.type_text("joke", JOKE, 15.0);
    b.pause(0.4);
    b.enter();
    let joke = (joke_start, b.t);
    arrivals[8] = b.t;
    b.move_to(at(REST), CursorKind::Arrow);
    arrivals[9] = b.t + 0.5;
    arrivals[10] = b.t + 1.1;
    b.wait(2.8);
    time(&b, &mut clock, 13, 17);

    // ---- The afternoon. Nobody has to move.
    for (hour, minute, question, answer, app, gap) in [(14, 40, 11, 12, App::Files, 1.3), (15, 10, 13, 14, App::Calendar, 1.3)] {
        b.wait(0.2);
        time(&b, &mut clock, hour, minute);
        arrivals[question] = b.t;
        arrivals[answer] = b.t + 0.5;
        touches.push((b.t + 0.3, app));
        b.wait(gap);
        // The clock stands nearly still until the next jump.
        time(&b, &mut clock, hour, minute + 1);
    }

    // ---- 4:12. The customer answers. In the first telling this was the bad news.
    b.wait(0.2);
    time(&b, &mut clock, 16, 12);
    notices.push(Notice { at: b.t, kind: ToastKind::MailGood, title: "Dale Whitfield", text: "Signed. Send over the contract." });
    b.sound(Sound::Chime);
    touches.push((b.t, App::Mail));
    touches.push((b.t + 0.7, App::Crm));
    arrivals[15] = b.t + 0.8;
    b.cue("signed");
    b.wait(2.5);
    time(&b, &mut clock, 16, 14);

    // ---- End of day. The agent summarizes the work.
    b.wait(0.25);
    time(&b, &mut clock, 18, 0);
    b.wait(1.0);
    b.move_to((2010.0, 150.0), CursorKind::Arrow);
    time(&b, &mut clock, 18, 1);
    arrivals[16] = b.t + 0.4;
    b.sound_at(arrivals[16], Sound::Bell);
    b.wait(2.9);

    // A new message from a teammate has its own sound here: one soft tone.
    for (index, message) in story().iter().enumerate() {
        let from_teammate = matches!(&message.kind, MessageKind::Person { who, .. } if who.name != cast::YOU.name);
        if from_teammate && arrivals[index] > 0.0 && arrivals[index].is_finite() {
            b.sound_at(arrivals[index], Sound::Chime);
        }
    }
    Act2 { script: b.finish(), arrivals, pending, joke, sheets, touches, clock, notices }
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

    /// Minutes since midnight at scene time `t`.
    pub fn minutes(&self, t: f32) -> f32 {
        let mut prev = self.clock.first().copied().unwrap_or((0.0, 9.0 * 60.0));
        for point in &self.clock {
            if t < point.0 {
                return prev.1 + (point.1 - prev.1) * kit::span(t, prev.0, point.0);
            }
            prev = *point;
        }
        prev.1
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
                    MessageKind::Agent { reveal, .. } => {
                        *reveal = kit::span(t, arrive, arrive + 0.9);
                        message.highlight = kit::smooth(t, arrive, arrive + 0.45) * (1.0 - kit::smooth(t, arrive + 1.2, arrive + 2.6));
                    }
                    MessageKind::Person { who, .. } if who.name != cast::YOU.name => {
                        message.highlight = 1.0 - kit::smooth(t, arrive + 0.8, arrive + 2.0);
                    }
                    MessageKind::Proposal { state, approve_hover, approve_press, fold, .. } => {
                        message.enter = kit::span(t, arrive, arrive + 0.65);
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
                    1 => match working {
                        w if w < 0.8 => "Reading task: Checkout retries fail after webhook timeout",
                        w if w < 1.5 => "Searching code for the retry handler",
                        w if w < 2.3 => "Running tests: 42 pass",
                        w if w < 3.0 => "Opening pull request #1287",
                        _ => "Moving the task to In review",
                    },
                    3 => "Moving the deal to Won",
                    5 => match working {
                        w if w < 0.8 => "Reading: Re: SSO pricing",
                        _ => "Drafting the reply with pricing",
                    },
                    _ => "Sending the email",
                };
                // The clock runs fast: the label counts real work time.
                let seconds = 1 + (working * if index == 1 { 12.0 } else { 3.0 }) as u32;
                let mut row = messages::Message::pending(&format!("Working · {seconds}s"), detail);
                if let MessageKind::AgentPending { pulse, .. } = &mut row.kind {
                    *pulse = (t * 1.1).fract();
                }
                row.agent = message.agent;
                row.enter = kit::span(t, pending, pending + 0.4);
                list.push(row);
            }
        }

        // The composer.
        let mut draft: Vec<Span> = Vec::new();
        let mut caret = false;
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
            mention_picker: 0.0,
            typing: typing.map(|(who, _)| who),
            typing_show: typing.map_or(0.0, |(_, show)| show),
            unread: Vec::new(),
            sheet_w,
            beside_sheet: 7,
        }
    }

    fn sheet_layer<'a>(&self, ctx: &FFramesContext<'a, '_>, t: f32) -> (Svgr<'a>, f32) {
        let Some((span, slide)) = self.sheet(t) else {
            return (Svgr::empty(), 0.0);
        };
        let local = t - span.start;
        // Each sheet shows the agent that is doing that work.
        let _acting = shell::act_as(if span.kind == SheetKind::Email { cast::AGENT_SALES } else { cast::AGENT_ENG });
        let (title, body) = match span.kind {
            SheetKind::Work => {
                let run = kit::span(local, 0.2, 1.9);
                let view = agents::View {
                    selected: agents::ROW_FIX,
                    fix_state: agents::WorkState::Working,
                    deal_state: agents::WorkState::Hidden,
                    find_state: agents::WorkState::Hidden,
                    progress: run * (agents::ENTRIES as f32 - 1.0),
                    elapsed_s: 1 + ((t - self.pending[1]) * 12.0) as u32,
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
            SheetKind::Email => {
                let view = mail::View {
                    agent_reading: kit::span(local, 0.2, 1.3),
                    date_flash: 0.0,
                    linked: kit::span(local, 1.2, 1.9),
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

    /// The Substrate window at `t`, with the cursor. No clock and no notifications.
    pub fn still<'a>(&self, ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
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

        let (x, y, kind, press) = s.cursor(t);
        // Keep the desktop anchored. Draw attention to the decision and
        // the closing message without panning away from the linked record.
        let decision = kit::smooth(t, self.arrivals[5] + 0.4, self.arrivals[5] + 1.0)
            * (1.0 - kit::smooth(t, s.at("approve"), s.at("approve") + 0.3));
        let summary = kit::smooth(t, self.arrivals[16], self.arrivals[16] + 0.65);
        let focus = decision + summary;
        let spotlight = if focus > 0.0 {
            messages::message_rect(ctx, &view, if decision > 0.0 { 5 } else { 16 }).map(|(x, y, w, h)| {
                let path = format!("M0 0H1200V675H0Z M{x} {y}h{w}v{h}h{}Z", -w);
                fframes::svgr!(<path d={path} fill-rule="evenodd" fill="#03091a" opacity={focus * 0.58} />)
            })
        } else { None };
        let active = view.messages.iter().find_map(|m| match m.kind {
            MessageKind::AgentPending { .. } | MessageKind::Proposal { state: ProposalState::Pending, .. } => Some(m.agent),
            MessageKind::Agent { reveal, .. } if reveal < 1.0 => Some(m.agent),
            _ => None,
        });

        fframes::svgr!(<g>
            <g transform={format!("scale({S})")}>
                {shell::frame_with_activity(ctx, &shell_state, active)}
                {messages::page(ctx, &view)}
                {sheet}
                {spotlight}
            </g>
            {desktop::cursor(x, y, kind, press)}
        </g>)
    }

    fn toasts(&self, t: f32) -> Vec<Toast> {
        const HOLD: f32 = 3.2;
        self.notices
            .iter()
            .filter(|notice| t >= notice.at && t <= notice.at + HOLD + 0.4)
            .map(|notice| Toast {
                kind: notice.kind,
                who: None,
                title: notice.title.to_owned(),
                text: notice.text.to_owned(),
                show: kit::ease_out(t, notice.at, notice.at + 0.35) * (1.0 - kit::span(t, notice.at + HOLD, notice.at + HOLD + 0.3)),
                slot: 0.0,
            })
            .collect()
    }
}

impl Scene for Act2 {
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(self.script.end)
    }

    fn name(&self) -> &'static str {
        "Act2"
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::from(script::tracks(&self.script.sounds, true))
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        fframes::svgr!(<g>
            {self.still(ctx, t)}
            {desktop::toasts(ctx, &self.toasts(t))}
            {desktop::hud(ctx, self.minutes(t), Mode::Substrate, 1.0 - kit::smooth(t, self.seconds() - 0.55, self.seconds()), desktop::hud_label(t))}
        </g>)
    }
}
