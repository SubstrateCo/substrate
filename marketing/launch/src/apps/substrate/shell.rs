//! Substrate shell: tokens, icons, the window frame and the page building blocks shared by
//! every Substrate page wireframe (Messages, Tasks, CRM, Interactions, Agents, Calendar,
//! Files). Pages import it as `super::shell`.
//!
//! Coordinates are logical px in the Substrate window (`kit::SUB_W` x `kit::SUB_H`,
//! 1200 x 675, origin top-left). `x`, `y` are the top-left corner unless a function says
//! otherwise.
//!
//! Layout:
//! - Title bar `0..TITLE_H` (40), workspace activity centred.
//! - Rail `0..RAIL_W` (56) below the title bar. [`rail_item_center`] aims at an app.
//! - Content area [`content_rect`] (56, 40, 1144, 635), rounded top-left corner.
//! - Page sidebar [`sidebar`] `SIDEBAR_W` (216) wide at the content's left.
//! - Main pane [`main_rect`]; pane header [`pane_header`] is `PANE_HEADER_H` (48) high.
//! - Record sheet [`sheet`] `SHEET_W` (400) wide at the right; its body is drawn in local
//!   coordinates from [`sheet_body_origin`], [`SHEET_BODY_W`] wide.
//!
//! Animatable values: `Shell::highlight` (rail glow 0..1), `Shell::search` (typed text),
//! `sheet(.., slide, ..)` (0 off screen, 1 fully in). Everything else is plain data.
#![allow(dead_code)]
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, REGULAR, SANS, SEMIBOLD, SUB_H, SUB_W};
use fframes::{FFramesContext, Svgr};

// ---------------------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------------------

/// App rail and title bar.
pub const RAIL: &str = "#0b0c0e";
/// Rail icons. Idle icons use it at [`RAIL_IDLE_OPACITY`].
pub const RAIL_FG: &str = "#e9ebee";
/// Opacity of idle rail icons.
pub const RAIL_IDLE_OPACITY: f32 = 0.7;
/// App background.
pub const BACKGROUND: &str = "#101213";
/// Page sidebar.
pub const SIDEBAR: &str = "#141517";
/// Main content.
pub const SURFACE: &str = "#181a1c";
/// Board columns, quotes.
pub const INSET: &str = "#131416";
/// Cards, reaction pills.
pub const CARD: &str = "#1c1e20";
/// Popovers (also the title bar search field).
pub const POPOVER: &str = "#232528";
/// Avatar fallback background.
pub const MUTED: &str = "#252728";
/// Hairlines: white at [`BORDER_OPACITY`]. Use `stroke={BORDER} stroke-opacity={BORDER_OPACITY}`.
pub const BORDER: &str = "#ffffff";
/// Opacity of [`BORDER`].
pub const BORDER_OPACITY: f32 = 0.09;
/// Opaque equivalent of the border on [`SURFACE`] (for places where opacity stacks badly).
pub const BORDER_SOLID: &str = "#2d2f31";
/// Input borders.
pub const CONTROL_BORDER: &str = "#46484a";
/// Text.
pub const FOREGROUND: &str = "#e0e1e3";
/// Secondary text.
pub const MUTED_FG: &str = "#9b9fa3";
/// "Ink cobalt": primary action, selection, unread, links, live agent work.
pub const PRIMARY: &str = "#7aaeef";
/// Text on primary.
pub const PRIMARY_FG: &str = "#0c1723";
/// Chips, active rail item.
pub const ACCENT: &str = "#252f3a";
/// Text on accent.
pub const ACCENT_FG: &str = "#edf2f9";
/// Selected row.
pub const ROW_SELECTED: &str = "#21344c";
/// Text on a selected row.
pub const ROW_SELECTED_FG: &str = "#f1f6fc";
/// Row hover: white at [`ROW_HOVER_OPACITY`].
pub const ROW_HOVER: &str = "#ffffff";
/// Opacity of [`ROW_HOVER`].
pub const ROW_HOVER_OPACITY: f32 = 0.05;
/// Destructive / urgent.
pub const DESTRUCTIVE: &str = "#ff6467";
/// Success / done.
pub const SUCCESS: &str = "#5bc99e";
/// Warning / "needs you".
pub const WARNING: &str = "#f3b94c";
/// The logo cobalt (logo tile, workspace tile, agent avatar tile).
pub const LOGO_COBALT: &str = "#195daa";

/// Radius of top-level containers (content area corner).
pub const R_TOP: f32 = 14.4;
/// Radius xl (large cards, dialogs).
pub const R_XL: f32 = 11.2;
/// Radius of blocks (cards, board columns, proposal cards).
pub const R_BLOCK: f32 = 8.0;
/// Radius of rows, chips, buttons, inputs, tags.
pub const R_ROW: f32 = 6.4;
/// Small radius.
pub const R_SM: f32 = 4.8;

// ---------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------

/// Title bar height.
pub const TITLE_H: f32 = 40.0;
/// Rail width.
pub const RAIL_W: f32 = 56.0;
/// Page sidebar width (240 in the real app, narrower in the wireframe).
pub const SIDEBAR_W: f32 = 216.0;
/// Content area origin (x, y).
pub const CONTENT_X: f32 = RAIL_W;
/// Content area origin y.
pub const CONTENT_Y: f32 = TITLE_H;
/// Pane header height.
pub const PANE_HEADER_H: f32 = 48.0;
/// Sidebar row height.
pub const ROW_H: f32 = 32.0;
/// Record sheet width (576 in the real app).
pub const SHEET_W: f32 = 400.0;
/// Sheet body side padding.
pub const SHEET_PAD_X: f32 = 20.0;
/// Sheet body top padding (below the header).
pub const SHEET_PAD_Y: f32 = 16.0;
/// Width of the sheet body (sheet width minus side padding).
pub const SHEET_BODY_W: f32 = SHEET_W - 2.0 * SHEET_PAD_X;
/// Width of the label column in a [`property_row`].
pub const PROP_LABEL_W: f32 = 96.0;
/// Height of a [`property_row`].
pub const PROP_ROW_H: f32 = 32.0;
/// Baseline of 14 px text inside a property value (value-local y).
pub const PROP_BASELINE: f32 = 21.0;
/// Height of a [`button`].
pub const BUTTON_H: f32 = 28.0;

/// The content area (x, y, w, h): right of the rail, below the title bar.
pub fn content_rect() -> (f32, f32, f32, f32) {
    (CONTENT_X, CONTENT_Y, SUB_W - CONTENT_X, SUB_H - CONTENT_Y)
}

/// The page sidebar (x, y, w, h).
pub fn sidebar_rect() -> (f32, f32, f32, f32) {
    (CONTENT_X, CONTENT_Y, SIDEBAR_W, SUB_H - CONTENT_Y)
}

/// The main pane (x, y, w, h): the content area minus the sidebar (when `sidebar`) and
/// minus `sheet_w` at the right (0 when the sheet overlays or is absent; use it for a
/// persistent split such as a thread aside).
pub fn main_rect(sidebar: bool, sheet_w: f32) -> (f32, f32, f32, f32) {
    let x = CONTENT_X + if sidebar { SIDEBAR_W } else { 0.0 };
    (x, CONTENT_Y, SUB_W - x - sheet_w, SUB_H - CONTENT_Y)
}

/// Text baseline that centres `size` px Geist text vertically on `center_y`.
pub fn baseline(center_y: f32, size: f32) -> f32 {
    center_y + size * 0.355
}

/// `text` cut with "…" so that it fits in `max_w` at `size`/`weight`.
pub fn ellipsize(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16, max_w: f32) -> String {
    if kit::tw(ctx, text, size, weight) <= max_w {
        return text.to_owned();
    }
    let mut chars: Vec<char> = text.chars().collect();
    while !chars.is_empty() {
        chars.pop();
        let candidate = format!("{}…", chars.iter().collect::<String>().trim_end());
        if kit::tw(ctx, &candidate, size, weight) <= max_w {
            return candidate;
        }
    }
    "…".to_owned()
}

/// A rectangle with only the top-left corner rounded (content area, sidebar).
pub fn rect_round_tl<'a>(x: f32, y: f32, w: f32, h: f32, r: f32, fill: &str) -> Svgr<'a> {
    let d = format!(
        "M{} {} H{} V{} H{} V{} A{r} {r} 0 0 1 {} {} Z",
        x + r,
        y,
        x + w,
        y + h,
        x,
        y + r,
        x + r,
        y
    );
    fframes::svgr!(<path d={d} fill={fill.to_owned()} />)
}

