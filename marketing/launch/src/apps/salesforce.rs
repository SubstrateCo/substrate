//! Salesforce (Lightning Experience) wireframe: an Opportunity record page, dark theme.
//! Web app: draws the PAGE only, `PAGE_W` x `PAGE_H`, origin at the page's top-left.
//!
//! `View` fields (start from `View::story()`):
//! - `name`, `account`, `close_date`, `owner`: the record. Story values come from `cast`.
//! - `amount: String`: shown in the highlights row and the Amount field. Story: "$36,000",
//!   then "$48,000" after the edit. While `amount_editing`, pass the typed part
//!   (`kit::typed`).
//! - `amount_editing: bool`: the Amount field becomes an input with a blue focus ring and a
//!   caret after the text; a Cancel / Save footer appears at the bottom of the Details card.
//! - `stage: usize` (0..=4): the current path step ("Prospecting" .. "Closed").
//! - `stage_anim: f32` 0..1: the current step turns green (label fades to a check) while the
//!   blue fill sweeps into the next step. At the last step (`stage == 4`, not won) it sweeps
//!   the last step to green and its label to "Closed Won", so `stage = 4, stage_anim = 1`
//!   looks exactly like `won = true`. `stage = s, stage_anim = 1` equals `stage = s + 1,
//!   stage_anim = 0`, so the director can chain steps without a jump.
//! - `won: bool`: closed won: every step green, the last reads "Closed Won", the button reads
//!   "Change Closed Stage", the Stage field reads "Closed Won".
//! - `toast: f32` 0..1: the green success toast slides down from the top center.
//! - `hover_complete: bool`: hover state of the path button.
//!
//! Anchor points (page coordinates): [`COMPLETE_BUTTON`], [`AMOUNT_TEXT`],
//! [`AMOUNT_PENCIL`], [`SAVE_BUTTON`].
use crate::cast::{self, Person};
use crate::kit::{self, MEDIUM, PAGE_H, PAGE_W, REGULAR, SANS, SEMIBOLD};
use fframes::{FFramesContext, Svgr};

// Palette.
const BG: &str = "#0e1520";
const HEADER: &str = "#131c29";
const NAV: &str = "#16202e";
const CARD: &str = "#18212f";
const CARD_RAISED: &str = "#1d2737";
const BORDER: &str = "#2a3648";
const TEXT: &str = "#e7ecf3";
const TEXT_2: &str = "#9ba8ba";
const TEXT_3: &str = "#6f7c8f";
const SKELETON: &str = "#2a3546";
const BRAND: &str = "#0176d3";
const BRAND_HOVER: &str = "#015ba7";
const SKY: &str = "#00a1e0";
const LINK: &str = "#5eb3ff";
const GREEN: &str = "#2e844a";
const STEP_CURRENT: &str = "#0b5cab";
const STEP_TODO: &str = "#273345";
const STEP_TODO_TEXT: &str = "#a7b2c2";
const OPPORTUNITY: &str = "#f2894f";

const STAGES: [&str; 5] = ["Prospecting", "Qualification", "Proposal", "Negotiation", "Closed"];
const PROBABILITY: [&str; 5] = ["10%", "20%", "50%", "90%", "100%"];
const WON_LABEL: &str = "Closed Won";

// Layout.
const HEADER_H: f32 = 44.0;
const NAV_H: f32 = 40.0;
const MARGIN: f32 = 12.0;
const RECORD_Y: f32 = 96.0;
const RECORD_H: f32 = 106.0;
const PATH_Y: f32 = 212.0;
const PATH_H: f32 = 50.0;
const STEP_Y: f32 = PATH_Y + 10.0;
const STEP_H: f32 = 30.0;
const BUTTON_W: f32 = 200.0;
const BUTTON_X: f32 = PAGE_W - MARGIN - 12.0 - BUTTON_W;
const BODY_Y: f32 = 272.0;
const BODY_BOTTOM: f32 = PAGE_H - MARGIN;
const LEFT_W: f32 = 644.0;
const RIGHT_X: f32 = MARGIN + LEFT_W + 12.0;
const TAB_H: f32 = 36.0;
const FIELDS_Y: f32 = BODY_Y + TAB_H + 6.0;
const ROW_H: f32 = 44.0;
const COL_W: f32 = 298.0;
const COL_X: [f32; 2] = [28.0, 28.0 + COL_W + 16.0];
const FOOTER_Y: f32 = 446.0;

