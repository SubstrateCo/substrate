//! Linear wireframe (dark theme): the "Active issues" list of the Engineering team and the
//! opened story issue `ENG-412`. A web app: draws the PAGE only (`PAGE_W` x `PAGE_H`).
//!
//! `View` fields (start from `View::default()`, the story content):
//! - `screen`: `Screen::List` (issues grouped by status) or `Screen::Issue` (the story issue
//!   with its properties panel).
//! - `hover`: index of the hovered issue row in the list (rows only, group headers do not
//!   count), or `None`. Use [`story_row_index`] to hover the story row.
//! - `status`: the story issue's status. In the list the story row moves to the matching
//!   group (an "In Review" or "Done" group appears when needed); in the issue screen the
//!   Status property and the activity change.
//! - `pr`: the linked pull request, for example `Some("#1287 Fix checkout retry after webhook
//!   timeout")`; shown as a row under the description of the issue screen.
//! - `open`: 0.0 to 1.0, only read when `screen` is `Screen::Issue`: the list fades out and
//!   the issue content fades and slides in. 1.0 is the settled issue screen.
//!
//! Anchors (page coordinates):
//! - [`story_row_center`]: a point on the story row's title in the list.
//! - [`status_control_center`]: the center of the Status value in the issue properties.
//! - [`STORY_ID`], [`STORY_TITLE`]: the story text.
use crate::cast::{self, Person};
use crate::kit::{self, BOLD, MEDIUM, MONO, PAGE_H, PAGE_W, REGULAR, SANS, SEMIBOLD};
use fframes::{FFramesContext, Svgr};

pub const STORY_ID: &str = "ENG-412";
pub const STORY_TITLE: &str = "Checkout retries fail after webhook timeout";
pub const STORY_PR: &str = "#1287 Fix checkout retry after webhook timeout";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Screen {
    List,
    Issue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Todo,
    InProgress,
    InReview,
    Done,
}

#[derive(Debug, Clone)]
pub struct View {
    pub screen: Screen,
    pub hover: Option<usize>,
    pub status: Status,
    pub pr: Option<&'static str>,
    pub open: f32,
}

impl Default for View {
    fn default() -> Self {
        View { screen: Screen::List, hover: None, status: Status::Todo, pr: None, open: 1.0 }
    }
}

// Palette.
const BG: &str = "#08090a";
const PANEL: &str = "#0f1011";
const TEXT: &str = "#e2e4e7";
const TEXT_2: &str = "#9a9ea6";
const MUTED: &str = "#6b6f76";
const ACCENT: &str = "#5e6ad2";
const YELLOW: &str = "#f2c94c";
const GREEN: &str = "#4cb782";
const RED: &str = "#eb5757";
const BLUE: &str = "#4ea7fc";
const ORANGE: &str = "#f2994a";

// Main panel (inset, rounded) right of the sidebar.
const PX: f32 = 196.0;
const PY: f32 = 8.0;
const PW: f32 = PAGE_W - PX - 8.0;
const PH: f32 = PAGE_H - PY - 8.0;
const HEADER_H: f32 = 44.0;
const GROUP_H: f32 = 34.0;
const ROW_H: f32 = 38.0;
// Issue screen: properties panel width and the content column.
const PROPS_W: f32 = 240.0;
const PROPS_X: f32 = PX + PW - PROPS_W;
const CONTENT_X: f32 = PX + 40.0;
const CONTENT_W: f32 = PW - PROPS_W - 80.0;
const PROP_ROW_Y: f32 = PY + HEADER_H + 4.0;
const PROP_ROW_H: f32 = 36.0;
const PROP_VALUE_X: f32 = PROPS_X + 96.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Group {
    InReview,
    InProgress,
    Todo,
    Backlog,
    Done,
}

const GROUP_ORDER: [Group; 5] = [Group::InReview, Group::InProgress, Group::Todo, Group::Backlog, Group::Done];

