//! Slack wireframe (web app, dark aubergine theme). Draws the PAGE only: `PAGE_W` x `PAGE_H`.
//!
//! Start from [`View::story`] (all 13 story messages) or [`View::story_upto`] (the first n).
//!
//! `View` fields:
//! - `channel`: the selected sidebar channel, shown in the header and the composer placeholder.
//! - `channels`: sidebar channel names, in order. `dms`: the people under "Direct messages".
//! - `members`: member count in the channel header.
//! - `messages`: the channel's messages, oldest first. The list is BOTTOM-ANCHORED: the
//!   newest message sits just above the composer; older ones move up and are clipped under
//!   the header. Each [`Message`] has:
//!   - `enter`: LINEAR progress 0.0 (not there) to 1.0 (settled). `render` eases it: the row
//!     grows to its full height (pushing older rows up), then the content fades in, rises and
//!     pops slightly. Drive it with `kit::span`, not an eased value.
//!   - `highlight`: 0.0 to 1.0 yellow "new message" tint over the row. Fade it out yourself.
//! - `draft`: composer text, already cut by `kit::typed`. Empty shows "Message #channel".
//!   A non-empty draft turns the send button green.
//! - `caret`: draws the text caret after the draft (blink it by toggling).
//! - `typing` + `typing_show`: "<first name> is typing…" under the composer, with opacity.
//! - `channel_unread`: `(channel, count)`. A listed channel is bold; `count > 0` adds a red badge.
//! - `dm_unread`: `(person, count)`, same rules for the DM rows (matched by name).
//! - `rail_activity_badge`: red badge on the rail's Activity icon (0 hides it).
//! - `new_divider_before`: red "New" line before this message index. It grows with that
//!   message's `enter`.
//! - `intro` / `day_divider`: the channel intro block and the "Today" pill above the oldest
//!   message (they scroll away like real content).
//!
//! Anchor points (page coordinates, add the browser chrome offset outside):
//! - [`COMPOSER_TEXT`]: baseline start of the composer text. [`caret_point`]: caret position.
//! - [`SEND_BUTTON`]: center of the send button.
//! - [`channel_row_center`], [`dm_row_center`]: sidebar rows. [`HOME_ICON`], [`ACTIVITY_ICON`]: rail.
//! - [`message_rect`]: on-screen rectangle of a message row (after layout).
//! - [`LIST_TOP`] / [`LIST_BOTTOM`]: the visible message area.
use crate::cast::{self, Person};
use crate::kit::{self, BOLD, MEDIUM, PAGE_H, PAGE_W, REGULAR, SANS, SEMIBOLD};
use fframes::{FFramesContext, Svgr};

// ---------- palette ----------
const PAGE_BG: &str = "#2a0c2e";
const SIDEBAR_BG: &str = "#38123b";
const MAIN_BG: &str = "#1a1d21";
const SIDE_TEXT: &str = "#c9b4cb";
const SIDE_MUTED: &str = "#a68fa8";
const TEXT: &str = "#d1d2d3";
const NAME: &str = "#f1f1f2";
const MUTED: &str = "#9a9b9e";
const BADGE: &str = "#e01e5a";
const PRESENCE: &str = "#2bac76";
const SEND_GREEN: &str = "#007a5a";

// ---------- geometry ----------
pub const RAIL_W: f32 = 52.0;
pub const TOP_H: f32 = 34.0;
const BOX_BOTTOM: f32 = PAGE_H - 6.0;
const BOX_RIGHT: f32 = PAGE_W - 6.0;
pub const SIDEBAR_X: f32 = RAIL_W;
pub const SIDEBAR_W: f32 = 196.0;
pub const MAIN_X: f32 = SIDEBAR_X + SIDEBAR_W;
const HEADER_H: f32 = 40.0;
const TABS_H: f32 = 26.0;
/// Top of the visible message list (below the channel header and tabs).
pub const LIST_TOP: f32 = TOP_H + HEADER_H + TABS_H;
const TYPING_H: f32 = 20.0;
const COMPOSER_H: f32 = 70.0;
pub const COMPOSER_X: f32 = MAIN_X + 16.0;
pub const COMPOSER_W: f32 = BOX_RIGHT - 16.0 - COMPOSER_X;
pub const COMPOSER_Y: f32 = BOX_BOTTOM - TYPING_H - COMPOSER_H;
/// Bottom of the visible message list (just above the composer).
pub const LIST_BOTTOM: f32 = COMPOSER_Y - 8.0;
/// Baseline start of the composer text.
pub const COMPOSER_TEXT: (f32, f32) = (COMPOSER_X + 14.0, COMPOSER_Y + 24.0);
const TOOLBAR_CY: f32 = COMPOSER_Y + 54.0;
const SEND_X: f32 = COMPOSER_X + COMPOSER_W - 8.0 - 46.0;
/// Center of the send button.
pub const SEND_BUTTON: (f32, f32) = (SEND_X + 15.0, TOOLBAR_CY);
/// Center of the rail's Home and Activity icons.
pub const HOME_ICON: (f32, f32) = (26.0, RAIL_ITEM_Y0 + 15.0);
pub const ACTIVITY_ICON: (f32, f32) = (26.0, RAIL_ITEM_Y0 + 2.0 * RAIL_STEP + 15.0);
const RAIL_ITEM_Y0: f32 = 94.0;
const RAIL_STEP: f32 = 60.0;