/// Center of the "Mark Stage as Complete" button.
pub const COMPLETE_BUTTON: (f32, f32) = (BUTTON_X + BUTTON_W / 2.0, STEP_Y + STEP_H / 2.0);
/// Where the Amount field's text starts (left edge, vertical middle of the text).
pub const AMOUNT_TEXT: (f32, f32) = (COL_X[0], FIELDS_Y + ROW_H + 28.2);
/// Center of the Amount field's pencil (inline edit) icon.
pub const AMOUNT_PENCIL: (f32, f32) = (COL_X[0] + COL_W - 8.0, FIELDS_Y + ROW_H + 28.5);
/// Center of the Save button in the inline edit footer.
pub const SAVE_BUTTON: (f32, f32) = (SAVE_X + SAVE_W / 2.0, FOOTER_Y + 22.0);
const SAVE_W: f32 = 52.0;
const CANCEL_W: f32 = 66.0;
const CANCEL_X: f32 = MARGIN + LEFT_W / 2.0 - (CANCEL_W + 8.0 + SAVE_W) / 2.0;
const SAVE_X: f32 = CANCEL_X + CANCEL_W + 8.0;

#[derive(Debug, Clone)]
pub struct View {
    pub name: String,
    pub account: &'static str,
    pub close_date: &'static str,
    pub owner: Person,
    pub amount: String,
    pub amount_editing: bool,
    pub stage: usize,
    pub stage_anim: f32,
    pub won: bool,
    pub toast: f32,
    pub hover_complete: bool,
}

impl View {
    /// The story record at stage Negotiation, amount $36,000.
    pub fn story() -> Self {
        Self {
            name: format!("{} - 40 seats", cast::CLIENT_SIGNED),
            account: cast::CLIENT_SIGNED,
            close_date: "Nov 28",
            owner: cast::SALES,
            amount: "$36,000".to_owned(),
            amount_editing: false,
            stage: 3,
            stage_anim: 0.0,
            won: false,
            toast: 0.0,
            hover_complete: false,
        }
    }
}

impl Default for View {
    fn default() -> Self {
        Self::story()
    }
}

pub fn render<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={SANS}>
        <rect x="0" y="0" width={PAGE_W} height={PAGE_H} fill={BG} />
        {global_header(ctx)}
        {app_nav(ctx)}
        {record_header(ctx, view)}
        {path(ctx, view)}
        {details_card(ctx, view)}
        {activity_card()}
        {toast(ctx, view.toast)}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Helpers

