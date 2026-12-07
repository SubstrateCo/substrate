//! Substrate CRM page: the "CRM" page sidebar, the Deals pipeline board and the "Deal"
//! record sheet body. Draw `shell::frame` with `App::Crm` active, then [`page`] on top, and
//! optionally `shell::sheet(ctx, "Deal", slide, sheet_body(ctx, &sheet_view))`.
//!
//! # Pipeline (`View`)
//! - `amount: String`: the story card's amount ("$36,000"; the video sets "$48,000"). The
//!   column totals are computed from it.
//! - `amount_flash: f32` 0..1: highlight behind the story card's amount (fade it out).
//! - `agent_on_card: f32` 0..1: the agent works on the story card: an activity row (16 px
//!   agent avatar + primary "Working" tag) grows in, and the card gets a 1 px primary border.
//! - `move_anim: f32` 0..1: the story card travels from Negotiation (0) to the top of Won
//!   (1): it lifts, glides on a slight arc and lands. The gap in Negotiation closes and Won
//!   opens; counts and column totals switch at 0.5. 0 and 1 equal the static states.
//! - `won: bool`: the story card shows a small success "Won" tag after its amount.
//! - `flash: f32` 0..1: tints the whole story card with ROW_SELECTED (use after landing).
//!
//! Anchors: [`story_card_center`] (depends on the view), [`new_deal_center`],
//! [`column_rect`], [`BOARD_Y`].
//!
//! # Deal sheet (`SheetView`, body-local coordinates, `shell::SHEET_BODY_W` wide)
//! - `stage: usize` 0..=4 (Lead, Qualified, Proposal, Negotiation, Won) and
//!   `stage_anim: f32` 0..1: the tracker fills the next segment; the Stage value switches at
//!   0.5. `stage = 3, stage_anim = 1` draws the same as `stage = 4, stage_anim = 0`.
//! - `won: bool`: Outcome shows a success "Won" tag instead of "Open".
//! - `amount: String`, `amount_flash: f32`: the Amount value and its row highlight.
//! - `stage_flash: f32`: highlight of the Stage row.
//! - `agent_working: f32` 0..1: agent avatar + "Working" tag at the right of the Stage row.
//! - `discussion: f32` 0..1: the agent's Discussion message slides in.
//!
//! Anchors (absolute, sheet fully in): [`sheet_stage_row_center`],
//! [`sheet_move_button_center`].
use super::shell::{self, ButtonKind, Icon, RowIcon, SidebarGroup, Tone};
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, REGULAR, SANS, SEMIBOLD, SUB_H};
use fframes::{FFramesContext, Svgr};

// ---------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------

/// Pipeline stages, in board order.
pub const STAGES: [&str; 5] = ["Lead", "Qualified", "Proposal", "Negotiation", "Won"];
/// Column of the story card before the move.
pub const FROM_STAGE: usize = 3;
/// Column of the story card after the move.
pub const TO_STAGE: usize = 4;
/// The story deal's amount before and after the agent's update.
pub const AMOUNT_BEFORE: &str = "$36,000";
pub const AMOUNT_AFTER: &str = "$48,000";

/// A card that is not the story card.
#[derive(Debug, Clone, Copy)]
enum Card {
    /// Real title and amount.
    Named { title: &'static str, amount: u64, owner: Person },
    /// Skeleton bars (title width, amount width) with a hidden amount for the total.
    Skeleton { title_w: f32, amount_w: f32, amount: u64 },
}

impl Card {
    fn amount(&self) -> u64 {
        match *self {
            Card::Named { amount, .. } | Card::Skeleton { amount, .. } => amount,
        }
    }
}

const fn sk(title_w: f32, amount_w: f32, amount: u64) -> Card {
    Card::Skeleton { title_w, amount_w, amount }
}

/// Other cards per column (the story card is added on top of Negotiation or Won).
fn column_cards(stage: usize) -> &'static [Card] {
    const LEAD: [Card; 3] = [sk(96.0, 44.0, 6_000), sk(74.0, 40.0, 8_000), sk(88.0, 44.0, 4_000)];
    const QUALIFIED: [Card; 2] = [sk(82.0, 48.0, 15_000), sk(100.0, 44.0, 12_500)];
    const PROPOSAL: [Card; 2] = [
        Card::Named { title: "Brightside", amount: 12_500, owner: cast::FOUNDER },
        sk(78.0, 46.0, 18_500),
    ];
    const NEGOTIATION: [Card; 1] = [sk(90.0, 44.0, 22_000)];
    const WON: [Card; 2] = [sk(84.0, 48.0, 40_000), sk(70.0, 44.0, 24_000)];
    match stage {
        0 => &LEAD,
        1 => &QUALIFIED,
        2 => &PROPOSAL,
        3 => &NEGOTIATION,
        _ => &WON,
    }
}

