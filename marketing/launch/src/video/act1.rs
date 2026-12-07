//! Act 1: the old way. One person answers requests by hand across Slack, Linear, a
//! terminal, Salesforce, Gmail, Drive and Calendar, and falls behind.
//!
//! `write_script` is the whole performance in order. Everything on screen is read from it.
use super::desktop::{self, Toast, chrome, page, term};
use super::script::{Builder, Script, Sound};
use crate::apps::{gcal, gdrive, gmail, linear, salesforce, slack, terminal};
use crate::cast;
use crate::kit::{self, CursorKind, Tab};
use fframes::{AudioMap, Duration, FFramesContext, Frame, Scene, Svgr};

const SLACK: usize = 0;
const LINEAR: usize = 1;
const SALESFORCE: usize = 2;
const GMAIL: usize = 3;
const DRIVE: usize = 4;
const CALENDAR: usize = 5;

struct Site {
    title: &'static str,
    color: &'static str,
    url: &'static str,
    /// Typed-text field of the address bar while the user types the address.
    field: &'static str,
    /// What the user types.
    typed: &'static str,
}

const SITES: [Site; 6] = [
    Site { title: "Slack", color: "#e01e5a", url: "app.slack.com/client/lumen/team", field: "", typed: "" },
    Site { title: "Linear", color: "#5e6ad2", url: "linear.app/lumen/team/ENG/active", field: "url1", typed: "linear.app" },
    Site { title: "Salesforce", color: "#00a1e0", url: "lumen.lightning.force.com/lightning/r/Opportunity/view", field: "url2", typed: "lumen.lightning.force.com" },
    Site { title: "Inbox - Gmail", color: "#ea4335", url: "mail.google.com/mail/u/0/#inbox", field: "url3", typed: "mail.google.com" },
    Site { title: "My Drive - Google Drive", color: "#fbbc04", url: "drive.google.com/drive/u/0/my-drive", field: "url4", typed: "drive.google.com" },
    Site { title: "Google Calendar", color: "#4285f4", url: "calendar.google.com/calendar/u/0/r/week", field: "url5", typed: "calendar.google.com" },
];

/// What the user types back, in order. Short: there is no time for more.
const REPLIES: [&str; 4] = ["it's in Linear, checking", "fixed. PR #1287 is up", "done, Closed Won", "Oct 14. SSO pricing"];

/// Number of Slack messages in the story (see `slack::story_messages`).
const MESSAGES: usize = 13;

#[derive(Debug)]
pub struct Act1 {
    script: Script,
    /// (time, active tab) each time the active tab changes.
    tabs: Vec<(f32, usize)>,
    /// When each tab was opened, its address entered and its page loaded.
    opened: [f32; 6],
    entered: [f32; 6],
    /// (time, terminal is in front).
    front: Vec<(f32, bool)>,
    /// When each Slack message appears; `INFINITY` = never.
    arrivals: [f32; MESSAGES],
    /// (time, stress 0.0 to 1.0), linear between points.
    stress: Vec<(f32, f32)>,
}

/// The script writer: a clock plus the browser state that later steps need.
struct Writer {
    b: Builder,
    tabs: Vec<(f32, usize)>,
    opened: [f32; 6],
    entered: [f32; 6],
    count: usize,
    front: Vec<(f32, bool)>,
    arrivals: [f32; MESSAGES],
    stress: Vec<(f32, f32)>,
}

const WIDE: ((f32, f32), f32) = ((960.0, 540.0), 1.0);

impl Writer {
    /// A teammate's message `index` (0-based) arrives `after` seconds from now.
    fn incoming(&mut self, index: usize, after: f32) {
        let at = self.b.t + after;
        self.arrivals[index] = at;
        self.b.sound_at(at, Sound::Ping);
        self.b.sound_at(at + 0.13, Sound::Ping);
    }

