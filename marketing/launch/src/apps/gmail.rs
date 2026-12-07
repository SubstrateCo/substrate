//! Gmail wireframe (dark theme), drawn as the PAGE of a browser tab: `PAGE_W` x `PAGE_H`,
//! origin at the page's top-left.
//!
//! `View` fields (all the director needs):
//! - `screen`: `Inbox`, `Search` (results for `query`) or `Thread` (the opened story mail).
//! - `query`: text in the search field, already cut by the caller (`kit::typed`).
//! - `search_focus`: focused search field (lighter field, shadow, caret after `query`).
//! - `results`: 0 to 1 on the `Search` screen: the inbox fades out, the result rows slide in
//!   one after another. 0 still shows the inbox (use it while the query is typed).
//! - `hover`: hovered row (raised row with hover actions). On `Inbox` it indexes the base
//!   inbox rows (0 is the story mail), on `Search` the result rows (0 is the story mail).
//! - `open`: 0 to 1 on the `Thread` screen: the list below fades out and the thread slides
//!   in. The list below is the search results when `query` is not empty, else the inbox.
//! - `unread`: the unread count next to "Inbox" in the left nav.
//! - `new_rows`: 0 to [`NEW_MAX`] new unread rows. Each whole step slides one new mail in
//!   at the top of the inbox and pushes the other rows down.
//!
//! Anchors (page coordinates): [`SEARCH_TEXT`] (where the query text starts),
//! [`story_result_center`] (the story row in the search results), [`BACK`] (thread back
//! arrow), [`COMPOSE`] (center of the Compose button).
use crate::cast::{self, Person};
use crate::kit::{self, BOLD, MEDIUM, PAGE_H, PAGE_W, REGULAR, SANS};
use fframes::{FFramesContext, Svgr};

/// The client contact who writes the story mail. Not part of the team, so not in `cast`.
pub const CLIENT_CONTACT: &str = "Dale Whitfield";
const CLIENT_PERSON: Person = Person { name: CLIENT_CONTACT, role: "Client", avatar: None, color: "#1e8e5a" };

/// Most new rows that `new_rows` can slide in.
pub const NEW_MAX: usize = 4;

/// Start of the search field text (x, text vertical center y).
pub const SEARCH_TEXT: (f32, f32) = (SEARCH_X + 56.0, TOP_CY);
/// Center of the back arrow on the thread screen.
pub const BACK: (f32, f32) = (PANEL_X + 28.0, TOOLBAR_CY);
/// Center of the Compose button.
pub const COMPOSE: (f32, f32) = (12.0 + COMPOSE_W / 2.0, 76.0 + 26.0);

/// Center of result row `index` on the search screen (0 is the story mail).
pub fn result_center(index: usize) -> (f32, f32) {
    (PANEL_X + PANEL_W / 2.0, ROWS_Y + index as f32 * ROW_H + ROW_H / 2.0)
}

