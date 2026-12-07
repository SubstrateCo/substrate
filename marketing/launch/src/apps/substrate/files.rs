//! Substrate Files: the file library page and the "File" record sheet body.
//!
//! Draw `shell::frame` with `App::Files` active, then [`page`] on top. For the record,
//! pass [`sheet_body`] to `shell::sheet(ctx, "File", slide, body)`.
//!
//! `View` fields (the director animates these):
//! - `rows`: the file rows (story content from [`View::story`]); `skeleton_rows` quiet
//!   placeholder rows below them.
//! - `query: String`: text typed in the page search (already cut with `kit::typed`).
//!   `search_focus` draws the focus ring and caret. The typed prefix of a matching name
//!   gets a subtle primary highlight.
//! - `filtered` 0..1: the list filters to the rows whose name contains `match_term`
//!   ("onboarding"). Other rows fade out first, then the matches slide up to the top.
//! - `selected: Option<usize>` (row-selected background) and `hover: Option<usize>`
//!   (row hover tint), as indexes into `rows`.
//! - `agent_found` 0..1: agent presence on the story row (`story` index): 16 px agent
//!   avatar + primary "Found" tag at the right of the name, and a 1 px primary outline.
//!   In the sheet: agent avatar + "Found" tag next to the title.
//! - `preview` 0..1 (sheet): the preview mockup fades in over an empty card.
//! - `linked` 0..1 (sheet): the three linked records reveal one by one.
//!
//! Anchors (window coordinates unless noted): [`search_text_origin`], [`search_center`],
//! [`row_center`], [`story_row_center`] (follows `filtered`), [`story_name_origin`],
//! [`upload_center`], [`list_toggle_center`]. Sheet body local: [`SHEET_TITLE_ORIGIN`],
//! [`sheet_preview_rect`], [`sheet_linked_row_center`].
use super::shell::{
    self, ChipKind, Icon, RowIcon, SidebarGroup, TaskStatus, Tone, BORDER, BORDER_OPACITY, BORDER_SOLID, CARD,
    CONTROL_BORDER, FOREGROUND, INSET, MUTED, MUTED_FG, PRIMARY, PRIMARY_FG, R_BLOCK, R_ROW, R_SM, ROW_HOVER, ROW_HOVER_OPACITY,
    ROW_SELECTED, ROW_SELECTED_FG, SHEET_BODY_W, SURFACE,
};
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, REGULAR};
use fframes::{FFramesContext, Svgr};

// ---------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------

/// Kind of a library item (decides the icon and the sheet's "Type").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Folder,
    Design,
    Pdf,
    Csv,
}

impl FileKind {
    fn icon(self) -> Icon {
        match self {
            FileKind::Folder => Icon::Folder,
            FileKind::Design | FileKind::Pdf => Icon::File,
            FileKind::Csv => Icon::FileText,
        }
    }

    /// The label shown as "Type" in the sheet.
    pub fn label(self) -> &'static str {
        match self {
            FileKind::Folder => "Folder",
            FileKind::Design => "Design file",
            FileKind::Pdf => "PDF",
            FileKind::Csv => "CSV",
        }
    }
}

/// One row of the file list.
#[derive(Debug, Clone, Copy)]
pub struct FileRow {
    pub kind: FileKind,
    pub name: &'static str,
    pub owner: Person,
    pub modified: &'static str,
    /// "—" for folders.
    pub size: &'static str,
}

/// The story file.
pub const STORY_NAME: &str = "Onboarding mockups v3";
/// Index of the story file in [`View::story`] rows.
pub const STORY_INDEX: usize = 2;
/// The term the list filters to.
pub const MATCH_TERM: &str = "onboarding";

#[derive(Debug, Clone)]
pub struct View {
    pub rows: Vec<FileRow>,
    pub skeleton_rows: usize,
    pub match_term: &'static str,
    pub story: usize,
    pub query: String,
    pub search_focus: bool,
    pub filtered: f32,
    pub selected: Option<usize>,
    pub hover: Option<usize>,
    pub agent_found: f32,
    pub preview: f32,
    pub linked: f32,
}