    /// Opens a new tab by hand: click plus, type the address, press Enter, wait for it.
    fn open_site(&mut self, site: usize) {
        let plus = chrome(kit::new_tab_center(self.count));
        self.b.look(chrome((420.0, 60.0)), 1.32, 0.5);
        self.b.click_at(plus, CursorKind::Arrow);
        self.count += 1;
        self.opened[site] = self.b.t;
        self.tabs.push((self.b.t, site));
        self.b.sound(Sound::Swish);
        self.b.pause(0.3);
        self.b.type_text(SITES[site].field, SITES[site].typed, 13.0);
        self.b.enter();
        self.entered[site] = self.b.t;
        self.b.look(WIDE.0, 1.08, 0.5);
        self.b.wait(0.5);
    }

    fn switch_tab(&mut self, site: usize) {
        self.b.click_at(chrome(kit::tab_center(site, self.count)), CursorKind::Arrow);
        self.tabs.push((self.b.t, site));
        self.b.sound(Sound::Swish);
        self.b.pause(0.25);
    }

    fn switch_app(&mut self, to_terminal: bool) {
        self.b.cue(if to_terminal { "hud_term" } else { "hud_browser" });
        self.b.sound(Sound::KeyBig);
        self.b.pause(0.22);
        self.b.sound(Sound::KeyBig);
        self.b.pause(0.2);
        self.front.push((self.b.t, to_terminal));
        self.b.sound(Sound::Swish);
        self.b.pause(0.3);
    }

    /// Types a reply in Slack and sends it as message `index`.
    fn reply(&mut self, index: usize, text: &str, cps: f32) {
        self.b.look(page((640.0, 400.0)), 1.38, 0.6);
        self.b.click_at(page((slack::COMPOSER_TEXT.0 + 120.0, slack::COMPOSER_TEXT.1 - 4.0)), CursorKind::Text);
        self.b.pause(0.2);
        self.b.type_text("draft", text, cps);
        self.b.pause(0.15);
        self.b.click_at(page(slack::SEND_BUTTON), CursorKind::Hand);
        self.arrivals[index] = self.b.t;
        self.b.clear("draft");
        self.b.pause(0.4);
    }

    fn stress(&mut self, value: f32) {
        self.stress.push((self.b.t, value));
    }
}