/// A hairline (1 px, border color) from (x1, y1) to (x2, y2). Use x.5 coordinates for crisp lines.
pub fn hairline<'a>(x1: f32, y1: f32, x2: f32, y2: f32) -> Svgr<'a> {
    fframes::svgr!(<line x1={x1} y1={y1} x2={x2} y2={y2} stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />)
}

// ---------------------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------------------

/// Lucide-style stroke icons on a 24 x 24 grid. Draw with [`icon`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Icon {
    MessageSquare,
    Bot,
    ListTodo,
    Table2,
    Folder,
    LayoutDashboard,
    Handshake,
    Activity,
    CalendarDays,
    Inbox,
    Search,
    Plus,
    Hash,
    LockKeyhole,
    Users,
    ChevronRight,
    ChevronDown,
    X,
    Check,
    Circle,
    CircleDot,
    Eye,
    CircleCheck,
    CircleX,
    CircleAlert,
    Send,
    Bold,
    Italic,
    Code,
    Smile,
    Paperclip,
    Mic,
    AtSign,
    Contact,
    Building2,
    File,
    FileText,
    FolderKanban,
    Wrench,
    FileSearch,
    Pencil,
    Terminal,
    CornerDownRight,
    Lightbulb,
    Hand,
    Repeat,
    Link,
    MoreHorizontal,
    ArrowUpRight,
    Phone,
    Mail,
    Video,
    Clock,
    Settings,
    Copy,
    /// Three-bar priority icon at its highest level (see [`priority_icon`] for levels).
    SignalBars,
}

impl Icon {
    /// Every icon, in declaration order (for the gallery).
    pub const ALL: [Icon; 56] = [
        Icon::MessageSquare,
        Icon::Bot,
        Icon::ListTodo,
        Icon::Table2,
        Icon::Folder,
        Icon::LayoutDashboard,
        Icon::Handshake,
        Icon::Activity,
        Icon::CalendarDays,
        Icon::Inbox,
        Icon::Search,
        Icon::Plus,
        Icon::Hash,
        Icon::LockKeyhole,
        Icon::Users,
        Icon::ChevronRight,
        Icon::ChevronDown,
        Icon::X,
        Icon::Check,
        Icon::Circle,
        Icon::CircleDot,
        Icon::Eye,
        Icon::CircleCheck,
        Icon::CircleX,
        Icon::CircleAlert,
        Icon::Send,
        Icon::Bold,
        Icon::Italic,
        Icon::Code,
        Icon::Smile,
        Icon::Paperclip,
        Icon::Mic,
        Icon::AtSign,
        Icon::Contact,
        Icon::Building2,
        Icon::File,
        Icon::FileText,
        Icon::FolderKanban,
        Icon::Wrench,
        Icon::FileSearch,
        Icon::Pencil,
        Icon::Terminal,
        Icon::CornerDownRight,
        Icon::Lightbulb,
        Icon::Hand,
        Icon::Repeat,
        Icon::Link,
        Icon::MoreHorizontal,
        Icon::ArrowUpRight,
        Icon::Phone,
        Icon::Mail,
        Icon::Video,
        Icon::Clock,
        Icon::Settings,
        Icon::Copy,
        Icon::SignalBars,
    ];
}

/// One primitive of an icon on the 24 grid.
enum Sh {
    /// Path data.
    P(&'static str),
    /// Circle cx, cy, r.
    C(f32, f32, f32),
    /// Rect x, y, w, h, rx.
    R(f32, f32, f32, f32, f32),
}

const FILE_OUTLINE: &str = "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z";
const FILE_FOLD: &str = "M14 2v4a2 2 0 0 0 2 2h4";

fn shapes(icon: Icon) -> &'static [Sh] {
    use Sh::*;
    match icon {
        Icon::MessageSquare => &[P("M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z")],
        Icon::Bot => &[
            P("M12 8V4H8"),
            R(4.0, 8.0, 16.0, 12.0, 2.0),
            P("M2 14h2"),
            P("M20 14h2"),
            P("M15 13v2"),
            P("M9 13v2"),
        ],
        Icon::ListTodo => &[
            R(3.0, 5.0, 6.0, 6.0, 1.0),
            P("m3 17 2 2 4-4"),
            P("M13 6h8"),
            P("M13 12h8"),
            P("M13 18h8"),
        ],
        Icon::Table2 => &[P(
            "M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2V9M9 21H5a2 2 0 0 1-2-2V9m0 0h18",
        )],
        Icon::Folder => &[P(
            "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
        )],
        Icon::LayoutDashboard => &[
            R(3.0, 3.0, 7.0, 9.0, 1.0),
            R(14.0, 3.0, 7.0, 5.0, 1.0),
            R(14.0, 12.0, 7.0, 9.0, 1.0),
            R(3.0, 16.0, 7.0, 5.0, 1.0),
        ],
        Icon::Handshake => &[
            P("m11 17 2 2a1 1 0 1 0 3-3"),
            P("m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4"),
            P("m21 3 1 11h-2"),
            P("M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3"),
            P("M3 4h8"),
        ],
        Icon::Activity => &[P("M22 12h-4l-3 9L9 3l-3 9H2")],
        Icon::CalendarDays => &[
            P("M8 2v4"),
            P("M16 2v4"),
            R(3.0, 4.0, 18.0, 18.0, 2.0),
            P("M3 10h18"),
            P("M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"),
        ],
        Icon::Inbox => &[
            P("M22 12h-6l-2 3h-4l-2-3H2"),
            P("M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"),
        ],
        Icon::Search => &[C(11.0, 11.0, 8.0), P("m21 21-4.3-4.3")],
        Icon::Plus => &[P("M5 12h14M12 5v14")],
        Icon::Hash => &[P("M4 9h16M4 15h16M10 3 8 21M16 3l-2 18")],
        Icon::LockKeyhole => &[C(12.0, 16.0, 1.0), R(3.0, 10.0, 18.0, 12.0, 2.0), P("M7 10V7a5 5 0 0 1 10 0v3")],
        Icon::Users => &[
            P("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"),
            C(9.0, 7.0, 4.0),
            P("M22 21v-2a4 4 0 0 0-3-3.87"),
            P("M16 3.13a4 4 0 0 1 0 7.75"),
        ],
        Icon::ChevronRight => &[P("m9 18 6-6-6-6")],
        Icon::ChevronDown => &[P("m6 9 6 6 6-6")],
        Icon::X => &[P("M18 6 6 18M6 6l12 12")],
        Icon::Check => &[P("M20 6 9 17l-5-5")],
        Icon::Circle => &[C(12.0, 12.0, 10.0)],
        Icon::CircleDot => &[C(12.0, 12.0, 10.0), C(12.0, 12.0, 1.0)],
        Icon::Eye => &[
            P("M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"),
            C(12.0, 12.0, 3.0),
        ],
        Icon::CircleCheck => &[C(12.0, 12.0, 10.0), P("m9 12 2 2 4-4")],
        Icon::CircleX => &[C(12.0, 12.0, 10.0), P("m15 9-6 6M9 9l6 6")],
        Icon::CircleAlert => &[C(12.0, 12.0, 10.0), P("M12 8v4M12 16h.01")],
        Icon::Send => &[
            P("M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"),
            P("m21.854 2.147-10.94 10.939"),
        ],
        Icon::Bold => &[P("M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8")],
        Icon::Italic => &[P("M19 4h-9M14 20H5M15 4 9 20")],
        Icon::Code => &[P("m16 18 6-6-6-6M8 6l-6 6 6 6")],
        Icon::Smile => &[C(12.0, 12.0, 10.0), P("M8 14s1.5 2 4 2 4-2 4-2"), P("M9 9h.01M15 9h.01")],
        Icon::Paperclip => &[P(
            "m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48",
        )],
        Icon::Mic => &[P("M12 19v3"), P("M19 10v2a7 7 0 0 1-14 0v-2"), R(9.0, 2.0, 6.0, 13.0, 3.0)],
        Icon::AtSign => &[C(12.0, 12.0, 4.0), P("M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8")],
        Icon::Contact => &[
            P("M16 2v2"),
            P("M7 22v-2a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2"),
            P("M8 2v2"),
            C(12.0, 11.0, 3.0),
            R(3.0, 4.0, 18.0, 18.0, 2.0),
        ],
        Icon::Building2 => &[
            P("M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"),
            P("M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"),
            P("M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"),
            P("M10 6h4M10 10h4M10 14h4M10 18h4"),
        ],
        Icon::File => &[P(FILE_OUTLINE), P(FILE_FOLD)],
        Icon::FileText => &[P(FILE_OUTLINE), P(FILE_FOLD), P("M10 9H8M16 13H8M16 17H8")],
        Icon::FolderKanban => &[
            P("M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"),
            P("M8 10v4M12 10v2M16 10v6"),
        ],
        Icon::Wrench => &[P(
            "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",
        )],
        Icon::FileSearch => &[P(FILE_OUTLINE), P(FILE_FOLD), C(11.5, 14.5, 2.5), P("M13.3 16.3 15 18")],
        Icon::Pencil => &[
            P("M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"),
            P("m15 5 4 4"),
        ],
        Icon::Terminal => &[P("m4 17 6-6-6-6"), P("M12 19h8")],
        Icon::CornerDownRight => &[P("m15 10 5 5-5 5"), P("M4 4v7a4 4 0 0 0 4 4h12")],
        Icon::Lightbulb => &[
            P("M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"),
            P("M9 18h6"),
            P("M10 22h4"),
        ],
        Icon::Hand => &[
            P("M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"),
            P("M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"),
            P("M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"),
            P("M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"),
        ],
        Icon::Repeat => &[
            P("m17 2 4 4-4 4"),
            P("M3 11v-1a4 4 0 0 1 4-4h14"),
            P("m7 22-4-4 4-4"),
            P("M21 13v1a4 4 0 0 1-4 4H3"),
        ],
        Icon::Link => &[
            P("M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"),
            P("M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"),
        ],
        Icon::MoreHorizontal => &[C(12.0, 12.0, 1.0), C(19.0, 12.0, 1.0), C(5.0, 12.0, 1.0)],
        Icon::ArrowUpRight => &[P("M7 7h10v10"), P("M7 17 17 7")],
        Icon::Phone => &[P(
            "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
        )],
        Icon::Mail => &[R(2.0, 4.0, 20.0, 16.0, 2.0), P("m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7")],
        Icon::Video => &[
            P("m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"),
            R(2.0, 6.0, 14.0, 12.0, 2.0),
        ],
        Icon::Clock => &[C(12.0, 12.0, 10.0), P("M12 6v6l4 2")],
        Icon::Settings => &[
            P("M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"),
            C(12.0, 12.0, 3.0),
        ],
        Icon::Copy => &[R(8.0, 8.0, 14.0, 14.0, 2.0), P("M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2")],
        Icon::SignalBars => &[],
    }
}