impl View {
    /// The story library: two folders, the story file, two other files, three skeleton rows.
    pub fn story() -> Self {
        View {
            rows: vec![
                FileRow { kind: FileKind::Folder, name: "Design", owner: cast::DESIGNER, modified: "Dec 1", size: "—" },
                FileRow { kind: FileKind::Folder, name: "Sales", owner: cast::SALES, modified: "Nov 30", size: "—" },
                FileRow { kind: FileKind::Design, name: STORY_NAME, owner: cast::DESIGNER, modified: "Dec 2", size: "18.2 MB" },
                FileRow { kind: FileKind::Pdf, name: "Launch plan.pdf", owner: cast::YOU, modified: "Nov 21", size: "4.1 MB" },
                FileRow { kind: FileKind::Csv, name: "Q4 pipeline.csv", owner: cast::SALES, modified: "Nov 28", size: "212 KB" },
            ],
            skeleton_rows: 3,
            match_term: MATCH_TERM,
            story: STORY_INDEX,
            query: String::new(),
            search_focus: false,
            filtered: 0.0,
            selected: None,
            hover: None,
            agent_found: 0.0,
            preview: 1.0,
            linked: 1.0,
        }
    }
}

impl Default for View {
    fn default() -> Self {
        View::story()
    }
}

// ---------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------

const PAD: f32 = 24.0;
const X0: f32 = shell::CONTENT_X + shell::SIDEBAR_W + PAD;
const LIST_W: f32 = kit::SUB_W - X0 - PAD;
const X1: f32 = X0 + LIST_W;
const TITLE_CY: f32 = shell::CONTENT_Y + 36.0;
const DESC_BASE: f32 = shell::CONTENT_Y + 64.0;
const TOOLBAR_Y: f32 = shell::CONTENT_Y + 84.0;
const CONTROL_H: f32 = 32.0;
const SEARCH_W: f32 = 280.0;
const LIST_HEAD_Y: f32 = TOOLBAR_Y + CONTROL_H + 16.0;
const LIST_HEAD_H: f32 = 32.0;
const LIST_TOP: f32 = LIST_HEAD_Y + LIST_HEAD_H;
const ROW: f32 = 40.0;
const TILE: f32 = 28.0;
const NAME_X: f32 = X0 + 12.0 + TILE + 12.0;
const OWNER_X: f32 = X0 + 470.0;
const MOD_X: f32 = X0 + 650.0;
const SIZE_R: f32 = X1 - 12.0;
const SEG: f32 = 28.0;
const SEG_W: f32 = 2.0 * SEG + 4.0;

/// Where typed search text starts (x, baseline y).
pub fn search_text_origin() -> (f32, f32) {
    (X0 + 34.0, shell::baseline(TOOLBAR_Y + CONTROL_H / 2.0, 14.0))
}

/// Centre of the page search input.
pub fn search_center() -> (f32, f32) {
    (X0 + SEARCH_W / 2.0, TOOLBAR_Y + CONTROL_H / 2.0)
}

/// Centre of unfiltered row `i` (skeleton rows continue after the real rows).
pub fn row_center(i: usize) -> (f32, f32) {
    ((X0 + X1) / 2.0, LIST_TOP + i as f32 * ROW + ROW / 2.0)
}

/// Fade of the rows that do not match, from `filtered`.
fn fade_out(filtered: f32) -> f32 {
    1.0 - kit::span(filtered, 0.0, 0.5)
}

/// Slide of the matching rows towards the top, from `filtered`.
fn slide(filtered: f32) -> f32 {
    kit::smooth(filtered, 0.25, 1.0)
}

/// Centre of the story row (index [`STORY_INDEX`], first match) at `filtered`.
pub fn story_row_center(filtered: f32) -> (f32, f32) {
    let s = slide(filtered);
    let i = STORY_INDEX as f32 * (1.0 - s);
    ((X0 + X1) / 2.0, LIST_TOP + i * ROW + ROW / 2.0)
}

/// Start of the story file name (x, baseline y) at `filtered`.
pub fn story_name_origin(filtered: f32) -> (f32, f32) {
    let (_, cy) = story_row_center(filtered);
    (NAME_X, shell::baseline(cy, 14.0))
}

/// Centre of the "Upload" button.
pub fn upload_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let w = upload_width(ctx);
    (X1 - w / 2.0, TITLE_CY)
}