/// Digits of "$36,000" as a number (0 when there are none).
fn parse_amount(s: &str) -> u64 {
    s.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0)
}

/// 48000 -> "$48,000".
fn money(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    format!("${out}")
}

fn smooth01(p: f32) -> f32 {
    let p = p.clamp(0.0, 1.0);
    p * p * (3.0 - 2.0 * p)
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

// ---------------------------------------------------------------------------------------
// Pipeline view
// ---------------------------------------------------------------------------------------

/// Everything the pipeline page draws that can change.
#[derive(Debug, Clone)]
pub struct View {
    /// The story card's amount text.
    pub amount: String,
    /// Highlight behind the story card's amount, 0..1.
    pub amount_flash: f32,
    /// The agent working on the story card, 0..1.
    pub agent_on_card: f32,
    /// Story card travel from Negotiation (0) to Won (1).
    pub move_anim: f32,
    /// The story card shows a "Won" tag.
    pub won: bool,
    /// ROW_SELECTED tint on the whole story card, 0..1.
    pub flash: f32,
}

impl View {
    /// The story at its start: the deal in Negotiation at $36,000.
    pub fn story() -> Self {
        View { amount: AMOUNT_BEFORE.to_owned(), amount_flash: 0.0, agent_on_card: 0.0, move_anim: 0.0, won: false, flash: 0.0 }
    }

    /// The settled end: the deal in Won at $48,000.
    pub fn won() -> Self {
        View { amount: AMOUNT_AFTER.to_owned(), move_anim: 1.0, won: true, ..View::story() }
    }
}

impl Default for View {
    fn default() -> Self {
        View::story()
    }
}

/// Page padding of the main area.
const PAD: f32 = 20.0;
/// Column width and gap (five columns fill the main area).
pub const COL_W: f32 = 168.0;
pub const COL_GAP: f32 = 12.0;
const COL_PAD: f32 = 12.0;
/// Top of the board columns.
pub const BOARD_Y: f32 = 168.0;
const BOARD_BOTTOM: f32 = SUB_H - 20.0;
/// Top of the first card inside a column, relative to the column top.
const CARDS_TOP: f32 = 64.0;
const CARD_GAP: f32 = 8.0;
const CARD_W: f32 = COL_W - 2.0 * COL_PAD;
const CARD_PAD: f32 = 10.0;
const CARD_H: f32 = 62.0;
/// Extra height of the agent activity row.
const AGENT_ROW_H: f32 = 26.0;

fn main_x() -> f32 {
    shell::main_rect(true, 0.0).0
}

/// A board column (x, y, w, h).
pub fn column_rect(stage: usize) -> (f32, f32, f32, f32) {
    let x = main_x() + PAD + stage as f32 * (COL_W + COL_GAP);
    (x, BOARD_Y, COL_W, BOARD_BOTTOM - BOARD_Y)
}

fn card_h(agent: f32) -> f32 {
    CARD_H + AGENT_ROW_H * smooth01(agent)
}

/// Top-left of the story card for `view` (including the lift during the move).
fn story_card_pos(view: &View) -> (f32, f32, f32) {
    let m = view.move_anim.clamp(0.0, 1.0);
    let p = smooth01(m);
    let (sx, sy, _, _) = column_rect(FROM_STAGE);
    let (dx, dy, _, _) = column_rect(TO_STAGE);
    let lift = (m * std::f32::consts::PI).sin();
    let x = lerp(sx, dx, p) + COL_PAD;
    // The arc stays below the column header (its total line ends ~50 px into the column).
    let y = lerp(sy, dy, p) + CARDS_TOP - 10.0 * lift;
    (x, y, lift)
}

/// Centre of the story card (absolute), for the cursor or a highlight.
pub fn story_card_center(view: &View) -> (f32, f32) {
    let (x, y, _) = story_card_pos(view);
    (x + CARD_W / 2.0, y + card_h(view.agent_on_card) / 2.0)
}

const HEADER_Y: f32 = 60.0;
const TOOLBAR_Y: f32 = 124.0;

/// Centre of the "New deal" button (absolute).
pub fn new_deal_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let w = new_deal_w(ctx);
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    (mx + mw - PAD - w / 2.0, HEADER_Y + shell::BUTTON_H / 2.0)
}