/// Center of the story row in the search results.
pub fn story_result_center() -> (f32, f32) {
    result_center(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Screen {
    Inbox,
    Search,
    Thread,
}

#[derive(Debug, Clone)]
pub struct View {
    pub screen: Screen,
    pub query: String,
    pub search_focus: bool,
    pub results: f32,
    pub hover: Option<usize>,
    pub open: f32,
    pub unread: u32,
    pub new_rows: f32,
}

impl Default for View {
    fn default() -> Self {
        Self {
            screen: Screen::Inbox,
            query: String::new(),
            search_focus: false,
            results: 0.0,
            hover: None,
            open: 0.0,
            unread: 12,
            new_rows: 0.0,
        }
    }
}

/// The search query of the story: the client's first word in lowercase ("northwind").
pub fn story_query() -> String {
    first_word(cast::CLIENT_TALK).to_lowercase()
}

/// Subject of the story mail.
pub fn story_subject() -> String {
    let full = format!("Re: SSO pricing for {}", cast::CLIENT_TALK);
    if full.chars().count() > 44 { format!("Re: SSO pricing for {}", first_word(cast::CLIENT_TALK)) } else { full }
}

/// First body line of the story mail.
pub const STORY_LINE_1: &str = "Thanks for the call today. Could you send the SSO pricing for 120 seats?";
const STORY_LINE_2: &str = "We would like to start the rollout next month.";

fn first_word(text: &str) -> &str {
    text.split(' ').next().unwrap_or(text)
}

fn client_address() -> String {
    let first = first_word(CLIENT_CONTACT).to_lowercase();
    let domain: String = cast::CLIENT_TALK.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    format!("<{first}@{domain}.com>")
}

// ---------------------------------------------------------------- layout and palette

const TOP_CY: f32 = 32.0;
const SEARCH_X: f32 = 236.0;
const SEARCH_W: f32 = 540.0;
const SEARCH_H: f32 = 46.0;
const COMPOSE_W: f32 = 142.0;
const NAV_W: f32 = 184.0;

const PANEL_X: f32 = 192.0;
const PANEL_Y: f32 = 64.0;
const PANEL_W: f32 = PAGE_W - PANEL_X - 16.0;
const PANEL_H: f32 = PAGE_H - PANEL_Y - 14.0;
const PANEL_R: f32 = 16.0;
const TOOLBAR_CY: f32 = PANEL_Y + 24.0;
const TABS_Y: f32 = PANEL_Y + 48.0;
const ROWS_Y: f32 = TABS_Y + 48.0;
const ROW_H: f32 = 40.0;
const RIGHT: f32 = PANEL_X + PANEL_W - 24.0;

const BG: &str = "#16171a";
const PANEL: &str = "#202124";
const ROW_UNREAD: &str = "#2a2b2f";
const ROW_HOVER: &str = "#36373c";
const FIELD: &str = "#2a2b2f";
const FIELD_FOCUS: &str = "#3a3b40";
const TEXT: &str = "#e8eaed";
const TEXT_2: &str = "#bdc1c6";
const MUTED: &str = "#9aa0a6";
const ICON: &str = "#bdc1c6";
const BLUE: &str = "#8ab4f8";
const NAV_ACTIVE: &str = "#0b3a5c";
const NAV_ACTIVE_TEXT: &str = "#d3e3fd";
const COMPOSE_FILL: &str = "#c2e7ff";
const COMPOSE_TEXT: &str = "#001d35";
const STAR: &str = "#fdd663";
const HIGHLIGHT: &str = "#fdd663";

const ROW_SIZE: f32 = 13.5;
const META_SIZE: f32 = 12.0;

// ---------------------------------------------------------------- icons (lucide style, 24 grid)

const I_MENU: &str = "M4 6h16M4 12h16M4 18h16";
const I_SEARCH: &str = "M18 11a7 7 0 1 1-14 0a7 7 0 1 1 14 0Z M21 21l-4.3-4.3";
const I_TUNE: &str = "M21 5h-8M9 5H3M21 12h-10M7 12H3M21 19h-6M11 19H3M11 3v4M9 10v4M13 17v4";
const I_HELP: &str = "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0Z M9.3 9.3a2.8 2.8 0 0 1 5.4 1c0 1.8-2.7 2.5-2.7 2.5M12 16.6v.4";
const I_SETTINGS: &str = "M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0Z M19 12a7 7 0 1 1-14 0a7 7 0 1 1 14 0Z M12 2v3M12 19v3M2 12h3M19 12h3";
const I_PENCIL: &str = "M20.2 7.8a2.5 2.5 0 0 0-3.6-3.6L4.5 16.3 3.5 20.5l4.2-1z M15 5.5l3.5 3.5";
const I_INBOX: &str = "M22 12h-6l-2 3h-4l-2-3H2 M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z";
const I_STAR: &str = "M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z";
const I_CLOCK: &str = "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0Z M12 7v5l3.5 2";
const I_SEND: &str = "M3 3.5l18 8.5-18 8.5 3-8.5z M6 12h7";
const I_FILE: &str = "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5";
const I_CHEVRON_DOWN: &str = "M6 9l6 6 6-6";
const I_CHEVRON_LEFT: &str = "M15 18l-6-6 6-6";
const I_CHEVRON_RIGHT: &str = "M9 18l6-6-6-6";
const I_REFRESH: &str = "M20 12a8 8 0 1 1-2.6-5.9L20 8.5 M20 3.5v5h-5";
const I_MORE: &str = "M12 4.75v.5M12 11.75v.5M12 18.75v.5";
const I_TAG: &str = "M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z M7.5 7.5h.01";
const I_USERS: &str = "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0a4 4 0 1 1 8 0Z M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8";
const I_ARROW_LEFT: &str = "M12 19l-7-7 7-7 M19 12H5";
const I_ARCHIVE: &str = "M3 4h18v4H3z M5 8v11a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8 M10 12h4";
const I_TRASH: &str = "M3 6h18 M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6 M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2";
const I_MAIL: &str = "M4 4.5h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z M22 7l-10 6.5L2 7";
const I_REPLY: &str = "M9 17l-5-5 5-5 M20 18v-2a4 4 0 0 0-4-4H4";
const I_FORWARD: &str = "M15 17l5-5-5-5 M4 18v-2a4 4 0 0 1 4-4h12";
const I_X: &str = "M17 7L7 17M7 7l10 10";
const I_PLUS: &str = "M12 5v14M5 12h14";

/// An icon whose stroke stays `width` px on screen at any size.
fn icon_w<'a>(d: &str, cx: f32, cy: f32, size: f32, color: &str, width: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<path d={d.to_owned()} transform={format!("translate({} {}) scale({s})", cx - size / 2.0, cy - size / 2.0)}
        fill="none" stroke={color.to_owned()} stroke-width={width / s} stroke-linecap="round" stroke-linejoin="round" />)
}

// ---------------------------------------------------------------- small helpers

fn baseline(cy: f32, size: f32) -> f32 {
    cy + size * 0.36
}

fn ellipsize(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16, max: f32) -> String {
    if kit::tw(ctx, text, size, weight) <= max {
        return text.to_owned();
    }
    let mut chars: Vec<char> = text.chars().collect();
    while !chars.is_empty() {
        chars.pop();
        let candidate = format!("{}…", chars.iter().collect::<String>().trim_end());
        if kit::tw(ctx, &candidate, size, weight) <= max {
            return candidate;
        }
    }
    String::new()
}

fn bar<'a>(x: f32, cy: f32, w: f32, opacity: f32) -> Svgr<'a> {
    fframes::svgr!(<rect x={x} y={cy - 3.0} width={w.max(0.5)} height="6" rx="3" fill="#ffffff" fill-opacity={opacity} />)
}