/// Centre of the List segment of the layout toggle.
pub fn list_toggle_center() -> (f32, f32) {
    (X1 - SEG_W + 2.0 + SEG / 2.0, TOOLBAR_Y + CONTROL_H / 2.0)
}

// ---------------------------------------------------------------------------------------
// Local icons (lucide geometry, drawn like `shell::icon`)
// ---------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
enum Local {
    Upload,
    List,
    LayoutGrid,
    UserRound,
}

fn local_icon<'a>(ic: Local, x: f32, y: f32, size: f32, color: &str, opacity: f32) -> Svgr<'a> {
    let s = size / 24.0;
    let parts: Vec<Svgr> = match ic {
        Local::Upload => vec![
            fframes::svgr!(<path d="M12 3v12" />),
            fframes::svgr!(<path d="m17 8-5-5-5 5" />),
            fframes::svgr!(<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />),
        ],
        Local::List => vec![fframes::svgr!(<path d="M3 6h.01M3 12h.01M3 18h.01M8 6h13M8 12h13M8 18h13" />)],
        Local::LayoutGrid => vec![
            fframes::svgr!(<rect x="3" y="3" width="7" height="7" rx="1" />),
            fframes::svgr!(<rect x="14" y="3" width="7" height="7" rx="1" />),
            fframes::svgr!(<rect x="14" y="14" width="7" height="7" rx="1" />),
            fframes::svgr!(<rect x="3" y="14" width="7" height="7" rx="1" />),
        ],
        Local::UserRound => vec![fframes::svgr!(<circle cx="12" cy="8" r="5" />), fframes::svgr!(<path d="M20 21a8 8 0 0 0-16 0" />)],
    };
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale({s})")} opacity={opacity}
        fill="none" stroke={color.to_owned()} stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        {parts}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

fn sidebar_groups() -> Vec<SidebarGroup<'static>> {
    vec![SidebarGroup {
        title: None,
        rows: vec![
            shell::row(RowIcon::Icon(Icon::Folder), "All files").selected(),
            // Drawn by hand below: the UserRound icon is not in the shell.
            shell::row(RowIcon::None, ""),
            shell::row(RowIcon::Icon(Icon::Users), "Shared with me"),
        ],
    }]
}

fn files_sidebar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let groups = sidebar_groups();
    let rx = shell::sidebar_row_x();
    let cy = shell::sidebar_row_y(&groups, 0, 1) + shell::ROW_H / 2.0;
    fframes::svgr!(<g>
        {shell::sidebar(ctx, "Files", &groups)}
        {local_icon(Local::UserRound, rx + 8.0, cy - 8.0, 16.0, MUTED_FG, 1.0)}
        <text x={rx + 32.0} y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={MUTED_FG}>"My files"</text>
    </g>)
}

fn upload_width(ctx: &FFramesContext<'_, '_>) -> f32 {
    10.0 + 22.0 + kit::tw(ctx, "Upload", 13.0, MEDIUM) + 10.0
}

/// The primary "Upload" button (same geometry as `shell::button`, local Upload icon).
fn upload_button<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let w = upload_width(ctx);
    let x = X1 - w;
    let y = TITLE_CY - shell::BUTTON_H / 2.0;
    fframes::svgr!(<g>
        <rect x={x} y={y} width={w} height={shell::BUTTON_H} rx={R_ROW} fill={PRIMARY} />
        {local_icon(Local::Upload, x + 10.0, y + 6.0, 16.0, PRIMARY_FG, 1.0)}
        <text x={x + 32.0} y={shell::baseline(TITLE_CY, 13.0)} font-size="13" font-weight={MEDIUM} fill={PRIMARY_FG}>"Upload"</text>
    </g>)
}

fn page_header<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    fframes::svgr!(<g>
        <text x={X0} y={shell::baseline(TITLE_CY, 20.0)} font-size="20" font-weight={MEDIUM} fill={FOREGROUND}>"All files"</text>
        <text x={X0} y={DESC_BASE} font-size="14" font-weight={REGULAR} fill={MUTED_FG}>"Files and folders shared across your workspace"</text>
        {upload_button(ctx)}
    </g>)
}

