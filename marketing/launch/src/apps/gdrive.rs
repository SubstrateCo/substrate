//! Google Drive wireframe (web app, dark theme). Draws the PAGE only: `PAGE_W` x `PAGE_H`.
//!
//! `View` fields (start from `View::default()`, which holds the story content):
//! - `query: String`: text in the search field, already cut by the caller (`kit::typed`).
//!   Empty shows the "Search in Drive" placeholder.
//! - `search_focus: bool`: focused search field (lighter fill and a caret after the text).
//! - `results: f32` 0 to 1: the search results replace the "My Drive" folder view. The
//!   folder view fades out (0 to 0.45), the title swaps, the result rows fade and slide in
//!   one after another (0.35 to 0.95).
//! - `hover: Option<usize>`: hovered row (grey pill). `selected: Option<usize>`: selected row
//!   (blue pill). Both index the list that is shown: `matches` when `results >= 0.5`, else
//!   `files`. Any `selected` row swaps the filter chips for the action toolbar
//!   (close, "1 selected", share, download, copy link, more).
//! - `toast: f32` 0 to 1: the "Link copied" snackbar slides up and fades in at the
//!   bottom-left.
//! - `files`: rows of the "My Drive" list. `matches`: rows of the search results
//!   (row 0 is the story file "Onboarding mockups v3" in the "Design" folder).
//!
//! Anchors (page coordinates): `SEARCH_TEXT` (start of the search text, on its baseline),
//! `STORY_ROW` (center of results row 0), `COPY_LINK` (center of the copy-link icon in the
//! selection toolbar). Use `row_center(i)` for other result rows.
#![allow(dead_code)]
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, PAGE_H, PAGE_W, REGULAR, SANS};
use fframes::{FFramesContext, Svgr};

/// Start of the search text, on its baseline.
pub const SEARCH_TEXT: (f32, f32) = (SEARCH_X + 52.0, 37.5);
/// Center of the story row (row 0) in the search results.
pub const STORY_ROW: (f32, f32) = row_center(0);
/// Center of the copy-link icon in the selection toolbar.
pub const COPY_LINK: (f32, f32) = (TOOL_X + 2.0 * TOOL_STEP, CHIPS_CY);

/// Center of search results row `i`.
pub const fn row_center(i: usize) -> (f32, f32) {
    ((ROW_X0 + ROW_X1) / 2.0, RESULTS_ROWS_Y + i as f32 * ROW_H + ROW_H / 2.0)
}

const SEARCH_X: f32 = 196.0;
const SEARCH_W: f32 = 600.0;
const PANEL_X: f32 = 188.0;
const PANEL_Y: f32 = 64.0;
const PANEL_W: f32 = PAGE_W - PANEL_X - 12.0;
const PANEL_H: f32 = PAGE_H - PANEL_Y - 12.0;
const CX: f32 = 216.0;
const ROW_X0: f32 = 200.0;
const ROW_X1: f32 = PANEL_X + PANEL_W - 12.0;
const ROW_H: f32 = 36.0;
const CHIPS_CY: f32 = 134.0;
const TOOL_X: f32 = 372.0;
const TOOL_STEP: f32 = 40.0;
const DRIVE_HEADER_Y: f32 = 260.0;
const DRIVE_ROWS_Y: f32 = 270.0;
const RESULTS_HEADER_Y: f32 = 184.0;
const RESULTS_ROWS_Y: f32 = 197.0;
const COL_OWNER: f32 = 560.0;
const COL_DATE: f32 = 690.0;
const COL_LAST: f32 = 800.0;

const PAGE_BG: &str = "#1b1c1d";
const PANEL_BG: &str = "#131314";
const SURFACE: &str = "#282a2c";
const TEXT: &str = "#e3e3e3";
const TEXT_2: &str = "#c4c7c5";
const ACTIVE_BG: &str = "#004a77";
const ACTIVE_TEXT: &str = "#c2e7ff";
const ACCENT: &str = "#a8c7fa";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Doc,
    Sheet,
    Slides,
    Pdf,
    Design,
}