/// A lucide-style stroke icon (24x24 grid) drawn `size` px wide at (`x`, `y`).
fn icon<'a>(d: &str, x: f32, y: f32, size: f32, color: &str, stroke: f32) -> Svgr<'a> {
    fframes::svgr!(<path d={d.to_owned()} transform={format!("translate({x} {y}) scale({})", size / 24.0)}
        fill="none" stroke={color.to_owned()} stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round" />)
}

const I_SEARCH: &str = "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0 -14z M20 20l-4 -4";
const I_STAR: &str = "M12 3l2.7 5.6l6.1 0.9l-4.4 4.3l1 6.1l-5.4 -2.9l-5.4 2.9l1 -6.1l-4.4 -4.3l6.1 -0.9z";
const I_PLUS: &str = "M12 5v14 M5 12h14";
const I_HELP: &str = "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0 -18z M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9 -2.8 2.6 -2.8 3.6 M12 17.2v0.1";
const I_GEAR: &str = "M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7z M12 2.5v3 M12 18.5v3 M2.5 12h3 M18.5 12h3 M5.3 5.3l2.1 2.1 M16.6 16.6l2.1 2.1 M5.3 18.7l2.1 -2.1 M16.6 7.4l2.1 -2.1";
const I_BELL: &str = "M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17s2.5 -2 2.5 -8 M10.2 20.5a2 2 0 0 0 3.6 0";
const I_CHECK: &str = "M20 6L9 17l-5 -5";
const I_X: &str = "M18 6L6 18 M6 6l12 12";
const I_CHEVRON: &str = "M6 9l6 6l6 -6";
const I_PENCIL: &str = "M16.5 3.5l4 4l-12 12l-5 1l1 -5z M14 6l4 4";
const I_MAIL: &str = "M4 6h16v12h-16z M4 7l8 6l8 -6";
const I_TASK: &str = "M5 5h14v14h-14z M8.5 12l2.5 2.5l4.5 -5";
const I_EVENT: &str = "M5 6h14v13h-14z M5 10h14 M9 4v4 M15 4v4";

/// `text` cut with an ellipsis so it fits `max` px.
fn fit(ctx: &FFramesContext<'_, '_>, text: &str, size: f32, weight: u16, max: f32) -> String {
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

/// Mixes two `#rrggbb` colors; `t` 0 gives `a`, 1 gives `b`.
fn mix(a: &str, b: &str, t: f32) -> String {
    let parse = |c: &str| -> [f32; 3] {
        let h = c.trim_start_matches('#');
        let ch = |i: usize| h.get(i..i + 2).and_then(|s| u8::from_str_radix(s, 16).ok()).unwrap_or(0) as f32;
        [ch(0), ch(2), ch(4)]
    };
    let (ca, cb) = (parse(a), parse(b));
    let t = t.clamp(0.0, 1.0);
    let c = |i: usize| (ca[i] + (cb[i] - ca[i]) * t).round() as u8;
    format!("#{:02x}{:02x}{:02x}", c(0), c(1), c(2))
}

fn card<'a>(x: f32, y: f32, w: f32, h: f32) -> Svgr<'a> {
    fframes::svgr!(<rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx="6" fill={CARD} stroke={BORDER} stroke-width="1" />)
}

fn bar<'a>(x: f32, y: f32, w: f32, h: f32, opacity: f32) -> Svgr<'a> {
    fframes::svgr!(<rect x={x} y={y} width={w.max(0.5)} height={h} rx={h / 2.0} fill={SKELETON} fill-opacity={opacity} />)
}

// ---------------------------------------------------------------------------------------
// Global header and app navigation

fn global_header<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let search_w = 380.0;
    let search_x = PAGE_W / 2.0 - search_w / 2.0;
    let utilities = [I_STAR, I_PLUS, I_HELP, I_GEAR, I_BELL];
    let avatar_x = PAGE_W - 16.0 - 26.0;
    let icons: Vec<Svgr> = utilities
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let cx = avatar_x - 22.0 - (utilities.len() - 1 - i) as f32 * 32.0;
            fframes::svgr!(<g>
                <circle cx={cx} cy={HEADER_H / 2.0} r="13" fill="#1c2738" />
                {icon(d, cx - 8.0, HEADER_H / 2.0 - 8.0, 16.0, TEXT_2, 1.9)}
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        <rect x="0" y="0" width={PAGE_W} height={HEADER_H} fill={HEADER} />
        // Original cloud-like glyph.
        <path d="M14 30 h22 a6 6 0 0 0 0.6 -12 a8 8 0 0 0 -14.6 -3.2 a5.6 5.6 0 0 0 -8 4.4 a5.4 5.4 0 0 0 0 10.8 z" fill={SKY} />
        <rect x={search_x} y="8" width={search_w} height="28" rx="14" fill="#0f1722" stroke={BORDER} stroke-width="1" />
        {icon(I_SEARCH, search_x + 12.0, 15.0, 14.0, TEXT_3, 2.0)}
        <text x={search_x + 34.0} y="26.5" font-size="13" font-weight={REGULAR} fill={TEXT_3}>"Search..."</text>
        {icons}
        {kit::avatar(ctx, &cast::YOU, avatar_x, HEADER_H / 2.0 - 13.0, 26.0, 13.0)}
        <rect x="0" y={HEADER_H - 1.0} width={PAGE_W} height="1" fill={BORDER} fill-opacity="0.7" />
    </g>)
}

fn app_nav<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let y = HEADER_H;
    let dots: Vec<Svgr> = (0..9)
        .map(|i| {
            let cx = 24.0 + (i % 3) as f32 * 6.0;
            let cy = y + NAV_H / 2.0 - 6.0 + (i / 3) as f32 * 6.0;
            fframes::svgr!(<circle cx={cx} cy={cy} r="1.8" fill={TEXT_2} />)
        })
        .collect();
    let tabs = ["Home", "Opportunities", "Leads", "Accounts", "Contacts", "Reports"];
    let mut x = 64.0 + kit::tw(ctx, "Sales", 17.0, SEMIBOLD) + 18.0;
    let items: Vec<Svgr> = tabs
        .iter()
        .map(|tab| {
            let active = *tab == "Opportunities";
            let text_w = kit::tw(ctx, tab, 13.0, if active { SEMIBOLD } else { MEDIUM });
            let w = text_w + 24.0 + if active { 16.0 } else { 0.0 };
            let item = fframes::svgr!(<g>
                {active.then(|| fframes::svgr!(<g>
                    <rect x={x} y={y} width={w} height={NAV_H} fill="#1d2939" />
                    <rect x={x} y={y + NAV_H - 3.0} width={w} height="3" fill={BRAND} />
                    {icon(I_CHEVRON, x + 12.0 + text_w + 4.0, y + NAV_H / 2.0 - 5.5, 11.0, TEXT_2, 2.2)}
                </g>))}
                <text x={x + 12.0} y={y + 25.0} font-size="13" font-weight={if active { SEMIBOLD } else { MEDIUM }}
                    fill={if active { TEXT } else { TEXT_2 }}>{tab.to_string()}</text>
            </g>);
            x += w;
            item
        })
        .collect();
    fframes::svgr!(<g>
        <rect x="0" y={y} width={PAGE_W} height={NAV_H} fill={NAV} />
        {dots}
        <text x="52" y={y + 26.0} font-size="17" font-weight={SEMIBOLD} fill={TEXT}>"Sales"</text>
        {items}
        <rect x="0" y={y + NAV_H - 1.0} width={PAGE_W} height="1" fill={BORDER} />
    </g>)
}