fn toolbar<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let y = TOOLBAR_Y;
    let cy = y + CONTROL_H / 2.0;
    let (tx, tb) = search_text_origin();
    let text = if view.query.is_empty() {
        let caret = view.search_focus.then(|| fframes::svgr!(<rect x={tx} y={cy - 8.0} width="1.2" height="16" fill={PRIMARY} />));
        fframes::svgr!(<g>
            <text x={tx} y={tb} font-size="14" font-weight={REGULAR} fill={MUTED_FG}>"Search files and folders"</text>
            {caret}
        </g>)
    } else {
        let shown = shell::ellipsize(ctx, &view.query, 14.0, REGULAR, SEARCH_W - 34.0 - 12.0);
        let caret_x = tx + kit::tw(ctx, &shown, 14.0, REGULAR) + 1.0;
        let caret = view.search_focus.then(|| fframes::svgr!(<rect x={caret_x} y={cy - 8.0} width="1.2" height="16" fill={PRIMARY} />));
        fframes::svgr!(<g>
            <text x={tx} y={tb} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>{shown}</text>
            {caret}
        </g>)
    };
    let (stroke, stroke_o) = if view.search_focus { (PRIMARY, 1.0) } else { (CONTROL_BORDER, 1.0) };
    let ring = view.search_focus.then(|| {
        fframes::svgr!(<rect x={X0 - 1.5} y={y - 1.5} width={SEARCH_W + 3.0} height={CONTROL_H + 3.0} rx={R_ROW + 1.5}
            fill="none" stroke={PRIMARY} stroke-opacity="0.25" stroke-width="3" />)
    });

    // Type filter chip.
    let type_x = X0 + SEARCH_W + 8.0;
    let type_w = 12.0 + kit::tw(ctx, "Type", 14.0, REGULAR) + 6.0 + 14.0 + 10.0;

    // List / Thumbnails toggle.
    let seg_x = X1 - SEG_W;
    let seg_y = y + (CONTROL_H - SEG - 4.0) / 2.0;
    fframes::svgr!(<g>
        {ring}
        <rect x={X0 + 0.5} y={y + 0.5} width={SEARCH_W - 1.0} height={CONTROL_H - 1.0} rx={R_ROW}
            fill="#ffffff" fill-opacity="0.03" stroke={stroke} stroke-opacity={stroke_o} stroke-width="1" />
        {shell::icon(Icon::Search, X0 + 11.0, cy - 7.0, 14.0, MUTED_FG, 1.0)}
        {text}
        <rect x={type_x + 0.5} y={y + 0.5} width={type_w - 1.0} height={CONTROL_H - 1.0} rx={R_ROW}
            fill="#ffffff" fill-opacity="0.03" stroke={CONTROL_BORDER} stroke-width="1" />
        <text x={type_x + 12.0} y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>"Type"</text>
        {shell::icon(Icon::ChevronDown, type_x + type_w - 24.0, cy - 7.0, 14.0, MUTED_FG, 1.0)}
        <rect x={seg_x + 0.5} y={seg_y + 0.5} width={SEG_W - 1.0} height={SEG + 3.0} rx={R_ROW}
            fill="none" stroke={BORDER} stroke-opacity="0.14" stroke-width="1" />
        <rect x={seg_x + 2.0} y={seg_y + 2.0} width={SEG} height={SEG} rx={R_SM} fill={shell::ACCENT} />
        {local_icon(Local::List, seg_x + 2.0 + 6.0, seg_y + 2.0 + 6.0, 16.0, shell::ACCENT_FG, 1.0)}
        {local_icon(Local::LayoutGrid, seg_x + 2.0 + SEG + 6.0, seg_y + 2.0 + 6.0, 16.0, MUTED_FG, 1.0)}
    </g>)
}

fn list_header<'a>() -> Svgr<'a> {
    let b = shell::baseline(LIST_HEAD_Y + LIST_HEAD_H / 2.0, 12.0);
    fframes::svgr!(<g>
        <text x={X0 + 12.0} y={b} font-size="12" font-weight={MEDIUM} fill={MUTED_FG}>"Name"</text>
        <text x={OWNER_X} y={b} font-size="12" font-weight={MEDIUM} fill={MUTED_FG}>"Owner"</text>
        <text x={MOD_X} y={b} font-size="12" font-weight={MEDIUM} fill={MUTED_FG}>"Modified"</text>
        <text x={SIZE_R} y={b} text-anchor="end" font-size="12" font-weight={MEDIUM} fill={MUTED_FG}>"Size"</text>
        {shell::hairline(X0, LIST_TOP - 0.5, X1, LIST_TOP - 0.5)}
    </g>)
}