impl Group {
    fn name(self) -> &'static str {
        match self {
            Group::InReview => "In Review",
            Group::InProgress => "In Progress",
            Group::Todo => "Todo",
            Group::Backlog => "Backlog",
            Group::Done => "Done",
        }
    }

    fn of(status: Status) -> Group {
        match status {
            Status::Todo => Group::Todo,
            Status::InProgress => Group::InProgress,
            Status::InReview => Group::InReview,
            Status::Done => Group::Done,
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum Priority {
    Urgent,
    High,
    Medium,
    Low,
    None,
}

#[derive(Debug, Clone, Copy)]
struct Label {
    /// Real text, or `None` for a skeleton label of width `skel`.
    name: Option<&'static str>,
    color: &'static str,
    skel: f32,
}

#[derive(Debug, Clone, Copy)]
struct Issue {
    id: &'static str,
    priority: Priority,
    /// Real title, or `None` for a skeleton title of width `skel`.
    title: Option<&'static str>,
    skel: f32,
    labels: &'static [Label],
    who: Option<Person>,
    date: &'static str,
    group: Group,
    story: bool,
}

const BUG: Label = Label { name: Some("Bug"), color: RED, skel: 0.0 };
const CHECKOUT: Label = Label { name: Some("Checkout"), color: BLUE, skel: 0.0 };

const STORY: Issue = Issue {
    id: STORY_ID,
    priority: Priority::High,
    title: Some(STORY_TITLE),
    skel: 0.0,
    labels: &[BUG, CHECKOUT],
    who: Some(cast::YOU),
    date: "Dec 2",
    group: Group::Todo,
    story: true,
};

const OTHERS: [Issue; 6] = [
    Issue {
        id: "ENG-409",
        priority: Priority::Medium,
        title: Some("Cache invoice PDFs on first render"),
        skel: 0.0,
        labels: &[Label { name: None, color: "#bb87fc", skel: 38.0 }],
        who: Some(cast::ENGINEER),
        date: "Nov 28",
        group: Group::InProgress,
        story: false,
    },
    Issue {
        id: "ENG-417",
        priority: Priority::Urgent,
        title: None,
        skel: 170.0,
        labels: &[],
        who: Some(cast::DESIGNER),
        date: "Dec 3",
        group: Group::InProgress,
        story: false,
    },
    Issue {
        id: "ENG-414",
        priority: Priority::Low,
        title: None,
        skel: 210.0,
        labels: &[Label { name: None, color: GREEN, skel: 30.0 }],
        who: Some(cast::FOUNDER),
        date: "Dec 1",
        group: Group::Todo,
        story: false,
    },
    Issue {
        id: "ENG-405",
        priority: Priority::Medium,
        title: None,
        skel: 140.0,
        labels: &[],
        who: None,
        date: "Nov 24",
        group: Group::Todo,
        story: false,
    },
    Issue {
        id: "ENG-421",
        priority: Priority::None,
        title: None,
        skel: 185.0,
        labels: &[],
        who: None,
        date: "Dec 4",
        group: Group::Backlog,
        story: false,
    },
    Issue {
        id: "ENG-398",
        priority: Priority::Low,
        title: None,
        skel: 230.0,
        labels: &[Label { name: None, color: ORANGE, skel: 34.0 }],
        who: Some(cast::SALES),
        date: "Nov 19",
        group: Group::Backlog,
        story: false,
    },
];

#[derive(Debug, Clone, Copy)]
enum Slot {
    Header { group: Group, count: usize, y: f32 },
    Row { issue: Issue, index: usize, y: f32 },
}

/// The list, top to bottom: group headers and issue rows with their top `y`.
fn layout(status: Status) -> Vec<Slot> {
    let story_group = Group::of(status);
    let mut slots = Vec::new();
    let mut y = PY + HEADER_H;
    let mut index = 0;
    for group in GROUP_ORDER {
        let mut issues: Vec<Issue> = OTHERS.iter().copied().filter(|issue| issue.group == group).collect();
        if group == story_group {
            // In Todo the story sits between two other issues; elsewhere it is the newest.
            let at = if group == Group::Todo { 1.min(issues.len()) } else { 0 };
            issues.insert(at, Issue { group, ..STORY });
        }
        if issues.is_empty() {
            continue;
        }
        slots.push(Slot::Header { group, count: issues.len(), y });
        y += GROUP_H;
        for issue in issues {
            slots.push(Slot::Row { issue, index, y });
            index += 1;
            y += ROW_H;
        }
    }
    slots
}

/// Index of the story row in the list, for `View::hover`.
pub fn story_row_index(view: &View) -> usize {
    layout(view.status)
        .iter()
        .find_map(|slot| match slot {
            Slot::Row { issue, index, .. } if issue.story => Some(*index),
            _ => None,
        })
        .unwrap_or(0)
}

/// A point on the story row's title in the list (page coordinates), for the cursor.
pub fn story_row_center(view: &View) -> (f32, f32) {
    let y = layout(view.status)
        .iter()
        .find_map(|slot| match slot {
            Slot::Row { issue, y, .. } if issue.story => Some(*y),
            _ => None,
        })
        .unwrap_or(PY + HEADER_H);
    (ROW_TITLE_X + 130.0, y + ROW_H / 2.0)
}

/// Center of the Status value in the issue screen's properties panel (page coordinates).
pub fn status_control_center() -> (f32, f32) {
    (PROP_VALUE_X - 8.0 + (PROPS_X + PROPS_W - 12.0 - (PROP_VALUE_X - 8.0)) / 2.0, PROP_ROW_Y + PROP_ROW_H / 2.0)
}

// List row columns.
const ROW_PRIORITY_X: f32 = PX + 18.0;
const ROW_ID_X: f32 = PX + 44.0;
const ROW_STATUS_CX: f32 = PX + 110.0;
const ROW_TITLE_X: f32 = PX + 126.0;
const ROW_AVATAR_X: f32 = PX + PW - 36.0;

pub fn render<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let open = if view.screen == Screen::Issue { view.open.clamp(0.0, 1.0) } else { 0.0 };
    let list = (open < 1.0).then(|| {
        fframes::svgr!(<g opacity={1.0 - open}>{list_screen(ctx, view)}</g>)
    });
    let issue = (open > 0.0).then(|| {
        let shift = (1.0 - open) * 16.0;
        fframes::svgr!(<g opacity={open}>
            <rect x={PX} y={PY} width={PW} height={PH} rx="8" fill={PANEL} />
            <g transform={format!("translate({shift} 0)")}>{issue_screen(ctx, view)}</g>
        </g>)
    });
    fframes::svgr!(<g font-family={SANS}>
        <rect width={PAGE_W} height={PAGE_H} fill={BG} />
        {sidebar(ctx)}
        <rect x={PX} y={PY} width={PW} height={PH} rx="8" fill={PANEL} />
        {list}
        {issue}
        <rect x={PX + 0.5} y={PY + 0.5} width={PW - 1.0} height={PH - 1.0} rx="8" fill="none" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1" />
    </g>)
}

// ---------------------------------------------------------------- sidebar

fn sidebar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let company = fit(ctx, cast::COMPANY, 13.0, SEMIBOLD, 76.0);
    let company_w = kit::tw(ctx, &company, 13.0, SEMIBOLD);
    let initial: String = cast::COMPANY.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
    let teams_w = kit::tw(ctx, "Your teams", 12.0, MEDIUM);
    let eng_w = kit::tw(ctx, "Engineering", 13.0, MEDIUM);
    fframes::svgr!(<g>
        // Workspace switcher, search and compose.
        <rect x="14" y="15" width="20" height="20" rx="5" fill={ACCENT} />
        <text x="24" y="29.2" text-anchor="middle" font-weight={BOLD} font-size="11" fill="#ffffff">{initial}</text>
        <text x="42" y="29.5" font-weight={SEMIBOLD} font-size="13" fill={TEXT}>{company}</text>
        {icon(CHEVRON_DOWN, 42.0 + company_w + 4.0, 20.0, 11.0, MUTED, 1.6)}
        {icon(SEARCH, 132.0, 18.0, 14.0, TEXT_2, 1.6)}
        <rect x="156" y="13" width="24" height="24" rx="6" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.08" stroke-width="0.8" />
        {icon(COMPOSE, 161.0, 18.0, 14.0, TEXT, 1.6)}
        // Personal views.
        {nav_row(ctx, INBOX, "Inbox", 64.0, false, 16.0)}
        {nav_row(ctx, MY_ISSUES, "My issues", 92.0, false, 16.0)}
        // Teams.
        <text x="16" y="134" font-weight={MEDIUM} font-size="12" fill={MUTED}>"Your teams"</text>
        {icon(CHEVRON_DOWN, 16.0 + teams_w + 4.0, 125.0, 10.0, MUTED, 1.6)}
        {team_tile(16.0, 152.0)}
        <text x="40" y="164.5" font-weight={MEDIUM} font-size="13" fill={TEXT}>"Engineering"</text>
        {icon(CHEVRON_DOWN, 40.0 + eng_w + 5.0, 155.0, 10.0, MUTED, 1.6)}
        {nav_row(ctx, ISSUES, "Issues", 188.0, true, 34.0)}
        {nav_row(ctx, CYCLES, "Cycles", 216.0, false, 34.0)}
        {nav_row(ctx, PROJECTS, "Projects", 244.0, false, 34.0)}
        // Another team, collapsed (skeleton).
        <rect x="16" y="272" width="16" height="16" rx="4" fill="#ffffff" fill-opacity="0.08" />
        {skel(40.0, 280.0, 64.0)}
        {icon(CHEVRON_RIGHT, 112.0, 275.0, 10.0, "#45484d", 1.6)}
    </g>)
}