fn new_deal_w(ctx: &FFramesContext<'_, '_>) -> f32 {
    10.0 + 22.0 + kit::tw(ctx, "New deal", 13.0, MEDIUM) + 10.0
}

fn text<'a>(x: f32, y: f32, size: f32, weight: u16, fill: &str, s: String) -> Svgr<'a> {
    fframes::svgr!(<text x={x} y={y} font-size={size} font-weight={weight} fill={fill.to_owned()}>{s}</text>)
}

/// The CRM page: page sidebar and the Deals pipeline, in window coordinates.
pub fn page<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let groups = [SidebarGroup {
        title: None,
        rows: vec![shell::row(RowIcon::Icon(Icon::Handshake), "Deals").selected(), shell::row(RowIcon::Icon(Icon::Settings), "Settings")],
    }];
    fframes::svgr!(<g font-family={SANS}>
        {shell::sidebar(ctx, "CRM", &groups)}
        {header(ctx)}
        {toolbar(ctx)}
        {board(ctx, view)}
    </g>)
}

fn header<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    let x = mx + PAD;
    let bw = new_deal_w(ctx);
    let (button, _) = shell::button(ctx, "New deal", mx + mw - PAD - bw, HEADER_Y, ButtonKind::Primary, Some(Icon::Plus));
    fframes::svgr!(<g>
        {text(x, shell::baseline(HEADER_Y + 14.0, 20.0), 20.0, MEDIUM, shell::FOREGROUND, "Deals".to_owned())}
        {text(x, shell::baseline(HEADER_Y + 40.0, 14.0), 14.0, REGULAR, shell::MUTED_FG, "Open deals by stage, from first contact to close.".to_owned())}
        {button}
    </g>)
}

fn toolbar<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let (mx, _, mw, _) = shell::main_rect(true, 0.0);
    let x = mx + PAD;
    let y = TOOLBAR_Y;
    let h = shell::BUTTON_H;
    let cy = y + h / 2.0;
    // Search input.
    let search_w = 220.0;
    let search = fframes::svgr!(<g>
        <rect x={x + 0.5} y={y + 0.5} width={search_w - 1.0} height={h - 1.0} rx={shell::R_ROW} fill="#ffffff" fill-opacity="0.03"
            stroke={shell::CONTROL_BORDER} stroke-width="1" />
        {shell::icon(Icon::Search, x + 9.0, cy - 7.0, 14.0, shell::MUTED_FG, 1.0)}
        {text(x + 30.0, shell::baseline(cy, 13.0), 13.0, REGULAR, shell::MUTED_FG, "Search deals".to_owned())}
    </g>);
    // Active / Archived filter: a select showing "Active".
    let fx = x + search_w + 8.0;
    let flabel_w = kit::tw(ctx, "Active", 13.0, MEDIUM);
    let fw = 10.0 + flabel_w + 6.0 + 14.0 + 8.0;
    let filter = fframes::svgr!(<g>
        <rect x={fx + 0.5} y={y + 0.5} width={fw - 1.0} height={h - 1.0} rx={shell::R_ROW} fill="#ffffff" fill-opacity="0.03"
            stroke={shell::CONTROL_BORDER} stroke-width="1" />
        {text(fx + 10.0, shell::baseline(cy, 13.0), 13.0, MEDIUM, shell::FOREGROUND, "Active".to_owned())}
        {shell::icon(Icon::ChevronDown, fx + 10.0 + flabel_w + 6.0, cy - 7.0, 14.0, shell::MUTED_FG, 1.0)}
    </g>);
    // Pipeline / List segmented control at the right.
    let labels = ["Pipeline", "List"];
    let seg_w: Vec<f32> = labels.iter().map(|l| kit::tw(ctx, l, 13.0, MEDIUM) + 20.0).collect();
    let total = seg_w.iter().sum::<f32>() + 4.0;
    let sx = mx + mw - PAD - total;
    let mut segs: Vec<Svgr> = Vec::new();
    let mut cx = sx + 2.0;
    for (i, l) in labels.iter().enumerate() {
        let active = i == 0;
        let w = seg_w[i];
        if active {
            segs.push(fframes::svgr!(<rect x={cx} y={y + 2.0} width={w} height={h - 4.0} rx={shell::R_SM} fill={shell::ACCENT}
                stroke={shell::ACCENT_FG} stroke-opacity="0.12" stroke-width="1" />));
        }
        let fill = if active { shell::ACCENT_FG } else { shell::MUTED_FG };
        segs.push(text(cx + 10.0, shell::baseline(cy, 13.0), 13.0, MEDIUM, fill, (*l).to_owned()));
        cx += w;
    }
    let seg = fframes::svgr!(<g>
        <rect x={sx + 0.5} y={y + 0.5} width={total - 1.0} height={h - 1.0} rx={shell::R_ROW} fill={shell::INSET}
            stroke={shell::BORDER} stroke-opacity={shell::BORDER_OPACITY} stroke-width="1" />
        {segs}
    </g>);
    fframes::svgr!(<g>{search}{filter}{seg}</g>)
}