const AV_X: f32 = MAIN_X + 20.0;
const AV: f32 = 36.0;
const MSG_X: f32 = AV_X + AV + 10.0;
const MSG_W: f32 = BOX_RIGHT - 16.0 - MSG_X;
const MSG_SIZE: f32 = 14.0;
const LINE_H: f32 = 20.0;

const ROW_H: f32 = 26.0;
const ROW_X: f32 = SIDEBAR_X + 8.0;
const ROW_W: f32 = SIDEBAR_W - 16.0;
const ICON_CX: f32 = SIDEBAR_X + 26.0;
const ROW_TEXT_X: f32 = SIDEBAR_X + 42.0;
const NAV_Y: f32 = TOP_H + 48.0;
const CHANNELS_HEAD_Y: f32 = NAV_Y + 2.0 * ROW_H + 10.0;

fn channel_row_y(index: usize) -> f32 {
    CHANNELS_HEAD_Y + ROW_H + index as f32 * ROW_H
}

fn dm_head_y(view: &View) -> f32 {
    channel_row_y(view.channels.len()) + 10.0
}

fn dm_row_y(view: &View, index: usize) -> f32 {
    dm_head_y(view) + ROW_H + index as f32 * ROW_H
}

/// Center of a sidebar channel row, if the channel is listed.
pub fn channel_row_center(view: &View, name: &str) -> Option<(f32, f32)> {
    let index = view.channels.iter().position(|c| *c == name)?;
    Some((ROW_X + ROW_W / 2.0, channel_row_y(index) + ROW_H / 2.0))
}

/// Center of a sidebar DM row, if the person is listed.
pub fn dm_row_center(view: &View, person: &Person) -> Option<(f32, f32)> {
    let index = view.dms.iter().position(|p| p.name == person.name)?;
    Some((ROW_X + ROW_W / 2.0, dm_row_y(view, index) + ROW_H / 2.0))
}

/// Where the caret is drawn: (x, baseline y).
pub fn caret_point(ctx: &FFramesContext<'_, '_>, view: &View) -> (f32, f32) {
    let shown = composer_visible_text(ctx, &view.draft);
    (COMPOSER_TEXT.0 + kit::tw(ctx, &shown, MSG_SIZE, REGULAR) + 1.0, COMPOSER_TEXT.1)
}

/// On-screen rectangle (x, y, w, h) of message `index` after layout. It may lie partly
/// outside [`LIST_TOP`]..[`LIST_BOTTOM`] (clipped there).
pub fn message_rect(ctx: &FFramesContext<'_, '_>, view: &View, index: usize) -> Option<(f32, f32, f32, f32)> {
    layout(ctx, view).into_iter().find_map(|slot| match slot.item {
        Item::Message(i) if i == index => Some((MAIN_X, slot.top, BOX_RIGHT - MAIN_X, slot.height)),
        _ => None,
    })
}

// ---------- data ----------

#[derive(Debug, Clone)]
pub struct Message {
    pub who: Person,
    pub time: &'static str,
    pub text: String,
    /// Linear entrance progress, 0.0 hidden to 1.0 settled.
    pub enter: f32,
    /// "New message" tint, 0.0 to 1.0.
    pub highlight: f32,
}

impl Message {
    pub fn new(who: Person, time: &'static str, text: impl Into<String>) -> Self {
        Self { who, time, text: text.into(), enter: 1.0, highlight: 0.0 }
    }
}

#[derive(Debug, Clone)]
pub struct View {
    pub channel: &'static str,
    pub channels: Vec<&'static str>,
    pub dms: Vec<Person>,
    pub members: u32,
    pub messages: Vec<Message>,
    pub draft: String,
    pub caret: bool,
    pub typing: Option<Person>,
    pub typing_show: f32,
    pub channel_unread: Vec<(&'static str, u32)>,
    pub dm_unread: Vec<(Person, u32)>,
    pub rail_activity_badge: u32,
    pub new_divider_before: Option<usize>,
    pub intro: bool,
    pub day_divider: bool,
}

impl Default for View {
    fn default() -> Self {
        Self::story()
    }
}

/// The story messages, in order.
pub fn story_messages() -> Vec<Message> {
    let talk = cast::CLIENT_TALK;
    let talk_short = talk.split(' ').next().unwrap_or(talk);
    vec![
        Message::new(cast::ENGINEER, "9:02 AM", format!("hey {}, what's the status of the checkout retry bug?", cast::YOU.first())),
        Message::new(cast::YOU, "9:02 AM", "it's in Linear, let me check"),
        Message::new(cast::YOU, "9:06 AM", "fixed. PR #1287 is up"),
        Message::new(cast::SALES, "9:07 AM", format!("can you update the {} deal? they signed for 40 seats", cast::CLIENT_SIGNED)),
        Message::new(cast::YOU, "9:09 AM", "done, marked it Closed Won"),
        Message::new(cast::SUCCESS, "9:10 AM", format!("when did we last talk to {talk}?")),
        Message::new(cast::YOU, "9:13 AM", "Oct 14. they asked about SSO pricing"),
        Message::new(cast::DESIGNER, "9:13 AM", "where's the onboarding mockup file?"),
        Message::new(cast::FOUNDER, "9:14 AM", "can we move Thursday's design review to 3?"),
        Message::new(cast::ENGINEER, "9:14 AM", "is the export bug assigned to anyone?"),
        Message::new(cast::ACCOUNTANT, "9:14 AM", format!("did the {talk_short} invoice go out?")),
        Message::new(cast::SALES, "9:15 AM", "what stage is the Brightside deal in?"),
        Message::new(cast::YOU, "9:16 AM", "everyone. we're moving to Substrate."),
    ]
}

impl View {
    /// Every story message, settled, empty composer, no badges.
    pub fn story() -> Self {
        Self {
            channel: "team",
            channels: vec!["general", "team", "eng", "sales"],
            dms: vec![cast::ENGINEER, cast::SALES, cast::SUCCESS, cast::ACCOUNTANT],
            members: cast::EVERYONE.len() as u32,
            messages: story_messages(),
            draft: String::new(),
            caret: false,
            typing: None,
            typing_show: 0.0,
            channel_unread: Vec::new(),
            dm_unread: Vec::new(),
            rail_activity_badge: 0,
            new_divider_before: None,
            intro: true,
            day_divider: true,
        }
    }