fn nav_row<'a>(_ctx: &FFramesContext<'a, '_>, path: &'static str, label: &'static str, cy: f32, active: bool, x: f32) -> Svgr<'a> {
    let fill = if active { TEXT } else { TEXT_2 };
    let bg = active.then(|| fframes::svgr!(<rect x="8" y={cy - 14.0} width="176" height="28" rx="6" fill="#ffffff" fill-opacity="0.07" />));
    fframes::svgr!(<g>
        {bg}
        {icon(path, x, cy - 7.5, 15.0, fill, 1.6)}
        <text x={x + 24.0} y={cy + 4.5} font-weight={MEDIUM} font-size="13" fill={fill}>{label}</text>
    </g>)
}

fn team_tile<'a>(x: f32, y: f32) -> Svgr<'a> {
    fframes::svgr!(<g>
        <rect x={x} y={y} width="16" height="16" rx="4" fill="#2b3a7a" />
        {icon(CUBE, x + 2.5, y + 2.5, 11.0, "#a9b4ff", 1.8)}
    </g>)
}

// ---------------------------------------------------------------- list screen

fn list_screen<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let slots: Vec<Svgr> = layout(view.status)
        .into_iter()
        .map(|slot| match slot {
            Slot::Header { group, count, y } => group_header(ctx, group, count, y),
            Slot::Row { issue, index, y } => issue_row(ctx, &issue, y, view.hover == Some(index)),
        })
        .collect();
    let eng_w = kit::tw(ctx, "Engineering", 13.0, MEDIUM);
    let cy = PY + HEADER_H / 2.0;
    let display_w = 14.0 + 6.0 + kit::tw(ctx, "Display", 12.0, MEDIUM) + 20.0;
    let display_x = PX + PW - 14.0 - display_w;
    let filter_w = 14.0 + 6.0 + kit::tw(ctx, "Filter", 12.0, MEDIUM) + 20.0;
    let filter_x = display_x - 8.0 - filter_w;
    fframes::svgr!(<g>
        {team_tile(PX + 18.0, cy - 8.0)}
        <text x={PX + 42.0} y={cy + 4.5} font-weight={MEDIUM} font-size="13" fill={TEXT_2}>"Engineering"</text>
        {icon(CHEVRON_RIGHT, PX + 42.0 + eng_w + 6.0, cy - 6.0, 12.0, MUTED, 1.6)}
        <text x={PX + 42.0 + eng_w + 24.0} y={cy + 4.5} font-weight={MEDIUM} font-size="13" fill={TEXT}>"Active issues"</text>
        {button(ctx, filter_x, cy, filter_w, FILTER, "Filter")}
        {button(ctx, display_x, cy, display_w, DISPLAY, "Display")}
        <rect x={PX} y={PY + HEADER_H - 0.5} width={PW} height="0.5" fill="#ffffff" fill-opacity="0.08" />
        {slots}
    </g>)
}

