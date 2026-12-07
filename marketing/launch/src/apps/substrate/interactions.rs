//! Substrate Interactions: the history of every call, email and meeting with a person or a
//! company. This page shows the company profile of `cast::CLIENT_TALK` with its timeline,
//! and a compact "Company" record sheet for use over the Messages page.
//!
//! Draw [`page`] over `shell::frame` with `App::Interactions` active. Draw [`sheet_body`]
//! inside `shell::sheet(ctx, "Company", slide, body)`.
//!
//! `View` fields (all `f32` run 0.0 to 1.0):
//! - `timeline_enter`: timeline nodes fade and slide in one after another (page open).
//! - `agent_scan`: the agent searches the history. Its avatar and a primary "Searching" tag
//!   show in the page header (sheet: at the right of the title block), and a soft primary
//!   band moves down the timeline nodes, then back up to node 2 (the call) and node 1 (the
//!   email). Node 2 keeps a soft highlight once the band returns to it.
//! - `found`: nodes 1 and 2 settle into the selected-row background with primary node
//!   tiles; the "Last contact" stat tile gets a primary border and a short flash (sheet: the
//!   Last contact property row flashes). The header tag changes to "Done".
//! - `people`: show the right "People" column on the page (default `true`).
//!
//! Anchors (window coordinates): [`node_center`] (index 0 = node 1, the email; 1 = node 2,
//! the call), [`node_tile_center`], [`last_contact_center`], [`log_button_center`].
//! Sheet anchors (absolute, sheet fully in): [`sheet_node_center`],
//! [`sheet_last_contact_center`].
use super::shell::{
    self, ButtonKind, Icon, Tone, BORDER, BORDER_OPACITY, CARD, FOREGROUND, MUTED, MUTED_FG, PRIMARY, PRIMARY_FG, ROW_SELECTED,
    R_BLOCK, R_ROW, SURFACE,
};
use crate::cast;
use crate::kit::{self, MEDIUM, REGULAR, SEMIBOLD, SUB_W};
use fframes::{FFramesContext, Svgr};

/// The client contact at `cast::CLIENT_TALK`.
pub const CONTACT: &str = "Dale Whitfield";
/// Initials of [`CONTACT`].
const CONTACT_INITIALS: &str = "DW";

/// The state of the Interactions page and the Company sheet.
#[derive(Debug, Clone)]
pub struct View {
    /// Agent presence and the scanning band, 0..1.
    pub agent_scan: f32,
    /// The found interactions settle, the Last contact tile flashes, 0..1.
    pub found: f32,
    /// Staggered entrance of the timeline nodes, 0..1 (1 = settled).
    pub timeline_enter: f32,
    /// Show the right "People" column on the page.
    pub people: bool,
}