/// Draws `icon` with its top-left at (`x`, `y`), `size` px square, stroked in `color` at
/// `opacity`. Lucide geometry: 24 grid, stroke 2 (scaled), round caps and joins, no fill.
pub fn icon<'a>(icon: Icon, x: f32, y: f32, size: f32, color: &str, opacity: f32) -> Svgr<'a> {
    if icon == Icon::SignalBars {
        return priority_bars(3, x, y, size, color, opacity);
    }
    let s = size / 24.0;
    let parts: Vec<Svgr> = shapes(icon)
        .iter()
        .map(|shape| match *shape {
            Sh::P(d) => fframes::svgr!(<path d={d} />),
            Sh::C(cx, cy, r) => fframes::svgr!(<circle cx={cx} cy={cy} r={r} />),
            Sh::R(rx_, ry, w, h, r) => fframes::svgr!(<rect x={rx_} y={ry} width={w} height={h} rx={r} />),
        })
        .collect();
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale({s})")} opacity={opacity}
        fill="none" stroke={color.to_owned()} stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        {parts}
    </g>)
}

fn priority_bars<'a>(level: u8, x: f32, y: f32, size: f32, color: &str, opacity: f32) -> Svgr<'a> {
    // The real TaskPriorityIcon: 16 grid, three 2 px bars, unfilled bars at 28%.
    let s = size / 16.0;
    let bars = [(2.5, 9.5, 4.0), (7.0, 6.5, 7.0), (11.5, 3.5, 10.0)];
    let rects: Vec<Svgr> = bars
        .iter()
        .enumerate()
        .map(|(i, &(bx, by, bh))| {
            let o = if (i as u8) < level { 1.0 } else { 0.28 };
            fframes::svgr!(<rect x={bx} y={by} width="2" height={bh} rx="0.75" fill-opacity={o} />)
        })
        .collect();
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale({s})")} opacity={opacity} fill={color.to_owned()}>{rects}</g>)
}

/// Task priority icon. `level`: 0 none, 1 low, 2 medium, 3 high (bars in muted
/// foreground, unfilled at 28%), 4 or more = urgent (a red CircleAlert).
pub fn priority_icon<'a>(level: u8, x: f32, y: f32, size: f32) -> Svgr<'a> {
    if level >= 4 {
        return icon(Icon::CircleAlert, x, y, size, DESTRUCTIVE, 1.0);
    }
    priority_bars(level, x, y, size, MUTED_FG, 1.0)
}

// ---------------------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------------------

/// A small status dot (rail items, agent avatars).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dot {
    /// Primary: unread, or an agent working.
    Unread,
    /// Warning: needs you.
    NeedsYou,
    /// Success: done.
    Done,
}

impl Dot {
    /// The dot's color.
    pub fn color(self) -> &'static str {
        match self {
            Dot::Unread => PRIMARY,
            Dot::NeedsYou => WARNING,
            Dot::Done => SUCCESS,
        }
    }
}

/// A dot of diameter `d` centred on (cx, cy) with a 2 px ring in `ring` (the color behind it).
pub fn status_dot<'a>(dot: Dot, cx: f32, cy: f32, d: f32, ring: &str) -> Svgr<'a> {
    fframes::svgr!(<g>
        <circle cx={cx} cy={cy} r={d / 2.0 + 2.0} fill={ring.to_owned()} />
        <circle cx={cx} cy={cy} r={d / 2.0} fill={dot.color()} />
    </g>)
}

/// Task status.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskStatus {
    NotStarted,
    InProgress,
    InReview,
    Completed,
    Canceled,
}

impl TaskStatus {
    /// Every status, in board order.
    pub const ALL: [TaskStatus; 5] =
        [TaskStatus::NotStarted, TaskStatus::InProgress, TaskStatus::InReview, TaskStatus::Completed, TaskStatus::Canceled];

    /// The status icon.
    pub fn icon(self) -> Icon {
        match self {
            TaskStatus::NotStarted => Icon::Circle,
            TaskStatus::InProgress => Icon::CircleDot,
            TaskStatus::InReview => Icon::Eye,
            TaskStatus::Completed => Icon::CircleCheck,
            TaskStatus::Canceled => Icon::CircleX,
        }
    }

    /// The status color.
    pub fn color(self) -> &'static str {
        match self {
            TaskStatus::NotStarted | TaskStatus::Canceled => MUTED_FG,
            TaskStatus::InProgress => PRIMARY,
            TaskStatus::InReview => FOREGROUND,
            TaskStatus::Completed => SUCCESS,
        }
    }

    /// The status label.
    pub fn label(self) -> &'static str {
        match self {
            TaskStatus::NotStarted => "Not started",
            TaskStatus::InProgress => "In progress",
            TaskStatus::InReview => "In review",
            TaskStatus::Completed => "Completed",
            TaskStatus::Canceled => "Canceled",
        }
    }
}

/// The status icon in its color, `size` px square at (x, y).
pub fn status_icon<'a>(status: TaskStatus, x: f32, y: f32, size: f32) -> Svgr<'a> {
    icon(status.icon(), x, y, size, status.color(), 1.0)
}

// ---------------------------------------------------------------------------------------
// Avatars and logo
// ---------------------------------------------------------------------------------------

/// A person's round avatar, `size` px at (x, y).
pub fn person_avatar<'a>(ctx: &FFramesContext<'a, '_>, person: &Person, x: f32, y: f32, size: f32) -> Svgr<'a> {
    kit::avatar(ctx, person, x, y, size, size / 2.0)
}

// The agent character, ported from `@substrate/agent-avatars` (packages/agent-avatars):
// the package's default look (`DEFAULT_CONFIG`: body "squircle", color "slate", fill "solid",
// eyes "tall", eye color "white") in the still, front-facing "waiting" pose (`NEUTRAL_POSE`,
// world "floor"). There is no tile: the character is a solid superellipse (n = 4.2, radius 33
// in a "-50 -50 100 100" viewBox) with two white pill eyes and a thin light outline, as the
// web app draws it (`AgentAvatarView` with `outline`). To swap the character's colors, take
// another `BODY_COLORS[..].solid` and `EYE_COLORS[..]` value from
// `packages/agent-avatars/src/config/presets.ts`.

/// Body fill: `BODY_COLORS.slate.solid`.
/// Eye fill: `EYE_COLORS.white`.
const AGENT_EYE: &str = "#ffffff";
/// The outline for dark backgrounds (`rgba(255, 255, 255, 0.32)`, 1.2 screen px).
const AGENT_OUTLINE: &str = "#ffffff";
const AGENT_OUTLINE_OPACITY: f32 = 0.32;
const AGENT_OUTLINE_WIDTH: f32 = 1.2;