fn button<'a>(_ctx: &FFramesContext<'a, '_>, x: f32, cy: f32, w: f32, path: &'static str, label: &'static str) -> Svgr<'a> {
    fframes::svgr!(<g>
        <rect x={x} y={cy - 12.0} width={w} height="24" rx="6" fill="#ffffff" fill-opacity="0.04" stroke="#ffffff" stroke-opacity="0.09" stroke-width="0.8" />
        {icon(path, x + 10.0, cy - 7.0, 14.0, TEXT_2, 1.6)}
        <text x={x + 30.0} y={cy + 4.2} font-weight={MEDIUM} font-size="12" fill={TEXT_2}>{label}</text>
    </g>)
}

fn group_header<'a>(ctx: &FFramesContext<'a, '_>, group: Group, count: usize, y: f32) -> Svgr<'a> {
    let cy = y + GROUP_H / 2.0;
    let name_w = kit::tw(ctx, group.name(), 13.0, MEDIUM);
    fframes::svgr!(<g>
        <rect x={PX} y={y} width={PW} height={GROUP_H} fill="#ffffff" fill-opacity="0.035" />
        {status_icon(group, ROW_PRIORITY_X + 8.0, cy)}
        <text x={ROW_ID_X} y={cy + 4.5} font-weight={MEDIUM} font-size="13" fill={TEXT}>{group.name()}</text>
        <text x={ROW_ID_X + name_w + 8.0} y={cy + 4.5} font-weight={REGULAR} font-size="13" fill={MUTED}>{count.to_string()}</text>
        {icon(PLUS, PX + PW - 34.0, cy - 7.0, 14.0, MUTED, 1.6)}
    </g>)
}