/// Highlight boxes behind every match of `query` in `text` drawn at `x`.
fn highlights<'a>(ctx: &FFramesContext<'a, '_>, text: &str, query: &str, x: f32, cy: f32, size: f32, weight: u16) -> Vec<Svgr<'a>> {
    let lower = text.to_lowercase();
    let q = query.trim().to_lowercase();
    if q.is_empty() || lower.len() != text.len() {
        return Vec::new();
    }
    lower
        .match_indices(&q)
        .filter(|(start, _)| text.is_char_boundary(*start) && text.is_char_boundary(start + q.len()))
        .map(|(start, _)| {
            let before = kit::tw(ctx, &text[..start], size, weight);
            let w = kit::tw(ctx, &text[start..start + q.len()], size, weight);
            fframes::svgr!(<rect x={x + before - 1.5} y={cy - size * 0.62} width={w + 3.0} height={size * 1.24} rx="3" fill={HIGHLIGHT} fill-opacity="0.28" />)
        })
        .collect()
}

fn thousands(n: u32) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

// ---------------------------------------------------------------- mail rows

#[derive(Debug, Clone)]
enum Content {
    Real { sender: String, subject: String, snippet: String },
    /// Skeleton bars: sender width, subject width, snippet width.
    Skeleton(f32, f32, f32),
}

#[derive(Debug, Clone)]
struct Mail {
    content: Content,
    unread: bool,
    starred: bool,
    date: &'static str,
}

fn story_mail() -> Mail {
    Mail {
        content: Content::Real { sender: CLIENT_CONTACT.to_owned(), subject: story_subject(), snippet: STORY_LINE_1.to_owned() },
        unread: true,
        starred: false,
        date: "Oct 14",
    }
}

fn inbox_mails() -> Vec<Mail> {
    let skel = |a, b, c, unread, date| Mail { content: Content::Skeleton(a, b, c), unread, starred: false, date };
    vec![
        story_mail(),
        skel(96.0, 150.0, 210.0, true, "Oct 14"),
        Mail {
            content: Content::Real {
                sender: cast::FOUNDER.name.to_owned(),
                subject: "Board update draft".to_owned(),
                snippet: "Can you check the numbers before Friday? I added the hiring plan".to_owned(),
            },
            unread: false,
            starred: true,
            date: "Oct 13",
        },
        skel(110.0, 120.0, 240.0, false, "Oct 13"),
        Mail {
            content: Content::Real {
                sender: cast::SUCCESS.name.to_owned(),
                subject: "Q4 renewals".to_owned(),
                snippet: "Here is the list of accounts that renew this quarter, with owners".to_owned(),
            },
            unread: false,
            starred: false,
            date: "Oct 12",
        },
        skel(84.0, 170.0, 190.0, false, "Oct 11"),
        skel(120.0, 132.0, 230.0, false, "Oct 10"),
        skel(100.0, 156.0, 200.0, false, "Oct 9"),
    ]
}

fn result_mails() -> Vec<Mail> {
    vec![
        story_mail(),
        Mail {
            content: Content::Real {
                sender: CLIENT_CONTACT.to_owned(),
                subject: format!("{} and {}: intro call", cast::CLIENT_TALK, cast::COMPANY),
                snippet: format!("Great to meet the {} team. Sharing our notes from the call", cast::COMPANY),
            },
            unread: false,
            starred: false,
            date: "Sep 30",
        },
        Mail {
            content: Content::Real {
                sender: cast::SALES.name.to_owned(),
                subject: format!("Notes from the {} onsite", first_word(cast::CLIENT_TALK)),
                snippet: "They want SSO and audit logs before they expand to more teams".to_owned(),
            },
            unread: false,
            starred: false,
            date: "Sep 22",
        },
    ]
}

fn new_mail(j: usize) -> Mail {
    const SIZES: [(f32, f32, f32); 4] = [(104.0, 168.0, 200.0), (88.0, 140.0, 236.0), (116.0, 182.0, 180.0), (96.0, 128.0, 220.0)];
    let (a, b, c) = SIZES[j % SIZES.len()];
    Mail { content: Content::Skeleton(a, b, c), unread: true, starred: false, date: "" }
}