#[derive(Debug, Clone)]
pub struct FileRow {
    pub kind: Kind,
    /// `None` draws a skeleton row (quiet bars instead of text).
    pub name: Option<&'static str>,
    /// `None` draws a skeleton owner. `cast::YOU` shows as "me".
    pub owner: Option<Person>,
    pub modified: &'static str,
    /// File size in "My Drive", folder name in the search results (Location column).
    pub last: &'static str,
    /// Skeleton name bar width, used when `name` is `None`.
    pub bar: f32,
}

#[derive(Debug, Clone)]
pub struct View {
    pub query: String,
    pub search_focus: bool,
    pub results: f32,
    pub hover: Option<usize>,
    pub selected: Option<usize>,
    pub toast: f32,
    pub files: Vec<FileRow>,
    pub matches: Vec<FileRow>,
}

impl Default for View {
    fn default() -> Self {
        let skel = |kind, bar| FileRow { kind, name: None, owner: None, modified: "", last: "", bar };
        View {
            query: String::new(),
            search_focus: false,
            results: 0.0,
            hover: None,
            selected: None,
            toast: 0.0,
            files: vec![
                FileRow { kind: Kind::Doc, name: Some("Team offsite notes"), owner: Some(cast::ENGINEER), modified: "Dec 1", last: "36 KB", bar: 0.0 },
                FileRow { kind: Kind::Sheet, name: Some("Q4 pipeline"), owner: Some(cast::SALES), modified: "Nov 28", last: "212 KB", bar: 0.0 },
                FileRow { kind: Kind::Slides, name: Some("Launch plan"), owner: Some(cast::YOU), modified: "Nov 21", last: "4.1 MB", bar: 0.0 },
                skel(Kind::Pdf, 150.0),
                skel(Kind::Design, 118.0),
                skel(Kind::Doc, 170.0),
            ],
            matches: vec![
                FileRow { kind: Kind::Design, name: Some("Onboarding mockups v3"), owner: Some(cast::DESIGNER), modified: "Dec 2", last: "Design", bar: 0.0 },
                skel(Kind::Doc, 160.0),
                skel(Kind::Slides, 128.0),
            ],
        }
    }
}

/// A lucide-style stroke icon centered on (`cx`, `cy`), `size` px wide.
fn icon<'a>(d: &'static str, cx: f32, cy: f32, size: f32, color: &'static str, stroke: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<g transform={format!("translate({} {}) scale({s})", cx - size / 2.0, cy - size / 2.0)}>
        <path d={d} fill="none" stroke={color} stroke-width={stroke / s} stroke-linecap="round" stroke-linejoin="round" />
    </g>)
}

const I_SEARCH: &str = "M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0M21 21l-4.3-4.3";
const I_TUNE: &str = "M3 6h10M17 6h4M15 4v4M3 12h4M11 12h10M9 10v4M3 18h12M19 18h2M17 16v4";
const I_HELP: &str = "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01";
const I_GEAR: &str = "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0";
const I_APPS: &str = "M5 5h.01M12 5h.01M19 5h.01M5 12h.01M12 12h.01M19 12h.01M5 19h.01M12 19h.01M19 19h.01";
const I_PLUS: &str = "M12 5v14M5 12h14";
const I_HOME: &str = "M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z";
const I_DRIVE: &str = "M22 12H2M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11zM6 16h.01M10 16h.01";
const I_USERS: &str = "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75";
const I_CLOCK: &str = "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M12 6v6l4 2";
const I_STAR: &str = "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z";
const I_TRASH: &str = "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2";
const I_CLOUD: &str = "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z";
const I_CHEVRON: &str = "M6 9l6 6 6-6";
const I_LIST: &str = "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01";
const I_GRID: &str = "M3 3h7v7h-7zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7h-7z";
const I_CHECK: &str = "M20 6L9 17l-5-5";
const I_MORE: &str = "M12 5h.01M12 12h.01M12 19h.01";
const I_X: &str = "M18 6L6 18M6 6l12 12";
const I_SHARE: &str = "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M19 8v6M22 11h-6";
const I_DOWNLOAD: &str = "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3";
const I_LINK: &str = "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71";
const I_FOLDER: &str = "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z";