fn issue_row<'a>(ctx: &FFramesContext<'a, '_>, issue: &Issue, y: f32, hover: bool) -> Svgr<'a> {
    let cy = y + ROW_H / 2.0;
    let bg = hover.then(|| fframes::svgr!(<rect x={PX} y={y} width={PW} height={ROW_H} fill="#ffffff" fill-opacity="0.055" />));
    // Right side, right to left: avatar, date, labels.
    let avatar = match issue.who {
        Some(person) => kit::avatar(ctx, &person, ROW_AVATAR_X, cy - 9.0, 18.0, 9.0),
        None => fframes::svgr!(<circle cx={ROW_AVATAR_X + 9.0} cy={cy} r="8" fill="none" stroke={MUTED} stroke-width="1.2" stroke-dasharray="2.1 2.1" />),
    };
    let date_right = ROW_AVATAR_X - 12.0;
    let mut right = date_right - 46.0;
    let mut pills: Vec<Svgr> = Vec::new();
    for label in issue.labels.iter().rev() {
        let w = label_width(ctx, label);
        right -= w;
        pills.push(label_pill(ctx, label, right, cy));
        right -= 6.0;
    }
    let title_max = right - 12.0 - ROW_TITLE_X;
    let title = match issue.title {
        Some(text) => {
            let shown = fit(ctx, text, 13.5, MEDIUM, title_max);
            fframes::svgr!(<text x={ROW_TITLE_X} y={cy + 4.7} font-weight={MEDIUM} font-size="13.5" fill={TEXT}>{shown}</text>)
        }
        None => skel(ROW_TITLE_X, cy, issue.skel.min(title_max)),
    };
    fframes::svgr!(<g>
        {bg}
        <rect x={PX + 12.0} y={y + ROW_H - 0.5} width={PW - 24.0} height="0.5" fill="#ffffff" fill-opacity="0.04" />
        {priority_icon(issue.priority, ROW_PRIORITY_X, cy - 8.0)}
        <text x={ROW_ID_X} y={cy + 4.2} font-family={MONO} font-weight={REGULAR} font-size="12" fill={MUTED}>{issue.id}</text>
        {status_icon(issue.group, ROW_STATUS_CX, cy)}
        {title}
        {pills}
        <text x={date_right} y={cy + 4.2} text-anchor="end" font-weight={REGULAR} font-size="12" fill={MUTED}>{issue.date}</text>
        {avatar}
    </g>)
}

fn label_width(ctx: &FFramesContext<'_, '_>, label: &Label) -> f32 {
    let text_w = match label.name {
        Some(name) => kit::tw(ctx, name, 12.0, MEDIUM),
        None => label.skel,
    };
    20.0 + text_w + 9.0
}

fn label_pill<'a>(ctx: &FFramesContext<'a, '_>, label: &Label, x: f32, cy: f32) -> Svgr<'a> {
    let w = label_width(ctx, label);
    let text = match label.name {
        Some(name) => fframes::svgr!(<text x={x + 20.0} y={cy + 4.2} font-weight={MEDIUM} font-size="12" fill={TEXT_2}>{name}</text>),
        None => skel(x + 20.0, cy, label.skel),
    };
    fframes::svgr!(<g>
        <rect x={x} y={cy - 10.5} width={w} height="21" rx="10.5" fill="none" stroke="#ffffff" stroke-opacity="0.11" stroke-width="1" />
        <circle cx={x + 11.0} cy={cy} r="3.6" fill={label.color} />
        {text}
    </g>)
}

// ---------------------------------------------------------------- issue screen