/// One mail row with its top at `y`. `fresh` 0 to 1 tints a just-arrived row.
fn mail_row<'a>(ctx: &FFramesContext<'a, '_>, mail: &Mail, y: f32, hover: bool, query: &str, fresh: f32) -> Svgr<'a> {
    let cy = y + ROW_H / 2.0;
    let fill = if hover { ROW_HOVER } else if mail.unread { ROW_UNREAD } else { PANEL };
    let shadow = hover.then(|| {
        fframes::svgr!(<g>
            <rect x={PANEL_X} y={y + 1.0} width={PANEL_W} height={ROW_H} fill="#000000" fill-opacity="0.35" />
            <rect x={PANEL_X} y={y + 2.5} width={PANEL_W} height={ROW_H} fill="#000000" fill-opacity="0.18" />
        </g>)
    });
    let tint = (fresh > 0.01).then(|| fframes::svgr!(<rect x={PANEL_X} y={y} width={PANEL_W} height={ROW_H} fill={BLUE} fill-opacity={fresh * 0.10} />));
    let weight = if mail.unread { BOLD } else { REGULAR };
    let ink = if mail.unread { TEXT } else { TEXT_2 };
    let sender_x = PANEL_X + 80.0;
    let subject_x = PANEL_X + 276.0;
    let date_w = if mail.date.is_empty() { 0.0 } else { kit::tw(ctx, mail.date, META_SIZE, weight) };
    // Hover actions take the date's place and need more room.
    let content_end = if hover { RIGHT - 4.0 * 32.0 - 16.0 } else { RIGHT - 64.0 };
    let body: Svgr = match &mail.content {
        Content::Real { sender, subject, snippet } => {
            let sender_text = ellipsize(ctx, sender, ROW_SIZE, weight, subject_x - sender_x - 20.0);
            let subject_text = ellipsize(ctx, subject, ROW_SIZE, weight, content_end - subject_x);
            let subject_w = kit::tw(ctx, &subject_text, ROW_SIZE, weight);
            let dash = " - ";
            let snippet_x = subject_x + subject_w + kit::tw(ctx, dash, ROW_SIZE, REGULAR);
            let room = content_end - snippet_x;
            let snippet_text = if room > 40.0 { ellipsize(ctx, snippet, ROW_SIZE, REGULAR, room) } else { String::new() };
            let marks_subject = highlights(ctx, &subject_text, query, subject_x, cy, ROW_SIZE, weight);
            let marks_snippet = highlights(ctx, &snippet_text, query, snippet_x, cy, ROW_SIZE, REGULAR);
            let snippet_el = (!snippet_text.is_empty()).then(|| {
                fframes::svgr!(<g>
                    <text x={subject_x + subject_w} y={baseline(cy, ROW_SIZE)} font-size={ROW_SIZE} font-weight={REGULAR} fill={MUTED}>{dash}</text>
                    <text x={snippet_x} y={baseline(cy, ROW_SIZE)} font-size={ROW_SIZE} font-weight={REGULAR} fill={MUTED}>{snippet_text}</text>
                </g>)
            });
            fframes::svgr!(<g>
                {marks_subject}
                {marks_snippet}
                <text x={sender_x} y={baseline(cy, ROW_SIZE)} font-size={ROW_SIZE} font-weight={weight} fill={ink}>{sender_text}</text>
                <text x={subject_x} y={baseline(cy, ROW_SIZE)} font-size={ROW_SIZE} font-weight={weight} fill={ink}>{subject_text}</text>
                {snippet_el}
            </g>)
        }
        Content::Skeleton(a, b, c) => {
            let strong = if mail.unread { 0.24 } else { 0.11 };
            fframes::svgr!(<g>
                {bar(sender_x, cy, *a, strong)}
                {bar(subject_x, cy, *b, strong)}
                {bar(subject_x + b + 12.0, cy, (*c).min(content_end - subject_x - b - 12.0), 0.08)}
            </g>)
        }
    };
    let star = if mail.starred {
        fframes::svgr!(<path d={I_STAR} transform={format!("translate({} {}) scale({})", PANEL_X + 56.0 - 8.5, cy - 8.5, 17.0 / 24.0)}
            fill={STAR} stroke={STAR} stroke-width="2.2" stroke-linejoin="round" />)
    } else {
        icon_w(I_STAR, PANEL_X + 56.0, cy, 17.0, "#7a7f85", 1.4)
    };
    let right: Svgr = if hover {
        let icons: Vec<Svgr> = [I_ARCHIVE, I_TRASH, I_MAIL, I_CLOCK]
            .iter()
            .enumerate()
            .map(|(i, d)| icon_w(d, RIGHT - 9.0 - (3 - i) as f32 * 32.0, cy, 18.0, ICON, 1.5))
            .collect();
        fframes::svgr!(<g>{icons}</g>)
    } else if date_w > 0.0 {
        fframes::svgr!(<text x={RIGHT} y={baseline(cy, META_SIZE)} text-anchor="end" font-size={META_SIZE} font-weight={weight}
            fill={if mail.unread { TEXT } else { MUTED }}>{mail.date}</text>)
    } else {
        // A just-arrived mail shows a time; keep it a quiet bar.
        bar(RIGHT - 34.0, cy, 34.0, if mail.unread { 0.24 } else { 0.11 })
    };
    fframes::svgr!(<g>
        {shadow}
        <rect x={PANEL_X} y={y} width={PANEL_W} height={ROW_H} fill={fill} />
        {tint}
        <rect x={PANEL_X} y={y + ROW_H - 0.5} width={PANEL_W} height="0.5" fill="#ffffff" fill-opacity="0.07" />
        <rect x={PANEL_X + 20.0} y={cy - 7.5} width="15" height="15" rx="2.5" fill="none" stroke="#7a7f85" stroke-width="1.5" />
        {star}
        {body}
        {right}
    </g>)
}

// ---------------------------------------------------------------- page parts

fn glyph<'a>(x: f32, cy: f32) -> Svgr<'a> {
    // Original envelope mark: a closed red envelope with a three-color stripe below.
    let (w, h) = (26.0, 18.0);
    let (l, t) = (x, cy - h / 2.0 - 2.0);
    let b = t + h;
    let seg = w / 3.0;
    fframes::svgr!(<g>
        <rect x={l} y={t} width={w} height={h} rx="3.5" fill="none" stroke="#ea4335" stroke-width="2.4" />
        <path d={format!("M{} {} L{} {} L{} {}", l + 2.5, t + 3.0, x + w / 2.0, t + 10.0, l + w - 2.5, t + 3.0)} fill="none" stroke="#ea4335" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
        <rect x={l} y={b + 3.0} width={seg - 1.5} height="3" rx="1.5" fill="#4285f4" />
        <rect x={l + seg + 0.75} y={b + 3.0} width={seg - 1.5} height="3" rx="1.5" fill="#fbbc04" />
        <rect x={l + 2.0 * seg + 1.5} y={b + 3.0} width={seg - 1.5} height="3" rx="1.5" fill="#34a853" />
    </g>)
}