/// `radialPath(bodyGeometry("squircle").radii, 33)`, in viewBox units around (0, 0).
const AGENT_BODY_PATH: &str = "M33 0C33 0.96 33 1.92 33 2.89C33 3.86 33 4.83 32.99 5.82C32.99 6.81 32.99 7.81 32.97 8.83C32.95 9.86 32.94 10.9 32.89 11.97C32.84 13.04 32.79 14.13 32.69 15.24C32.58 16.35 32.47 17.5 32.26 18.63C32.06 19.76 31.82 20.92 31.45 22.02C31.08 23.12 30.64 24.24 30.07 25.23C29.49 26.22 28.79 27.17 27.98 27.98C27.17 28.79 26.22 29.49 25.23 30.07C24.24 30.64 23.12 31.08 22.02 31.45C20.92 31.82 19.76 32.06 18.63 32.26C17.5 32.47 16.35 32.58 15.24 32.69C14.13 32.79 13.04 32.84 11.97 32.89C10.9 32.94 9.86 32.95 8.83 32.97C7.81 32.99 6.81 32.99 5.82 32.99C4.83 33 3.86 33 2.89 33C1.92 33 0.96 33 0 33C-0.96 33 -1.92 33 -2.89 33C-3.86 33 -4.83 33 -5.82 32.99C-6.81 32.99 -7.81 32.99 -8.83 32.97C-9.86 32.95 -10.9 32.94 -11.97 32.89C-13.04 32.84 -14.13 32.79 -15.24 32.69C-16.35 32.58 -17.5 32.47 -18.63 32.26C-19.76 32.06 -20.92 31.82 -22.02 31.45C-23.12 31.08 -24.24 30.64 -25.23 30.07C-26.22 29.49 -27.17 28.79 -27.98 27.98C-28.79 27.17 -29.49 26.22 -30.07 25.23C-30.64 24.24 -31.08 23.12 -31.45 22.02C-31.82 20.92 -32.06 19.76 -32.26 18.63C-32.47 17.5 -32.58 16.35 -32.69 15.24C-32.79 14.13 -32.84 13.04 -32.89 11.97C-32.94 10.9 -32.95 9.86 -32.97 8.83C-32.99 7.81 -32.99 6.81 -32.99 5.82C-33 4.83 -33 3.86 -33 2.89C-33 1.92 -33 0.96 -33 0C-33 -0.96 -33 -1.92 -33 -2.89C-33 -3.86 -33 -4.83 -32.99 -5.82C-32.99 -6.81 -32.99 -7.81 -32.97 -8.83C-32.95 -9.86 -32.94 -10.9 -32.89 -11.97C-32.84 -13.04 -32.79 -14.13 -32.69 -15.24C-32.58 -16.35 -32.47 -17.5 -32.26 -18.63C-32.06 -19.76 -31.82 -20.92 -31.45 -22.02C-31.08 -23.12 -30.64 -24.24 -30.07 -25.23C-29.49 -26.22 -28.79 -27.17 -27.98 -27.98C-27.17 -28.79 -26.22 -29.49 -25.23 -30.07C-24.24 -30.64 -23.12 -31.08 -22.02 -31.45C-20.92 -31.82 -19.76 -32.06 -18.63 -32.26C-17.5 -32.47 -16.35 -32.58 -15.24 -32.69C-14.13 -32.79 -13.04 -32.84 -11.97 -32.89C-10.9 -32.94 -9.86 -32.95 -8.83 -32.97C-7.81 -32.99 -6.81 -32.99 -5.82 -32.99C-4.83 -33 -3.86 -33 -2.89 -33C-1.92 -33 -0.96 -33 0 -33C0.96 -33 1.92 -33 2.89 -33C3.86 -33 4.83 -33 5.82 -32.99C6.81 -32.99 7.81 -32.99 8.83 -32.97C9.86 -32.95 10.9 -32.94 11.97 -32.89C13.04 -32.84 14.13 -32.79 15.24 -32.69C16.35 -32.58 17.5 -32.47 18.63 -32.26C19.76 -32.06 20.92 -31.82 22.02 -31.45C23.12 -31.08 24.24 -30.64 25.23 -30.07C26.22 -29.49 27.17 -28.79 27.98 -27.98C28.79 -27.17 29.49 -26.22 30.07 -25.23C30.64 -24.24 31.08 -23.12 31.45 -22.02C31.82 -20.92 32.06 -19.76 32.26 -18.63C32.47 -17.5 32.58 -16.35 32.69 -15.24C32.79 -14.13 32.84 -13.04 32.89 -11.97C32.94 -10.9 32.95 -9.86 32.97 -8.83C32.99 -7.81 32.99 -6.81 32.99 -5.82C33 -4.83 33 -3.86 33 -2.89C33 -1.92 33 -0.96 33 0Z";

/// The agent's avatar (`size` px box at (x, y)): the product's agent character (see the
/// comment above). `status` adds a dot at the bottom-right ringed in [`SURFACE`]; use
/// [`agent_avatar_on`] to ring it in another background color.
pub fn agent_avatar<'a>(x: f32, y: f32, size: f32, status: Option<Dot>) -> Svgr<'a> {
    agent_avatar_on(x, y, size, status, SURFACE)
}

thread_local! {
    /// The agent that agent avatars and names are drawn for.
    static ACTING: std::cell::Cell<cast::Agent> = const { std::cell::Cell::new(cast::AGENT) };
}

/// The agent that agent avatars and names are drawn for right now.
pub fn acting() -> cast::Agent {
    ACTING.with(|acting| acting.get())
}

/// Draws as `agent` until the returned guard is dropped.
pub fn act_as(agent: cast::Agent) -> Acting {
    Acting(ACTING.with(|acting| acting.replace(agent)))
}

/// Restores the agent drawn before [`act_as`].
#[derive(Debug)]
pub struct Acting(cast::Agent);

impl Drop for Acting {
    fn drop(&mut self) {
        ACTING.with(|acting| acting.set(self.0));
    }
}

/// [`agent_avatar`] with the status dot ring in `ring` (the color behind the avatar).
pub fn agent_avatar_on<'a>(x: f32, y: f32, size: f32, status: Option<Dot>, ring: &str) -> Svgr<'a> {
    // The web app draws the 100-unit viewBox at 1.4x the box size, centred on the box.
    let k = size * 1.4 / 100.0;
    let (cx, cy) = (x + size / 2.0, y + size / 2.0);
    let outline_w = AGENT_OUTLINE_WIDTH / k;
    let dot = status.map(|d| {
        let dd = (size * 0.3).clamp(6.0, 12.0);
        status_dot(d, x + size - dd * 0.3, y + size - dd * 0.3, dd, ring)
    });
    fframes::svgr!(<g>
        <g transform={format!("translate({cx} {cy}) scale({k}) translate(0 1)")}>
            <path d={AGENT_BODY_PATH} fill={acting().color} />
            <path d={AGENT_BODY_PATH} fill="none" stroke={AGENT_OUTLINE} stroke-opacity={AGENT_OUTLINE_OPACITY} stroke-width={outline_w} />
            <rect x="-13.75" y="-6.87" width="5.97" height="11.21" rx="2.985" fill={AGENT_EYE} />
            <rect x="7.78" y="-6.87" width="5.97" height="11.21" rx="2.985" fill={AGENT_EYE} />
        </g>
        {dot}
    </g>)
}

/// The Substrate logo mark (2x2 grid on a cobalt tile), `size` px at (x, y).
pub fn logo_mark<'a>(x: f32, y: f32, size: f32) -> Svgr<'a> {
    let s = size / 24.0;
    fframes::svgr!(<g transform={format!("translate({x} {y}) scale({s})")}>
        <rect width="24" height="24" rx="6" fill={LOGO_COBALT} />
        <g fill="#fafafa">
            <rect x="6" y="6" width="5" height="5" rx="1.25" />
            <rect x="13" y="6" width="5" height="5" rx="1.25" opacity="0.6" />
            <rect x="6" y="13" width="5" height="5" rx="1.25" opacity="0.6" />
            <rect x="13" y="13" width="5" height="5" rx="2.5" />
        </g>
    </g>)
}

// ---------------------------------------------------------------------------------------
// Small parts
// ---------------------------------------------------------------------------------------