/// A filled folder glyph centered on (`cx`, `cy`).
fn folder<'a>(cx: f32, cy: f32, size: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<g transform={format!("translate({} {}) scale({s})", cx - size / 2.0, cy - size / 2.0)}>
        <path d={I_FOLDER} fill={TEXT_2} />
    </g>)
}

/// An original file-type glyph: a colored rounded square with a simple white mark.
fn file_glyph<'a>(kind: Kind, x: f32, cy: f32) -> Svgr<'a> {
    let y = cy - 9.0;
    let (color, mark) = match kind {
        Kind::Doc => ("#4285f4", "M5 6h8M5 9h8M5 12h5"),
        Kind::Sheet => ("#1e9e5a", "M4.5 5.5h9v7h-9zM4.5 9h9M9 5.5v7"),
        Kind::Slides => ("#f4b400", "M4.5 6h9v6h-9z"),
        Kind::Pdf => ("#ea4335", "M5 6.5h8M5 9.5h8M5 12.5h3"),
        Kind::Design => ("#9c6ade", "M4.5 8a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0M10.5 10h3.5v3.5h-3.5z"),
    };
    let pdf_fold = (kind == Kind::Pdf).then(|| fframes::svgr!(<path d={format!("M{} {} h-5 l5 5 z", x + 18.0, y)} fill="#ffffff" fill-opacity="0.35" />));
    fframes::svgr!(<g>
        <rect x={x} y={y} width="18" height="18" rx="4" fill={color} />
        {pdf_fold}
        <g transform={format!("translate({x} {y})")}>
            <path d={mark} fill="none" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </g>
    </g>)
}

/// A quiet skeleton bar standing in for text whose baseline is `baseline`.
fn bar<'a>(x: f32, baseline: f32, w: f32) -> Svgr<'a> {
    fframes::svgr!(<rect x={x} y={baseline - 8.0} width={w.max(0.5)} height="6" rx="3" fill="#ffffff" fill-opacity="0.11" />)
}

/// `text` cut with an ellipsis to fit `max` px.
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

fn top_bar<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let focus = view.search_focus;
    let fill = if focus { "#3a3c3e" } else { SURFACE };
    let (tx, ty) = SEARCH_TEXT;
    let text = if view.query.is_empty() {
        fframes::svgr!(<text x={tx} y={ty} font-size="15" font-weight={REGULAR} fill={TEXT_2}>"Search in Drive"</text>)
    } else {
        let shown = fit(ctx, &view.query, 15.0, REGULAR, SEARCH_W - 140.0);
        fframes::svgr!(<text x={tx} y={ty} font-size="15" font-weight={REGULAR} fill={TEXT}>{shown}</text>)
    };
    let caret = focus.then(|| {
        let x = tx + if view.query.is_empty() { 0.0 } else { kit::tw(ctx, &view.query, 15.0, REGULAR).min(SEARCH_W - 140.0) } + 1.0;
        fframes::svgr!(<rect x={x} y="22.5" width="1.5" height="19" rx="0.75" fill={ACCENT} />)
    });
    let clear = (!view.query.is_empty()).then(|| icon(I_X, SEARCH_X + SEARCH_W - 66.0, 32.0, 18.0, TEXT_2, 1.7));
    let shadow = focus.then(|| fframes::svgr!(<rect x={SEARCH_X} y="12" width={SEARCH_W} height="44" rx="22" fill="#000000" fill-opacity="0.35" />));
    fframes::svgr!(<g>
        // Logo: an original three-stroke triangle in Google green, yellow and blue.
        <g transform="translate(18 18)">
            <path d="M5 19.5 L11.2 8.6" fill="none" stroke="#34a853" stroke-width="3.6" stroke-linecap="round" />
            <path d="M14.8 4.6 L22.8 18.2" fill="none" stroke="#fbbc04" stroke-width="3.6" stroke-linecap="round" />
            <path d="M8.6 24 H22.6" fill="none" stroke="#4285f4" stroke-width="3.6" stroke-linecap="round" />
        </g>
        <text x="52" y="39" font-size="20" font-weight={REGULAR} fill={TEXT}>"Drive"</text>
        {shadow}
        <rect x={SEARCH_X} y="10" width={SEARCH_W} height="44" rx="22" fill={fill} />
        {icon(I_SEARCH, SEARCH_X + 26.0, 32.0, 19.0, TEXT_2, 1.8)}
        {text}
        {caret}
        {clear}
        {icon(I_TUNE, SEARCH_X + SEARCH_W - 30.0, 32.0, 19.0, TEXT_2, 1.8)}
        {icon(I_HELP, 852.0, 32.0, 20.0, TEXT_2, 1.7)}
        {icon(I_GEAR, 890.0, 32.0, 20.0, TEXT_2, 1.7)}
        {icon(I_APPS, 928.0, 32.0, 20.0, TEXT_2, 3.2)}
        {kit::avatar(ctx, &cast::YOU, 952.0, 16.0, 32.0, 16.0)}
    </g>)
}