    /// The story with only the first `n` messages.
    pub fn story_upto(n: usize) -> Self {
        let mut view = Self::story();
        view.messages.truncate(n);
        view
    }
}

// ---------- layout ----------

#[derive(Debug, Clone, Copy, PartialEq)]
enum Item {
    Intro,
    Day,
    NewDivider(usize),
    Message(usize),
}

#[derive(Debug, Clone)]
struct Slot {
    item: Item,
    top: f32,
    /// Current (animated) height.
    height: f32,
    /// Settled height.
    full: f32,
    lines: Vec<String>,
}

const INTRO_H: f32 = 78.0;
const DAY_H: f32 = 40.0;
const NEW_H: f32 = 22.0;

fn grow(enter: f32) -> f32 {
    kit::smooth(enter, 0.0, 0.9)
}

fn reveal(enter: f32) -> f32 {
    ((enter - 0.25) / 0.75).clamp(0.0, 1.0)
}

fn layout(ctx: &FFramesContext<'_, '_>, view: &View) -> Vec<Slot> {
    let mut items: Vec<(Item, f32, f32, Vec<String>)> = Vec::new();
    if view.intro {
        items.push((Item::Intro, INTRO_H, INTRO_H, Vec::new()));
    }
    if view.day_divider && let Some(first) = view.messages.first() {
        items.push((Item::Day, DAY_H * grow(first.enter), DAY_H, Vec::new()));
    }
    for (i, message) in view.messages.iter().enumerate() {
        let g = grow(message.enter);
        if view.new_divider_before == Some(i) {
            items.push((Item::NewDivider(i), NEW_H * g, NEW_H, Vec::new()));
        }
        let lines = kit::wrap(ctx, &message.text, MSG_SIZE, REGULAR, MSG_W);
        let full = 6.0 + 20.0 + lines.len().max(1) as f32 * LINE_H + 8.0;
        items.push((Item::Message(i), full * g, full, lines));
    }
    let mut y = LIST_BOTTOM - 4.0;
    let mut slots: Vec<Slot> = items
        .into_iter()
        .rev()
        .map(|(item, height, full, lines)| {
            y -= height;
            Slot { item, top: y, height, full, lines }
        })
        .collect();
    slots.reverse();
    slots
}

// ---------- helpers ----------

fn icon<'a>(d: &'static str, cx: f32, cy: f32, size: f32, color: &'static str, width: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<path d={d} transform={format!("translate({} {}) scale({s})", cx - size / 2.0, cy - size / 2.0)}
        fill="none" stroke={color} stroke-width={width / s} stroke-linecap="round" stroke-linejoin="round" />)
}

const I_HOME: &str = "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8 M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const I_DMS: &str = "M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1";
const I_BELL: &str = "M10.268 21a2 2 0 0 0 3.464 0 M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326";
const I_HASH: &str = "M4 9h16 M4 15h16 M10 3 8 21 M16 3l-2 18";
const I_CHEVRON: &str = "m6 9 6 6 6-6";
const I_SEARCH: &str = "M21 21l-4.34-4.34 M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z";
const I_COMPOSE: &str = "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7 M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z";
const I_THREAD: &str = "M7.9 20A9 9 0 1 0 4 16.1L2 22Z";
const I_DRAFTS: &str = "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z M21.854 2.147l-10.94 10.939";
const I_SEND: &str = "M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904z M6 12h16";
const I_PLUS: &str = "M5 12h14 M12 5v14";
const I_SMILE: &str = "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M8 14s1.5 2 4 2 4-2 4-2 M9 9h.01 M15 9h.01";
const I_AT: &str = "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8";
const I_VIDEO: &str = "m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5 M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z";
const I_MIC: &str = "M12 2a3 3 0 0 1 3 3v7a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v3";
const I_HEADPHONES: &str = "M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3";
const I_FILE: &str = "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z M14 2v4a2 2 0 0 0 2 2h4";
const I_ARROW_L: &str = "M19 12H5 M12 19l-7-7 7-7";
const I_ARROW_R: &str = "M5 12h14 M12 5l7 7-7 7";