/// The quiet skeleton bar used by all pages for unimportant text (`h` 4 to 6 px for text).
pub fn skeleton<'a>(x: f32, y: f32, w: f32, h: f32) -> Svgr<'a> {
    let r = (h / 2.0).min(3.0);
    fframes::svgr!(<rect x={x} y={y} width={w.max(0.5)} height={h.max(0.5)} rx={r} fill={FOREGROUND} fill-opacity="0.09" />)
}

/// Tone of a [`tag`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Neutral,
    Primary,
    Success,
    Warning,
}

impl Tone {
    fn color(self) -> &'static str {
        match self {
            Tone::Neutral => MUTED_FG,
            Tone::Primary => PRIMARY,
            Tone::Success => SUCCESS,
            Tone::Warning => WARNING,
        }
    }
}

/// Height of a [`tag`].
pub const TAG_H: f32 = 20.0;

/// The small bordered tag (12 px medium text, 20 high, radius 6.4) at (x, y). Returns the
/// tag and its width.
pub fn tag<'a>(ctx: &FFramesContext<'a, '_>, label: &str, x: f32, y: f32, tone: Tone) -> (Svgr<'a>, f32) {
    tag_icon(ctx, label, x, y, tone, None)
}

/// [`tag`] with an optional 12 px leading icon in the tone color.
pub fn tag_icon<'a>(ctx: &FFramesContext<'a, '_>, label: &str, x: f32, y: f32, tone: Tone, lead: Option<Icon>) -> (Svgr<'a>, f32) {
    let lead_w = if lead.is_some() { 16.0 } else { 0.0 };
    let w = 6.0 + lead_w + kit::tw(ctx, label, 12.0, MEDIUM) + 6.0;
    let color = tone.color();
    let (fill, fill_o, stroke, stroke_o, text) = match tone {
        Tone::Neutral => (BORDER, 0.0, BORDER, 0.14, MUTED_FG),
        _ => (color, 0.1, color, 0.4, color),
    };
    let lead_svg = lead.map(|i| icon(i, x + 6.0, y + 4.0, 12.0, color, 1.0));
    let svg = fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={TAG_H - 1.0} rx={R_ROW} fill={fill} fill-opacity={fill_o}
            stroke={stroke} stroke-opacity={stroke_o} stroke-width="1" />
        {lead_svg}
        <text x={x + 6.0 + lead_w} y={baseline(y + TAG_H / 2.0, 12.0)} font-size="12" font-weight={MEDIUM} fill={text}>{label.to_owned()}</text>
    </g>);
    (svg, w)
}

/// Kind of a [`button`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ButtonKind {
    /// Cobalt fill, dark text.
    Primary,
    /// Bordered, transparent.
    Outline,
    /// No border, no fill.
    Ghost,
}

/// A 28 px high button at (x, y) with 13 px medium text and an optional 16 px leading
/// icon. An empty `label` with an icon gives a 28 x 28 icon button. Returns its width.
pub fn button<'a>(ctx: &FFramesContext<'a, '_>, label: &str, x: f32, y: f32, kind: ButtonKind, icon_: Option<Icon>) -> (Svgr<'a>, f32) {
    let icon_only = label.is_empty();
    let text_w = if icon_only { 0.0 } else { kit::tw(ctx, label, 13.0, MEDIUM) };
    let w = if icon_only {
        BUTTON_H
    } else {
        10.0 + if icon_.is_some() { 22.0 } else { 0.0 } + text_w + 10.0
    };
    let fg = match kind {
        ButtonKind::Primary => PRIMARY_FG,
        ButtonKind::Outline => FOREGROUND,
        ButtonKind::Ghost => {
            if icon_only {
                MUTED_FG
            } else {
                FOREGROUND
            }
        }
    };
    let bg = match kind {
        ButtonKind::Primary => Some(fframes::svgr!(<rect x={x} y={y} width={w} height={BUTTON_H} rx={R_ROW} fill={PRIMARY} />)),
        ButtonKind::Outline => Some(fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={BUTTON_H - 1.0} rx={R_ROW}
            fill="#ffffff" fill-opacity="0.03" stroke={CONTROL_BORDER} stroke-width="1" />)),
        ButtonKind::Ghost => None,
    };
    let icon_x = if icon_only { x + 6.0 } else { x + 10.0 };
    let icon_svg = icon_.map(|i| icon(i, icon_x, y + 6.0, 16.0, fg, 1.0));
    let text_x = x + 10.0 + if icon_.is_some() { 22.0 } else { 0.0 };
    let text = (!icon_only).then(|| {
        fframes::svgr!(<text x={text_x} y={baseline(y + BUTTON_H / 2.0, 13.0)} font-size="13" font-weight={MEDIUM} fill={fg}>{label.to_owned()}</text>)
    });
    (fframes::svgr!(<g>{bg}{icon_svg}{text}</g>), w)
}

/// An 18 px high primary count pill whose right edge is `x_right`, centred on `y_center`.
/// Returns it and its width.
pub fn count_badge<'a>(ctx: &FFramesContext<'a, '_>, n: u32, x_right: f32, y_center: f32) -> (Svgr<'a>, f32) {
    count_badge_color(ctx, n, x_right, y_center, PRIMARY)
}

/// Width of a [`count_badge`] showing `n` (min 18; "99+" above 99).
pub fn count_badge_width(ctx: &FFramesContext<'_, '_>, n: u32) -> f32 {
    let label = if n > 99 { "99+".to_owned() } else { n.to_string() };
    (kit::tw(ctx, &label, 11.0, SEMIBOLD) + 12.0).max(18.0)
}

/// [`count_badge`] in another fill (for example [`WARNING`] for "Needs you").
pub fn count_badge_color<'a>(ctx: &FFramesContext<'a, '_>, n: u32, x_right: f32, y_center: f32, fill: &str) -> (Svgr<'a>, f32) {
    let label = if n > 99 { "99+".to_owned() } else { n.to_string() };
    let w = count_badge_width(ctx, n);
    let x = x_right - w;
    let svg = fframes::svgr!(<g>
        <rect x={x} y={y_center - 9.0} width={w} height="18" rx="9" fill={fill.to_owned()} />
        <text x={x + w / 2.0} y={baseline(y_center, 11.0)} text-anchor="middle" font-size="11" font-weight={SEMIBOLD} fill={PRIMARY_FG}>{label}</text>
    </g>);
    (svg, w)
}

// ---------------------------------------------------------------------------------------
// Record chip
// ---------------------------------------------------------------------------------------

/// Kind of an inline record chip.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChipKind {
    /// A task: shows its live status icon in the status color.
    Task(TaskStatus),
    Project,
    Deal,
    Contact,
    Company,
    Interaction,
    Event,
    File,
    /// An email (Mail app).
    Email,
    /// A document (Docs app).
    Doc,
    /// A person mention: AtSign.
    Person,
    Agent,
    Channel,
}

impl ChipKind {
    fn icon(self) -> Icon {
        match self {
            ChipKind::Task(s) => s.icon(),
            ChipKind::Project => Icon::FolderKanban,
            ChipKind::Deal => Icon::Handshake,
            ChipKind::Contact => Icon::Contact,
            ChipKind::Company => Icon::Building2,
            ChipKind::Interaction => Icon::MessageSquare,
            ChipKind::Event => Icon::CalendarDays,
            ChipKind::File => Icon::File,
            ChipKind::Email => Icon::Mail,
            ChipKind::Doc => Icon::FileText,
            ChipKind::Person => Icon::AtSign,
            ChipKind::Agent => Icon::Bot,
            ChipKind::Channel => Icon::Hash,
        }
    }
}

/// Height of a chip.
pub const CHIP_H: f32 = 20.0;

/// Width of a chip with `label`.
pub fn chip_width(ctx: &FFramesContext<'_, '_>, _kind: ChipKind, label: &str) -> f32 {
    4.0 + 14.0 + 4.0 + kit::tw(ctx, label, 14.0, MEDIUM) + 4.0
}

/// The inline record chip, starting at `x` and sitting on the baseline `baseline_y` of
/// surrounding 14 px text (the pill spans baseline - 15 .. baseline + 5). Returns it and its
/// width; continue the text at `x + width + 4`.
pub fn chip<'a>(ctx: &FFramesContext<'a, '_>, kind: ChipKind, label: &str, x: f32, baseline_y: f32) -> (Svgr<'a>, f32) {
    let w = chip_width(ctx, kind, label);
    let top = baseline_y - 15.0;
    let ic = match kind {
        ChipKind::Task(s) => icon(s.icon(), x + 4.0, top + 3.0, 14.0, s.color(), 1.0),
        _ => icon(kind.icon(), x + 4.0, top + 3.0, 14.0, ACCENT_FG, 0.7),
    };
    let svg = fframes::svgr!(<g>
        <rect x={x + 0.5} y={top + 0.5} width={w - 1.0} height={CHIP_H - 1.0} rx={R_ROW} fill={ACCENT}
            stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
        {ic}
        <text x={x + 22.0} y={baseline_y} font-size="14" font-weight={MEDIUM} fill={ACCENT_FG}>{label.to_owned()}</text>
    </g>);
    (svg, w)
}