fn nav<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let items: [(&'static str, &'static str); 6] = [
        (I_HOME, "Home"),
        (I_DRIVE, "My Drive"),
        (I_USERS, "Shared with me"),
        (I_CLOCK, "Recent"),
        (I_STAR, "Starred"),
        (I_TRASH, "Trash"),
    ];
    let rows: Vec<Svgr> = items
        .iter()
        .enumerate()
        .map(|(i, (d, label))| {
            let cy = 154.0 + i as f32 * 34.0;
            let active = i == 1;
            let (fg, weight) = if active { (ACTIVE_TEXT, MEDIUM) } else { (TEXT_2, REGULAR) };
            let pill = active.then(|| fframes::svgr!(<rect x="8" y={cy - 16.0} width="164" height="32" rx="16" fill={ACTIVE_BG} />));
            let label = fit(ctx, label, 13.5, weight, 110.0);
            fframes::svgr!(<g>
                {pill}
                {icon(*d, 32.0, cy, 18.0, fg, 1.7)}
                <text x="56" y={cy + 4.8} font-size="13.5" font-weight={weight} fill={fg}>{label}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <rect x="16" y="76" width="98" height="50" rx="16" fill="#37393b" />
        {icon(I_PLUS, 42.0, 101.0, 22.0, TEXT, 2.0)}
        <text x="62" y="106" font-size="14.5" font-weight={MEDIUM} fill={TEXT}>"New"</text>
        {rows}
        {icon(I_CLOUD, 32.0, 362.0, 18.0, TEXT_2, 1.7)}
        <text x="56" y="366.8" font-size="13.5" font-weight={REGULAR} fill={TEXT_2}>"Storage"</text>
        <rect x="24" y="384" width="140" height="4" rx="2" fill="#ffffff" fill-opacity="0.16" />
        <rect x="24" y="384" width={140.0 * 8.4 / 15.0} height="4" rx="2" fill={ACCENT} />
        <text x="24" y="406" font-size="11.5" font-weight={REGULAR} fill={TEXT_2}>"8.4 GB of 15 GB used"</text>
    </g>)
}

fn chips<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let mut x = CX - 8.0;
    let mut out: Vec<Svgr> = Vec::new();
    for label in ["Type", "People", "Modified"] {
        let w = kit::tw(ctx, label, 13.0, MEDIUM) + 14.0 + 26.0;
        out.push(fframes::svgr!(<g>
            <rect x={x + 0.5} y={CHIPS_CY - 15.5} width={w} height="31" rx="8" fill="none" stroke="#8e918f" stroke-opacity="0.7" stroke-width="1" />
            <text x={x + 14.0} y={CHIPS_CY + 4.5} font-size="13" font-weight={MEDIUM} fill={TEXT}>{label}</text>
            {icon(I_CHEVRON, x + w - 15.0, CHIPS_CY + 0.5, 16.0, TEXT_2, 1.8)}
        </g>));
        x += w + 8.0;
    }
    fframes::svgr!(<g>{out}</g>)
}