/// `text` cut with an ellipsis so it fits in `max` px.
fn fit(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16, max: f32) -> String {
    if kit::tw(ctx, text, size, weight) <= max {
        return text.to_owned();
    }
    let mut cut: String = text.to_owned();
    while !cut.is_empty() && kit::tw(ctx, &format!("{cut}…"), size, weight) > max {
        cut.pop();
    }
    format!("{}…", cut.trim_end())
}

/// The end of the draft that fits in the composer (it scrolls like a real input).
fn composer_visible_text(ctx: &FFramesContext<'_, '_>, draft: &str) -> String {
    let max = COMPOSER_W - 34.0;
    let mut chars: Vec<char> = draft.chars().collect();
    while !chars.is_empty() && kit::tw(ctx, &chars.iter().collect::<String>(), MSG_SIZE, REGULAR) > max {
        chars.remove(0);
    }
    chars.into_iter().collect()
}

/// Red count pill whose right edge is at `right`, vertically centered on `cy`. Returns its width.
fn badge<'a>(ctx: &FFramesContext<'a, '_>, count: u32, right: f32, cy: f32, ring: Option<&'static str>) -> (Svgr<'a>, f32) {
    let label = if count > 99 { "99+".to_owned() } else { count.to_string() };
    let size = 10.5;
    let w = (kit::tw(ctx, &label, size, BOLD) + 10.0).max(17.0);
    let h = 16.0;
    let x = right - w;
    let ring_rect = ring.map(|color| {
        fframes::svgr!(<rect x={x - 2.0} y={cy - h / 2.0 - 2.0} width={w + 4.0} height={h + 4.0} rx={h / 2.0 + 2.0} fill={color} />)
    });
    (
        fframes::svgr!(<g>
            {ring_rect}
            <rect x={x} y={cy - h / 2.0} width={w} height={h} rx={h / 2.0} fill={BADGE} />
            <text x={x + w / 2.0} y={cy + 3.8} text-anchor="middle" font-size={size} font-weight={BOLD} fill="#ffffff">{label}</text>
        </g>),
        w,
    )
}

// ---------- parts ----------

fn rail<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let initials: String = cast::COMPANY.split(' ').filter_map(|w| w.chars().next()).take(2).collect::<String>().to_uppercase();
    let items: Vec<Svgr> = [("Home", I_HOME), ("DMs", I_DMS), ("Activity", I_BELL)]
        .into_iter()
        .enumerate()
        .map(|(i, (label, d))| {
            let y = RAIL_ITEM_Y0 + i as f32 * RAIL_STEP;
            let active = i == 0;
            let color = if active { "#ffffff" } else { SIDE_TEXT };
            let bg = active.then(|| fframes::svgr!(<rect x="9" y={y} width="34" height="30" rx="8" fill="#ffffff" fill-opacity="0.2" />));
            let badge = (i == 2 && view.rail_activity_badge > 0).then(|| badge(ctx, view.rail_activity_badge, 47.0, y + 5.0, Some(PAGE_BG)).0);
            fframes::svgr!(<g>
                {bg}
                {icon(d, 26.0, y + 15.0, 17.0, color, 1.8)}
                <text x="26" y={y + 44.0} text-anchor="middle" font-size="10.5" font-weight={SEMIBOLD} fill={color}>{label}</text>
                {badge}
            </g>)
        })
        .collect();
    let av_y = PAGE_H - 14.0 - 30.0;
    fframes::svgr!(<g>
        <rect x="8" y={TOP_H + 8.0} width="36" height="36" rx="9" fill="#ead9ec" />
        <text x="26" y={TOP_H + 32.0} text-anchor="middle" font-size="16" font-weight={BOLD} fill="#3b0b3d">{initials}</text>
        {items}
        {kit::avatar(ctx, &cast::YOU, 11.0, av_y, 30.0, 7.0)}
        <circle cx={11.0 + 29.0} cy={av_y + 29.0} r="5" fill={PRESENCE} stroke={PAGE_BG} stroke-width="2.5" />
    </g>)
}

fn top_bar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let w = 420.0;
    let x = (PAGE_W - w) / 2.0;
    let label = format!("Search {}", cast::COMPANY);
    let label = fit(ctx, &label, 11.5, REGULAR, w - 40.0);
    fframes::svgr!(<g>
        {icon(I_ARROW_L, x - 46.0, TOP_H / 2.0, 14.0, SIDE_TEXT, 1.8)}
        {icon(I_ARROW_R, x - 22.0, TOP_H / 2.0, 14.0, SIDE_MUTED, 1.8)}
        <rect x={x} y="7" width={w} height="21" rx="6" fill="#ffffff" fill-opacity="0.13" />
        {icon(I_SEARCH, x + 14.0, TOP_H / 2.0 + 0.5, 12.0, SIDE_TEXT, 2.0)}
        <text x={x + 26.0} y="21.5" font-size="11.5" font-weight={REGULAR} fill="#e4d6e5">{label}</text>
    </g>)
}