fn board<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let m = view.move_anim.clamp(0.0, 1.0);
    let s = smooth01(m);
    let story_amount = parse_amount(&view.amount);
    let slot = card_h(view.agent_on_card) + CARD_GAP;
    let in_won = m >= 0.5;
    let mut cols: Vec<Svgr> = Vec::new();
    for (stage, name) in STAGES.iter().enumerate() {
        let (x, y, w, h) = column_rect(stage);
        let cards = column_cards(stage);
        let mut count = cards.len() as u32;
        let mut total: u64 = cards.iter().map(Card::amount).sum();
        let story_here = (stage == FROM_STAGE && !in_won) || (stage == TO_STAGE && in_won);
        if story_here {
            count += 1;
            total += story_amount;
        }
        // Space reserved at the top for the story card.
        let reserve = match stage {
            FROM_STAGE => slot * (1.0 - s),
            TO_STAGE => slot * s,
            _ => 0.0,
        };
        let mut cy = y + CARDS_TOP + reserve;
        let mut card_svgs: Vec<Svgr> = Vec::new();
        for card in cards {
            card_svgs.push(other_card(ctx, card, x + COL_PAD, cy));
            cy += CARD_H + CARD_GAP;
        }
        let count_s = count.to_string();
        cols.push(fframes::svgr!(<g>
            <rect x={x} y={y} width={w} height={h} rx={shell::R_BLOCK} fill={shell::INSET} />
            {text(x + COL_PAD, shell::baseline(y + COL_PAD + 12.0, 14.0), 14.0, MEDIUM, shell::FOREGROUND, (*name).to_owned())}
            <text x={x + w - COL_PAD} y={shell::baseline(y + COL_PAD + 12.0, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{count_s}</text>
            {text(x + COL_PAD, shell::baseline(y + COL_PAD + 32.0, 12.0), 12.0, REGULAR, shell::MUTED_FG, money(total))}
            {card_svgs}
        </g>));
    }
    let story = story_card(ctx, view);
    fframes::svgr!(<g>{cols}{story}</g>)
}

/// Card frame: rounded rect with a hairline border.
fn card_frame<'a>(x: f32, y: f32, h: f32) -> Svgr<'a> {
    fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={CARD_W - 1.0} height={h - 1.0} rx={shell::R_BLOCK} fill={shell::SURFACE}
        stroke={shell::BORDER} stroke-opacity={shell::BORDER_OPACITY} stroke-width="1" />)
}

fn other_card<'a>(ctx: &FFramesContext<'a, '_>, card: &Card, x: f32, y: f32) -> Svgr<'a> {
    let title_cy = y + 20.0;
    let amount_cy = y + 42.0;
    let av = 18.0;
    let av_x = x + CARD_W - CARD_PAD - av;
    let body = match *card {
        Card::Named { title, amount, owner } => {
            let t = shell::ellipsize(ctx, title, 14.0, MEDIUM, CARD_W - 2.0 * CARD_PAD);
            fframes::svgr!(<g>
                {text(x + CARD_PAD, shell::baseline(title_cy, 14.0), 14.0, MEDIUM, shell::FOREGROUND, t)}
                {text(x + CARD_PAD, shell::baseline(amount_cy, 12.0), 12.0, REGULAR, shell::MUTED_FG, money(amount))}
                {shell::person_avatar(ctx, &owner, av_x, amount_cy - av / 2.0, av)}
            </g>)
        }
        Card::Skeleton { title_w, amount_w, .. } => fframes::svgr!(<g>
            {shell::skeleton(x + CARD_PAD, title_cy - 3.0, title_w, 6.0)}
            {shell::skeleton(x + CARD_PAD, amount_cy - 2.5, amount_w, 5.0)}
            <circle cx={av_x + av / 2.0} cy={amount_cy} r={av / 2.0} fill={shell::MUTED} />
        </g>),
    };
    fframes::svgr!(<g>{card_frame(x, y, CARD_H)}{body}</g>)
}