// ---------------------------------------------------------------------------------------
// Frame: title bar, rail, content background
// ---------------------------------------------------------------------------------------

/// The apps on the rail, in rail order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum App {
    Messages,
    Mail,
    Agents,
    Tasks,
    Docs,
    Tables,
    Files,
    Interfaces,
    Crm,
    Interactions,
    Calendar,
}

impl App {
    /// Every app in rail order.
    pub const ALL: [App; 11] = [
        App::Messages,
        App::Mail,
        App::Agents,
        App::Tasks,
        App::Docs,
        App::Tables,
        App::Files,
        App::Interfaces,
        App::Crm,
        App::Interactions,
        App::Calendar,
    ];

    /// The rail icon.
    pub fn icon(self) -> Icon {
        match self {
            App::Messages => Icon::MessageSquare,
            App::Mail => Icon::Mail,
            App::Agents => Icon::Bot,
            App::Tasks => Icon::ListTodo,
            App::Docs => Icon::FileText,
            App::Tables => Icon::Table2,
            App::Files => Icon::Folder,
            App::Interfaces => Icon::LayoutDashboard,
            App::Crm => Icon::Handshake,
            App::Interactions => Icon::Activity,
            App::Calendar => Icon::CalendarDays,
        }
    }

    /// The app's name.
    pub fn label(self) -> &'static str {
        match self {
            App::Messages => "Messages",
            App::Mail => "Mail",
            App::Agents => "Agents",
            App::Tasks => "Tasks",
            App::Docs => "Docs",
            App::Tables => "Tables",
            App::Files => "Files",
            App::Interfaces => "Interfaces",
            App::Crm => "CRM",
            App::Interactions => "Interactions",
            App::Calendar => "Calendar",
        }
    }

    fn index(self) -> usize {
        App::ALL.iter().position(|a| *a == self).unwrap_or(0)
    }
}

/// Rail button size.
pub const RAIL_ITEM: f32 = 36.0;
const RAIL_ITEM_X: f32 = (RAIL_W - RAIL_ITEM) / 2.0;
/// Gap between rail buttons (12 in the real app; 6 so that 11 apps fit the window).
pub const RAIL_GAP: f32 = 6.0;
const RAIL_STEP: f32 = RAIL_ITEM + RAIL_GAP;
const RAIL_SWITCHER_Y: f32 = TITLE_H + 12.0;
const RAIL_AVATAR_Y: f32 = SUB_H - 12.0 - RAIL_ITEM;
const RAIL_INBOX_Y: f32 = RAIL_AVATAR_Y - RAIL_STEP;

fn rail_item_y(app: App) -> f32 {
    RAIL_SWITCHER_Y + RAIL_STEP * (app.index() as f32 + 1.0)
}

/// Centre of an app's rail button.
pub fn rail_item_center(app: App) -> (f32, f32) {
    (RAIL_W / 2.0, rail_item_y(app) + RAIL_ITEM / 2.0)
}

/// Centre of the Inbox rail button.
pub fn rail_inbox_center() -> (f32, f32) {
    (RAIL_W / 2.0, RAIL_INBOX_Y + RAIL_ITEM / 2.0)
}

/// Width of the title bar search field.
pub const SEARCH_W: f32 = 480.0;
/// Height of the title bar search field.
pub const SEARCH_H: f32 = 28.0;

/// The title bar search field (x, y, w, h).
pub fn search_rect() -> (f32, f32, f32, f32) {
    ((SUB_W - SEARCH_W) / 2.0, (TITLE_H - SEARCH_H) / 2.0, SEARCH_W, SEARCH_H)
}

/// Where typed search text starts (x, baseline y).
pub fn search_text_origin() -> (f32, f32) {
    let (x, y, _, h) = search_rect();
    (x + 30.0, baseline(y + h / 2.0, 12.0))
}

/// The window state drawn by [`frame`].
#[derive(Debug, Clone)]
pub struct Shell {
    /// The active rail item.
    pub active: App,
    /// Rail dots: `Dot::Unread` (primary) or `Dot::NeedsYou` (warning).
    pub dots: Vec<(App, Dot)>,
    /// Dot on the Inbox button.
    pub inbox_dot: Option<Dot>,
    /// Text typed in the gallery's search demonstration.
    pub search: String,
    /// Soft primary glow on rail items, 0..1 each (the agent touching an app).
    pub highlight: Vec<(App, f32)>,
}

impl Shell {
    /// A shell with `active` selected and nothing else.
    pub fn new(active: App) -> Self {
        Shell { active, dots: Vec::new(), inbox_dot: None, search: String::new(), highlight: Vec::new() }
    }
}

impl Default for Shell {
    fn default() -> Self {
        Shell::new(App::Messages)
    }
}

/// The window: background, title bar, rail and the content
/// area background. Draw the page on top of it. Sets `font-family` on its own root.
pub fn frame<'a>(ctx: &FFramesContext<'a, '_>, shell: &Shell) -> Svgr<'a> {
    frame_with_activity(ctx, shell, None)
}

pub fn frame_with_activity<'a>(ctx: &FFramesContext<'a, '_>, shell: &Shell, agent: Option<cast::Agent>) -> Svgr<'a> {
    let title = if !shell.search.is_empty() {
        search_field(ctx, &shell.search)
    } else if let Some(agent) = agent {
        let _acting = act_as(agent);
        fframes::svgr!(<g>
            {agent_avatar(552.0, 10.0, 20.0, None)}
            <text x="580" y="24.5" font-size="13" font-weight={MEDIUM} fill={RAIL_FG}>"1 active"</text>
            {icon(Icon::ChevronDown, 636.0, 13.0, 14.0, RAIL_FG, 1.0)}
        </g>)
    } else {
        fframes::svgr!(<text x="600" y="24" text-anchor="middle" font-size="12" font-weight={MEDIUM} fill={RAIL_FG}>"Substrate"</text>)
    };
    draw_window(ctx, shell, title)
}

fn search_field<'a>(ctx: &FFramesContext<'a, '_>, search: &str) -> Svgr<'a> {
    let (sx, sy, sw, sh) = search_rect();
    let (tx, tb) = search_text_origin();
    let caret_x = tx + kit::tw(ctx, search, 12.0, REGULAR) + 1.0;
    let kbd_w = 18.0;
    let kbd_x = |i: f32| sx + sw - 5.0 - (2.0 - i) * (kbd_w + 3.0) + 3.0;
    let kbd_bg = |i: f32| {
        fframes::svgr!(<rect x={kbd_x(i)} y={sy + 5.0} width={kbd_w} height="18" rx="4" fill="#ffffff" fill-opacity="0.07" />)
    };
    // The command glyph (no font has it): lucide "command" at 10 px.
    let cmd_s = 10.0 / 24.0;
    let cmd = fframes::svgr!(<g transform={format!("translate({} {}) scale({cmd_s})", kbd_x(0.0) + 4.0, sy + 9.0)}
        fill="none" stroke={MUTED_FG} stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3" />
    </g>);
    let k = fframes::svgr!(<text x={kbd_x(1.0) + kbd_w / 2.0} y={baseline(sy + 14.0, 11.0)} text-anchor="middle" font-size="11" font-weight={MEDIUM} fill={MUTED_FG}>"K"</text>);

    fframes::svgr!(<g>
        <rect x={sx + 0.5} y={sy + 0.5} width={sw - 1.0} height={sh - 1.0} rx={R_ROW} fill={POPOVER}
            stroke={RAIL_FG} stroke-opacity="0.12" stroke-width="1" />
        {icon(Icon::Search, sx + 9.0, sy + 7.0, 14.0, MUTED_FG, 1.0)}
        <text x={tx} y={tb} font-size="12" font-weight={REGULAR} fill={FOREGROUND}>{search.to_owned()}</text>
        <rect x={caret_x} y={sy + 7.0} width="1.2" height="14" fill={PRIMARY} />
        {kbd_bg(0.0)}
        {kbd_bg(1.0)}
        {cmd}
        {k}
    </g>)
}