fn top_bar<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let focus = view.search_focus;
    let field_y = TOP_CY - SEARCH_H / 2.0;
    let shadow = focus.then(|| {
        fframes::svgr!(<g>
            <rect x={SEARCH_X - 1.0} y={field_y + 2.0} width={SEARCH_W + 2.0} height={SEARCH_H} rx={SEARCH_H / 2.0} fill="#000000" fill-opacity="0.45" />
            <rect x={SEARCH_X - 3.0} y={field_y + 4.0} width={SEARCH_W + 6.0} height={SEARCH_H} rx={SEARCH_H / 2.0} fill="#000000" fill-opacity="0.2" />
        </g>)
    });
    let (text_x, _) = SEARCH_TEXT;
    let max_text = SEARCH_W - 56.0 - 56.0;
    let shown = if view.query.is_empty() { String::new() } else { ellipsize(ctx, &view.query, 15.0, REGULAR, max_text) };
    let label = if shown.is_empty() {
        fframes::svgr!(<text x={text_x} y={baseline(TOP_CY, 15.0)} font-size="15" font-weight={REGULAR} fill={MUTED}>"Search mail"</text>)
    } else {
        fframes::svgr!(<text x={text_x} y={baseline(TOP_CY, 15.0)} font-size="15" font-weight={REGULAR} fill={TEXT}>{shown.clone()}</text>)
    };
    let caret = focus.then(|| {
        let x = text_x + kit::tw(ctx, &shown, 15.0, REGULAR) + 1.0;
        fframes::svgr!(<rect x={x} y={TOP_CY - 10.0} width="1.5" height="20" fill={TEXT} />)
    });
    let clear = (!view.query.is_empty()).then(|| icon_w(I_X, SEARCH_X + SEARCH_W - 64.0, TOP_CY, 20.0, ICON, 1.6));
    let dots: Vec<Svgr> = (0..9)
        .map(|i| {
            let (c, r) = ((i % 3) as f32, (i / 3) as f32);
            fframes::svgr!(<circle cx={892.0 - 6.0 + c * 6.0} cy={TOP_CY - 6.0 + r * 6.0} r="1.7" fill={ICON} />)
        })
        .collect();
    fframes::svgr!(<g>
        {icon_w(I_MENU, 32.0, TOP_CY, 22.0, ICON, 1.7)}
        {glyph(64.0, TOP_CY)}
        <text x="102" y={baseline(TOP_CY, 21.0)} font-size="21" font-weight={REGULAR} fill={TEXT_2}>"Gmail"</text>
        {shadow}
        <rect x={SEARCH_X} y={field_y} width={SEARCH_W} height={SEARCH_H} rx={SEARCH_H / 2.0} fill={if focus { FIELD_FOCUS } else { FIELD }} />
        {icon_w(I_SEARCH, SEARCH_X + 28.0, TOP_CY, 20.0, ICON, 1.7)}
        {label}
        {caret}
        {clear}
        {icon_w(I_TUNE, SEARCH_X + SEARCH_W - 28.0, TOP_CY, 20.0, ICON, 1.6)}
        {icon_w(I_HELP, 820.0, TOP_CY, 21.0, ICON, 1.6)}
        {icon_w(I_SETTINGS, 856.0, TOP_CY, 21.0, ICON, 1.6)}
        {dots}
        {kit::avatar(ctx, &cast::YOU, 932.0, TOP_CY - 16.0, 32.0, 16.0)}
    </g>)
}

fn nav<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let inbox_active = match view.screen {
        Screen::Inbox => true,
        Screen::Search => false,
        Screen::Thread => view.query.is_empty(),
    };
    let items: [(&str, &str); 6] = [
        (I_INBOX, "Inbox"),
        (I_STAR, "Starred"),
        (I_CLOCK, "Snoozed"),
        (I_SEND, "Sent"),
        (I_FILE, "Drafts"),
        (I_CHEVRON_DOWN, "More"),
    ];
    let top = 144.0;
    let rows: Vec<Svgr> = items
        .iter()
        .enumerate()
        .map(|(i, (d, label))| {
            let y = top + i as f32 * 32.0;
            let cy = y + 16.0;
            let active = i == 0 && inbox_active;
            let bold = i == 0 && view.unread > 0;
            let color = if active { NAV_ACTIVE_TEXT } else { TEXT_2 };
            let weight = if bold { BOLD } else { REGULAR };
            let pill = active.then(|| {
                fframes::svgr!(<path d={format!("M0 {y} H{} a16 16 0 0 1 0 32 H0 Z", NAV_W - 16.0)} fill={NAV_ACTIVE} />)
            });
            let count = (i == 0 && view.unread > 0).then(|| {
                fframes::svgr!(<text x={NAV_W - 18.0} y={baseline(cy, 12.5)} text-anchor="end" font-size="12.5" font-weight={BOLD} fill={color}>{thousands(view.unread)}</text>)
            });
            fframes::svgr!(<g>
                {pill}
                {icon_w(d, 36.0, cy, 18.0, color, 1.6)}
                <text x="68" y={baseline(cy, 14.0)} font-size="14" font-weight={weight} fill={color}>{*label}</text>
                {count}
            </g>)
        })
        .collect();
    let labels_y = top + 6.0 * 32.0 + 30.0;
    let label_rows: Vec<Svgr> = [72.0_f32, 96.0, 58.0]
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let cy = labels_y + 32.0 + i as f32 * 32.0;
            fframes::svgr!(<g>
                <rect x="29" y={cy - 6.0} width="14" height="12" rx="2.5" fill="none" stroke="#7a7f85" stroke-width="1.5" />
                {bar(68.0, cy, *w, 0.11)}
            </g>)
        })
        .collect();
    let compose_label_x = 12.0 + 54.0;
    let _ = ctx;
    fframes::svgr!(<g>
        <rect x="12" y="76" width={COMPOSE_W} height="52" rx="16" fill={COMPOSE_FILL} />
        {icon_w(I_PENCIL, 12.0 + 30.0, 102.0, 20.0, COMPOSE_TEXT, 1.8)}
        <text x={compose_label_x} y={baseline(102.0, 14.5)} font-size="14.5" font-weight={MEDIUM} fill={COMPOSE_TEXT}>"Compose"</text>
        {rows}
        <text x="28" y={baseline(labels_y, 14.0)} font-size="14" font-weight={MEDIUM} fill={TEXT_2}>"Labels"</text>
        {icon_w(I_PLUS, NAV_W - 26.0, labels_y, 18.0, ICON, 1.6)}
        {label_rows}
    </g>)
}