fn sidebar<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let name = fit(ctx, cast::COMPANY, 16.0, BOLD, ROW_W - 60.0);
    let name_w = kit::tw(ctx, &name, 16.0, BOLD);
    let head_base = TOP_H + 28.0;

    let nav: Vec<Svgr> = [("Threads", I_THREAD), ("Drafts & sent", I_DRAFTS)]
        .into_iter()
        .enumerate()
        .map(|(i, (label, d))| {
            let y = NAV_Y + i as f32 * ROW_H;
            fframes::svgr!(<g>
                {icon(d, ICON_CX, y + ROW_H / 2.0, 14.0, SIDE_TEXT, 1.8)}
                <text x={ROW_TEXT_X} y={y + 17.5} font-size="13.5" font-weight={MEDIUM} fill={SIDE_TEXT}>{label}</text>
            </g>)
        })
        .collect();

    let group = |label: &'static str, y: f32| {
        fframes::svgr!(<g>
            <path d={format!("M{} {} l4 4.5 l4 -4.5 Z", ICON_CX - 4.0, y + ROW_H / 2.0 - 2.0)} fill={SIDE_MUTED} />
            <text x={ROW_TEXT_X} y={y + 17.5} font-size="13" font-weight={MEDIUM} fill={SIDE_MUTED}>{label}</text>
        </g>)
    };

    let channels: Vec<Svgr> = view
        .channels
        .iter()
        .enumerate()
        .map(|(i, channel)| {
            let y = channel_row_y(i);
            let active = *channel == view.channel;
            let unread = view.channel_unread.iter().find(|(c, _)| c == channel).map(|(_, n)| *n);
            row(ctx, y, active, channel, unread, None)
        })
        .collect();

    let dms: Vec<Svgr> = view
        .dms
        .iter()
        .enumerate()
        .map(|(i, person)| {
            let y = dm_row_y(view, i);
            let unread = view.dm_unread.iter().find(|(p, _)| p.name == person.name).map(|(_, n)| *n);
            row(ctx, y, false, person.name, unread, Some(person))
        })
        .collect();

    fframes::svgr!(<g>
        <text x={ROW_X + 8.0} y={head_base} font-size="16" font-weight={BOLD} fill="#ffffff">{name}</text>
        {icon(I_CHEVRON, ROW_X + 8.0 + name_w + 10.0, head_base - 5.0, 13.0, "#ffffff", 2.2)}
        <rect x={ROW_X + ROW_W - 28.0} y={head_base - 19.0} width="28" height="26" rx="7" fill="#ffffff" fill-opacity="0.12" />
        {icon(I_COMPOSE, ROW_X + ROW_W - 14.0, head_base - 6.0, 14.0, "#ffffff", 1.8)}
        {nav}
        {group("Channels", CHANNELS_HEAD_Y)}
        {channels}
        {group("Direct messages", dm_head_y(view))}
        {dms}
    </g>)
}

/// One sidebar row: a channel (`person` None) or a DM.
fn row<'a>(ctx: &FFramesContext<'a, '_>, y: f32, active: bool, label: &str, unread: Option<u32>, person: Option<&Person>) -> Svgr<'a> {
    let bold = unread.is_some() || active;
    let count = unread.unwrap_or(0);
    let cy = y + ROW_H / 2.0;
    let (badge_svg, badge_w) = if count > 0 && !active {
        let (svg, w) = badge(ctx, count, ROW_X + ROW_W - 8.0, cy, None);
        (Some(svg), w + 6.0)
    } else {
        (None, 0.0)
    };
    let text_fill = if active { "#3b0b3d" } else if bold { "#ffffff" } else { SIDE_TEXT };
    let weight = if bold { BOLD } else { MEDIUM };
    let max = ROW_X + ROW_W - 8.0 - badge_w - ROW_TEXT_X;
    let text = fit(ctx, label, 13.5, weight, max);
    let lead = match person {
        Some(person) => fframes::svgr!(<g>
            {kit::avatar(ctx, person, ICON_CX - 9.0, cy - 9.0, 18.0, 4.5)}
            <circle cx={ICON_CX + 8.5} cy={cy + 8.5} r="3.6" fill={PRESENCE} stroke={SIDEBAR_BG} stroke-width="1.8" />
        </g>),
        None => icon(I_HASH, ICON_CX, cy, 14.0, if active { "#3b0b3d" } else if bold { "#ffffff" } else { SIDE_TEXT }, 1.9),
    };
    let bg = active.then(|| fframes::svgr!(<rect x={ROW_X} y={y + 1.0} width={ROW_W} height={ROW_H - 2.0} rx="6" fill="#e6d4e8" />));
    fframes::svgr!(<g>
        {bg}
        {lead}
        <text x={ROW_TEXT_X} y={y + 17.5} font-size="13.5" font-weight={weight} fill={text_fill}>{text}</text>
        {badge_svg}
    </g>)
}