fn write_script() -> Act1 {
    let mut w = Writer {
        b: Builder::new(page((700.0, 300.0)), (page((640.0, 330.0)).0, page((640.0, 330.0)).1, 1.3)),
        tabs: vec![(0.0, SLACK)],
        opened: [f32::INFINITY; 6],
        entered: [f32::INFINITY; 6],
        count: 1,
        front: vec![(0.0, false)],
        arrivals: [f32::INFINITY; MESSAGES],
        stress: vec![(0.0, 0.0)],
    };
    w.opened[SLACK] = -10.0;
    w.entered[SLACK] = -10.0;

    // ---- Request 1: the checkout bug. Slack -> Linear -> terminal -> Linear -> Slack.
    w.b.hurry = 1.35;
    w.incoming(0, 0.6);
    w.b.wait(1.7);
    w.reply(1, REPLIES[0], 15.0);

    w.open_site(LINEAR);
    w.b.cue("linear_ready");
    let row = linear::story_row_center(&linear::View::default());
    w.b.look(page((560.0, 230.0)), 1.25, 0.5);
    w.b.move_to(page(row), CursorKind::Hand);
    w.b.cue("linear_hover");
    w.b.pause(0.3);
    w.b.click();
    w.b.cue("linear_open");
    w.b.look(page((520.0, 150.0)), 1.3, 0.6);
    w.b.wait(0.8);

    // Over to the terminal to fix it.
    w.b.look(WIDE.0, 1.0, 0.4);
    w.switch_app(true);
    w.b.look(term((430.0, 430.0)), 1.3, 0.5);
    w.b.click_at(term((terminal::PROMPT_BOX_CENTER.0 - 200.0, terminal::PROMPT_BOX_CENTER.1)), CursorKind::Text);
    w.b.pause(0.2);
    w.b.type_text("prompt", terminal::STORY_PROMPT, 16.0);
    w.b.enter();
    w.b.cue("term_submit");
    w.b.look(term((500.0, 300.0)), 1.12, 0.7);
    // The next request lands while the first one is still running.
    w.incoming(3, 1.1);
    w.b.wait(2.3);
    w.b.cue("term_done");
    w.b.wait(0.35);
    w.switch_app(false);

    // Back in Linear: set the status by hand.
    w.b.look(page((800.0, 120.0)), 1.3, 0.4);
    w.b.click_at(page(linear::status_control_center()), CursorKind::Hand);
    w.b.cue("linear_review");
    w.b.pause(0.5);

    // Back to Slack to answer.
    w.b.look(WIDE.0, 1.05, 0.4);
    w.switch_tab(SLACK);
    w.reply(2, REPLIES[1], 16.0);
    w.stress(0.0);

    // ---- Request 2: the deal. Slack -> Salesforce -> Slack. Faster.
    w.b.hurry = 1.8;
    w.open_site(SALESFORCE);
    w.b.cue("sf_ready");
    w.b.look(page((300.0, 400.0)), 1.35, 0.5);
    w.b.click_at(page(salesforce::AMOUNT_PENCIL), CursorKind::Hand);
    w.b.cue("sf_edit");
    w.b.pause(0.25);
    w.b.type_text("amount", "$48,000", 9.0);
    w.incoming(5, 0.3);
    w.b.click_at(page(salesforce::SAVE_BUTTON), CursorKind::Hand);
    w.b.cue("sf_saved");
    w.b.look(page((700.0, 230.0)), 1.25, 0.5);
    w.b.move_to(page(salesforce::COMPLETE_BUTTON), CursorKind::Hand);
    w.b.cue("sf_hover");
    w.b.click();
    w.b.cue("sf_step1");
    w.b.wait(0.45);
    w.b.click();
    w.b.cue("sf_step2");
    w.b.wait(0.6);
    w.b.look(WIDE.0, 1.05, 0.4);
    w.switch_tab(SLACK);
    w.reply(4, REPLIES[2], 17.0);
    w.stress(0.1);

    // ---- Request 3: the client. Slack -> Gmail -> wrong tab -> Slack. Faster again.
    w.b.hurry = 2.3;
    w.b.sloppy = 0.4;
    w.open_site(GMAIL);
    w.b.cue("gm_ready");
    w.b.look(page((560.0, 60.0)), 1.35, 0.4);
    w.b.click_at(page((gmail::SEARCH_TEXT.0 + 60.0, gmail::SEARCH_TEXT.1)), CursorKind::Text);
    w.b.cue("gm_focus");
    w.b.type_text("gm_query", &gmail::story_query(), 12.0);
    w.b.enter();
    w.b.cue("gm_search");
    w.b.look(page((600.0, 180.0)), 1.25, 0.4);
    w.incoming(7, 0.3);
    w.b.wait(0.35);
    w.b.move_to(page(gmail::story_result_center()), CursorKind::Hand);
    w.b.cue("gm_hover");
    w.b.click();
    w.b.cue("gm_open");
    w.b.look(page((700.0, 230.0)), 1.4, 0.5);
    w.incoming(8, 0.5);
    w.b.wait(0.8);
    w.b.look(WIDE.0, 1.05, 0.3);
    // Wrong tab first.
    w.switch_tab(LINEAR);
    w.switch_tab(SLACK);
    w.reply(6, REPLIES[3], 18.0);
    w.stress(0.28);

    // ---- The pile-up. Every tool at once, each task started, none finished.
    w.b.hurry = 2.8;
    w.b.sloppy = 0.75;
    w.incoming(9, 0.4);
    w.open_site(DRIVE);
    w.b.cue("gd_ready");
    w.b.click_at(page((gdrive::SEARCH_TEXT.0 + 60.0, gdrive::SEARCH_TEXT.1)), CursorKind::Text);
    w.b.cue("gd_focus");
    w.b.type_text("gd_query", "onboarding", 13.0);
    w.b.enter();
    w.b.cue("gd_search");
    w.incoming(10, 0.2);
    w.b.wait(0.35);
    w.b.click_at(page(gdrive::STORY_ROW), CursorKind::Arrow);
    w.b.cue("gd_select");
    w.b.click_at(page(gdrive::COPY_LINK), CursorKind::Hand);
    w.b.cue("gd_copy");
    w.stress(0.45);

    w.open_site(CALENDAR);
    w.b.cue("gc_ready");
    w.b.look(page((700.0, 320.0)), 1.2, 0.3);
    w.b.move_to(page(gcal::review_center(13.0)), CursorKind::Hand);
    w.b.cue("gc_hover");
    w.b.click();
    w.b.cue("gc_grab");
    w.b.move_to(page(gcal::review_center(15.0)), CursorKind::Hand);
    w.b.cue("gc_drop");
    w.incoming(11, 0.1);
    w.stress(0.62);

    // The export bug: back to Linear, hunting through the list.
    w.b.hurry = 3.2;
    w.b.sloppy = 1.0;
    w.b.look(WIDE.0, 1.1, 0.3);
    w.switch_tab(LINEAR);
    w.b.cue("ln_back");
    let rows = linear::story_row_center(&linear::View::default());
    for (cue, dy) in [("ln_h0", -70.0), ("ln_h1", 40.0), ("ln_h2", -30.0)] {
        w.b.move_to(page((rows.0 + 60.0, rows.1 + dy)), CursorKind::Hand);
        w.b.cue(cue);
    }
    w.stress(0.76);
    // The Brightside deal: back to Salesforce, into another field.
    w.switch_tab(SALESFORCE);
    w.b.click_at(page(salesforce::AMOUNT_PENCIL), CursorKind::Hand);
    w.b.cue("sf_edit2");
    w.stress(0.86);
    // The invoice: back to Gmail, which has filled up, and a search that never finishes.
    w.switch_tab(GMAIL);
    w.b.cue("gm_flood");
    w.b.click_at(page((gmail::SEARCH_TEXT.0 + 60.0, gmail::SEARCH_TEXT.1)), CursorKind::Text);
    w.b.cue("gm_focus2");
    w.b.type_text("gm_query2", "invoi", 14.0);
    w.stress(0.95);
    // And Slack again, with more waiting than before.
    w.switch_tab(SLACK);
    w.b.click_at(page((slack::COMPOSER_TEXT.0 + 120.0, slack::COMPOSER_TEXT.1 - 4.0)), CursorKind::Text);
    w.b.type_text("draft", "on it, one s", 16.0);
    w.stress(1.0);
    w.b.cue("peak");
    w.b.wait(0.35);

    // ---- The break. Everything stops. One slow message.
    w.b.hurry = 1.0;
    w.b.sloppy = 0.0;
    w.b.cue("stop");
    w.b.look(page((640.0, 400.0)), 1.45, 1.2);
    w.b.wait(0.9);
    w.b.backspace("draft", 12, 26.0);
    w.stress(0.85);
    w.b.wait(0.4);
    w.b.type_text("draft", "everyone. we're moving to Substrate.", 12.0);
    w.b.wait(0.45);
    w.b.enter();
    w.arrivals[12] = w.b.t;
    w.b.clear("draft");
    w.b.cue("announce");
    w.stress(0.3);
    w.b.wait(0.6);
    w.stress(0.0);
    w.b.wait(0.9);

    Act1 {
        script: w.b.finish(),
        tabs: w.tabs,
        opened: w.opened,
        entered: w.entered,
        front: w.front,
        arrivals: w.arrivals,
        stress: w.stress,
    }
}