fn list_toolbar<'a>(ctx: &FFramesContext<'a, '_>, count: &str) -> Svgr<'a> {
    let cy = TOOLBAR_CY;
    let count_end = RIGHT - 70.0;
    let _ = ctx;
    fframes::svgr!(<g>
        <rect x={PANEL_X + 20.0} y={cy - 7.5} width="15" height="15" rx="2.5" fill="none" stroke="#7a7f85" stroke-width="1.5" />
        {icon_w(I_CHEVRON_DOWN, PANEL_X + 45.0, cy, 12.0, "#7a7f85", 1.4)}
        {icon_w(I_REFRESH, PANEL_X + 80.0, cy, 18.0, ICON, 1.6)}
        {icon_w(I_MORE, PANEL_X + 114.0, cy, 18.0, ICON, 2.6)}
        <text x={count_end} y={baseline(cy, META_SIZE)} text-anchor="end" font-size={META_SIZE} font-weight={REGULAR} fill={MUTED}>{count.to_owned()}</text>
        {icon_w(I_CHEVRON_LEFT, RIGHT - 46.0, cy, 18.0, "#6b7075", 1.6)}
        {icon_w(I_CHEVRON_RIGHT, RIGHT - 10.0, cy, 18.0, ICON, 1.6)}
    </g>)
}

fn tabs<'a>() -> Svgr<'a> {
    let items = [(I_INBOX, "Primary"), (I_TAG, "Promotions"), (I_USERS, "Social")];
    let tab_w = 232.0;
    let cy = TABS_Y + 24.0;
    let parts: Vec<Svgr> = items
        .iter()
        .enumerate()
        .map(|(i, (d, label))| {
            let x = PANEL_X + i as f32 * tab_w;
            let active = i == 0;
            let color = if active { BLUE } else { TEXT_2 };
            fframes::svgr!(<g>
                {icon_w(d, x + 34.0, cy, 18.0, color, 1.6)}
                <text x={x + 60.0} y={baseline(cy, 14.0)} font-size="14" font-weight={MEDIUM} fill={color}>{*label}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <rect x={PANEL_X} y={ROWS_Y - 0.5} width={PANEL_W} height="0.5" fill="#ffffff" fill-opacity="0.09" />
        {parts}
        <rect x={PANEL_X + 12.0} y={ROWS_Y - 3.0} width={tab_w - 24.0} height="3" rx="1.5" fill={BLUE} />
    </g>)
}

fn search_chips<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let items: [(&str, bool); 5] = [("From", true), ("Any time", true), ("Has attachment", false), ("To", true), ("Is unread", false)];
    let cy = TABS_Y + 22.0;
    let mut x = PANEL_X + 20.0;
    let mut parts: Vec<Svgr> = Vec::new();
    for (label, menu) in items {
        let text_w = kit::tw(ctx, label, 12.5, MEDIUM);
        let w = 14.0 + text_w + if menu { 24.0 } else { 14.0 };
        let chevron = menu.then(|| icon_w(I_CHEVRON_DOWN, x + 14.0 + text_w + 11.0, cy, 13.0, TEXT_2, 1.5));
        parts.push(fframes::svgr!(<g>
            <rect x={x} y={cy - 14.0} width={w} height="28" rx="8" fill="none" stroke="#5f6368" stroke-width="1" />
            <text x={x + 14.0} y={baseline(cy, 12.5)} font-size="12.5" font-weight={MEDIUM} fill={TEXT_2}>{label}</text>
            {chevron}
        </g>));
        x += w + 8.0;
    }
    parts.push(fframes::svgr!(<text x={x + 8.0} y={baseline(cy, 12.5)} font-size="12.5" font-weight={MEDIUM} fill={BLUE}>"Advanced search"</text>));
    fframes::svgr!(<g>
        <rect x={PANEL_X} y={ROWS_Y - 0.5} width={PANEL_W} height="0.5" fill="#ffffff" fill-opacity="0.09" />
        {parts}
    </g>)
}

fn inbox_list<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let n = view.new_rows.clamp(0.0, NEW_MAX as f32);
    let hover = if view.screen == Screen::Inbox { view.hover } else { None };
    let mut rows: Vec<Svgr> = inbox_mails()
        .iter()
        .enumerate()
        .map(|(i, mail)| mail_row(ctx, mail, ROWS_Y + (n + i as f32) * ROW_H, hover == Some(i), "", 0.0))
        .collect();
    for j in 0..NEW_MAX {
        let p = (n - j as f32).clamp(0.0, 1.0);
        if p <= 0.0 {
            continue;
        }
        let pos = n - j as f32 - 1.0;
        let fresh = (2.0 - (n - j as f32)).clamp(0.0, 1.0);
        rows.push(fframes::svgr!(<g opacity={p}>{mail_row(ctx, &new_mail(j), ROWS_Y + pos * ROW_H, false, "", fresh)}</g>));
    }
    fframes::svgr!(<g>{rows}</g>)
}