fn header<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let title_x = MAIN_X + 20.0;
    let base = TOP_H + 26.0;
    let title = fit(ctx, view.channel, 15.5, BOLD, 300.0);
    let title_w = kit::tw(ctx, &title, 15.5, BOLD);

    // Right side: facepile + count, huddle button, more.
    let more_cx = BOX_RIGHT - 22.0;
    let huddle_x = more_cx - 18.0 - 34.0;
    let count = view.members.to_string();
    let count_w = kit::tw(ctx, &count, 12.0, SEMIBOLD);
    let pile_w = 8.0 + 18.0 + 2.0 * 14.0 + 6.0 + count_w + 9.0;
    let pile_x = huddle_x - 8.0 - pile_w;
    let cy = TOP_H + HEADER_H / 2.0;
    let faces: Vec<Svgr> = [cast::ENGINEER, cast::SALES, cast::SUCCESS]
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let x = pile_x + 8.0 + i as f32 * 14.0;
            // Overlapped faces are too small for initials: plain color unless there is a photo.
            let face = if p.avatar.is_some() {
                kit::avatar(ctx, p, x, cy - 9.0, 18.0, 4.5)
            } else {
                fframes::svgr!(<rect x={x} y={cy - 9.0} width="18" height="18" rx="4.5" fill={p.color} />)
            };
            fframes::svgr!(<g>
                <rect x={x - 1.5} y={cy - 10.5} width="21" height="21" rx="5.5" fill={MAIN_BG} />
                {face}
            </g>)
        })
        .collect();

    let tab_y = TOP_H + HEADER_H;
    let tab1_x = title_x;
    let tab1_label_w = kit::tw(ctx, "Messages", 12.5, SEMIBOLD);
    let tab1_w = 18.0 + tab1_label_w;
    let tab2_x = tab1_x + tab1_w + 22.0;
    let tab2_w = 18.0 + kit::tw(ctx, "Files", 12.5, MEDIUM);
    let plus_x = tab2_x + tab2_w + 22.0;
    let tab_base = tab_y + 16.0;

    fframes::svgr!(<g>
        {icon(I_HASH, title_x + 7.0, base - 5.5, 15.0, "#ffffff", 2.1)}
        <text x={title_x + 18.0} y={base} font-size="15.5" font-weight={BOLD} fill="#ffffff">{title}</text>
        {icon(I_CHEVRON, title_x + 18.0 + title_w + 10.0, base - 5.0, 12.0, "#ffffff", 2.2)}

        <rect x={pile_x} y={cy - 13.0} width={pile_w} height="26" rx="7" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1" />
        {faces}
        <text x={pile_x + pile_w - 9.0 - count_w} y={cy + 4.2} font-size="12" font-weight={SEMIBOLD} fill={TEXT}>{count}</text>
        <rect x={huddle_x} y={cy - 13.0} width="34" height="26" rx="7" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1" />
        {icon(I_HEADPHONES, huddle_x + 17.0, cy, 15.0, TEXT, 1.8)}
        <circle cx={more_cx} cy={cy - 5.0} r="1.6" fill={TEXT} />
        <circle cx={more_cx} cy={cy} r="1.6" fill={TEXT} />
        <circle cx={more_cx} cy={cy + 5.0} r="1.6" fill={TEXT} />

        {icon(I_THREAD, tab1_x + 6.0, tab_base - 4.0, 12.0, "#ffffff", 2.0)}
        <text x={tab1_x + 18.0} y={tab_base} font-size="12.5" font-weight={SEMIBOLD} fill="#ffffff">"Messages"</text>
        <rect x={tab1_x - 2.0} y={tab_y + TABS_H - 2.0} width={tab1_w + 4.0} height="2" rx="1" fill="#ffffff" />
        {icon(I_FILE, tab2_x + 6.0, tab_base - 4.0, 12.0, MUTED, 2.0)}
        <text x={tab2_x + 18.0} y={tab_base} font-size="12.5" font-weight={MEDIUM} fill={MUTED}>"Files"</text>
        {icon(I_PLUS, plus_x + 6.0, tab_base - 4.0, 13.0, MUTED, 2.0)}
        <rect x={MAIN_X} y={LIST_TOP - 0.5} width={BOX_RIGHT - MAIN_X} height="0.5" fill="#ffffff" fill-opacity="0.12" />
    </g>)
}

fn message_row<'a>(ctx: &FFramesContext<'a, '_>, view: &View, slot: &Slot, index: usize) -> Option<Svgr<'a>> {
    let message = view.messages.get(index)?;
    let enter = message.enter.clamp(0.0, 1.0);
    if enter <= 0.0 || slot.height < 0.5 {
        return None;
    }
    let q = reveal(enter);
    let fade = q * q * (3.0 - 2.0 * q);
    let rise = 1.0 - (1.0 - q).powi(3);
    let scale = 0.97 + 0.03 * q + 0.018 * (std::f32::consts::PI * q).sin();
    let dy = 8.0 * (1.0 - rise);
    let h = slot.full;

    let name = fit(ctx, message.who.name, 14.5, BOLD, MSG_W - 80.0);
    let name_w = kit::tw(ctx, &name, 14.5, BOLD);
    let lines: Vec<Svgr> = slot
        .lines
        .iter()
        .enumerate()
        .map(|(l, line)| {
            fframes::svgr!(<text x={MSG_X} y={41.0 + l as f32 * LINE_H} font-size={MSG_SIZE} font-weight={REGULAR} fill={TEXT}>{line.clone()}</text>)
        })
        .collect();
    let content = fframes::svgr!(<g opacity={fade}
        transform={format!("translate({} {}) scale({scale}) translate({} {})", AV_X, slot.top + dy + h * 0.5, -AV_X, -h * 0.5)}>
        {kit::avatar(ctx, &message.who, AV_X, 8.0, AV, 8.0)}
        <text x={MSG_X} y="21" font-size="14.5" font-weight={BOLD} fill={NAME}>{name}</text>
        <text x={MSG_X + name_w + 8.0} y="21" font-size="11.5" font-weight={REGULAR} fill={MUTED}>{message.time}</text>
        {lines}
    </g>);

    let tint = message.highlight.clamp(0.0, 1.0) * fade;
    let highlight = (tint > 0.001).then(|| {
        fframes::svgr!(<rect x={MAIN_X} y={slot.top} width={BOX_RIGHT - MAIN_X} height={slot.height.max(0.5)} fill="#f2c744" fill-opacity={0.13 * tint} />)
    });

    if enter >= 1.0 {
        return Some(fframes::svgr!(<g>{highlight}{content}</g>));
    }
    let clip = format!("slack-row-clip-{index}");
    let clip_ref = format!("url(#{clip})");
    Some(fframes::svgr!(<g>
        <defs><clipPath id={clip}><rect x={MAIN_X} y={slot.top} width={BOX_RIGHT - MAIN_X} height={slot.height.max(0.5)} /></clipPath></defs>
        {highlight}
        <g clip-path={clip_ref}>{content}</g>
    </g>))
}