fn story_card<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let (x, y, lift) = story_card_pos(view);
    let agent = view.agent_on_card.clamp(0.0, 1.0);
    let h = card_h(agent);
    let flash = view.flash.clamp(0.0, 1.0);
    let af = view.amount_flash.clamp(0.0, 1.0);
    let title_cy = y + 20.0;
    let amount_cy = y + 42.0;
    let av = 18.0;
    let av_x = x + CARD_W - CARD_PAD - av;

    let shadow = (lift > 0.001).then(|| {
        fframes::svgr!(<g>
            <rect x={x - 2.0} y={y + 6.0} width={CARD_W + 4.0} height={h + 4.0} rx={shell::R_BLOCK + 2.0} fill="#000000" fill-opacity={0.22 * lift} />
            <rect x={x - 6.0} y={y + 12.0} width={CARD_W + 12.0} height={h + 8.0} rx={shell::R_BLOCK + 6.0} fill="#000000" fill-opacity={0.14 * lift} />
        </g>)
    });
    let tint = (flash > 0.001).then(|| {
        fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={CARD_W - 1.0} height={h - 1.0} rx={shell::R_BLOCK} fill={shell::ROW_SELECTED} fill-opacity={flash} />)
    });
    let border = (agent > 0.001).then(|| {
        fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={CARD_W - 1.0} height={h - 1.0} rx={shell::R_BLOCK} fill="none"
            stroke={shell::PRIMARY} stroke-opacity={agent} stroke-width="1" />)
    });

    let title = shell::ellipsize(ctx, cast::CLIENT_DEAL, 14.0, MEDIUM, CARD_W - 2.0 * CARD_PAD);
    let amount_w = kit::tw(ctx, &view.amount, 12.0, REGULAR);
    let amount_bl = shell::baseline(amount_cy, 12.0);
    let amount_hl = (af > 0.001).then(|| {
        fframes::svgr!(<g>
            <rect x={x + CARD_PAD - 4.0} y={amount_cy - 9.0} width={amount_w + 8.0} height="18" rx={shell::R_SM} fill={shell::ROW_SELECTED} fill-opacity={af} />
            <text x={x + CARD_PAD} y={amount_bl} font-size="12" font-weight={REGULAR} fill={shell::ROW_SELECTED_FG} opacity={af}>{view.amount.clone()}</text>
        </g>)
    });
    let won_tag = view.won.then(|| shell::tag(ctx, "Won", x + CARD_PAD + amount_w + 8.0, amount_cy - shell::TAG_H / 2.0, Tone::Success).0);

    let agent_row = (agent > 0.001).then(|| {
        let row_cy = y + CARD_H + 6.0;
        let (working, _) = shell::tag(ctx, "Working", x + CARD_PAD + 22.0, row_cy - shell::TAG_H / 2.0, Tone::Primary);
        fframes::svgr!(<g opacity={agent}>
            {shell::agent_avatar(x + CARD_PAD, row_cy - 8.0, 16.0, None)}
            {working}
        </g>)
    });

    let rot = 1.2 * lift;
    let (ccx, ccy) = (x + CARD_W / 2.0, y + h / 2.0);
    fframes::svgr!(<g transform={format!("rotate({rot} {ccx} {ccy})")}>
        {shadow}
        {card_frame(x, y, h)}
        {tint}
        {border}
        {text(x + CARD_PAD, shell::baseline(title_cy, 14.0), 14.0, MEDIUM, shell::FOREGROUND, title)}
        <text x={x + CARD_PAD} y={amount_bl} font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG} opacity={1.0 - af}>{view.amount.clone()}</text>
        {amount_hl}
        {won_tag}
        {shell::person_avatar(ctx, &cast::SALES, av_x, amount_cy - av / 2.0, av)}
        {agent_row}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Deal sheet