impl Default for Act1 {
    fn default() -> Self {
        write_script()
    }
}

/// Seconds of the hand-over to the next scene at the end.
pub const EXIT: f32 = 1.0;
/// Seconds a site takes to load after Enter.
const LOAD: f32 = 0.45;

impl Act1 {
    pub fn seconds(&self) -> f32 {
        self.script.end
    }

    pub fn script(&self) -> &Script {
        &self.script
    }

    fn active_tab(&self, t: f32) -> usize {
        self.tabs.iter().filter(|(at, _)| *at <= t).next_back().map_or(SLACK, |(_, site)| *site)
    }

    fn terminal_front(&self, t: f32) -> bool {
        self.front.iter().filter(|(at, _)| *at <= t).next_back().is_some_and(|(_, front)| *front)
    }

    fn stress(&self, t: f32) -> f32 {
        let mut prev = (0.0, 0.0);
        for point in &self.stress {
            if t < point.0 {
                return prev.1 + (point.1 - prev.1) * kit::span(t, prev.0, point.0);
            }
            prev = *point;
        }
        prev.1
    }

    /// True while the user looks at Slack.
    fn slack_visible(&self, t: f32) -> bool {
        self.active_tab(t) == SLACK && !self.terminal_front(t)
    }

    /// Messages from other people that arrived since the user last looked at Slack.
    fn unread(&self, t: f32) -> u32 {
        if self.slack_visible(t) {
            return 0;
        }
        // Step back to the last moment Slack was visible.
        let mut last_seen = 0.0_f32;
        let mut points: Vec<f32> = self.tabs.iter().map(|(at, _)| *at).chain(self.front.iter().map(|(at, _)| *at)).collect();
        points.sort_by(f32::total_cmp);
        for at in points.into_iter().filter(|at| *at <= t) {
            if self.slack_visible(at - 0.001) {
                last_seen = at;
            }
        }
        let messages = slack::story_messages();
        self.arrivals
            .iter()
            .zip(&messages)
            .filter(|(at, message)| **at > last_seen && **at <= t && message.who.name != cast::YOU.name)
            .count() as u32
    }