impl View {
    /// The story state: the company profile, open and idle.
    pub fn story() -> Self {
        View { agent_scan: 0.0, found: 0.0, timeline_enter: 1.0, people: true }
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
const MAIN_X: f32 = shell::CONTENT_X + shell::SIDEBAR_W + PAD;
const RIGHT: f32 = SUB_W - PAD;
const HEADER_Y: f32 = shell::CONTENT_Y + PAD;
const HEADER_CY: f32 = HEADER_Y + 14.0;
const STATS_Y: f32 = 128.0;
const STATS_H: f32 = 64.0;
const STATS_GAP: f32 = 12.0;
const SECTION_Y: f32 = 216.0;
const TL_RIGHT: f32 = 944.0;
const NODE_Y0: f32 = 256.0;
const NODE_STEP: f32 = 68.0;
const NODE_COUNT: usize = 5;
const TILE: f32 = 32.0;
const HL_PAD_X: f32 = 12.0;
const PEOPLE_X: f32 = 984.0;

/// Sheet body layout (body-local).
const SH_PROPS_Y: f32 = 56.0;
const SH_TL_SECTION_Y: f32 = 168.0;
const SH_NODE_Y0: f32 = 204.0;
const SH_NODE_STEP: f32 = 52.0;
const SH_NODE_COUNT: usize = 3;
const SH_TILE: f32 = 28.0;

/// Top of timeline node `i` (0 = node 1).
fn node_y(i: usize) -> f32 {
    NODE_Y0 + NODE_STEP * i as f32
}

/// Centre of timeline node `i` (0 = node 1, the email; 1 = node 2, the call; 2 = intro
/// call) on the page: the middle of its row.
pub fn node_center(i: usize) -> (f32, f32) {
    ((MAIN_X + TL_RIGHT) / 2.0, node_y(i) + 20.0)
}

/// Centre of the icon tile of timeline node `i` on the page.
pub fn node_tile_center(i: usize) -> (f32, f32) {
    (MAIN_X + TILE / 2.0, node_y(i) + 20.0)
}

/// Stat tile `i` (0 Last contact, 1 Interactions, 2 Open deals, 3 People): x, y, w, h.
pub fn stat_rect(i: usize) -> (f32, f32, f32, f32) {
    let w = (RIGHT - MAIN_X - 3.0 * STATS_GAP) / 4.0;
    (MAIN_X + i as f32 * (w + STATS_GAP), STATS_Y, w, STATS_H)
}

/// Centre of the "Last contact" stat tile.
pub fn last_contact_center() -> (f32, f32) {
    let (x, y, w, h) = stat_rect(0);
    (x + w / 2.0, y + h / 2.0)
}

const LOG_LABEL: &str = "Log interaction";

fn log_button_w(ctx: &FFramesContext<'_, '_>) -> f32 {
    10.0 + 22.0 + kit::tw(ctx, LOG_LABEL, 13.0, MEDIUM) + 10.0
}

/// Centre of the "Log interaction" button.
pub fn log_button_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let w = log_button_w(ctx);
    (RIGHT - w / 2.0, HEADER_CY)
}

/// Centre of compact timeline row `i` in the sheet (absolute, sheet fully in).
pub fn sheet_node_center(i: usize) -> (f32, f32) {
    let (ox, oy) = shell::sheet_body_origin();
    (ox + shell::SHEET_BODY_W / 2.0, oy + SH_NODE_Y0 + SH_NODE_STEP * i as f32 + 18.0)
}

/// Centre of the Last contact property row in the sheet (absolute, sheet fully in).
pub fn sheet_last_contact_center() -> (f32, f32) {
    let (ox, oy) = shell::sheet_body_origin();
    (ox + shell::SHEET_BODY_W / 2.0, oy + SH_PROPS_Y + shell::PROP_ROW_H / 2.0)
}

// ---------------------------------------------------------------------------------------
// Animation helpers
// ---------------------------------------------------------------------------------------

/// Fractional node index of the scanning band: down to `last`, back up to node 2, then node 1.
fn scan_pos(scan: f32, last: f32) -> f32 {
    let keys = [(0.0, 0.0), (0.55, last), (0.8, 1.0), (1.0, 0.0)];
    for w in keys.windows(2) {
        let (t0, v0) = w[0];
        let (t1, v1) = w[1];
        if scan <= t1 {
            return dwell(v0 + (v1 - v0) * kit::span(scan, t0, t1));
        }
    }
    0.0
}

/// Makes a moving index pause on each whole node and move quickly between them.
fn dwell(pos: f32) -> f32 {
    let base = pos.floor();
    base + kit::smooth(pos - base, 0.3, 0.7)
}

/// Visibility of the scanning band.
fn band_vis(view: &View) -> f32 {
    if view.agent_scan <= 0.0 {
        return 0.0;
    }
    kit::span(view.agent_scan, 0.0, 0.06) * (1.0 - kit::smooth(view.found, 0.0, 0.6))
}

/// Soft highlight kept on node 2 after the band returns to it.
fn kept(view: &View, i: usize) -> f32 {
    if i == 1 {
        kit::smooth(view.agent_scan, 0.74, 0.84) * (1.0 - kit::smooth(view.found, 0.0, 0.6))
    } else {
        0.0
    }
}

/// A quick rise and fall over `p` 0..1.
fn bump(p: f32) -> f32 {
    if p <= 0.0 || p >= 1.0 {
        0.0
    } else {
        (p * std::f32::consts::PI).sin()
    }
}

fn soft_rect<'a>(x: f32, y: f32, w: f32, h: f32, o: f32) -> Option<Svgr<'a>> {
    (o > 0.001).then(|| {
        fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={R_BLOCK} fill={PRIMARY} fill-opacity={0.08 * o}
            stroke={PRIMARY} stroke-opacity={0.4 * o} stroke-width="1" />)
    })
}