// ---------------------------------------------------------------------------------------
// Record header card

fn record_header<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let x = MARGIN;
    let y = RECORD_Y;
    let w = PAGE_W - 2.0 * MARGIN;
    // Button group: Follow | Edit | chevron.
    let follow_w = 16.0 + 14.0 + 4.0 + kit::tw(ctx, "Follow", 13.0, MEDIUM) + 14.0;
    let edit_w = 14.0 + kit::tw(ctx, "Edit", 13.0, MEDIUM) + 14.0;
    let menu_w = 30.0;
    let group_w = follow_w + edit_w + menu_w;
    let gx = x + w - 16.0 - group_w;
    let gy = y + 14.0;
    let title_x = x + 58.0;
    let title = fit(ctx, &view.name, 19.0, SEMIBOLD, gx - 24.0 - title_x);
    // Highlights row.
    let amount = view.amount.clone();
    let fields: [(&str, String); 4] = [
        ("Account Name", view.account.to_owned()),
        ("Close Date", view.close_date.to_owned()),
        ("Amount", amount),
        ("Opportunity Owner", view.owner.name.to_owned()),
    ];
    let mut hx = title_x;
    let highlights: Vec<Svgr> = fields
        .iter()
        .enumerate()
        .map(|(i, (label, value))| {
            let is_owner = i == 3;
            let is_link = i == 0 || is_owner;
            let value_x = if is_owner { hx + 24.0 } else { hx };
            let value_w = kit::tw(ctx, value, 13.5, MEDIUM);
            let col_w = kit::tw(ctx, label, 11.5, REGULAR).max(value_x - hx + value_w.max(80.0));
            let max_value = (x + w - 16.0 - value_x).max(20.0);
            let shown = fit(ctx, value, 13.5, MEDIUM, max_value);
            let item = fframes::svgr!(<g>
                <text x={hx} y={y + 76.0} font-size="11.5" font-weight={REGULAR} fill={TEXT_2}>{label.to_string()}</text>
                {is_owner.then(|| kit::avatar(ctx, &view.owner, hx, y + 81.0, 18.0, 9.0))}
                <text x={value_x} y={y + 95.0} font-size="13.5" font-weight={MEDIUM} fill={if is_link { LINK } else { TEXT }}>{shown}</text>
            </g>);
            hx += col_w + 44.0;
            item
        })
        .collect();
    fframes::svgr!(<g>
        {card(x, y, w, RECORD_H)}
        // Opportunity icon: orange square with an original crown glyph.
        <rect x={x + 16.0} y={y + 14.0} width="32" height="32" rx="5" fill={OPPORTUNITY} />
        <path d={format!("M{} {} l-1.4 -10 l5.2 3.6 l4.2 -6.2 l4.2 6.2 l5.2 -3.6 l-1.4 10 z", x + 23.4, y + 37.0)} fill="#ffffff" />
        <rect x={x + 23.4} y={y + 38.6} width="17.2" height="2.2" rx="1" fill="#ffffff" />
        <text x={title_x} y={y + 26.0} font-size="12" font-weight={REGULAR} fill={TEXT_2}>"Opportunity"</text>
        <text x={title_x} y={y + 46.0} font-size="19" font-weight={SEMIBOLD} fill={TEXT}>{title}</text>
        // Buttons.
        <rect x={gx + 0.5} y={gy + 0.5} width={group_w - 1.0} height="27" rx="4" fill={CARD_RAISED} stroke={BORDER} stroke-width="1" />
        <rect x={gx + follow_w} y={gy + 1.0} width="1" height="26" fill={BORDER} />
        <rect x={gx + follow_w + edit_w} y={gy + 1.0} width="1" height="26" fill={BORDER} />
        {icon(I_PLUS, gx + 14.0, gy + 7.0, 14.0, LINK, 2.2)}
        <text x={gx + 32.0} y={gy + 18.5} font-size="13" font-weight={MEDIUM} fill={LINK}>"Follow"</text>
        <text x={gx + follow_w + 14.0} y={gy + 18.5} font-size="13" font-weight={MEDIUM} fill={LINK}>"Edit"</text>
        {icon(I_CHEVRON, gx + follow_w + edit_w + menu_w / 2.0 - 7.0, gy + 7.0, 14.0, LINK, 2.2)}
        {highlights}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Path

/// Outline of one path step. `a`..`b` is the body; middle steps have a notch on the left
/// and a point (`d` deep) on the right. The first step is round on the left, the last on
/// the right.
fn chevron(a: f32, b: f32, y: f32, h: f32, d: f32, first: bool, last: bool) -> String {
    let r = h / 2.0;
    let mut p = String::new();
    if first {
        p += &format!("M{} {} ", a + r, y);
    } else {
        p += &format!("M{} {} ", a, y);
    }
    if last {
        p += &format!("L{} {} A{r} {r} 0 0 1 {} {} ", b - r, y, b - r, y + h);
    } else {
        p += &format!("L{} {} L{} {} L{} {} ", b, y, b + d, y + r, b, y + h);
    }
    if first {
        p += &format!("L{} {} A{r} {r} 0 0 1 {} {} Z", a + r, y + h, a + r, y);
    } else {
        p += &format!("L{} {} L{} {} Z", a, y + h, a + d, y + r);
    }
    p
}

fn path<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let n = STAGES.len();
    let x0 = MARGIN + 14.0;
    let x1 = BUTTON_X - 14.0;
    let d = 9.0;
    let gap = 4.0;
    let w = (x1 - x0 - (n - 1) as f32 * gap) / n as f32;
    let stage = view.stage.min(n - 1);
    // `won` is the settled end of the last step's animation.
    let p = if view.won { 1.0 } else { view.stage_anim.clamp(0.0, 1.0) };
    let current = if view.won { n - 1 } else { stage };
    let last_to_green = current == n - 1;
    // Labels swap in two halves so the old and new content never overlap.
    let out = (1.0 - 2.0 * p).clamp(0.0, 1.0);
    let into = (2.0 * p - 1.0).clamp(0.0, 1.0);

    let steps: Vec<Svgr> = (0..n)
        .map(|i| {
            let a = x0 + i as f32 * (w + gap);
            let b = a + w;
            let first = i == 0;
            let last = i == n - 1;
            let shape = chevron(a, b, STEP_Y, STEP_H, d, first, last);
            let cx = (a + b + d) / 2.0;
            let ty = STEP_Y + STEP_H / 2.0 + 4.5;
            let max_text = w - d - 16.0;
            let check = |opacity: f32| {
                (opacity > 0.0).then(|| fframes::svgr!(<g opacity={opacity}>{icon(I_CHECK, cx - 8.0, STEP_Y + STEP_H / 2.0 - 8.0, 16.0, "#ffffff", 2.6)}</g>))
            };
            let label = |text: &str, color: &str, weight: u16, opacity: f32| {
                (opacity > 0.0).then(|| {
                    let shown = fit(ctx, text, 12.5, weight, max_text);
                    fframes::svgr!(<text x={cx} y={ty} text-anchor="middle" font-size="12.5" font-weight={weight} fill={color.to_owned()} opacity={opacity}>{shown}</text>)
                })
            };
            if i < current {
                // Completed.
                return fframes::svgr!(<g>
                    <path d={shape} fill={GREEN} />
                    {check(1.0)}
                </g>);
            }
            if i == current {
                if last_to_green {
                    // The last step: blue "Closed" sweeps to green "Closed Won".
                    return fframes::svgr!(<g>
                        <path d={shape.clone()} fill={STEP_CURRENT} />
                        {sweep(&shape, a, b + d, p, GREEN)}
                        {label(STAGES[i], "#ffffff", SEMIBOLD, out)}
                        {label(WON_LABEL, "#ffffff", SEMIBOLD, into)}
                    </g>);
                }
                return fframes::svgr!(<g>
                    <path d={shape} fill={mix(STEP_CURRENT, GREEN, p)} />
                    {label(STAGES[i], "#ffffff", SEMIBOLD, out)}
                    {check(into)}
                </g>);
            }
            if i == current + 1 && p > 0.0 {
                // Next step: blue sweeps in from the left.
                return fframes::svgr!(<g>
                    <path d={shape.clone()} fill={STEP_TODO} />
                    {sweep(&shape, a, b + d, p, STEP_CURRENT)}
                    {label(STAGES[i], &mix(STEP_TODO_TEXT, "#ffffff", p), if p > 0.5 { SEMIBOLD } else { MEDIUM }, 1.0)}
                </g>);
            }
            fframes::svgr!(<g>
                <path d={shape} fill={STEP_TODO} />
                {label(STAGES[i], STEP_TODO_TEXT, MEDIUM, 1.0)}
            </g>)
        })
        .collect();

    let (button_label, with_icon) = if view.won {
        ("Change Closed Stage", false)
    } else if stage == n - 1 {
        ("Select Closed Stage", false)
    } else {
        ("Mark Stage as Complete", true)
    };
    let icon_w = if with_icon { 18.0 } else { 0.0 };
    let label_w = kit::tw(ctx, button_label, 13.0, SEMIBOLD).min(BUTTON_W - 24.0 - icon_w);
    let content_x = BUTTON_X + BUTTON_W / 2.0 - (icon_w + label_w) / 2.0;
    let shown = fit(ctx, button_label, 13.0, SEMIBOLD, BUTTON_W - 24.0 - icon_w);
    let fill = if view.hover_complete { BRAND_HOVER } else { BRAND };
    fframes::svgr!(<g>
        {card(MARGIN, PATH_Y, PAGE_W - 2.0 * MARGIN, PATH_H)}
        {steps}
        <rect x={BUTTON_X} y={STEP_Y} width={BUTTON_W} height={STEP_H} rx="4" fill={fill} />
        {with_icon.then(|| icon(I_CHECK, content_x, STEP_Y + STEP_H / 2.0 - 7.0, 14.0, "#ffffff", 2.6))}
        <text x={content_x + icon_w} y={STEP_Y + STEP_H / 2.0 + 4.6} font-size="13" font-weight={SEMIBOLD} fill="#ffffff">{shown}</text>
    </g>)
}