    fn slack_view(&self, t: f32) -> slack::View {
        let s = &self.script;
        let stress = self.stress(t);
        // Shown in the order they were sent, not in story order.
        let mut sent: Vec<(usize, slack::Message, f32)> =
            slack::story_messages().into_iter().zip(self.arrivals).enumerate().map(|(index, (message, at))| (index, message, at)).collect();
        sent.sort_by(|a, b| a.2.total_cmp(&b.2));
        let messages: Vec<slack::Message> = sent
            .into_iter()
            .filter(|(_, _, at)| t >= *at)
            .map(|(index, mut message, at)| {
                if let Some(reply) = [1, 2, 4, 6].iter().position(|own| *own == index) {
                    message.text = REPLIES[reply].to_owned();
                }
                let mine = message.who.name == cast::YOU.name;
                message.enter = kit::span(t, at, at + if mine { 0.3 } else { 0.5 });
                message.highlight = if mine { 0.0 } else { 1.0 - kit::smooth(t, at + 0.9, at + 2.2) };
                message
            })
            .collect();
        // Someone is typing shortly before each incoming message.
        let typing = slack::story_messages()
            .into_iter()
            .zip(self.arrivals)
            .find(|(message, at)| message.who.name != cast::YOU.name && t >= at - 1.3 && t < *at)
            .map(|(message, at)| (message.who, kit::span(t, at - 1.3, at - 1.1)));
        let pile = |scale: f32| (stress * scale).floor() as u32;
        slack::View {
            messages,
            draft: s.typed("draft", t).to_owned(),
            caret: s.typing_now(t) || (t * 1.8).fract() < 0.6,
            typing: typing.map(|(who, _)| who),
            typing_show: typing.map_or(0.0, |(_, show)| show),
            channel_unread: [("general", pile(9.0)), ("eng", pile(12.0)), ("sales", pile(6.0))]
                .into_iter()
                .filter(|(_, count)| *count > 0)
                .collect(),
            dm_unread: [(cast::ENGINEER, pile(4.0)), (cast::SALES, pile(3.0)), (cast::ACCOUNTANT, pile(2.0))]
                .into_iter()
                .filter(|(_, count)| *count > 0)
                .collect(),
            rail_activity_badge: pile(24.0),
            ..slack::View::default()
        }
    }