/// The highlight kept on a node the band has left: fill only, so the passing band's outline
/// does not double up with it.
fn kept_rect<'a>(x: f32, y: f32, w: f32, h: f32, o: f32) -> Option<Svgr<'a>> {
    (o > 0.001).then(|| fframes::svgr!(<rect x={x} y={y} width={w} height={h} rx={R_BLOCK} fill={PRIMARY} fill-opacity={0.1 * o} />))
}

fn settled_rect<'a>(x: f32, y: f32, w: f32, h: f32, o: f32) -> Option<Svgr<'a>> {
    (o > 0.001).then(|| fframes::svgr!(<rect x={x} y={y} width={w} height={h} rx={R_BLOCK} fill={ROW_SELECTED} opacity={o} />))
}

// ---------------------------------------------------------------------------------------
// Timeline items
// ---------------------------------------------------------------------------------------

enum Sub {
    Text(String),
    Participants,
    Skeleton,
}

struct Item {
    icon: Option<Icon>,
    title: String,
    date: &'static str,
    sub: Sub,
}

fn items() -> Vec<Item> {
    vec![
        Item {
            icon: Some(Icon::Mail),
            title: format!("Email from {CONTACT}"),
            date: "Oct 14, 3:42 PM",
            sub: Sub::Text(format!("Re: SSO pricing for {}", cast::CLIENT_TALK)),
        },
        Item {
            icon: Some(Icon::Phone),
            title: format!("Call with {CONTACT}"),
            date: "Oct 14, 2:10 PM",
            sub: Sub::Text("32 min · Asked for SSO pricing for 120 seats.".to_owned()),
        },
        Item { icon: Some(Icon::Video), title: "Intro call".to_owned(), date: "Sep 30", sub: Sub::Participants },
        Item { icon: None, title: String::new(), date: "", sub: Sub::Skeleton },
        Item { icon: None, title: String::new(), date: "", sub: Sub::Skeleton },
    ]
}

/// Sizes of a timeline row: page or compact (sheet).
struct RowStyle {
    tile: f32,
    tile_r: f32,
    icon: f32,
    gap: f32,
    title_size: f32,
    sub_size: f32,
    title_base: f32,
    sub_base: f32,
    tile_y: f32,
}

const PAGE_ROW: RowStyle =
    RowStyle { tile: TILE, tile_r: R_BLOCK, icon: 16.0, gap: 14.0, title_size: 14.0, sub_size: 13.0, title_base: 16.0, sub_base: 37.0, tile_y: 4.0 };
const SHEET_ROW: RowStyle =
    RowStyle { tile: SH_TILE, tile_r: R_ROW, icon: 14.0, gap: 12.0, title_size: 14.0, sub_size: 12.0, title_base: 14.0, sub_base: 33.0, tile_y: 4.0 };