fn draw_window<'a>(ctx: &FFramesContext<'a, '_>, shell: &Shell, title: Svgr<'a>) -> Svgr<'a> {
    let initials: String = cast::COMPANY.split(' ').filter_map(|w| w.chars().next()).take(2).collect::<String>().to_uppercase();
    let rail_items: Vec<Svgr> = App::ALL
        .iter()
        .map(|&app| {
            let y = rail_item_y(app);
            let glow = shell.highlight.iter().find(|(a, _)| *a == app).map(|(_, h)| h.clamp(0.0, 1.0)).unwrap_or(0.0);
            rail_button(app.icon(), y, app == shell.active, shell.dots.iter().find(|(a, _)| *a == app).map(|(_, d)| *d), glow)
        })
        .collect();
    let inbox = rail_button(Icon::Inbox, RAIL_INBOX_Y, false, shell.inbox_dot, 0.0);
    let avatar_size = 28.0;
    let avatar_off = (RAIL_ITEM - avatar_size) / 2.0;

    fframes::svgr!(<g font-family={SANS}>
        <rect x="0" y="0" width={SUB_W} height={SUB_H} fill={RAIL} />
        // Title bar
        <circle cx="20" cy="20" r="6" fill="#ff5f57" />
        <circle cx="40" cy="20" r="6" fill="#febc2e" />
        <circle cx="60" cy="20" r="6" fill="#28c840" />
        {title}
        // Rail
        <g>
            <rect x={RAIL_ITEM_X + 6.0} y={RAIL_SWITCHER_Y + 6.0} width="24" height="24" rx={R_ROW} fill={LOGO_COBALT} />
            <text x={RAIL_W / 2.0} y={baseline(RAIL_SWITCHER_Y + 18.0, 12.0)} text-anchor="middle" font-size="12" font-weight={SEMIBOLD} fill="#fafafa">{initials}</text>
        </g>
        {rail_items}
        {rail_button(Icon::Search, RAIL_INBOX_Y - RAIL_STEP, false, None, 0.0)}
        {inbox}
        {kit::avatar(ctx, &cast::YOU, RAIL_ITEM_X + avatar_off, RAIL_AVATAR_Y + avatar_off, avatar_size, avatar_size / 2.0)}
        // Content area
        {rect_round_tl(CONTENT_X, CONTENT_Y, SUB_W - CONTENT_X, SUB_H - CONTENT_Y, R_TOP, SURFACE)}
    </g>)
}

fn rail_button<'a>(ic: Icon, y: f32, active: bool, dot: Option<Dot>, glow: f32) -> Svgr<'a> {
    let x = RAIL_ITEM_X;
    let bg = active.then(|| {
        fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={RAIL_ITEM - 1.0} height={RAIL_ITEM - 1.0} rx={R_ROW} fill={ACCENT}
            stroke={ACCENT_FG} stroke-opacity="0.15" stroke-width="1" />)
    });
    let glow_svg = (glow > 0.001).then(|| {
        fframes::svgr!(<g>
            <rect x={x - 4.0} y={y - 4.0} width={RAIL_ITEM + 8.0} height={RAIL_ITEM + 8.0} rx={R_ROW + 4.0} fill={PRIMARY} fill-opacity={0.12 * glow} />
            <rect x={x - 0.5} y={y - 0.5} width={RAIL_ITEM + 1.0} height={RAIL_ITEM + 1.0} rx={R_ROW + 0.5} fill={PRIMARY} fill-opacity={0.16 * glow}
                stroke={PRIMARY} stroke-opacity={0.85 * glow} stroke-width="1.5" />
        </g>)
    });
    let (color, opacity) = if active {
        (ACCENT_FG, 1.0)
    } else if glow > 0.001 {
        (RAIL_FG, RAIL_IDLE_OPACITY + (1.0 - RAIL_IDLE_OPACITY) * glow)
    } else {
        (RAIL_FG, RAIL_IDLE_OPACITY)
    };
    let dot_svg = dot.map(|d| status_dot(d, x + 24.0, y + 12.0, 8.0, if active { ACCENT } else { RAIL }));
    fframes::svgr!(<g>
        {glow_svg}
        {bg}
        {icon(ic, x + 10.0, y + 10.0, 16.0, color, opacity)}
        {dot_svg}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Page sidebar
// ---------------------------------------------------------------------------------------

/// Leading visual of a sidebar row.
#[derive(Debug, Clone, Copy)]
pub enum RowIcon {
    /// A 16 px icon.
    Icon(Icon),
    /// A 20 px round avatar.
    Person(Person),
    /// A 20 px agent avatar, with an optional status dot.
    Agent(Option<Dot>),
    /// Nothing; the label starts at the icon position.
    None,
}

/// One sidebar row (32 high).
#[derive(Debug, Clone)]
pub struct SidebarRow<'s> {
    pub icon: RowIcon,
    pub label: &'s str,
    /// Selected: row-selected background, medium text.
    pub selected: bool,
    /// Unread count pill at the right (0 hides it).
    pub unread: u32,
    /// Draw the count pill in warning instead of primary ("Needs you").
    pub warn: bool,
    /// Semibold foreground label (unread conversation).
    pub bold: bool,
}

/// A plain sidebar row; chain `.selected()`, `.unread(n)`, `.bold()`, `.warn()`.
pub fn row(icon: RowIcon, label: &str) -> SidebarRow<'_> {
    SidebarRow { icon, label, selected: false, unread: 0, warn: false, bold: false }
}

impl SidebarRow<'_> {
    /// Marks the row selected.
    pub fn selected(mut self) -> Self {
        self.selected = true;
        self
    }
    /// Sets the unread count.
    pub fn unread(mut self, n: u32) -> Self {
        self.unread = n;
        self
    }
    /// Makes the label semibold.
    pub fn bold(mut self) -> Self {
        self.bold = true;
        self
    }
    /// Draws the count pill in warning.
    pub fn warn(mut self) -> Self {
        self.warn = true;
        self
    }
}

/// A group of sidebar rows with an optional 28 px title.
#[derive(Debug, Clone)]
pub struct SidebarGroup<'s> {
    pub title: Option<&'s str>,
    pub rows: Vec<SidebarRow<'s>>,
}

const SB_PAD: f32 = 8.0;
const SB_GROUP_GAP: f32 = 20.0;
const SB_GROUP_TITLE_H: f32 = 28.0;

/// Top y of row `row_index` in group `group_index` of the sidebar (rows span x
/// [`sidebar_row_x`] .. + [`sidebar_row_w`], 32 high).
pub fn sidebar_row_y(groups: &[SidebarGroup], group_index: usize, row_index: usize) -> f32 {
    let mut y = CONTENT_Y + PANE_HEADER_H;
    for (gi, group) in groups.iter().enumerate() {
        if group.title.is_some() {
            y += SB_GROUP_TITLE_H;
        }
        if gi == group_index {
            return y + ROW_H * row_index as f32;
        }
        y += ROW_H * group.rows.len() as f32 + SB_GROUP_GAP;
    }
    y
}

/// Left x of sidebar rows.
pub fn sidebar_row_x() -> f32 {
    CONTENT_X + SB_PAD
}

/// Width of sidebar rows.
pub fn sidebar_row_w() -> f32 {
    SIDEBAR_W - 2.0 * SB_PAD
}

/// The page sidebar at the content's left: background (with the rounded corner), a 48 px
/// header with `title` and a ghost Plus button, then the groups. A hairline closes its
/// right edge.
pub fn sidebar<'a>(ctx: &FFramesContext<'a, '_>, title: &str, groups: &[SidebarGroup]) -> Svgr<'a> {
    let (x, y, w, h) = sidebar_rect();
    let rx = sidebar_row_x();
    let rw = sidebar_row_w();
    let mut parts: Vec<Svgr> = Vec::new();
    for (gi, group) in groups.iter().enumerate() {
        if let Some(t) = group.title {
            let ty = sidebar_row_y(groups, gi, 0) - SB_GROUP_TITLE_H;
            parts.push(fframes::svgr!(<text x={rx + 8.0} y={baseline(ty + 14.0, 12.0)} font-size="12" font-weight={MEDIUM} fill={MUTED_FG}>{t.to_owned()}</text>));
            if title == "Messages" {
                parts.push(icon(Icon::ChevronDown, rx + 14.0 + kit::tw(ctx, t, 12.0, MEDIUM), ty + 7.0, 14.0, MUTED_FG, 1.0));
            }
        }
        for (ri, r) in group.rows.iter().enumerate() {
            let ry = sidebar_row_y(groups, gi, ri);
            parts.push(sidebar_row(ctx, r, rx, ry, rw));
        }
    }
    let last = x + w - 8.0 - BUTTON_H;
    let menu = (title == "Messages").then(|| button(ctx, "", last, y + 10.0, ButtonKind::Ghost, Some(Icon::MoreHorizontal)).0);
    let (plus, _) = button(ctx, "", if menu.is_some() { last - BUTTON_H } else { last }, y + 10.0, ButtonKind::Ghost, Some(Icon::Plus));
    fframes::svgr!(<g>
        {rect_round_tl(x, y, w, h, R_TOP, SIDEBAR)}
        {hairline(x + w - 0.5, y, x + w - 0.5, y + h)}
        <text x={x + 16.0} y={baseline(y + PANE_HEADER_H / 2.0, 14.0)} font-size="14" font-weight={MEDIUM} fill={FOREGROUND}>{title.to_owned()}</text>
        {plus}
        {menu}
        {parts}
    </g>)
}