    fn linear_view(&self, t: f32) -> linear::View {
        let s = &self.script;
        let mut view = linear::View::default();
        if s.after("linear_review", t) {
            view.status = linear::Status::InReview;
            view.pr = Some(linear::STORY_PR);
        }
        if s.after("ln_back", t) {
            let story = linear::story_row_index(&view);
            let hunted = [("ln_h0", story.saturating_sub(2)), ("ln_h1", story + 1), ("ln_h2", story.saturating_sub(1))];
            view.hover = hunted.iter().filter(|(cue, _)| s.after(cue, t)).next_back().map(|(_, row)| *row);
        } else if s.after("linear_open", t) {
            view.screen = linear::Screen::Issue;
            view.open = s.ramp("linear_open", t, 0.0, 0.35);
        } else if s.after("linear_hover", t) {
            view.hover = Some(linear::story_row_index(&view));
        }
        view
    }

    fn terminal_view(&self, t: f32) -> terminal::View {
        let s = &self.script;
        let submitted = s.after("term_submit", t);
        let run = kit::span(t, s.at("term_submit") + 0.25, s.at("term_done"));
        let done = s.after("term_done", t);
        terminal::View {
            prompt: s.typed("prompt", t).to_owned(),
            submitted,
            progress: if submitted { terminal::BLOCKS as f32 * run } else { 0.0 },
            working: submitted && !done,
            // The clock runs fast: this is minutes of work shown in seconds.
            elapsed_s: (run * run * 252.0) as u32,
            spin: (t * 1.4).fract(),
            caret: s.typing_now(t) || (t * 1.8).fract() < 0.6,
        }
    }

    fn salesforce_view(&self, t: f32) -> salesforce::View {
        let s = &self.script;
        let mut view = salesforce::View::story();
        let editing = s.after("sf_edit", t) && !s.after("sf_saved", t);
        if editing {
            view.amount_editing = true;
            let typed = s.typed("amount", t);
            // The old value stays selected until the first key.
            view.amount = if typed.is_empty() { "$36,000".to_owned() } else { typed.to_owned() };
        } else if s.after("sf_saved", t) {
            view.amount = "$48,000".to_owned();
        }
        if s.after("sf_edit2", t) {
            view.amount_editing = true;
        }
        view.hover_complete = s.after("sf_hover", t) && !s.after("sf_step2", t);
        let step1 = s.ramp("sf_step1", t, 0.0, 0.45);
        let step2 = s.ramp("sf_step2", t, 0.0, 0.45);
        if step2 >= 1.0 {
            view.stage = 4;
            view.won = true;
        } else if step1 >= 1.0 {
            view.stage = 4;
            view.stage_anim = step2;
        } else {
            view.stage_anim = step1;
        }
        view.toast = s.ramp("sf_step2", t, 0.4, 0.3) * (1.0 - s.ramp("sf_step2", t, 3.2, 0.3));
        view
    }

    fn gmail_view(&self, t: f32) -> gmail::View {
        let s = &self.script;
        let mut view = gmail::View::default();
        view.query = s.typed("gm_query", t).to_owned();
        view.search_focus = s.after("gm_focus", t) && !s.after("gm_search", t);
        view.unread = 12 + (self.stress(t) * 31.0) as u32;
        if s.after("gm_flood", t) {
            // Later visits: the inbox itself is filling up.
            view.query = s.typed("gm_query2", t).to_owned();
            view.search_focus = s.after("gm_focus2", t);
            view.new_rows = s.ramp("gm_flood", t, 0.0, 0.9) * gmail::NEW_MAX as f32;
            return view;
        }
        if s.after("gm_open", t) {
            view.screen = gmail::Screen::Thread;
            view.open = s.ramp("gm_open", t, 0.0, 0.3);
        } else if s.after("gm_search", t) {
            view.screen = gmail::Screen::Search;
            view.results = s.ramp("gm_search", t, 0.1, 0.5);
            if s.after("gm_hover", t) {
                view.hover = Some(0);
            }
        }
        view
    }