/// A `color` fill of `shape` revealed from `from` to `to` by `p` (0..1).
fn sweep<'a>(shape: &str, from: f32, to: f32, p: f32, color: &str) -> Option<Svgr<'a>> {
    if p <= 0.0 {
        return None;
    }
    let width = ((to - from + 2.0) * p).max(0.5);
    Some(fframes::svgr!(<g>
        <defs><clipPath id="salesforce-path-sweep"><rect x={from - 1.0} y={STEP_Y - 1.0} width={width} height={STEP_H + 2.0} /></clipPath></defs>
        <path d={shape.to_owned()} fill={color.to_owned()} clip-path="url(#salesforce-path-sweep)" />
    </g>))
}

// ---------------------------------------------------------------------------------------
// Details card

fn details_card<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let x = MARGIN;
    let y = BODY_Y;
    let h = BODY_BOTTOM - BODY_Y;
    let stage_value = if view.won { WON_LABEL } else { STAGES[view.stage.min(STAGES.len() - 1)] };
    let probability = if view.won { "100%" } else { PROBABILITY[view.stage.min(PROBABILITY.len() - 1)] };
    let fields: [(&str, String, bool); 6] = [
        ("Opportunity Name", view.name.clone(), false),
        ("Account Name", view.account.to_owned(), true),
        ("Amount", view.amount.clone(), false),
        ("Close Date", view.close_date.to_owned(), false),
        ("Stage", stage_value.to_owned(), false),
        ("Probability (%)", probability.to_owned(), false),
    ];
    let rows: Vec<Svgr> = fields
        .iter()
        .enumerate()
        .map(|(i, (label, value, link))| {
            let fx = COL_X[i % 2];
            let fy = FIELDS_Y + (i / 2) as f32 * ROW_H;
            let editing = view.amount_editing && *label == "Amount";
            field(ctx, fx, fy, label, value, *link, editing)
        })
        .collect();
    // Skeleton row below the real fields.
    let sy = FIELDS_Y + 3.0 * ROW_H;
    let skeleton: Vec<Svgr> = (0..2)
        .map(|c| {
            let fx = COL_X[c];
            fframes::svgr!(<g>
                {bar(fx, sy + 7.0, 74.0 + c as f32 * 18.0, 5.0, 0.9)}
                {bar(fx, sy + 22.0, 128.0 - c as f32 * 30.0, 6.0, 1.0)}
            </g>)
        })
        .collect();
    let footer = view.amount_editing.then(|| {
        let fy = FOOTER_Y;
        let fw = LEFT_W - 2.0;
        let fh = BODY_BOTTOM - 1.0 - fy;
        let r = 5.0;
        let shape = format!(
            "M{} {} H{} V{} A{r} {r} 0 0 1 {} {} H{} A{r} {r} 0 0 1 {} {} Z",
            x + 1.0, fy, x + 1.0 + fw, fy + fh - r, x + 1.0 + fw - r, fy + fh, x + 1.0 + r, x + 1.0, fy + fh - r
        );
        let by = fy + 22.0 - 13.0;
        fframes::svgr!(<g>
            <path d={shape} fill={CARD_RAISED} />
            <rect x={x + 1.0} y={fy} width={fw} height="1" fill={BORDER} />
            <rect x={CANCEL_X + 0.5} y={by + 0.5} width={CANCEL_W - 1.0} height="25" rx="4" fill={CARD} stroke={BORDER} stroke-width="1" />
            <text x={CANCEL_X + CANCEL_W / 2.0} y={by + 17.5} text-anchor="middle" font-size="13" font-weight={MEDIUM} fill={LINK}>"Cancel"</text>
            <rect x={SAVE_X} y={by} width={SAVE_W} height="26" rx="4" fill={BRAND} />
            <text x={SAVE_X + SAVE_W / 2.0} y={by + 17.5} text-anchor="middle" font-size="13" font-weight={SEMIBOLD} fill="#ffffff">"Save"</text>
        </g>)
    });
    let details_w = kit::tw(ctx, "Details", 13.5, SEMIBOLD);
    let activity_x = x + 16.0 + details_w + 28.0;
    fframes::svgr!(<g>
        {card(x, y, LEFT_W, h)}
        <text x={x + 16.0} y={y + 23.0} font-size="13.5" font-weight={SEMIBOLD} fill={TEXT}>"Details"</text>
        <rect x={x + 10.0} y={y + TAB_H - 3.0} width={details_w + 12.0} height="3" rx="1" fill={BRAND} />
        <text x={activity_x} y={y + 23.0} font-size="13.5" font-weight={MEDIUM} fill={TEXT_2}>"Activity"</text>
        <rect x={x + 1.0} y={y + TAB_H} width={LEFT_W - 2.0} height="1" fill={BORDER} />
        {rows}
        {skeleton}
        {footer}
    </g>)
}