/// The leading 28 px icon tile (inset background, muted icon), like the real name cell.
fn file_tile<'a>(kind: FileKind, x: f32, cy: f32) -> Svgr<'a> {
    fframes::svgr!(<g>
        <rect x={x} y={cy - TILE / 2.0} width={TILE} height={TILE} rx={R_ROW} fill={INSET}
            stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
        {shell::icon(kind.icon(), x + 6.0, cy - 8.0, 16.0, MUTED_FG, 1.0)}
    </g>)
}

/// Length (in chars) of the prefix of `name` that matches `query` case-insensitively.
fn matched_prefix(name: &str, query: &str) -> Option<String> {
    let q = query.trim();
    if q.is_empty() {
        return None;
    }
    let n: Vec<char> = name.chars().collect();
    let qc: Vec<char> = q.chars().collect();
    if qc.len() > n.len() {
        return None;
    }
    let ok = n.iter().zip(qc.iter()).all(|(a, b)| a.to_lowercase().eq(b.to_lowercase()));
    ok.then(|| n[..qc.len()].iter().collect())
}

/// Agent presence at the right end of the name column: avatar + "Found" tag. Returns the
/// left x of the group so that the name can stop before it.
fn found_marker<'a>(ctx: &FFramesContext<'a, '_>, cy: f32, a: f32, ring: &str) -> (Svgr<'a>, f32) {
    let right = OWNER_X - 20.0;
    let tag_w = 6.0 + kit::tw(ctx, "Found", 12.0, MEDIUM) + 6.0;
    let tag_x = right - tag_w;
    let av_x = tag_x - 6.0 - 16.0;
    let (tag, _) = shell::tag(ctx, "Found", tag_x, cy - shell::TAG_H / 2.0, Tone::Primary);
    let svg = fframes::svgr!(<g opacity={a} transform={format!("translate({} 0)", (1.0 - a) * 6.0)}>
        {shell::agent_avatar_on(av_x, cy - 8.0, 16.0, None, ring)}
        {tag}
    </g>);
    (svg, av_x)
}

fn file_row<'a>(ctx: &FFramesContext<'a, '_>, view: &View, i: usize, r: &FileRow, y: f32) -> Svgr<'a> {
    let cy = y + ROW / 2.0;
    let selected = view.selected == Some(i);
    let hovered = view.hover == Some(i) && !selected;
    let is_story = i == view.story;
    let found = if is_story { view.agent_found.clamp(0.0, 1.0) } else { 0.0 };
    let bg = if selected {
        Some(fframes::svgr!(<rect x={X0} y={y + 1.0} width={LIST_W} height={ROW - 2.0} rx={R_ROW} fill={ROW_SELECTED} />))
    } else if hovered {
        Some(fframes::svgr!(<rect x={X0} y={y + 1.0} width={LIST_W} height={ROW - 2.0} rx={R_ROW} fill={ROW_HOVER} fill-opacity={ROW_HOVER_OPACITY} />))
    } else {
        None
    };
    let outline = (found > 0.001).then(|| {
        fframes::svgr!(<rect x={X0 + 0.5} y={y + 1.5} width={LIST_W - 1.0} height={ROW - 3.0} rx={R_ROW}
            fill="none" stroke={PRIMARY} stroke-opacity={found} stroke-width="1" />)
    });
    let (name_fg, meta_fg) = if selected { (ROW_SELECTED_FG, ROW_SELECTED_FG) } else { (FOREGROUND, MUTED_FG) };
    let ring = if selected { ROW_SELECTED } else { SURFACE };
    let (marker, marker_x) = if found > 0.001 {
        let (m, mx) = found_marker(ctx, cy, found, ring);
        (Some(m), mx)
    } else {
        (None, OWNER_X - 16.0)
    };
    let name = shell::ellipsize(ctx, r.name, 14.0, REGULAR, marker_x - 12.0 - NAME_X);
    let highlight = matched_prefix(&name, &view.query).map(|p| {
        let w = kit::tw(ctx, &p, 14.0, REGULAR);
        fframes::svgr!(<rect x={NAME_X - 2.0} y={cy - 10.0} width={w + 4.0} height="20" rx="4" fill={PRIMARY} fill-opacity="0.2" />)
    });
    let owner_name = shell::ellipsize(ctx, r.owner.first(), 13.0, REGULAR, MOD_X - 16.0 - (OWNER_X + 28.0));
    fframes::svgr!(<g>
        {bg}
        {outline}
        {file_tile(r.kind, X0 + 12.0, cy)}
        {highlight}
        <text x={NAME_X} y={shell::baseline(cy, 14.0)} font-size="14" font-weight={REGULAR} fill={name_fg}>{name}</text>
        {marker}
        {shell::person_avatar(ctx, &r.owner, OWNER_X, cy - 10.0, 20.0)}
        <text x={OWNER_X + 28.0} y={shell::baseline(cy, 13.0)} font-size="13" font-weight={REGULAR} fill={name_fg}>{owner_name}</text>
        <text x={MOD_X} y={shell::baseline(cy, 13.0)} font-size="13" font-weight={REGULAR} fill={meta_fg}>{r.modified}</text>
        <text x={SIZE_R} y={shell::baseline(cy, 13.0)} text-anchor="end" font-size="13" font-weight={REGULAR} fill={meta_fg}>{r.size}</text>
    </g>)
}