    fn gdrive_view(&self, t: f32) -> gdrive::View {
        let s = &self.script;
        let mut view = gdrive::View::default();
        view.query = s.typed("gd_query", t).to_owned();
        view.search_focus = s.after("gd_focus", t) && !s.after("gd_search", t);
        view.results = s.ramp("gd_search", t, 0.1, 0.4);
        if s.after("gd_select", t) {
            view.selected = Some(0);
        }
        view.toast = s.ramp("gd_copy", t, 0.0, 0.25);
        view
    }

    fn gcal_view(&self, t: f32) -> gcal::View {
        let s = &self.script;
        let mut view = gcal::View::default();
        view.hover_review = s.after("gc_hover", t);
        if s.after("gc_grab", t) {
            // The block follows the cursor while it is held.
            let (_, y, _, _) = s.cursor(t);
            let (from, to) = (page(gcal::review_center(13.0)).1, page(gcal::review_center(15.0)).1);
            let dragged = 13.0 + ((y - from) / (to - from) * 2.0).clamp(0.0, 2.0);
            let dropped = s.after("gc_drop", t);
            view.review_start = if dropped { 15.0 } else { dragged };
            view.dragging = s.ramp("gc_grab", t, 0.0, 0.12) * (1.0 - s.ramp("gc_drop", t, 0.0, 0.15));
            view.toast = s.ramp("gc_drop", t, 0.1, 0.25);
        }
        view
    }

    fn page<'a>(&self, ctx: &FFramesContext<'a, '_>, site: usize, t: f32) -> Svgr<'a> {
        if t < self.entered[site] {
            return desktop::new_tab_page();
        }
        let loaded = kit::span(t, self.entered[site], self.entered[site] + LOAD);
        if loaded < 1.0 {
            return desktop::loading_page(loaded);
        }
        let content = match site {
            SLACK => slack::render(ctx, &self.slack_view(t)),
            LINEAR => linear::render(ctx, &self.linear_view(t)),
            SALESFORCE => salesforce::render(ctx, &self.salesforce_view(t)),
            GMAIL => gmail::render(ctx, &self.gmail_view(t)),
            DRIVE => gdrive::render(ctx, &self.gdrive_view(t)),
            _ => gcal::render(ctx, &self.gcal_view(t)),
        };
        // A short fade as the page paints.
        let paint = kit::span(t, self.entered[site] + LOAD, self.entered[site] + LOAD + 0.18);
        fframes::svgr!(<g>
            <rect width={kit::PAGE_W} height={kit::PAGE_H} fill="#17181a" />
            <g opacity={paint}>{content}</g>
        </g>)
    }

    fn browser<'a>(&self, ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
        let active = self.active_tab(t);
        let unread = self.unread(t);
        let stress = self.stress(t);
        let tabs: Vec<Tab> = (0..6)
            .filter(|site| t >= self.opened[*site])
            .map(|site| {
                let known = t >= self.entered[site] + LOAD;
                Tab {
                    title: if known { SITES[site].title } else { "New Tab" },
                    color: if known { SITES[site].color } else { "#55585c" },
                    unread: match site {
                        SLACK => unread,
                        GMAIL if known && active != GMAIL => (stress * 14.0) as u32,
                        _ => 0,
                    },
                }
            })
            .collect();
        let typing_url = t < self.entered[active];
        let url = if typing_url { self.script.typed(SITES[active].field, t) } else { SITES[active].url };
        fframes::svgr!(<g>
            {kit::browser_chrome_with(ctx, &tabs, active, url, typing_url)}
            <g transform={format!("translate(0 {})", kit::BROWSER_CHROME_H)}>{self.page(ctx, active, t)}</g>
        </g>)
    }

    fn toasts(&self, t: f32) -> Vec<Toast> {
        const HOLD: f32 = 3.0;
        let messages = slack::story_messages();
        let mut shown: Vec<(f32, Toast)> = Vec::new();
        for (message, at) in messages.iter().zip(self.arrivals) {
            let from_other = message.who.name != cast::YOU.name;
            // A toast only when the user is not already looking at Slack.
            if !from_other || t < at || t > at + HOLD + 0.4 || self.slack_visible(at) {
                continue;
            }
            let show = kit::ease_out(t, at, at + 0.35) * (1.0 - kit::span(t, at + HOLD, at + HOLD + 0.3));
            shown.push((at, Toast { who: message.who, text: message.text.clone(), show, slot: 0.0 }));
        }
        // Newest on top; older ones are pushed down as the newest slides in.
        shown.sort_by(|a, b| b.0.total_cmp(&a.0));
        let mut slot = 0.0;
        shown
            .into_iter()
            .map(|(_, mut toast)| {
                toast.slot = slot;
                slot += toast.show.min(1.0);
                toast
            })
            .collect()
    }
}