fn sidebar_row<'a>(ctx: &FFramesContext<'a, '_>, r: &SidebarRow, x: f32, y: f32, w: f32) -> Svgr<'a> {
    let cy = y + ROW_H / 2.0;
    let bg = r.selected.then(|| fframes::svgr!(<rect x={x} y={y} width={w} height={ROW_H} rx={R_ROW} fill={ROW_SELECTED} />));
    let (fg, weight) = if r.selected {
        (ROW_SELECTED_FG, MEDIUM)
    } else if r.bold {
        (FOREGROUND, SEMIBOLD)
    } else {
        (MUTED_FG, REGULAR)
    };
    let (lead, text_x) = match r.icon {
        RowIcon::Icon(i) => (Some(icon(i, x + 8.0, cy - 8.0, 16.0, fg, 1.0)), x + 32.0),
        RowIcon::Person(p) => (Some(person_avatar(ctx, &p, x + 6.0, cy - 10.0, 20.0)), x + 32.0),
        RowIcon::Agent(dot) => (
            Some({
                let _acting = cast::agent_named(r.label).map(act_as);
                agent_avatar_on(x + 6.0, cy - 10.0, 20.0, dot, if r.selected { ROW_SELECTED } else { SIDEBAR })
            }),
            x + 32.0,
        ),
        RowIcon::None => (None, x + 8.0),
    };
    let (badge, badge_w) = if r.unread > 0 {
        let (b, bw) = count_badge_color(ctx, r.unread, x + w - 8.0, cy, if r.warn { WARNING } else { PRIMARY });
        (Some(b), bw + 8.0)
    } else {
        (None, 0.0)
    };
    let label = ellipsize(ctx, r.label, 14.0, weight, x + w - 8.0 - badge_w - text_x);
    fframes::svgr!(<g>
        {bg}
        {lead}
        <text x={text_x} y={baseline(cy, 14.0)} font-size="14" font-weight={weight} fill={fg}>{label}</text>
        {badge}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Pane header, sheet, properties
// ---------------------------------------------------------------------------------------

/// A 48 px pane header at (x, y), `w` wide: optional 16 px icon, 14 px medium title,
/// ghost 28 px icon tools at the right (first tool leftmost), bottom hairline.
pub fn pane_header<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, w: f32, icon_: Option<Icon>, title: &str, tools: &[Icon]) -> Svgr<'a> {
    let tools_w = tools.len() as f32 * (BUTTON_H + 4.0);
    let tools_x = x + w - 12.0 - tools_w + 4.0;
    let tool_svgs: Vec<Svgr> = tools
        .iter()
        .enumerate()
        .map(|(i, t)| button(ctx, "", tools_x + i as f32 * (BUTTON_H + 4.0), y + 10.0, ButtonKind::Ghost, Some(*t)).0)
        .collect();
    let icon_svg = icon_.map(|i| icon(i, x + 16.0, y + 16.0, 16.0, MUTED_FG, 1.0));
    let tx = if icon_.is_some() { x + 40.0 } else { x + 16.0 };
    let title = ellipsize(ctx, title, 14.0, MEDIUM, tools_x - 8.0 - tx);
    fframes::svgr!(<g>
        {icon_svg}
        <text x={tx} y={baseline(y + PANE_HEADER_H / 2.0, 14.0)} font-size="14" font-weight={MEDIUM} fill={FOREGROUND}>{title}</text>
        {tool_svgs}
        {hairline(x, y + PANE_HEADER_H - 0.5, x + w, y + PANE_HEADER_H - 0.5)}
    </g>)
}

/// Left x of the sheet at `slide` (0 hidden right of the window, 1 fully in).
pub fn sheet_x(slide: f32) -> f32 {
    SUB_W - SHEET_W * slide.clamp(0.0, 1.0)
}

/// Origin of the sheet body when fully in (absolute x, y). The body is
/// [`SHEET_BODY_W`] wide and reaches the window bottom.
pub fn sheet_body_origin() -> (f32, f32) {
    (sheet_x(1.0) + SHEET_PAD_X, CONTENT_Y + PANE_HEADER_H + SHEET_PAD_Y)
}

/// The right record sheet: `SHEET_W` wide, full content height, floating shadow at its
/// left edge, 48 px header with `title` and Copy link / More / Close tools. `body` is drawn
/// in body-local coordinates: (0, 0) is the body's top-left ([`sheet_body_origin`] when
/// fully in), [`SHEET_BODY_W`] wide. `slide` 0..1 moves it in from the right (ease it
/// yourself).
pub fn sheet<'a>(ctx: &FFramesContext<'a, '_>, title: &str, slide: f32, body: Svgr<'a>) -> Svgr<'a> {
    if slide <= 0.0 {
        return Svgr::empty();
    }
    let x = sheet_x(slide);
    let y = CONTENT_Y;
    let h = SUB_H - CONTENT_Y;
    let shadow_o = slide.clamp(0.0, 1.0);
    let left = sheet_x(1.0);
    let header = pane_header(ctx, left, y, SHEET_W, None, title, &[Icon::Link, Icon::MoreHorizontal, Icon::X]);
    fframes::svgr!(<g>
        <defs>
            <linearGradient id="substrate-sheet-shadow" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stop-color="#000000" stop-opacity="0" />
                <stop offset="1" stop-color="#000000" stop-opacity="0.45" />
            </linearGradient>
            <clipPath id="substrate-sheet-clip"><rect x={x} y={y} width={SHEET_W} height={h} /></clipPath>
        </defs>
        <rect x={x - 28.0} y={y} width="28" height={h} fill="url(#substrate-sheet-shadow)" opacity={shadow_o} />
        <rect x={x} y={y} width={SHEET_W} height={h} fill={SURFACE} />
        {hairline(x + 0.5, y, x + 0.5, y + h)}
        <g clip-path="url(#substrate-sheet-clip)" opacity={kit::smooth(slide, 0.7, 1.0)}>
            {header}
            <g transform={format!("translate({} {})", left + SHEET_PAD_X, y + PANE_HEADER_H + SHEET_PAD_Y)}>{body}</g>
        </g>
    </g>)
}

/// A property row at (x, y), `w` wide, 32 high: 96 px muted 13 px label column, then
/// `value`, drawn with its origin at (x + 96, y) (centre line y = 16, 14 px text baseline
/// [`PROP_BASELINE`]).
pub fn property_row<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, w: f32, label: &str, value: Svgr<'a>) -> Svgr<'a> {
    let _ = w;
    let label = ellipsize(ctx, label, 13.0, REGULAR, PROP_LABEL_W - 8.0);
    fframes::svgr!(<g>
        <text x={x} y={baseline(y + PROP_ROW_H / 2.0, 13.0)} font-size="13" font-weight={REGULAR} fill={MUTED_FG}>{label}</text>
        <g transform={format!("translate({} {})", x + PROP_LABEL_W, y)}>{value}</g>
    </g>)
}

/// Plain 14 px foreground value text for a [`property_row`] (value-local coordinates).
pub fn prop_text<'a>(text: &str) -> Svgr<'a> {
    fframes::svgr!(<text x="0" y={PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>{text.to_owned()}</text>)
}

/// Height of a [`section_title`].
pub const SECTION_H: f32 = 28.0;

/// A 28 px section title at (x, y): 14 px medium title, optional 12 px muted count after it.
pub fn section_title<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, title: &str, count: Option<&str>) -> Svgr<'a> {
    let b = baseline(y + SECTION_H / 2.0, 14.0);
    let count_svg = count.map(|c| {
        let cx = x + kit::tw(ctx, title, 14.0, MEDIUM) + 6.0;
        fframes::svgr!(<text x={cx} y={b} font-size="12" font-weight={REGULAR} fill={MUTED_FG}>{c.to_owned()}</text>)
    });
    fframes::svgr!(<g>
        <text x={x} y={b} font-size="14" font-weight={MEDIUM} fill={FOREGROUND}>{title.to_owned()}</text>
        {count_svg}
    </g>)
}