fn toolbar<'a>() -> Svgr<'a> {
    let icons = [I_SHARE, I_DOWNLOAD, I_LINK, I_MORE];
    let items: Vec<Svgr> = icons
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let stroke = if *d == I_MORE { 3.0 } else { 1.7 };
            icon(*d, TOOL_X + i as f32 * TOOL_STEP, CHIPS_CY, 19.0, TEXT, stroke)
        })
        .collect();
    fframes::svgr!(<g>
        <rect x={ROW_X0} y={CHIPS_CY - 17.0} width={ROW_X1 - ROW_X0} height="34" rx="17" fill={SURFACE} />
        {icon(I_X, CX + 6.0, CHIPS_CY, 18.0, TEXT, 1.8)}
        <text x={CX + 28.0} y={CHIPS_CY + 4.8} font-size="13.5" font-weight={MEDIUM} fill={TEXT}>"1 selected"</text>
        <rect x={TOOL_X - 30.0} y={CHIPS_CY - 10.0} width="1" height="20" fill="#ffffff" fill-opacity="0.14" />
        {items}
    </g>)
}

fn header<'a>(y: f32, last: &'static str) -> Svgr<'a> {
    fframes::svgr!(<g>
        <text x={CX} y={y} font-size="12.5" font-weight={MEDIUM} fill={TEXT_2}>"Name"</text>
        <text x={COL_OWNER} y={y} font-size="12.5" font-weight={MEDIUM} fill={TEXT_2}>"Owner"</text>
        <text x={COL_DATE} y={y} font-size="12.5" font-weight={MEDIUM} fill={TEXT_2}>"Last modified"</text>
        <text x={COL_LAST} y={y} font-size="12.5" font-weight={MEDIUM} fill={TEXT_2}>{last}</text>
        <rect x={ROW_X0 + 8.0} y={y + 9.5} width={ROW_X1 - ROW_X0 - 16.0} height="0.8" fill="#ffffff" fill-opacity="0.12" />
    </g>)
}

/// One list row with its top at `y`. `location`: the last column is a folder chip.
fn row<'a>(ctx: &FFramesContext<'a, '_>, file: &FileRow, y: f32, location: bool, hover: bool, selected: bool, divider: bool) -> Svgr<'a> {
    let cy = y + ROW_H / 2.0;
    let base = cy + 4.6;
    let bg = if selected {
        Some(fframes::svgr!(<rect x={ROW_X0} y={y} width={ROW_X1 - ROW_X0} height={ROW_H} rx={ROW_H / 2.0} fill={ACTIVE_BG} />))
    } else if hover {
        Some(fframes::svgr!(<rect x={ROW_X0} y={y} width={ROW_X1 - ROW_X0} height={ROW_H} rx={ROW_H / 2.0} fill="#ffffff" fill-opacity="0.08" />))
    } else {
        None
    };
    let line = divider.then(|| fframes::svgr!(<rect x={ROW_X0 + 8.0} y={y + ROW_H - 0.4} width={ROW_X1 - ROW_X0 - 16.0} height="0.8" fill="#ffffff" fill-opacity="0.07" />));
    let name_fg = if selected { ACTIVE_TEXT } else { TEXT };
    let meta_fg = if selected { ACTIVE_TEXT } else { TEXT_2 };
    let name = match file.name {
        Some(name) => {
            let shown = fit(ctx, name, 13.5, MEDIUM, COL_OWNER - CX - 48.0);
            fframes::svgr!(<text x={CX + 30.0} y={base} font-size="13.5" font-weight={MEDIUM} fill={name_fg}>{shown}</text>)
        }
        None => bar(CX + 30.0, base, file.bar),
    };
    let owner = match file.owner {
        Some(person) => {
            let label = if person.name == cast::YOU.name { "me".to_owned() } else { fit(ctx, person.first(), 13.0, REGULAR, COL_DATE - COL_OWNER - 44.0) };
            fframes::svgr!(<g>
                {kit::avatar(ctx, &person, COL_OWNER, cy - 11.0, 22.0, 11.0)}
                <text x={COL_OWNER + 30.0} y={base} font-size="13" font-weight={REGULAR} fill={meta_fg}>{label}</text>
            </g>)
        }
        None => fframes::svgr!(<g>
            <circle cx={COL_OWNER + 11.0} cy={cy} r="11" fill="#ffffff" fill-opacity="0.09" />
            {bar(COL_OWNER + 30.0, base, 44.0)}
        </g>),
    };
    let date = if file.modified.is_empty() {
        bar(COL_DATE, base, 46.0)
    } else {
        fframes::svgr!(<text x={COL_DATE} y={base} font-size="13" font-weight={REGULAR} fill={meta_fg}>{file.modified}</text>)
    };
    let last = match (file.last.is_empty(), location) {
        (true, true) => fframes::svgr!(<g>
            {folder(COL_LAST + 9.0, cy, 16.0)}
            {bar(COL_LAST + 24.0, base, 42.0)}
        </g>),
        (true, false) => bar(COL_LAST, base, 40.0),
        (false, true) => {
            let label = fit(ctx, file.last, 13.0, REGULAR, ROW_X1 - COL_LAST - 70.0);
            fframes::svgr!(<g>
                {folder(COL_LAST + 9.0, cy, 16.0)}
                <text x={COL_LAST + 24.0} y={base} font-size="13" font-weight={REGULAR} fill={meta_fg}>{label}</text>
            </g>)
        }
        (false, false) => fframes::svgr!(<text x={COL_LAST} y={base} font-size="13" font-weight={REGULAR} fill={meta_fg}>{file.last}</text>),
    };
    fframes::svgr!(<g>
        {line}
        {bg}
        {file_glyph(file.kind, CX, cy)}
        {name}
        {owner}
        {date}
        {last}
        {icon(I_MORE, ROW_X1 - 24.0, cy, 18.0, meta_fg, 2.8)}
    </g>)
}