impl Scene for Act1 {
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(self.script.end)
    }

    fn name(&self) -> &'static str {
        "Act1"
    }

    fn audio(&self) -> AudioMap<'_> {
        let tracks = super::script::tracks(&self.script.sounds, false);
        AudioMap::from(tracks)
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        let s = &self.script;
        let stress = self.stress(t);
        let terminal_front = self.terminal_front(t);

        let browser = desktop::place("browser", desktop::BROWSER, if terminal_front { 1.0 } else { 0.0 }, self.browser(ctx, t));
        let terminal_shown = s.after("hud_term", t);
        let terminal = terminal_shown.then(|| {
            desktop::place("terminal", desktop::TERMINAL, if terminal_front { 0.0 } else { 1.0 }, terminal::render(ctx, &self.terminal_view(t)))
        });
        // The front window is drawn last.
        let windows = if terminal_front {
            fframes::svgr!(<g>{browser}{terminal}</g>)
        } else {
            fframes::svgr!(<g>{terminal}{browser}</g>)
        };

        let hud = {
            let to_term = s.ramp("hud_term", t, 0.0, 0.08) * (1.0 - s.ramp("hud_term", t, 0.5, 0.15));
            let to_browser = s.ramp("hud_browser", t, 0.0, 0.08) * (1.0 - s.ramp("hud_browser", t, 0.5, 0.15));
            if to_browser > 0.0 {
                let selected = if s.ramp("hud_browser", t, 0.22, 0.01) > 0.0 { 0 } else { 1 };
                desktop::switcher(to_browser, selected)
            } else {
                let selected = if s.ramp("hud_term", t, 0.22, 0.01) > 0.0 { 1 } else { 0 };
                desktop::switcher(to_term, selected)
            }
        };

        // The hand shakes and the view tightens as stress builds.
        let shake = (
            ((t * 31.0).sin() + (t * 47.0).sin() * 0.6) * stress * stress * 5.0,
            ((t * 37.0).cos() + (t * 53.0).sin() * 0.6) * stress * stress * 4.0,
        );
        let (cx, cy, zoom) = s.camera(t);
        let zoom = zoom + stress * 0.06;
        let (x, y, kind, press) = s.cursor(t);
        let pulse = ((t * (4.0 + stress * 6.0)).sin() + 1.0) / 2.0;

        // The old desktop sinks away under the next scene.
        // The whole desktop collapses into one point, where Substrate appears.
        let exit = kit::span(t, s.end - EXIT, s.end);
        let exit = exit * exit * (3.0 - 2.0 * exit);
        let shrink = 1.0 - exit * 0.94;
        fframes::svgr!(<g opacity={1.0 - kit::span(exit, 0.72, 1.0)} transform={format!("translate(960 540) scale({shrink}) translate(-960 -540)")}>
            <g transform={desktop::camera((cx, cy), zoom, shake)}>
                {desktop::wallpaper()}
                {windows}
                {desktop::cursor(x, y, kind, press)}
            </g>
            {hud}
            {desktop::toasts(ctx, &self.toasts(t))}
            {desktop::vignette(stress, pulse)}
        </g>)
    }
}