// ---------------------------------------------------------------------------------------

/// Everything the Deal sheet body draws that can change.
#[derive(Debug, Clone)]
pub struct SheetView {
    /// Current stage index (0 Lead .. 4 Won).
    pub stage: usize,
    /// Progress to the next stage, 0..1.
    pub stage_anim: f32,
    /// Outcome is Won.
    pub won: bool,
    /// Amount text.
    pub amount: String,
    /// Highlight of the Amount row, 0..1.
    pub amount_flash: f32,
    /// Highlight of the Stage row, 0..1.
    pub stage_flash: f32,
    /// Agent avatar + "Working" tag near the Stage row, 0..1.
    pub agent_working: f32,
    /// The agent's Discussion message, 0..1.
    pub discussion: f32,
}

impl SheetView {
    /// The deal in Negotiation at $36,000, nothing happening.
    pub fn story() -> Self {
        SheetView {
            stage: FROM_STAGE,
            stage_anim: 0.0,
            won: false,
            amount: AMOUNT_BEFORE.to_owned(),
            amount_flash: 0.0,
            stage_flash: 0.0,
            agent_working: 0.0,
            discussion: 0.0,
        }
    }

    /// The settled end: Won at $48,000 with the agent's message.
    pub fn won() -> Self {
        SheetView { stage: TO_STAGE, won: true, amount: AMOUNT_AFTER.to_owned(), discussion: 1.0, ..SheetView::story() }
    }
}

impl Default for SheetView {
    fn default() -> Self {
        SheetView::story()
    }
}

const TRACK_Y: f32 = 56.0;
const PROPS_Y: f32 = 92.0;
const MOVE_Y: f32 = PROPS_Y + 6.0 * shell::PROP_ROW_H + 12.0;
const LINKED_Y: f32 = MOVE_Y + shell::BUTTON_H + 16.0;
const DISCUSSION_Y: f32 = LINKED_Y + shell::SECTION_H + 3.0 * 32.0 + 12.0;

/// Label column of the Deal properties: wider than `shell::PROP_LABEL_W` so that
/// "Expected close" fits without an ellipsis.
const LABEL_W: f32 = 112.0;

/// `shell::property_row` with the [`LABEL_W`] label column (body-local, full body width).
fn prop_row<'a>(y: f32, label: &str, value: Svgr<'a>) -> Svgr<'a> {
    fframes::svgr!(<g>
        <text x="0" y={shell::baseline(y + shell::PROP_ROW_H / 2.0, 13.0)} font-size="13" font-weight={REGULAR} fill={shell::MUTED_FG}>{label.to_owned()}</text>
        <g transform={format!("translate({LABEL_W} {y})")}>{value}</g>
    </g>)
}

/// Centre of the Stage property row (absolute, sheet fully in).
pub fn sheet_stage_row_center() -> (f32, f32) {
    let (ox, oy) = shell::sheet_body_origin();
    (ox + shell::SHEET_BODY_W / 2.0, oy + PROPS_Y + shell::PROP_ROW_H / 2.0)
}

/// Centre of the "Move deal" button (absolute, sheet fully in).
pub fn sheet_move_button_center(ctx: &FFramesContext<'_, '_>) -> (f32, f32) {
    let (ox, oy) = shell::sheet_body_origin();
    let w = 20.0 + kit::tw(ctx, "Move deal", 13.0, MEDIUM);
    (ox + w / 2.0, oy + MOVE_Y + shell::BUTTON_H / 2.0)
}