fn rows<'a>(ctx: &FFramesContext<'a, '_>, files: &[FileRow], top: f32, location: bool, hover: Option<usize>, selected: Option<usize>, enter: &dyn Fn(usize) -> f32) -> Vec<Svgr<'a>> {
    let lit = |i: usize| hover == Some(i) || selected == Some(i);
    files
        .iter()
        .enumerate()
        .map(|(i, file)| {
            let p = enter(i);
            let y = top + i as f32 * ROW_H;
            let divider = i + 1 < files.len() && !lit(i) && !lit(i + 1);
            let body = row(ctx, file, y, location, hover == Some(i) && selected != Some(i), selected == Some(i), divider);
            fframes::svgr!(<g opacity={p.clamp(0.0, 1.0)} transform={format!("translate(0 {})", (1.0 - p.clamp(0.0, 1.0)) * 10.0)}>{body}</g>)
        })
        .collect()
}

fn folders<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let cards: Vec<Svgr> = ["Design", "Sales", "Product"]
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let x = CX - 8.0 + i as f32 * 188.0;
            let label = fit(ctx, name, 13.5, MEDIUM, 110.0);
            fframes::svgr!(<g>
                <rect x={x} y="190" width="176" height="44" rx="12" fill="#232426" />
                {folder(x + 24.0, 212.0, 19.0)}
                <text x={x + 46.0} y="216.8" font-size="13.5" font-weight={MEDIUM} fill={TEXT}>{label}</text>
                {icon(I_MORE, x + 176.0 - 20.0, 212.0, 18.0, TEXT_2, 2.8)}
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <text x={CX} y="178" font-size="13.5" font-weight={MEDIUM} fill={TEXT}>"Folders"</text>
        {cards}
    </g>)
}