fn issue_screen<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let cy = PY + HEADER_H / 2.0;
    let eng_w = kit::tw(ctx, "Engineering", 13.0, MEDIUM);
    let group = Group::of(view.status);

    // Title and description.
    let title_lines = kit::wrap(ctx, STORY_TITLE, 21.0, SEMIBOLD, CONTENT_W);
    let mut y = PY + HEADER_H + 44.0;
    let mut content: Vec<Svgr> = Vec::new();
    for line in title_lines {
        content.push(fframes::svgr!(<text x={CONTENT_X} y={y} font-weight={SEMIBOLD} font-size="21" fill={TEXT}>{line}</text>));
        y += 29.0;
    }
    y += 8.0;
    let description = "After a webhook timeout, the retry runs against a locked cart.";
    for line in kit::wrap(ctx, description, 14.0, REGULAR, CONTENT_W) {
        content.push(fframes::svgr!(<text x={CONTENT_X} y={y} font-weight={REGULAR} font-size="14" fill="#c9ccd2">{line}</text>));
        y += 23.0;
    }
    for share in [0.94, 0.86, 0.52] {
        content.push(skel(CONTENT_X, y - 4.5, CONTENT_W * share));
        y += 23.0;
    }

    // Linked pull request.
    if let Some(pr) = view.pr {
        let top = y + 2.0;
        let h = 38.0;
        let tag_w = kit::tw(ctx, "Open", 11.5, MEDIUM) + 18.0;
        let tag_x = CONTENT_X + CONTENT_W - 12.0 - tag_w;
        let text = fit(ctx, pr, 13.0, MEDIUM, tag_x - 12.0 - (CONTENT_X + 36.0));
        let mid = top + h / 2.0;
        content.push(fframes::svgr!(<g>
            <rect x={CONTENT_X} y={top} width={CONTENT_W} height={h} rx="7" fill="#ffffff" fill-opacity="0.03" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1" />
            {icon(PULL_REQUEST, CONTENT_X + 12.0, mid - 7.5, 15.0, GREEN, 1.7)}
            <text x={CONTENT_X + 36.0} y={mid + 4.5} font-weight={MEDIUM} font-size="13" fill={TEXT}>{text}</text>
            <rect x={tag_x} y={mid - 10.0} width={tag_w} height="20" rx="5" fill={GREEN} fill-opacity="0.16" />
            <text x={tag_x + tag_w / 2.0} y={mid + 4.0} text-anchor="middle" font-weight={MEDIUM} font-size="11.5" fill={GREEN}>"Open"</text>
        </g>));
        y = top + h + 6.0;
    }

    // Activity.
    y += 14.0;
    content.push(fframes::svgr!(<rect x={CONTENT_X} y={y} width={CONTENT_W} height="0.5" fill="#ffffff" fill-opacity="0.08" />));
    y += 30.0;
    content.push(fframes::svgr!(<text x={CONTENT_X} y={y} font-weight={SEMIBOLD} font-size="14" fill={TEXT}>"Activity"</text>));
    y += 28.0;
    content.push(activity_row(ctx, &cast::ENGINEER, "created the issue", "2d ago", y));
    y += 28.0;
    let change = match view.status {
        Status::Todo => "self-assigned the issue".to_owned(),
        status => format!("moved to {}", Group::of(status).name()),
    };
    let when = if view.status == Status::Todo { "1d ago" } else { "just now" };
    content.push(activity_row(ctx, &cast::YOU, &change, when, y));

    // Comment box at the bottom of the content column.
    let box_y = PY + PH - 58.0;
    let comment = (y + 24.0 < box_y).then(|| {
        fframes::svgr!(<g>
            <rect x={CONTENT_X} y={box_y} width={CONTENT_W} height="40" rx="8" fill="#ffffff" fill-opacity="0.03" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1" />
            <text x={CONTENT_X + 14.0} y={box_y + 24.5} font-weight={REGULAR} font-size="13" fill={MUTED}>"Leave a comment..."</text>
        </g>)
    });

    fframes::svgr!(<g>
        // Header: breadcrumb and actions.
        {team_tile(PX + 18.0, cy - 8.0)}
        <text x={PX + 42.0} y={cy + 4.5} font-weight={MEDIUM} font-size="13" fill={TEXT_2}>"Engineering"</text>
        {icon(CHEVRON_RIGHT, PX + 42.0 + eng_w + 6.0, cy - 6.0, 12.0, MUTED, 1.6)}
        <text x={PX + 42.0 + eng_w + 24.0} y={cy + 4.5} font-weight={MEDIUM} font-size="13" fill={TEXT}>{STORY_ID}</text>
        {icon(STAR, PROPS_X - 58.0, cy - 7.0, 14.0, TEXT_2, 1.6)}
        <circle cx={PROPS_X - 24.0} cy={cy} r="1.3" fill={TEXT_2} />
        <circle cx={PROPS_X - 19.0} cy={cy} r="1.3" fill={TEXT_2} />
        <circle cx={PROPS_X - 29.0} cy={cy} r="1.3" fill={TEXT_2} />
        <rect x={PX} y={PY + HEADER_H - 0.5} width={PROPS_X - PX} height="0.5" fill="#ffffff" fill-opacity="0.08" />
        {content}
        {comment}
        {properties(ctx, group)}
    </g>)
}

fn activity_row<'a>(ctx: &FFramesContext<'a, '_>, who: &Person, what: &str, when: &'static str, y: f32) -> Svgr<'a> {
    let name = fit(ctx, who.name, 13.0, MEDIUM, 120.0);
    let name_w = kit::tw(ctx, &name, 13.0, MEDIUM);
    let what_x = CONTENT_X + 26.0 + name_w + 5.0;
    let what_w = kit::tw(ctx, what, 13.0, REGULAR);
    fframes::svgr!(<g>
        {kit::avatar(ctx, who, CONTENT_X, y - 12.5, 16.0, 8.0)}
        <text x={CONTENT_X + 26.0} y={y} font-weight={MEDIUM} font-size="13" fill={TEXT_2}>{name}</text>
        <text x={what_x} y={y} font-weight={REGULAR} font-size="13" fill={MUTED}>{what.to_owned()}</text>
        <circle cx={what_x + what_w + 7.0} cy={y - 4.5} r="1.3" fill={MUTED} />
        <text x={what_x + what_w + 13.0} y={y} font-weight={REGULAR} font-size="13" fill={MUTED}>{when}</text>
    </g>)
}