/// The Deal sheet body in body-local coordinates (`shell::SHEET_BODY_W` wide).
pub fn sheet_body<'a>(ctx: &FFramesContext<'a, '_>, view: &SheetView) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let stage = view.stage.min(4);
    let anim = if stage < 4 { view.stage_anim.clamp(0.0, 1.0) } else { 0.0 };
    let shown_stage = if anim >= 0.5 { stage + 1 } else { stage };

    let title = fframes::svgr!(<text x="0" y="20" font-size="18" font-weight={MEDIUM} fill={shell::FOREGROUND}>{cast::CLIENT_DEAL}</text>);
    let seats = text(0.0, 42.0, 14.0, REGULAR, shell::MUTED_FG, "40 seats".to_owned());

    let props_y = PROPS_Y;
    let rh = shell::PROP_ROW_H;
    let flash_row = |row: usize, f: f32| {
        let f = f.clamp(0.0, 1.0);
        (f > 0.001).then(|| {
            fframes::svgr!(<rect x="-8" y={props_y + row as f32 * rh} width={w + 16.0} height={rh} rx={shell::R_ROW} fill={shell::ROW_SELECTED} fill-opacity={f} />)
        })
    };
    let flashes = fframes::svgr!(<g>{flash_row(0, view.stage_flash)}{flash_row(2, view.amount_flash)}</g>);

    // Stage value, with the agent at the right of the row.
    let aw = view.agent_working.clamp(0.0, 1.0);
    let stage_value = {
        let agent = (aw > 0.001).then(|| {
            let tag_w = 6.0 + kit::tw(ctx, "Working", 12.0, MEDIUM) + 6.0;
            let right = w - LABEL_W;
            let tx = right - tag_w;
            let (working, _) = shell::tag(ctx, "Working", tx, 16.0 - shell::TAG_H / 2.0, Tone::Primary);
            fframes::svgr!(<g opacity={aw}>
                {shell::agent_avatar(tx - 22.0, 8.0, 16.0, None)}
                {working}
            </g>)
        });
        fframes::svgr!(<g>{shell::prop_text(STAGES[shown_stage.min(4)])}{agent}</g>)
    };
    let outcome_value = if view.won {
        shell::tag(ctx, "Won", 0.0, 16.0 - shell::TAG_H / 2.0, Tone::Success).0
    } else {
        shell::prop_text("Open")
    };
    let amount_value = {
        let f = view.amount_flash.clamp(0.0, 1.0);
        fframes::svgr!(<text x="0" y={shell::PROP_BASELINE} font-size="14" font-weight={if f > 0.001 { MEDIUM } else { REGULAR }}
            fill={if f > 0.001 { shell::ROW_SELECTED_FG } else { shell::FOREGROUND }}>{view.amount.clone()}</text>)
    };
    let owner_value = fframes::svgr!(<g>
        {shell::person_avatar(ctx, &cast::SALES, 0.0, 6.0, 20.0)}
        {text(28.0, shell::PROP_BASELINE, 14.0, REGULAR, shell::FOREGROUND, shell::ellipsize(ctx, cast::SALES.name, 14.0, REGULAR, w - LABEL_W - 28.0))}
    </g>);
    let props = fframes::svgr!(<g>
        {prop_row(props_y, "Stage", stage_value)}
        {prop_row(props_y + rh, "Outcome", outcome_value)}
        {prop_row(props_y + 2.0 * rh, "Amount", amount_value)}
        {prop_row(props_y + 3.0 * rh, "Expected close", shell::prop_text("Nov 28"))}
        {prop_row(props_y + 4.0 * rh, "Owner", owner_value)}
        {prop_row(props_y + 5.0 * rh, "Access", shell::prop_text("Sales team"))}
    </g>);

    let (move_btn, _) = shell::button(ctx, "Move deal", 0.0, MOVE_Y, ButtonKind::Outline, None);

    // Linked records.
    let linked_title = shell::section_title(ctx, 0.0, LINKED_Y, "Linked records", Some("3"));
    let rows_y = LINKED_Y + shell::SECTION_H + 4.0;
    let linked_row = |i: usize, ic: Icon, label: Option<&str>, kind: &str| {
        let cy = rows_y + i as f32 * 32.0 + 16.0;
        let lab = match label {
            Some(l) => text(26.0, shell::baseline(cy, 14.0), 14.0, REGULAR, shell::FOREGROUND, l.to_owned()),
            None => shell::skeleton(26.0, cy - 3.0, 104.0, 6.0),
        };
        fframes::svgr!(<g>
            {shell::icon(ic, 0.0, cy - 8.0, 16.0, shell::MUTED_FG, 1.0)}
            {lab}
            <text x={w} y={shell::baseline(cy, 12.0)} text-anchor="end" font-size="12" font-weight={REGULAR} fill={shell::MUTED_FG}>{kind.to_owned()}</text>
        </g>)
    };
    let linked = fframes::svgr!(<g>
        {linked_title}
        {linked_row(0, Icon::Building2, Some(cast::CLIENT_DEAL), "Company")}
        {linked_row(1, Icon::Contact, None, "Contact")}
        {linked_row(2, Icon::Hash, Some("team"), "Channel")}
    </g>);

    // Discussion.
    let disc_title = shell::section_title(ctx, 0.0, DISCUSSION_Y, "Discussion", None);
    let d = view.discussion.clamp(0.0, 1.0);
    let message = (d > 0.001).then(|| {
        let my = DISCUSSION_Y + shell::SECTION_H + 8.0;
        let name_w = kit::tw(ctx, shell::acting().name, 14.0, SEMIBOLD);
        let (agent_tag, tag_w) = shell::tag(ctx, "Agent", 32.0 + name_w + 6.0, my + 2.0, Tone::Neutral);
        let body = format!("Moved to Won at {AMOUNT_AFTER} after {}'s update.", cast::SALES.first());
        let lines: Vec<Svgr> = kit::wrap(ctx, &body, 14.0, REGULAR, w - 32.0)
            .into_iter()
            .enumerate()
            .map(|(i, l)| text(32.0, my + 38.0 + i as f32 * 20.0, 14.0, REGULAR, shell::FOREGROUND, l))
            .collect();
        fframes::svgr!(<g opacity={d} transform={format!("translate(0 {})", (1.0 - d) * 10.0)}>
            {shell::agent_avatar(0.0, my, 24.0, None)}
            {text(32.0, shell::baseline(my + 12.0, 14.0), 14.0, SEMIBOLD, shell::FOREGROUND, shell::acting().name.to_owned())}
            {agent_tag}
            {text(32.0 + name_w + 6.0 + tag_w + 6.0, shell::baseline(my + 12.0, 12.0), 12.0, REGULAR, shell::MUTED_FG, "Just now".to_owned())}
            {lines}
        </g>)
    });

    fframes::svgr!(<g font-family={SANS}>
        {title}
        {seats}
        {tracker(ctx, stage, anim)}
        {flashes}
        {props}
        {move_btn}
        {linked}
        {disc_title}
        {message}
    </g>)
}