fn results_list<'a>(ctx: &FFramesContext<'a, '_>, view: &View, progress: f32) -> Svgr<'a> {
    let hover = if view.screen == Screen::Search { view.hover } else { None };
    let rows: Vec<Svgr> = result_mails()
        .iter()
        .enumerate()
        .map(|(i, mail)| {
            let start = 0.3 + i as f32 * 0.15;
            let p = kit::ease_out(progress, start, start + 0.4);
            let y = ROWS_Y + i as f32 * ROW_H;
            fframes::svgr!(<g opacity={p} transform={format!("translate(0 {})", (1.0 - p) * 10.0)}>
                {mail_row(ctx, mail, y, hover == Some(i), &view.query, 0.0)}
            </g>)
        })
        .collect();
    fframes::svgr!(<g>{rows}</g>)
}

/// The list part of the panel: inbox, or the inbox fading into search results.
fn list_content<'a>(ctx: &FFramesContext<'a, '_>, view: &View, as_search: bool, results: f32) -> Svgr<'a> {
    let inbox_alpha = if as_search { 1.0 - kit::smooth(results, 0.0, 0.3) } else { 1.0 };
    let chips_alpha = if as_search { kit::smooth(results, 0.1, 0.4) } else { 0.0 };
    let inbox = (inbox_alpha > 0.0).then(|| {
        fframes::svgr!(<g opacity={inbox_alpha}>
            {list_toolbar(ctx, "1-50 of 2,318")}
            {tabs()}
            <g clip-path="url(#gmail-rows)">{inbox_list(ctx, view)}</g>
        </g>)
    });
    let search = (chips_alpha > 0.0 || (as_search && results > 0.0)).then(|| {
        fframes::svgr!(<g>
            <g opacity={chips_alpha}>
                {list_toolbar(ctx, "1-3 of 3")}
                {search_chips(ctx)}
            </g>
            <g clip-path="url(#gmail-rows)">{results_list(ctx, view, results)}</g>
        </g>)
    });
    fframes::svgr!(<g>{inbox}{search}</g>)
}