fn message_list<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let slots = layout(ctx, view);
    let center_x = (MAIN_X + BOX_RIGHT) / 2.0;
    let parts: Vec<Svgr> = slots
        .iter()
        .filter(|slot| slot.top + slot.height > LIST_TOP && slot.top < LIST_BOTTOM && slot.height >= 0.5)
        .filter_map(|slot| match slot.item {
            Item::Message(i) => message_row(ctx, view, slot, i),
            Item::Intro => {
                let line = format!("This is the very beginning of the #{} channel.", view.channel);
                let line = fit(ctx, &line, 13.0, REGULAR, MSG_W + AV + 10.0);
                let title = fit(ctx, view.channel, 22.0, BOLD, 400.0);
                Some(fframes::svgr!(<g>
                    {icon(I_HASH, AV_X + 10.0, slot.top + 35.0 - 8.0, 20.0, "#ffffff", 2.3)}
                    <text x={AV_X + 26.0} y={slot.top + 35.0} font-size="22" font-weight={BOLD} fill="#ffffff">{title}</text>
                    <text x={AV_X} y={slot.top + 60.0} font-size="13" font-weight={REGULAR} fill={MUTED}>{line}</text>
                </g>))
            }
            Item::Day => {
                let label_w = kit::tw(ctx, "Today", 11.5, SEMIBOLD);
                let w = label_w + 34.0;
                let cy = slot.top + slot.height / 2.0;
                Some(fframes::svgr!(<g opacity={kit::smooth(slot.height, 16.0, DAY_H)}>
                    <rect x={MAIN_X + 16.0} y={cy - 0.5} width={BOX_RIGHT - MAIN_X - 32.0} height="1" fill="#ffffff" fill-opacity="0.1" />
                    <rect x={center_x - w / 2.0} y={cy - 12.0} width={w} height="24" rx="12" fill={MAIN_BG} stroke="#ffffff" stroke-opacity="0.16" stroke-width="1" />
                    <text x={center_x - w / 2.0 + 13.0} y={cy + 4.0} font-size="11.5" font-weight={SEMIBOLD} fill={TEXT}>"Today"</text>
                    {icon(I_CHEVRON, center_x + w / 2.0 - 13.0, cy + 0.5, 10.0, TEXT, 2.2)}
                </g>))
            }
            Item::NewDivider(i) => {
                let fade = view.messages.get(i).map(|m| reveal(m.enter)).unwrap_or(1.0);
                let cy = slot.top + slot.height / 2.0;
                let label_w = kit::tw(ctx, "New", 10.5, BOLD);
                let w = label_w + 12.0;
                let right = BOX_RIGHT - 16.0;
                Some(fframes::svgr!(<g opacity={fade}>
                    <rect x={MAIN_X + 16.0} y={cy - 0.5} width={right - w - MAIN_X - 16.0} height="1" fill={BADGE} />
                    <rect x={right - w} y={cy - 8.0} width={w} height="16" rx="4" fill={BADGE} />
                    <text x={right - w / 2.0} y={cy + 3.8} text-anchor="middle" font-size="10.5" font-weight={BOLD} fill="#ffffff">"New"</text>
                </g>))
            }
        })
        .collect();
    fframes::svgr!(<g>
        <defs>
            <clipPath id="slack-list-clip"><rect x={MAIN_X} y={LIST_TOP} width={BOX_RIGHT - MAIN_X} height={LIST_BOTTOM - LIST_TOP} /></clipPath>
            <linearGradient id="slack-list-fade" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color={MAIN_BG} stop-opacity="1" />
                <stop offset="1" stop-color={MAIN_BG} stop-opacity="0" />
            </linearGradient>
        </defs>
        <g clip-path="url(#slack-list-clip)">{parts}</g>
        <rect x={MAIN_X} y={LIST_TOP} width={BOX_RIGHT - MAIN_X} height="26" fill="url(#slack-list-fade)" />
    </g>)
}