fn skeleton_row<'a>(i: usize, y: f32) -> Svgr<'a> {
    let cy = y + ROW / 2.0;
    let name_w = [150.0, 112.0, 176.0][i % 3];
    fframes::svgr!(<g>
        <rect x={X0 + 12.0} y={cy - TILE / 2.0} width={TILE} height={TILE} rx={R_ROW} fill={INSET}
            stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
        {shell::skeleton(NAME_X, cy - 3.0, name_w, 6.0)}
        <circle cx={OWNER_X + 10.0} cy={cy} r="10" fill={MUTED} />
        {shell::skeleton(OWNER_X + 28.0, cy - 3.0, 44.0, 6.0)}
        {shell::skeleton(MOD_X, cy - 3.0, 40.0, 6.0)}
        {shell::skeleton(SIZE_R - 42.0, cy - 3.0, 42.0, 6.0)}
    </g>)
}

fn file_list<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let f = view.filtered.clamp(0.0, 1.0);
    let fade = fade_out(f);
    let s = slide(f);
    let term = view.match_term.to_lowercase();
    let mut faded: Vec<Svgr> = Vec::new();
    let mut moving: Vec<Svgr> = Vec::new();
    let mut rank = 0usize;
    for (i, r) in view.rows.iter().enumerate() {
        let matches = !term.is_empty() && r.name.to_lowercase().contains(&term);
        if matches {
            let target = rank as f32;
            rank += 1;
            let pos = i as f32 + (target - i as f32) * s;
            let y = LIST_TOP + pos * ROW;
            moving.push(fframes::svgr!(<g>
                {file_row(ctx, view, i, r, y)}
                {shell::hairline(X0, y + ROW - 0.5, X1, y + ROW - 0.5)}
            </g>));
        } else if fade > 0.001 {
            let y = LIST_TOP + i as f32 * ROW;
            faded.push(fframes::svgr!(<g opacity={fade} transform={format!("translate(0 {})", (1.0 - fade) * 6.0)}>
                {file_row(ctx, view, i, r, y)}
                {shell::hairline(X0, y + ROW - 0.5, X1, y + ROW - 0.5)}
            </g>));
        }
    }
    if fade > 0.001 {
        for k in 0..view.skeleton_rows {
            let y = LIST_TOP + (view.rows.len() + k) as f32 * ROW;
            let last = k + 1 == view.skeleton_rows;
            let line = (!last).then(|| shell::hairline(X0, y + ROW - 0.5, X1, y + ROW - 0.5));
            faded.push(fframes::svgr!(<g opacity={fade} transform={format!("translate(0 {})", (1.0 - fade) * 6.0)}>
                {skeleton_row(k, y)}
                {line}
            </g>));
        }
    }
    fframes::svgr!(<g>
        {list_header()}
        {faded}
        {moving}
    </g>)
}