/// The node tile (icon in a rounded tile). `found` turns it primary, `ring` adds a primary ring.
fn node_tile<'a>(st: &RowStyle, ic: Option<Icon>, x: f32, y: f32, found: f32, ring: f32) -> Svgr<'a> {
    let s = st.tile;
    let skeleton = ic.is_none();
    let base_o = if skeleton { 0.6 } else { 1.0 };
    let ix = x + (s - st.icon) / 2.0;
    let iy = y + (s - st.icon) / 2.0;
    let icons = ic.map(|i| {
        fframes::svgr!(<g>
            {shell::icon(i, ix, iy, st.icon, FOREGROUND, 0.8 * (1.0 - found))}
            {(found > 0.001).then(|| shell::icon(i, ix, iy, st.icon, PRIMARY_FG, found))}
        </g>)
    });
    let primary = (found > 0.001).then(|| fframes::svgr!(<rect x={x} y={y} width={s} height={s} rx={st.tile_r} fill={PRIMARY} opacity={found} />));
    let ring_svg = (ring > 0.001).then(|| {
        fframes::svgr!(<rect x={x - 1.5} y={y - 1.5} width={s + 3.0} height={s + 3.0} rx={st.tile_r + 1.5} fill="none" stroke={PRIMARY} stroke-opacity={0.9 * ring} stroke-width="1.5" />)
    });
    fframes::svgr!(<g>
        <rect x={x} y={y} width={s} height={s} rx={st.tile_r} fill={SURFACE} />
        <rect x={x} y={y} width={s} height={s} rx={st.tile_r} fill={MUTED} opacity={base_o} />
        {primary}
        {icons}
        {ring_svg}
    </g>)
}

/// One timeline row: tile at `x`, text up to `right`. `ry` is the row top.
fn node_row<'a>(ctx: &FFramesContext<'a, '_>, st: &RowStyle, item: &Item, x: f32, ry: f32, right: f32, found: f32, ring: f32) -> Svgr<'a> {
    let tile = node_tile(st, item.icon, x, ry + st.tile_y, found, ring);
    let tx = x + st.tile + st.gap;
    let content = match &item.sub {
        Sub::Skeleton => {
            let w = right - tx;
            fframes::svgr!(<g>
                {shell::skeleton(tx, ry + st.title_base - 8.0, (w * 0.34).min(170.0), 6.0)}
                {shell::skeleton(right - 52.0, ry + st.title_base - 7.0, 52.0, 5.0)}
                {shell::skeleton(tx, ry + st.sub_base - 7.0, (w * 0.56).min(280.0), 5.0)}
            </g>)
        }
        _ => {
            let date_w = kit::tw(ctx, item.date, 12.0, REGULAR);
            let title = shell::ellipsize(ctx, &item.title, st.title_size, MEDIUM, right - tx - date_w - 16.0);
            let sub_line = match &item.sub {
                Sub::Text(t) => {
                    let max = right - tx;
                    // A long client name shortens the subject to "Re: SSO pricing".
                    let text = if kit::tw(ctx, t, st.sub_size, REGULAR) <= max {
                        t.clone()
                    } else if t.starts_with("Re: SSO pricing") {
                        shell::ellipsize(ctx, "Re: SSO pricing", st.sub_size, REGULAR, max)
                    } else {
                        shell::ellipsize(ctx, t, st.sub_size, REGULAR, max)
                    };
                    fframes::svgr!(<text x={tx} y={ry + st.sub_base} font-size={st.sub_size} font-weight={REGULAR} fill={MUTED_FG}>{text}</text>)
                }
                Sub::Participants => participants(ctx, tx, ry + st.sub_base, st.sub_size, right),
                Sub::Skeleton => Svgr::empty(),
            };
            fframes::svgr!(<g>
                <text x={tx} y={ry + st.title_base} font-size={st.title_size} font-weight={MEDIUM} fill={FOREGROUND}>{title}</text>
                <text x={right} y={ry + st.title_base} text-anchor="end" font-size="12" font-weight={REGULAR} fill={MUTED_FG}>{item.date}</text>
                {sub_line}
            </g>)
        }
    };
    fframes::svgr!(<g>{tile}{content}</g>)
}