fn thread<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let cy = TOOLBAR_CY;
    let x = PANEL_X + 72.0;
    let subject = ellipsize(ctx, &story_subject(), 21.0, REGULAR, PANEL_W - 72.0 - 120.0);
    let subject_w = kit::tw(ctx, &subject, 21.0, REGULAR);
    let title_cy = PANEL_Y + 82.0;
    let chip_x = x + subject_w + 12.0;
    let chip_w = 8.0 + kit::tw(ctx, "Inbox", 12.0, REGULAR) + 22.0;
    let head_cy = PANEL_Y + 128.0;
    let date = "Oct 14, 2026, 3:42 PM";
    let date_end = RIGHT - 64.0;
    let date_w = kit::tw(ctx, date, META_SIZE, REGULAR);
    let name_w = kit::tw(ctx, CLIENT_CONTACT, 14.0, BOLD);
    let address = client_address();
    let address_room = date_end - date_w - 16.0 - (x + name_w + 6.0);
    let address = ellipsize(ctx, &address, META_SIZE, REGULAR, address_room);
    let body_y = PANEL_Y + 188.0;
    let lines = kit::wrap(ctx, STORY_LINE_1, 14.5, REGULAR, RIGHT - x);
    let mut body: Vec<Svgr> = Vec::new();
    let mut line_y = body_y;
    for line in lines.into_iter().chain(std::iter::once(STORY_LINE_2.to_owned())) {
        body.push(fframes::svgr!(<text x={x} y={line_y} font-size="14.5" font-weight={REGULAR} fill={TEXT}>{line}</text>));
        line_y += 23.0;
    }
    let skel_top = line_y + 8.0;
    for (i, w) in [430.0_f32, 380.0, 240.0].iter().enumerate() {
        body.push(bar(x, skel_top + i as f32 * 20.0, *w, 0.10));
    }
    let sign_y = skel_top + 3.0 * 20.0 + 14.0;
    body.push(bar(x, sign_y, 44.0, 0.10));
    body.push(bar(x, sign_y + 18.0, 120.0, 0.08));
    let buttons_cy = sign_y + 62.0;
    let mut bx = x;
    let mut buttons: Vec<Svgr> = Vec::new();
    for (d, label) in [(I_REPLY, "Reply"), (I_FORWARD, "Forward")] {
        let w = 18.0 + 18.0 + 8.0 + kit::tw(ctx, label, 14.0, MEDIUM) + 22.0;
        buttons.push(fframes::svgr!(<g>
            <rect x={bx} y={buttons_cy - 19.0} width={w} height="38" rx="19" fill="none" stroke="#8e918f" stroke-width="1" />
            {icon_w(d, bx + 18.0 + 9.0, buttons_cy, 18.0, TEXT_2, 1.6)}
            <text x={bx + 18.0 + 18.0 + 8.0} y={baseline(buttons_cy, 14.0)} font-size="14" font-weight={MEDIUM} fill={TEXT_2}>{label}</text>
        </g>));
        bx += w + 12.0;
    }
    fframes::svgr!(<g>
        {icon_w(I_ARROW_LEFT, BACK.0, BACK.1, 20.0, ICON, 1.7)}
        <rect x={PANEL_X + 52.0} y={cy - 10.0} width="1" height="20" fill="#ffffff" fill-opacity="0.12" />
        {icon_w(I_ARCHIVE, PANEL_X + 76.0, cy, 19.0, ICON, 1.6)}
        {icon_w(I_TRASH, PANEL_X + 112.0, cy, 19.0, ICON, 1.6)}
        {icon_w(I_MAIL, PANEL_X + 148.0, cy, 19.0, ICON, 1.6)}
        {icon_w(I_CLOCK, PANEL_X + 184.0, cy, 19.0, ICON, 1.6)}
        {icon_w(I_MORE, PANEL_X + 216.0, cy, 18.0, ICON, 2.6)}
        <text x={RIGHT - 70.0} y={baseline(cy, META_SIZE)} text-anchor="end" font-size={META_SIZE} font-weight={REGULAR} fill={MUTED}>"1 of 2,318"</text>
        {icon_w(I_CHEVRON_LEFT, RIGHT - 46.0, cy, 18.0, ICON, 1.6)}
        {icon_w(I_CHEVRON_RIGHT, RIGHT - 10.0, cy, 18.0, ICON, 1.6)}

        <text x={x} y={baseline(title_cy, 21.0)} font-size="21" font-weight={REGULAR} fill={TEXT}>{subject}</text>
        <rect x={chip_x} y={title_cy - 10.0} width={chip_w} height="20" rx="4" fill="#3c4043" />
        <text x={chip_x + 8.0} y={baseline(title_cy, 12.0)} font-size="12" font-weight={REGULAR} fill={TEXT_2}>"Inbox"</text>
        {icon_w(I_X, chip_x + chip_w - 11.0, title_cy, 12.0, TEXT_2, 1.4)}

        {kit::avatar(ctx, &CLIENT_PERSON, PANEL_X + 20.0, head_cy - 20.0, 40.0, 20.0)}
        <text x={x} y={baseline(head_cy - 9.0, 14.0)} font-size="14" font-weight={BOLD} fill={TEXT}>{CLIENT_CONTACT}</text>
        <text x={x + name_w + 6.0} y={baseline(head_cy - 9.0, META_SIZE)} font-size={META_SIZE} font-weight={REGULAR} fill={MUTED}>{address}</text>
        <text x={x} y={baseline(head_cy + 10.0, META_SIZE)} font-size={META_SIZE} font-weight={REGULAR} fill={MUTED}>"to me"</text>
        {icon_w(I_CHEVRON_DOWN, x + kit::tw(ctx, "to me", META_SIZE, REGULAR) + 9.0, head_cy + 10.0, 12.0, MUTED, 1.5)}
        <text x={date_end} y={baseline(head_cy - 9.0, META_SIZE)} text-anchor="end" font-size={META_SIZE} font-weight={REGULAR} fill={MUTED}>{date}</text>
        {icon_w(I_STAR, RIGHT - 44.0, head_cy - 9.0, 18.0, ICON, 1.5)}
        {icon_w(I_REPLY, RIGHT - 10.0, head_cy - 9.0, 18.0, ICON, 1.6)}

        {body}
        {buttons}
    </g>)
}

pub fn render<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let panel_content: Svgr = match view.screen {
        Screen::Inbox => list_content(ctx, view, false, 0.0),
        Screen::Search => list_content(ctx, view, true, view.results.clamp(0.0, 1.0)),
        Screen::Thread => {
            let open = view.open.clamp(0.0, 1.0);
            let from_search = !view.query.is_empty();
            let under = (open < 1.0).then(|| {
                fframes::svgr!(<g opacity={1.0 - kit::smooth(open, 0.0, 0.5)}>{list_content(ctx, view, from_search, if from_search { 1.0 } else { 0.0 })}</g>)
            });
            let p = kit::ease_out(open, 0.2, 1.0);
            let over = (p > 0.0).then(|| fframes::svgr!(<g opacity={p} transform={format!("translate({} 0)", (1.0 - p) * 18.0)}>{thread(ctx)}</g>));
            fframes::svgr!(<g>{under}{over}</g>)
        }
    };
    fframes::svgr!(<g font-family={SANS}>
        <defs>
            <clipPath id="gmail-panel"><rect x={PANEL_X} y={PANEL_Y} width={PANEL_W} height={PANEL_H} rx={PANEL_R} /></clipPath>
            <clipPath id="gmail-rows"><rect x={PANEL_X} y={ROWS_Y} width={PANEL_W} height={PANEL_Y + PANEL_H - ROWS_Y} /></clipPath>
        </defs>
        <rect width={PAGE_W} height={PAGE_H} fill={BG} />
        {top_bar(ctx, view)}
        {nav(ctx, view)}
        <rect x={PANEL_X} y={PANEL_Y} width={PANEL_W} height={PANEL_H} rx={PANEL_R} fill={PANEL} />
        <g clip-path="url(#gmail-panel)">{panel_content}</g>
    </g>)
}