fn properties<'a>(ctx: &FFramesContext<'a, '_>, group: Group) -> Svgr<'a> {
    let value_max = PROPS_X + PROPS_W - 16.0 - (PROP_VALUE_X + 24.0);
    let row = |i: usize| PROP_ROW_Y + i as f32 * PROP_ROW_H + PROP_ROW_H / 2.0;
    let label = |i: usize, text: &'static str| {
        fframes::svgr!(<text x={PROPS_X + 20.0} y={row(i) + 4.2} font-weight={MEDIUM} font-size="12" fill={MUTED}>{text}</text>)
    };
    let value = |i: usize, text: String| {
        fframes::svgr!(<text x={PROP_VALUE_X + 24.0} y={row(i) + 4.5} font-weight={MEDIUM} font-size="13" fill={TEXT}>{text}</text>)
    };
    let (cx, cy) = status_control_center();
    let control_w = PROPS_X + PROPS_W - 12.0 - (PROP_VALUE_X - 8.0);
    let you = fit(ctx, cast::YOU.name, 13.0, MEDIUM, value_max);
    let project = fit(ctx, "Checkout v2", 13.0, MEDIUM, value_max);
    // The pill's dot lines up with the icons of the other values.
    let bug_x = PROP_VALUE_X - 4.0;
    fframes::svgr!(<g>
        <rect x={PROPS_X} y={PY} width="0.5" height={PH} fill="#ffffff" fill-opacity="0.08" />
        <text x={PROPS_X + 20.0} y={PY + HEADER_H / 2.0 + 4.5} font-weight={SEMIBOLD} font-size="13" fill={TEXT_2}>"Properties"</text>
        // Status control: a quiet button around the value.
        <rect x={cx - control_w / 2.0} y={cy - 13.0} width={control_w} height="26" rx="6" fill="#ffffff" fill-opacity="0.04" />
        {label(0, "Status")}
        {status_icon(group, PROP_VALUE_X + 7.0, row(0))}
        {value(0, group.name().to_owned())}
        {label(1, "Priority")}
        {priority_icon(Priority::High, PROP_VALUE_X - 1.0, row(1) - 8.0)}
        {value(1, "High".to_owned())}
        {label(2, "Assignee")}
        {kit::avatar(ctx, &cast::YOU, PROP_VALUE_X - 2.0, row(2) - 9.0, 18.0, 9.0)}
        {value(2, you)}
        {label(3, "Labels")}
        {label_pill(ctx, &BUG, bug_x, row(3))}
        {label(4, "Project")}
        {icon(PROJECT, PROP_VALUE_X - 1.0, row(4) - 8.0, 16.0, ORANGE, 1.7)}
        {value(4, project)}
    </g>)
}

// ---------------------------------------------------------------- shapes

fn fit(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16, max: f32) -> String {
    if kit::tw(ctx, text, size, weight) <= max {
        return text.to_owned();
    }
    let mut cut = text.to_owned();
    while !cut.is_empty() && kit::tw(ctx, &format!("{}…", cut.trim_end()), size, weight) > max {
        cut.pop();
    }
    format!("{}…", cut.trim_end())
}

/// A quiet skeleton bar standing in for text, vertically centered on `cy`.
fn skel<'a>(x: f32, cy: f32, w: f32) -> Svgr<'a> {
    fframes::svgr!(<rect x={x} y={cy - 3.0} width={w.max(0.5)} height="6" rx="3" fill="#ffffff" fill-opacity="0.08" />)
}

/// A lucide-style stroke icon drawn from its 24x24 path into a `size` box at (`x`, `y`).
fn icon<'a>(d: &'static str, x: f32, y: f32, size: f32, color: &'static str, stroke: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<path d={d} transform={format!("translate({x} {y}) scale({s})")} fill="none" stroke={color}
        stroke-width={stroke / s} stroke-linecap="round" stroke-linejoin="round" />)
}