/// The Files page (page sidebar + main pane) in window coordinates. Draw it over
/// `shell::frame` with `App::Files` active.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={kit::SANS}>
        {files_sidebar(ctx)}
        {page_header(ctx)}
        {toolbar(ctx, view)}
        {file_list(ctx, view)}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Sheet body
// ---------------------------------------------------------------------------------------

/// Title baseline origin in sheet body coordinates.
pub const SHEET_TITLE_ORIGIN: (f32, f32) = (0.0, 20.0);
const PREVIEW_TITLE_Y: f32 = 32.0;
const PREVIEW_Y: f32 = PREVIEW_TITLE_Y + shell::SECTION_H + 2.0;
const PREVIEW_H: f32 = SHEET_BODY_W * 9.0 / 16.0;
const PROPS_Y: f32 = PREVIEW_Y + PREVIEW_H + 8.0;
const LINKED_TITLE_Y: f32 = PROPS_Y + 5.0 * shell::PROP_ROW_H + 6.0;
const LINKED_Y: f32 = LINKED_TITLE_Y + shell::SECTION_H;
const LINKED_ROW: f32 = 28.0;

/// The preview card (x, y, w, h) in sheet body coordinates.
pub fn sheet_preview_rect() -> (f32, f32, f32, f32) {
    (0.0, PREVIEW_Y, SHEET_BODY_W, PREVIEW_H)
}

/// Centre of linked record row `i` (0 event, 1 task, 2 channel) in sheet body coordinates.
pub fn sheet_linked_row_center(i: usize) -> (f32, f32) {
    (SHEET_BODY_W / 2.0, LINKED_Y + i as f32 * LINKED_ROW + LINKED_ROW / 2.0)
}

/// One phone-like screen of the mockup preview, `w` x `h` at (x, y).
fn phone<'a>(x: f32, y: f32, w: f32, h: f32, variant: usize) -> Svgr<'a> {
    let ix = x + 8.0;
    let iw = w - 16.0;
    let lines: [f32; 3] = match variant {
        0 => [0.8, 0.62, 0.7],
        1 => [0.72, 0.86, 0.5],
        _ => [0.66, 0.78, 0.58],
    };
    let block_h = if variant == 1 { 46.0 } else { 36.0 };
    let ly = y + 30.0 + block_h + 12.0;
    let line_svgs: Vec<Svgr> = lines.iter().enumerate().map(|(k, f)| shell::skeleton(ix, ly + k as f32 * 11.0, iw * f, 5.0)).collect();
    fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx="10" fill={SURFACE} stroke={BORDER_SOLID} stroke-width="1" />
        {shell::skeleton(x + w / 2.0 - 9.0, y + 7.0, 18.0, 4.0)}
        {shell::skeleton(ix, y + 18.0, iw * 0.5, 5.0)}
        <rect x={ix} y={y + 30.0} width={iw} height={block_h} rx="4" fill={FOREGROUND} fill-opacity="0.06" />
        {line_svgs}
        <rect x={ix} y={y + h - 22.0} width={iw} height="12" rx="4" fill={FOREGROUND} fill-opacity="0.1" />
    </g>)
}

fn preview_block<'a>(view: &View) -> Svgr<'a> {
    let p = view.preview.clamp(0.0, 1.0);
    let (x, y, w, h) = sheet_preview_rect();
    let pw = 72.0;
    let gap = 22.0;
    let total = 3.0 * pw + 2.0 * gap;
    let px0 = x + (w - total) / 2.0;
    let heights = [138.0, 156.0, 138.0];
    let phones: Vec<Svgr> = heights
        .iter()
        .enumerate()
        .map(|(k, ph)| phone(px0 + k as f32 * (pw + gap), y + (h - ph) / 2.0, pw, *ph, k))
        .collect();
    let placeholder = (p < 0.999).then(|| shell::icon(Icon::File, x + w / 2.0 - 10.0, y + h / 2.0 - 10.0, 20.0, MUTED_FG, (1.0 - p) * 0.6));
    fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={R_BLOCK} fill={CARD}
            stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
        {placeholder}
        <g opacity={p} transform={format!("translate(0 {})", (1.0 - p) * 6.0)}>{phones}</g>
    </g>)
}