/// One field: label over value, a hairline under it and a pencil icon at the right. In edit
/// mode the value becomes an input with a focus ring and a caret.
fn field<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, label: &str, value: &str, link: bool, editing: bool) -> Svgr<'a> {
    let value_y = y + 33.0;
    let label_el = fframes::svgr!(<text x={x} y={y + 12.0} font-size="11.5" font-weight={REGULAR} fill={TEXT_2}>{label.to_owned()}</text>);
    if editing {
        let ix = x - 8.0;
        let iw = COL_W;
        let iy = y + 17.5;
        let text = fit(ctx, value, 13.5, REGULAR, iw - 24.0);
        let caret_x = x + kit::tw(ctx, &text, 13.5, REGULAR) + 1.5;
        return fframes::svgr!(<g>
            {label_el}
            <rect x={ix - 2.0} y={iy - 2.0} width={iw + 4.0} height="28" rx="6" fill="none" stroke="#1b96ff" stroke-opacity="0.35" stroke-width="2.5" />
            <rect x={ix + 0.5} y={iy + 0.5} width={iw - 1.0} height="23" rx="4" fill="#0f1722" stroke="#1b96ff" stroke-width="1" />
            <text x={x} y={value_y} font-size="13.5" font-weight={REGULAR} fill={TEXT}>{text}</text>
            <rect x={caret_x} y={iy + 4.0} width="1.4" height="14" fill={TEXT} />
        </g>);
    }
    let shown = fit(ctx, value, 13.5, REGULAR, COL_W - 26.0);
    fframes::svgr!(<g>
        {label_el}
        <text x={x} y={value_y} font-size="13.5" font-weight={REGULAR} fill={if link { LINK } else { TEXT }}>{shown}</text>
        {icon(I_PENCIL, x + COL_W - 14.0, y + 22.5, 12.0, TEXT_3, 2.0)}
        <rect x={x} y={y + 40.0} width={COL_W} height="1" fill={BORDER} fill-opacity="0.8" />
    </g>)
}