/// Two small overlapping avatars and the participants' names on the baseline `base`.
fn participants<'a>(ctx: &FFramesContext<'a, '_>, x: f32, base: f32, size: f32, right: f32) -> Svgr<'a> {
    let d = 16.0;
    let cy = base - size * 0.355;
    let ay = cy - d / 2.0;
    let names = format!("{} and {}", cast::SUCCESS.name, cast::SALES.name);
    let tx = x + d + 12.0 + 6.0;
    let names = shell::ellipsize(ctx, &names, size, REGULAR, right - tx);
    fframes::svgr!(<g>
        {shell::person_avatar(ctx, &cast::SUCCESS, x, ay, d)}
        <circle cx={x + 12.0 + d / 2.0} cy={cy} r={d / 2.0 + 1.5} fill={SURFACE} />
        {shell::person_avatar(ctx, &cast::SALES, x + 12.0, ay, d)}
        <text x={tx} y={base} font-size={size} font-weight={REGULAR} fill={MUTED_FG}>{names}</text>
    </g>)
}

/// Entrance of node `i`: (opacity, y offset).
fn enter_of(enter: f32, i: usize) -> (f32, f32) {
    let start = i as f32 * 0.12;
    let p = kit::ease_out(enter, start, start + 0.5);
    (p, (1.0 - p) * 10.0)
}

// ---------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------

/// The Interactions page (page sidebar + company profile), drawn over `shell::frame`.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let groups = vec![shell::SidebarGroup {
        title: None,
        rows: vec![
            shell::row(shell::RowIcon::Icon(Icon::LayoutDashboard), "Dashboard"),
            shell::row(shell::RowIcon::Icon(Icon::Users), "People"),
            shell::row(shell::RowIcon::Icon(Icon::Building2), "Companies").selected(),
        ],
    }];
    let people = view.people.then(|| people_column(ctx));
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::sidebar(ctx, "Interactions", &groups)}
        {header(ctx, view)}
        {stats(ctx, view)}
        {timeline(ctx, view)}
        {people}
    </g>)
}

fn company_tile<'a>(x: f32, y: f32, size: f32) -> Svgr<'a> {
    let is = size * 0.57;
    fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={size - 1.0} height={size - 1.0} rx={R_ROW} fill={MUTED} stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
        {shell::icon(Icon::Building2, x + (size - is) / 2.0, y + (size - is) / 2.0, is, FOREGROUND, 0.85)}
    </g>)
}

/// The agent's avatar and a "Searching" tag that turns into "Done" as `found` rises.
/// `right` is the right edge of the group; `cy` its centre line.
fn agent_presence<'a>(ctx: &FFramesContext<'a, '_>, view: &View, right: f32, cy: f32) -> Option<Svgr<'a>> {
    let pres = kit::span(view.agent_scan, 0.0, 0.06);
    if pres <= 0.001 {
        return None;
    }
    let sw = kit::smooth(view.found, 0.35, 0.75);
    let search_w = 6.0 + 16.0 + kit::tw(ctx, "Searching", 12.0, MEDIUM) + 6.0;
    let done_w = 6.0 + 16.0 + kit::tw(ctx, "Done", 12.0, MEDIUM) + 6.0;
    let tag_x = right - search_w.max(done_w);
    let ty = cy - shell::TAG_H / 2.0;
    let (searching, _) = shell::tag_icon(ctx, "Searching", tag_x, ty, Tone::Primary, Some(Icon::Search));
    let (done, _) = shell::tag_icon(ctx, "Done", tag_x, ty, Tone::Success, Some(Icon::Check));
    let av = 20.0;
    Some(fframes::svgr!(<g opacity={pres}>
        {shell::agent_avatar(tag_x - 8.0 - av, cy - av / 2.0, av, None)}
        <g opacity={1.0 - sw}>{searching}</g>
        <g opacity={sw}>{done}</g>
    </g>))
}