/// Linear's workflow status circle, 14 px, centered on (`cx`, `cy`).
fn status_icon<'a>(group: Group, cx: f32, cy: f32) -> Svgr<'a> {
    match group {
        Group::Backlog => fframes::svgr!(<circle cx={cx} cy={cy} r="6" fill="none" stroke="#8a8f98" stroke-width="1.5" stroke-dasharray="2.36 2.35" />),
        Group::Todo => fframes::svgr!(<circle cx={cx} cy={cy} r="6" fill="none" stroke="#b9bcc2" stroke-width="1.5" />),
        Group::InProgress => fframes::svgr!(<g>
            <circle cx={cx} cy={cy} r="6" fill="none" stroke={YELLOW} stroke-width="1.5" />
            <path d={format!("M{cx} {} A3 3 0 0 1 {cx} {} Z", cy - 3.0, cy + 3.0)} fill={YELLOW} />
        </g>),
        Group::InReview => fframes::svgr!(<g>
            <circle cx={cx} cy={cy} r="6" fill="none" stroke={GREEN} stroke-width="1.5" />
            <path d={format!("M{cx} {cy} L{cx} {} A3 3 0 1 1 {} {cy} Z", cy - 3.0, cx - 3.0)} fill={GREEN} />
        </g>),
        Group::Done => fframes::svgr!(<g>
            <circle cx={cx} cy={cy} r="6.75" fill={ACCENT} />
            <path d={format!("M{} {cy} l2 2 l3.6 -3.8", cx - 3.0)} fill="none" stroke={PANEL} stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </g>),
    }
}

/// Linear's priority glyph in a 16 px box at (`x`, `y`): signal bars, urgent tile or dashes.
fn priority_icon<'a>(priority: Priority, x: f32, y: f32) -> Svgr<'a> {
    let level = match priority {
        Priority::Urgent => {
            return fframes::svgr!(<g>
                <rect x={x + 1.0} y={y + 1.0} width="14" height="14" rx="3.5" fill={ORANGE} />
                <rect x={x + 7.1} y={y + 3.8} width="1.8" height="5.6" rx="0.9" fill={PANEL} />
                <circle cx={x + 8.0} cy={y + 11.9} r="1.05" fill={PANEL} />
            </g>);
        }
        Priority::None => {
            return fframes::svgr!(<g>
                <rect x={x + 1.5} y={y + 7.25} width="3" height="1.5" rx="0.75" fill={MUTED} />
                <rect x={x + 6.5} y={y + 7.25} width="3" height="1.5" rx="0.75" fill={MUTED} />
                <rect x={x + 11.5} y={y + 7.25} width="3" height="1.5" rx="0.75" fill={MUTED} />
            </g>);
        }
        Priority::High => 3,
        Priority::Medium => 2,
        Priority::Low => 1,
    };
    let bars: Vec<Svgr> = (0..3)
        .map(|i| {
            let h = 5.0 + i as f32 * 3.5;
            let opacity = if i < level { 1.0 } else { 0.22 };
            fframes::svgr!(<rect x={x + 1.5 + i as f32 * 5.0} y={y + 14.0 - h} width="3" height={h} rx="1" fill="#b9bcc2" fill-opacity={opacity} />)
        })
        .collect();
    fframes::svgr!(<g>{bars}</g>)
}

const SEARCH: &str = "M19 11a8 8 0 1 1-16 0a8 8 0 1 1 16 0Z M21 21l-4.35-4.35";
const COMPOSE: &str = "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7 M18.4 2.6a2.1 2.1 0 1 1 3 3L12 15l-4 1 1-4Z";
const INBOX: &str = "M22 12h-6l-2 3h-4l-2-3H2 M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z";
const MY_ISSUES: &str = "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0Z M15 10a3 3 0 1 1-6 0a3 3 0 1 1 6 0Z M7 20.66V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.66";
const ISSUES: &str = "M8 8h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2Z M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2";
const CYCLES: &str = "M21 12a9 9 0 1 1-2.64-6.36L21 8 M21 3v5h-5";
const PROJECTS: &str = "M21 8l-9-5-9 5v8l9 5 9-5Z M3 8l9 5 9-5 M12 13v8";
const CUBE: &str = "M21 8l-9-5-9 5v8l9 5 9-5Z M3 8l9 5 9-5 M12 13v8";
const PROJECT: &str = "M12 3l8 4.5v9L12 21l-8-4.5v-9Z M12 12l8-4.5 M12 12v9 M12 12L4 7.5";
const CHEVRON_DOWN: &str = "M6 9l6 6 6-6";
const CHEVRON_RIGHT: &str = "M9 6l6 6-6 6";
const PLUS: &str = "M12 5v14 M5 12h14";
const FILTER: &str = "M3 6h18 M7 12h10 M10 18h4";
const DISPLAY: &str = "M21 4h-7 M10 4H3 M21 12h-9 M8 12H3 M21 20h-5 M12 20H3 M14 2v4 M8 10v4 M16 18v4";
const PULL_REQUEST: &str = "M9 6a3 3 0 1 1-6 0a3 3 0 1 1 6 0Z M21 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0Z M6 9v12 M13 6h3a2 2 0 0 1 2 2v7";
const STAR: &str = "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01Z";