fn composer<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let active = !view.draft.is_empty();
    let focused = active || view.caret;
    let (tx, ty) = COMPOSER_TEXT;
    let text = if active {
        let shown = composer_visible_text(ctx, &view.draft);
        fframes::svgr!(<text x={tx} y={ty} font-size={MSG_SIZE} font-weight={REGULAR} fill="#e8e8e8">{shown}</text>)
    } else {
        let placeholder = fit(ctx, &format!("Message #{}", view.channel), MSG_SIZE, REGULAR, COMPOSER_W - 34.0);
        fframes::svgr!(<text x={tx} y={ty} font-size={MSG_SIZE} font-weight={REGULAR} fill="#86878a">{placeholder}</text>)
    };
    let caret = view.caret.then(|| {
        let (cx, _) = caret_point(ctx, view);
        fframes::svgr!(<rect x={cx} y={ty - 14.0} width="1.5" height="18" fill="#e8e8e8" />)
    });
    let icon_color = "#9a9b9e";
    let send_icon_color = if active { "#ffffff" } else { "#6b6c6f" };
    let send_bg = active.then(|| {
        fframes::svgr!(<g>
            <rect x={SEND_X} y={TOOLBAR_CY - 12.0} width="46" height="24" rx="5" fill={SEND_GREEN} />
            <rect x={SEND_X + 30.0} y={TOOLBAR_CY - 7.0} width="1" height="14" fill="#ffffff" fill-opacity="0.35" />
        </g>)
    });
    let send_div = (!active).then(|| fframes::svgr!(<rect x={SEND_X + 30.0} y={TOOLBAR_CY - 7.0} width="1" height="14" fill="#ffffff" fill-opacity="0.14" />));
    let x0 = COMPOSER_X + 22.0;
    fframes::svgr!(<g>
        <rect x={COMPOSER_X} y={COMPOSER_Y} width={COMPOSER_W} height={COMPOSER_H} rx="8" fill="#222529"
            stroke={if focused { "#8a8b8e" } else { "#4c4d50" }} stroke-width="1" />
        {text}
        {caret}
        <circle cx={x0} cy={TOOLBAR_CY} r="10" fill="#ffffff" fill-opacity="0.1" />
        {icon(I_PLUS, x0, TOOLBAR_CY, 13.0, "#d1d2d3", 2.0)}
        <text x={x0 + 28.0} y={TOOLBAR_CY + 4.5} text-anchor="middle" font-size="12.5" font-weight={SEMIBOLD} fill={icon_color}>"Aa"</text>
        {icon(I_SMILE, x0 + 56.0, TOOLBAR_CY, 15.0, icon_color, 1.8)}
        {icon(I_AT, x0 + 82.0, TOOLBAR_CY, 15.0, icon_color, 1.8)}
        <rect x={x0 + 100.0} y={TOOLBAR_CY - 8.0} width="1" height="16" fill="#ffffff" fill-opacity="0.14" />
        {icon(I_VIDEO, x0 + 120.0, TOOLBAR_CY, 16.0, icon_color, 1.8)}
        {icon(I_MIC, x0 + 146.0, TOOLBAR_CY, 15.0, icon_color, 1.8)}
        {send_bg}
        {send_div}
        {icon(I_SEND, SEND_BUTTON.0, TOOLBAR_CY, 14.0, send_icon_color, 1.9)}
        {icon(I_CHEVRON, SEND_X + 38.5, TOOLBAR_CY, 11.0, send_icon_color, 2.2)}
    </g>)
}

fn typing_line<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Option<Svgr<'a>> {
    let person = view.typing?;
    let show = view.typing_show.clamp(0.0, 1.0);
    if show <= 0.0 {
        return None;
    }
    let name = fit(ctx, person.first(), 11.5, BOLD, 200.0);
    let name_w = kit::tw(ctx, &name, 11.5, BOLD);
    let y = BOX_BOTTOM - 6.0;
    let x = COMPOSER_X + 2.0;
    Some(fframes::svgr!(<g opacity={show} transform={format!("translate(0 {})", 3.0 * (1.0 - show))}>
        <text x={x} y={y} font-size="11.5" font-weight={BOLD} fill={TEXT}>{name}</text>
        <text x={x + name_w + 3.5} y={y} font-size="11.5" font-weight={REGULAR} fill={MUTED}>"is typing…"</text>
    </g>))
}

pub fn render<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let box_w = BOX_RIGHT - SIDEBAR_X;
    let box_h = BOX_BOTTOM - TOP_H;
    fframes::svgr!(<g font-family={SANS}>
        <defs><clipPath id="slack-box-clip"><rect x={SIDEBAR_X} y={TOP_H} width={box_w} height={box_h} rx="8" /></clipPath></defs>
        <rect width={PAGE_W} height={PAGE_H} fill={PAGE_BG} />
        {top_bar(ctx)}
        {rail(ctx, view)}
        <g clip-path="url(#slack-box-clip)">
            <rect x={SIDEBAR_X} y={TOP_H} width={SIDEBAR_W} height={box_h} fill={SIDEBAR_BG} />
            <rect x={MAIN_X} y={TOP_H} width={BOX_RIGHT - MAIN_X} height={box_h} fill={MAIN_BG} />
            <rect x={MAIN_X} y={TOP_H} width="0.75" height={box_h} fill="#ffffff" fill-opacity="0.1" />
            {sidebar(ctx, view)}
            {message_list(ctx, view)}
            {header(ctx, view)}
            {composer(ctx, view)}
            {typing_line(ctx, view)}
        </g>
        <rect x={SIDEBAR_X + 0.5} y={TOP_H + 0.5} width={box_w - 1.0} height={box_h - 1.0} rx="8" fill="none" stroke="#ffffff" stroke-opacity="0.1" stroke-width="1" />
    </g>)
}