fn header<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let bw = log_button_w(ctx);
    let bx = RIGHT - bw;
    let (btn, _) = shell::button(ctx, LOG_LABEL, bx, HEADER_CY - shell::BUTTON_H / 2.0, ButtonKind::Outline, Some(Icon::Plus));
    let presence = agent_presence(ctx, view, bx - 16.0, HEADER_CY);
    let name_x = MAIN_X + 28.0 + 12.0;
    let name = shell::ellipsize(ctx, cast::CLIENT_TALK, 20.0, MEDIUM, bx - 220.0 - name_x);
    fframes::svgr!(<g>
        {company_tile(MAIN_X, HEADER_CY - 14.0, 28.0)}
        <text x={name_x} y={shell::baseline(HEADER_CY, 20.0)} font-size="20" font-weight={MEDIUM} fill={FOREGROUND}>{name}</text>
        <text x={name_x} y={HEADER_CY + 28.0} font-size="13" font-weight={REGULAR} fill={MUTED_FG}>"Customer · 3 people"</text>
        {presence}
        {btn}
    </g>)
}

fn stats<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let data = [("Last contact", "Oct 14"), ("Interactions", "12"), ("Open deals", "1"), ("People", "3")];
    let tiles: Vec<Svgr> = data
        .iter()
        .enumerate()
        .map(|(i, (label, value))| {
            let (x, y, w, h) = stat_rect(i);
            let accent = if i == 0 { view.found.clamp(0.0, 1.0) } else { 0.0 };
            let flash = if i == 0 { bump(kit::span(view.found, 0.0, 0.8)) } else { 0.0 };
            let flash_svg = (flash > 0.001).then(|| fframes::svgr!(<rect x={x} y={y} width={w} height={h} rx={R_BLOCK} fill={ROW_SELECTED} opacity={flash} />));
            let border_svg = (accent > 0.001).then(|| {
                fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={R_BLOCK} fill="none" stroke={PRIMARY} stroke-opacity={accent} stroke-width="1.5" />)
            });
            let label = shell::ellipsize(ctx, label, 12.0, REGULAR, w - 28.0);
            fframes::svgr!(<g>
                <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx={R_BLOCK} fill={CARD} stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
                {flash_svg}
                {border_svg}
                <text x={x + 14.0} y={y + 23.0} font-size="12" font-weight={REGULAR} fill={MUTED_FG}>{label}</text>
                <text x={x + 14.0} y={y + 48.0} font-size="20" font-weight={MEDIUM} fill={FOREGROUND}>{*value}</text>
            </g>)
        })
        .collect();
    fframes::svgr!(<g>{tiles}</g>)
}