// ---------------------------------------------------------------------------------------
// Activity card

fn activity_card<'a>() -> Svgr<'a> {
    let x = RIGHT_X;
    let y = BODY_Y;
    let w = PAGE_W - MARGIN - RIGHT_X;
    let h = BODY_BOTTOM - BODY_Y;
    let kinds: [(&str, &str); 3] = [(I_MAIL, "#8a8fd6"), (I_TASK, "#3ba755"), (I_EVENT, "#c26adf")];
    let rows: Vec<Svgr> = kinds
        .iter()
        .enumerate()
        .map(|(i, (d, color))| {
            let ry = y + TAB_H + 56.0 + i as f32 * 40.0;
            let first_w = [150.0, 118.0, 164.0, 132.0][i];
            let second_w: f32 = [210.0, 176.0, 196.0, 160.0][i];
            fframes::svgr!(<g>
                <rect x={x + 16.0} y={ry} width="22" height="22" rx="4" fill={color.to_string()} />
                {icon(d, x + 19.0, ry + 3.0, 16.0, "#ffffff", 2.0)}
                {bar(x + 48.0, ry + 3.0, first_w, 6.0, 1.0)}
                {bar(x + 48.0, ry + 15.0, second_w.min(w - 64.0 - 48.0), 5.0, 0.6)}
                {bar(x + w - 16.0 - 34.0, ry + 3.0, 34.0, 5.0, 0.6)}
            </g>)
        })
        .collect();
    fframes::svgr!(<g>
        {card(x, y, w, h)}
        <text x={x + 16.0} y={y + 23.0} font-size="13.5" font-weight={SEMIBOLD} fill={TEXT}>"Activity"</text>
        <rect x={x + 1.0} y={y + TAB_H} width={w - 2.0} height="1" fill={BORDER} />
        // Quick action buttons (skeleton).
        <rect x={x + 16.5} y={y + TAB_H + 10.5} width="58" height="21" rx="4" fill={CARD_RAISED} stroke={BORDER} stroke-width="1" />
        <rect x={x + 80.5} y={y + TAB_H + 10.5} width="58" height="21" rx="4" fill={CARD_RAISED} stroke={BORDER} stroke-width="1" />
        <rect x={x + 144.5} y={y + TAB_H + 10.5} width="58" height="21" rx="4" fill={CARD_RAISED} stroke={BORDER} stroke-width="1" />
        {bar(x + 29.0, y + TAB_H + 18.5, 33.0, 5.0, 1.0)}
        {bar(x + 93.0, y + TAB_H + 18.5, 33.0, 5.0, 1.0)}
        {bar(x + 157.0, y + TAB_H + 18.5, 33.0, 5.0, 1.0)}
        {rows}
    </g>)
}