pub fn render<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let r = view.results.clamp(0.0, 1.0);
    let show_results = r >= 0.5;
    let (d_hover, d_sel) = if show_results { (None, None) } else { (view.hover, view.selected) };
    let (r_hover, r_sel) = if show_results { (view.hover, view.selected) } else { (None, None) };
    let drive_op = 1.0 - kit::smooth(r, 0.0, 0.45);
    let title_out = 1.0 - kit::span(r, 0.0, 0.35);
    let title_in = kit::span(r, 0.4, 0.75);

    let drive_layer = (drive_op > 0.0).then(|| {
        let list = rows(ctx, &view.files, DRIVE_ROWS_Y, false, d_hover, d_sel, &|_| 1.0);
        fframes::svgr!(<g opacity={drive_op}>
            {folders(ctx)}
            {header(DRIVE_HEADER_Y, "File size")}
            {list}
        </g>)
    });
    let results_layer = (r > 0.35).then(|| {
        let list = rows(ctx, &view.matches, RESULTS_ROWS_Y, true, r_hover, r_sel, &|i| kit::ease_out(r, 0.35 + 0.1 * i as f32, 0.75 + 0.1 * i as f32));
        fframes::svgr!(<g>
            <g opacity={kit::span(r, 0.35, 0.6)}>{header(RESULTS_HEADER_Y, "Location")}</g>
            {list}
        </g>)
    });
    let title_w = kit::tw(ctx, "My Drive", 20.0, REGULAR);
    let titles = fframes::svgr!(<g>
        <g opacity={title_out}>
            <text x={CX} y="104" font-size="20" font-weight={REGULAR} fill={TEXT}>"My Drive"</text>
            {icon(I_CHEVRON, CX + title_w + 16.0, 98.0, 18.0, TEXT, 1.8)}
        </g>
        <text x={CX} y="104" font-size="20" font-weight={REGULAR} fill={TEXT} opacity={title_in}>"Search results"</text>
    </g>);
    let filter_row = if view.selected.is_some() { toolbar() } else { chips(ctx) };

    let toast = (view.toast > 0.0).then(|| {
        let p = view.toast.clamp(0.0, 1.0);
        let w = kit::tw(ctx, "Link copied", 14.0, REGULAR) + 18.0 + 46.0;
        let y = PAGE_H - 16.0 - 44.0 + (1.0 - p) * 18.0;
        fframes::svgr!(<g opacity={p}>
            <rect x="15" y={y + 3.0} width={w + 2.0} height="44" rx="8" fill="#000000" fill-opacity="0.4" />
            <rect x="16" y={y} width={w} height="44" rx="8" fill="#303134" />
            <rect x="16.5" y={y + 0.5} width={w - 1.0} height="43" rx="7.5" fill="none" stroke="#ffffff" stroke-opacity="0.1" stroke-width="1" />
            <text x="34" y={y + 27.0} font-size="14" font-weight={REGULAR} fill={TEXT}>"Link copied"</text>
            {icon(I_X, 16.0 + w - 24.0, y + 22.0, 16.0, TEXT_2, 1.8)}
        </g>)
    });

    fframes::svgr!(<g font-family={SANS}>
        <rect width={PAGE_W} height={PAGE_H} fill={PAGE_BG} />
        {top_bar(ctx, view)}
        {nav(ctx)}
        <defs><clipPath id="gdrive-panel"><rect x={PANEL_X} y={PANEL_Y} width={PANEL_W} height={PANEL_H} rx="16" /></clipPath></defs>
        <rect x={PANEL_X} y={PANEL_Y} width={PANEL_W} height={PANEL_H} rx="16" fill={PANEL_BG} />
        <g clip-path="url(#gdrive-panel)">
            {titles}
            <rect x={ROW_X1 - 78.0} y="85" width="78" height="30" rx="15" fill="none" stroke="#8e918f" stroke-opacity="0.7" stroke-width="1" />
            <path d={format!("M{} 85.5 h-23.5 a14.5 14.5 0 0 0 0 29 h23.5 z", ROW_X1 - 39.0)} fill={ACTIVE_BG} />
            <rect x={ROW_X1 - 39.0} y="85.5" width="0.8" height="29" fill="#8e918f" fill-opacity="0.7" />
            {icon(I_CHECK, ROW_X1 - 64.0, 100.0, 13.0, ACTIVE_TEXT, 2.0)}
            {icon(I_LIST, ROW_X1 - 50.0, 100.0, 13.0, ACTIVE_TEXT, 2.0)}
            {icon(I_GRID, ROW_X1 - 19.5, 100.0, 15.0, TEXT_2, 1.7)}
            {filter_row}
            {drive_layer}
            {results_layer}
        </g>
        {toast}
    </g>)
}