fn timeline<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let all = items();
    let found = view.found.clamp(0.0, 1.0);
    let vis = band_vis(view);
    let pos = scan_pos(view.agent_scan.clamp(0.0, 1.0), (NODE_COUNT - 1) as f32);
    let hx = MAIN_X - HL_PAD_X;
    let hw = TL_RIGHT + HL_PAD_X - hx;
    let hh = 56.0;

    // Highlights behind everything.
    let mut highlights: Vec<Svgr> = Vec::new();
    for i in 0..2 {
        let (o, dy) = enter_of(view.timeline_enter, i);
        let y = node_y(i) - 8.0 + dy;
        highlights.extend(settled_rect(hx, y, hw, hh, found * o));
        highlights.extend(kept_rect(hx, y, hw, hh, kept(view, i) * o));
    }
    let band = soft_rect(hx, NODE_Y0 + pos * NODE_STEP - 8.0, hw, hh, vis);

    let line_o = kit::span(view.timeline_enter, 0.0, 0.4);
    let lx = MAIN_X + TILE / 2.0;
    let line = (line_o > 0.001).then(|| {
        fframes::svgr!(<line x1={lx} y1={node_y(0) + 20.0} x2={lx} y2={node_y(NODE_COUNT - 1) + 20.0}
            stroke={BORDER} stroke-opacity={0.12 * line_o} stroke-width="1.5" />)
    });

    let rows: Vec<Svgr> = all
        .iter()
        .enumerate()
        .map(|(i, item)| {
            let (o, dy) = enter_of(view.timeline_enter, i);
            let f = if i < 2 { found } else { 0.0 };
            let ring = ((1.0 - (pos - i as f32).abs()).clamp(0.0, 1.0) * vis).max(kept(view, i)) * (1.0 - f);
            let row = node_row(ctx, &PAGE_ROW, item, MAIN_X, node_y(i), TL_RIGHT, f, ring);
            fframes::svgr!(<g opacity={o} transform={format!("translate(0 {dy})")}>{row}</g>)
        })
        .collect();

    fframes::svgr!(<g>
        {shell::section_title(ctx, MAIN_X, SECTION_Y, "Timeline", Some("12"))}
        {highlights}
        {band}
        {line}
        {rows}
    </g>)
}

/// A contact's fallback avatar (initials on the muted background).
fn contact_avatar<'a>(x: f32, y: f32, d: f32) -> Svgr<'a> {
    let fs = d * 0.4;
    fframes::svgr!(<g>
        <circle cx={x + d / 2.0} cy={y + d / 2.0} r={d / 2.0} fill={MUTED} />
        <circle cx={x + d / 2.0} cy={y + d / 2.0} r={d / 2.0 - 0.5} fill="none" stroke={BORDER} stroke-opacity={BORDER_OPACITY} stroke-width="1" />
        <text x={x + d / 2.0} y={y + d / 2.0 + fs * 0.36} text-anchor="middle" font-size={fs} font-weight={SEMIBOLD} fill={FOREGROUND}>{CONTACT_INITIALS}</text>
    </g>)
}