/// Compact stage tracker: five connected segments with names below. Done stages are
/// neutral, the current one is primary (success for Won), later ones are quiet.
fn tracker<'a>(ctx: &FFramesContext<'a, '_>, stage: usize, anim: f32) -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    let gap = 3.0;
    let seg_w = (w - gap * 4.0) / 5.0;
    let seg_h: f32 = 6.0;
    let y = TRACK_Y;
    let current_color = |i: usize| if i == 4 { shell::SUCCESS } else { shell::PRIMARY };
    let done = (shell::MUTED_FG, 0.55);
    let quiet = (shell::FOREGROUND, 0.09);
    let shown = if anim >= 0.5 { stage + 1 } else { stage };
    let mut parts: Vec<Svgr> = Vec::new();
    for i in 0..5 {
        let x = i as f32 * (seg_w + gap);
        let r: f32 = seg_h / 2.0;
        if i == stage {
            // The current segment; while moving on it cross-fades to "done".
            parts.push(fframes::svgr!(<rect x={x} y={y} width={seg_w} height={seg_h} rx={r} fill={done.0} fill-opacity={done.1 * anim} />));
            parts.push(fframes::svgr!(<rect x={x} y={y} width={seg_w} height={seg_h} rx={r} fill={current_color(i)} fill-opacity={1.0 - anim} />));
        } else {
            let base = if i < stage { done } else { quiet };
            parts.push(fframes::svgr!(<rect x={x} y={y} width={seg_w} height={seg_h} rx={r} fill={base.0} fill-opacity={base.1} />));
        }
        if i == stage + 1 && anim > 0.0 {
            let fw = (seg_w * smooth01(anim)).max(0.5);
            parts.push(fframes::svgr!(<rect x={x} y={y} width={fw} height={seg_h} rx={r.min(fw / 2.0)} fill={current_color(i)} />));
        }
        let label = STAGES[i];
        let (fill, weight) = if i == shown { (shell::FOREGROUND, MEDIUM) } else { (shell::MUTED_FG, REGULAR) };
        let label = shell::ellipsize(ctx, label, 11.0, weight, seg_w);
        parts.push(fframes::svgr!(<text x={x + seg_w / 2.0} y={y + seg_h + 16.0} text-anchor="middle" font-size="11" font-weight={weight} fill={fill}>{label}</text>));
    }
    fframes::svgr!(<g>{parts}</g>)
}