// ---------------------------------------------------------------------------------------
// Toast

fn toast<'a>(ctx: &FFramesContext<'a, '_>, progress: f32) -> Option<Svgr<'a>> {
    if progress <= 0.0 {
        return None;
    }
    let p = progress.clamp(0.0, 1.0);
    let message = "Stage changed successfully.";
    let text_w = kit::tw(ctx, message, 14.0, SEMIBOLD);
    let w = 16.0 + 24.0 + 12.0 + text_w + 56.0;
    let h = 46.0;
    let x = PAGE_W / 2.0 - w / 2.0;
    let rest_y = HEADER_H + 10.0;
    let y = rest_y - (1.0 - p) * (rest_y + h + 8.0);
    let cy = y + h / 2.0;
    Some(fframes::svgr!(<g opacity={p.min(1.0)}>
        <rect x={x} y={y + 4.0} width={w} height={h} rx="6" fill="#000000" fill-opacity="0.35" />
        <rect x={x} y={y} width={w} height={h} rx="6" fill={GREEN} />
        <circle cx={x + 28.0} cy={cy} r="11" fill="#ffffff" />
        {icon(I_CHECK, x + 21.0, cy - 7.0, 14.0, GREEN, 3.2)}
        <text x={x + 52.0} y={cy + 5.0} font-size="14" font-weight={SEMIBOLD} fill="#ffffff">{message}</text>
        {icon(I_X, x + w - 30.0, cy - 7.0, 14.0, "#ffffff", 2.4)}
    </g>))
}