fn people_column<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let x = PEOPLE_X;
    let w = RIGHT - x;
    let d = 28.0;
    let rows: Vec<Svgr> = (0..3)
        .map(|i| {
            let ry = NODE_Y0 + i as f32 * 48.0;
            if i == 0 {
                let name = shell::ellipsize(ctx, CONTACT, 14.0, REGULAR, w - d - 12.0);
                fframes::svgr!(<g>
                    {contact_avatar(x, ry, d)}
                    <text x={x + d + 12.0} y={ry + 12.0} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>{name}</text>
                    {shell::skeleton(x + d + 12.0, ry + 21.0, 84.0, 5.0)}
                </g>)
            } else {
                fframes::svgr!(<g>
                    <circle cx={x + d / 2.0} cy={ry + d / 2.0} r={d / 2.0} fill={FOREGROUND} fill-opacity="0.07" />
                    {shell::skeleton(x + d + 12.0, ry + 6.0, if i == 1 { 96.0 } else { 78.0 }, 6.0)}
                    {shell::skeleton(x + d + 12.0, ry + 21.0, if i == 1 { 64.0 } else { 72.0 }, 5.0)}
                </g>)
            }
        })
        .collect();
    fframes::svgr!(<g>
        {shell::section_title(ctx, x, SECTION_Y, "People", Some("3"))}
        {rows}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Sheet body
// ---------------------------------------------------------------------------------------

/// The "Company" record sheet body (body-local, `shell::SHEET_BODY_W` wide). Pass it to
/// `shell::sheet(ctx, "Company", slide, body)`.
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let found = view.found.clamp(0.0, 1.0);

    // Title block.
    let presence = agent_presence(ctx, view, w, 16.0);
    let presence_w = if presence.is_some() { 120.0 } else { 0.0 };
    let name = shell::ellipsize(ctx, cast::CLIENT_TALK, 18.0, MEDIUM, w - 44.0 - presence_w);
    let title = fframes::svgr!(<g>
        {company_tile(0.0, 2.0, 32.0)}
        <text x="44" y="15" font-size="18" font-weight={MEDIUM} fill={FOREGROUND}>{name}</text>
        <text x="44" y="35" font-size="13" font-weight={REGULAR} fill={MUTED_FG}>"Customer"</text>
        {presence}
    </g>);

    // Properties.
    let flash = bump(kit::span(view.found, 0.0, 0.8));
    let flash_svg = (flash > 0.001).then(|| fframes::svgr!(<rect x="-8" y={SH_PROPS_Y} width={w + 16.0} height={shell::PROP_ROW_H} rx={R_ROW} fill={ROW_SELECTED} opacity={flash} />));
    let owner = fframes::svgr!(<g>
        {shell::person_avatar(ctx, &cast::SUCCESS, 0.0, 6.0, 20.0)}
        <text x="28" y={shell::PROP_BASELINE} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>{cast::SUCCESS.name}</text>
    </g>);
    let props = fframes::svgr!(<g>
        {flash_svg}
        {shell::property_row(ctx, 0.0, SH_PROPS_Y, w, "Last contact", shell::prop_text("Oct 14"))}
        {shell::property_row(ctx, 0.0, SH_PROPS_Y + shell::PROP_ROW_H, w, "Owner", owner)}
        {shell::property_row(ctx, 0.0, SH_PROPS_Y + 2.0 * shell::PROP_ROW_H, w, "Open deals", shell::prop_text("1"))}
    </g>);

    // Timeline (first three interactions).
    let all = items();
    let vis = band_vis(view);
    let pos = scan_pos(view.agent_scan.clamp(0.0, 1.0), (SH_NODE_COUNT - 1) as f32);
    let hx = -8.0;
    let hw = w + 16.0;
    let hh = 48.0;
    let ny = |i: usize| SH_NODE_Y0 + SH_NODE_STEP * i as f32;
    let mut highlights: Vec<Svgr> = Vec::new();
    for i in 0..2 {
        highlights.extend(settled_rect(hx, ny(i) - 6.0, hw, hh, found));
        highlights.extend(kept_rect(hx, ny(i) - 6.0, hw, hh, kept(view, i)));
    }
    let band = soft_rect(hx, SH_NODE_Y0 + pos * SH_NODE_STEP - 6.0, hw, hh, vis);
    let rows: Vec<Svgr> = all
        .iter()
        .take(SH_NODE_COUNT)
        .enumerate()
        .map(|(i, item)| {
            let (o, dy) = enter_of(view.timeline_enter, i);
            let f = if i < 2 { found } else { 0.0 };
            let ring = ((1.0 - (pos - i as f32).abs()).clamp(0.0, 1.0) * vis).max(kept(view, i)) * (1.0 - f);
            let row = node_row(ctx, &SHEET_ROW, item, 0.0, ny(i), w, f, ring);
            fframes::svgr!(<g opacity={o} transform={format!("translate(0 {dy})")}>{row}</g>)
        })
        .collect();

    // People.
    let py = ny(SH_NODE_COUNT - 1) + SH_NODE_STEP + 16.0;
    let d = 24.0;
    let people = fframes::svgr!(<g>
        {shell::section_title(ctx, 0.0, py, "People", Some("3"))}
        {contact_avatar(0.0, py + 38.0, d)}
        <text x={d + 12.0} y={shell::baseline(py + 38.0 + d / 2.0, 14.0)} font-size="14" font-weight={REGULAR} fill={FOREGROUND}>{CONTACT}</text>
    </g>);

    fframes::svgr!(<g font-family={kit::SANS}>
        {title}
        {props}
        {shell::section_title(ctx, 0.0, SH_TL_SECTION_Y, "Timeline", Some("12"))}
        {highlights}
        {band}
        {rows}
        {people}
    </g>)
}