fn linked_rows<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let items: [(ChipKind, &str, &str); 3] = [
        (ChipKind::Event, "Design review", "Thu, Dec 10"),
        (ChipKind::Task(TaskStatus::InProgress), "Onboarding flow redesign", "In progress"),
        (ChipKind::Channel, "team", "Channel"),
    ];
    let l = view.linked.clamp(0.0, 1.0);
    let rows: Vec<Svgr> = items
        .iter()
        .enumerate()
        .map(|(i, (kind, label, meta))| {
            let p = kit::ease_out(l * 3.0 - i as f32, 0.0, 1.0);
            let y = LINKED_Y + i as f32 * LINKED_ROW;
            let b = y + 20.0;
            let (c, _) = shell::chip(ctx, *kind, label, 0.0, b);
            fframes::svgr!(<g opacity={p} transform={format!("translate(0 {})", (1.0 - p) * 6.0)}>
                {c}
                <text x={SHEET_BODY_W} y={b - 1.0} text-anchor="end" font-size="12" font-weight={REGULAR} fill={MUTED_FG}>{*meta}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>{rows}</g>)
}

/// The body of the "File" record sheet in sheet body coordinates (origin top-left,
/// `shell::SHEET_BODY_W` wide). Pass it to `shell::sheet(ctx, "File", slide, body)`.
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let w = SHEET_BODY_W;
    let row = view.rows.get(view.story).copied().unwrap_or(FileRow {
        kind: FileKind::Design,
        name: STORY_NAME,
        owner: cast::DESIGNER,
        modified: "Dec 2",
        size: "18.2 MB",
    });
    let a = view.agent_found.clamp(0.0, 1.0);
    let tag_w = 6.0 + kit::tw(ctx, "Found", 12.0, MEDIUM) + 6.0;
    let found_w = 10.0 + 16.0 + 6.0 + tag_w;
    let title = shell::ellipsize(ctx, row.name, 18.0, MEDIUM, w - found_w);
    let title_w = kit::tw(ctx, &title, 18.0, MEDIUM);
    let found = (a > 0.001).then(|| {
        let ax = title_w + 10.0;
        let cy = 14.0;
        let (t, _) = shell::tag(ctx, "Found", ax + 22.0, cy - shell::TAG_H / 2.0, Tone::Primary);
        fframes::svgr!(<g opacity={a} transform={format!("translate({} 0)", (1.0 - a) * 6.0)}>
            {shell::agent_avatar(ax, cy - 8.0, 16.0, None)}
            {t}
        </g>)
    });
    let owner_val = fframes::svgr!(<g>
        {shell::person_avatar(ctx, &row.owner, 0.0, 6.0, 20.0)}
        <text x="28" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>{row.owner.name}</text>
    </g>);
    let access_val = fframes::svgr!(<g>
        {shell::icon(Icon::Users, 0.0, 8.0, 16.0, MUTED_FG, 1.0)}
        <text x="24" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>"Design team"</text>
    </g>);
    let pr = shell::PROP_ROW_H;
    fframes::svgr!(<g>
        <text x={SHEET_TITLE_ORIGIN.0} y={SHEET_TITLE_ORIGIN.1} font-size="18" font-weight={MEDIUM} fill={FOREGROUND}>{title}</text>
        {found}
        {shell::section_title(ctx, 0.0, PREVIEW_TITLE_Y, "Preview", None)}
        {preview_block(view)}
        {shell::property_row(ctx, 0.0, PROPS_Y, w, "Type", shell::prop_text(row.kind.label()))}
        {shell::property_row(ctx, 0.0, PROPS_Y + pr, w, "Size", shell::prop_text(row.size))}
        {shell::property_row(ctx, 0.0, PROPS_Y + 2.0 * pr, w, "Modified", shell::prop_text(row.modified))}
        {shell::property_row(ctx, 0.0, PROPS_Y + 3.0 * pr, w, "Owner", owner_val)}
        {shell::property_row(ctx, 0.0, PROPS_Y + 4.0 * pr, w, "Access", access_val)}
        {shell::section_title(ctx, 0.0, LINKED_TITLE_Y, "Linked records", Some("3"))}
        {linked_rows(ctx, view)}
    </g>)
}
