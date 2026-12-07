//! A terminal window running the Claude Code CLI (a native window, `WIN_W` x `WIN_H`,
//! including its own title bar with traffic lights).
//!
//! # View fields
//!
//! - `prompt`: the text in the input box, already cut by the caller (`kit::typed`). When
//!   `submitted` is true this same text is echoed in the transcript as `> prompt` and the
//!   input box is empty.
//! - `submitted`: the prompt was sent.
//! - `progress`: how much of the transcript after the prompt is revealed, 0.0 to
//!   [`BLOCKS`] as `f32`. Whole numbers show whole blocks; the fractional part reveals the
//!   next block line by line (each line fades in). Animate this one number to run the work.
//! - `working`: shows the working indicator line (animated spark, "Working…", elapsed time).
//! - `elapsed_s`: seconds shown in the indicator.
//! - `spin`: 0.0 to 1.0 loop phase of the indicator spark (seamless when it wraps).
//! - `caret`: draws the block caret in the input box (toggle it to blink).
//!
//! The transcript starts at the top. Once it is taller than the space above the input box,
//! it is bottom-anchored: earlier content (the welcome box too) scrolls up and is clipped
//! under the title bar. Height grows continuously with `progress`, so scrolling is smooth.
//!
//! # Anchors (window coordinates)
//!
//! - [`prompt_text_x`]: x where typed prompt text starts; [`PROMPT_BASELINE`] its baseline.
//! - [`caret_x`]: x of the caret after a given prompt.
//! - [`PROMPT_BOX_CENTER`]: center of the input box (aim the cursor here to focus it).
//! - [`WORKING_BASELINE`]: baseline of the working indicator line.
use crate::cast;
use crate::kit::{self, BOLD, MEDIUM, MONO, REGULAR, SANS, WIN_H, WIN_W};
use fframes::{FFramesContext, Svgr};

/// The story prompt the user types.
pub const STORY_PROMPT: &str = "fix ENG-412: checkout retries fail after webhook timeout";
/// Number of transcript blocks after the prompt (the range of `progress`).
pub const BLOCKS: usize = 7;

/// Title bar height.
pub const TITLE_H: f32 = 30.0;
/// Terminal font size and line height.
pub const FS: f32 = 13.0;
pub const LH: f32 = 20.0;
/// x of text column 0.
pub const X0: f32 = 24.0;
/// Baseline offset inside a line box.
const BASE: f32 = 14.5;
/// Vertical center of lowercase/caps text inside a line box.
const MID: f32 = 10.0;
/// Space before each block.
const GAP: f32 = 14.0;

/// The input box.
pub const BOX_X: f32 = 14.0;
pub const BOX_Y: f32 = 488.0;
pub const BOX_W: f32 = WIN_W - 28.0;
pub const BOX_H: f32 = 36.0;
const BOX_LINE_TOP: f32 = BOX_Y + 8.0;
pub const PROMPT_BASELINE: f32 = BOX_LINE_TOP + BASE;
pub const PROMPT_BOX_CENTER: (f32, f32) = (BOX_X + BOX_W / 2.0, BOX_Y + BOX_H / 2.0);
const HINT_BASELINE: f32 = BOX_Y + BOX_H + 20.0;

/// The working indicator line, just above the input box.
const WORK_TOP: f32 = BOX_Y - 6.0 - LH;
pub const WORKING_BASELINE: f32 = WORK_TOP + BASE;

/// The transcript area.
const CONTENT_TOP: f32 = TITLE_H + 14.0;
const CONTENT_BOTTOM: f32 = WORK_TOP - 6.0;

const WELCOME_H: f32 = 3.0 * LH + 24.0;

// Colors.
const BG: &str = "#161615";
const TITLE_BG: &str = "#232321";
const TEXT: &str = "#e8e6e0";
const SOFT: &str = "#c4c2bb";
const MUTED: &str = "#8f8d87";
const DIM: &str = "#66645f";
const BORDER: &str = "#5e5c57";
const ACCENT: &str = "#d97757";
const GREEN: &str = "#5fb16a";
const RED: &str = "#e5777b";
const RED_BG: &str = "#4a1f23";
const GREEN_BG: &str = "#1b3f24";

#[derive(Debug, Clone)]
pub struct View {
    pub prompt: String,
    pub submitted: bool,
    pub progress: f32,
    pub working: bool,
    pub elapsed_s: u32,
    pub spin: f32,
    pub caret: bool,
}

impl View {
    /// The start of the story: welcome screen, empty prompt, caret on.
    pub fn story() -> Self {
        Self { prompt: String::new(), submitted: false, progress: 0.0, working: false, elapsed_s: 0, spin: 0.0, caret: true }
    }
}

impl Default for View {
    fn default() -> Self {
        Self::story()
    }
}

/// Width of one monospace character at the terminal font size.
pub fn char_w(ctx: &FFramesContext<'_, '_>) -> f32 {
    kit::tw_mono(ctx, "0", FS, REGULAR)
}

fn col_x(cw: f32, col: f32) -> f32 {
    X0 + col * cw
}

/// x where the typed prompt starts inside the input box.
pub fn prompt_text_x(ctx: &FFramesContext<'_, '_>) -> f32 {
    col_x(char_w(ctx), 2.0)
}

/// x of the caret after `prompt` (as shown, before submission).
pub fn caret_x(ctx: &FFramesContext<'_, '_>, prompt: &str) -> f32 {
    let cw = char_w(ctx);
    let shown = fit_end(prompt, max_prompt_cols(cw));
    col_x(cw, 2.0 + shown.chars().count() as f32)
}

fn max_prompt_cols(cw: f32) -> usize {
    (((BOX_X + BOX_W - 12.0 - X0) / cw) as usize).saturating_sub(3)
}

/// The last `max` characters of `text` (the input box scrolls with the caret).
fn fit_end(text: &str, max: usize) -> String {
    let n = text.chars().count();
    text.chars().skip(n.saturating_sub(max)).collect()
}

#[derive(Debug, Clone, Copy)]
enum Mark {
    None,
    /// Assistant text bullet.
    Dot,
    /// Tool call bullet: green when the block is complete, dim while it runs.
    Tool,
    /// Result corner.
    Corner,
}

#[derive(Debug, Clone)]
struct Seg {
    text: String,
    fill: &'static str,
    weight: u16,
}

#[derive(Debug, Clone)]
struct Line {
    mark: Mark,
    col: usize,
    segs: Vec<Seg>,
    bg: Option<&'static str>,
}

fn seg(text: impl Into<String>, fill: &'static str, weight: u16) -> Seg {
    Seg { text: text.into(), fill, weight }
}

fn wrap_cols(text: &str, max: usize) -> Vec<String> {
    let mut lines = Vec::new();
    let mut line = String::new();
    for word in text.split(' ') {
        let len = line.chars().count();
        if len > 0 && len + 1 + word.chars().count() > max {
            lines.push(std::mem::take(&mut line));
        }
        if !line.is_empty() {
            line.push(' ');
        }
        line.push_str(word);
    }
    if !line.is_empty() {
        lines.push(line);
    }
    lines
}

fn say(text: &str, max: usize) -> Vec<Line> {
    wrap_cols(text, max.saturating_sub(2))
        .into_iter()
        .enumerate()
        .map(|(i, l)| Line { mark: if i == 0 { Mark::Dot } else { Mark::None }, col: 2, segs: vec![seg(l, TEXT, REGULAR)], bg: None })
        .collect()
}

fn tool(name: &str, args: &str) -> Line {
    Line {
        mark: Mark::Tool,
        col: 2,
        segs: vec![seg(name, TEXT, BOLD), seg(format!("({args})"), SOFT, REGULAR)],
        bg: None,
    }
}

fn result(segs: Vec<Seg>) -> Line {
    Line { mark: Mark::Corner, col: 5, segs, bg: None }
}

fn diff(num: u32, sign: char, code: &str) -> Line {
    let (sign_fill, bg) = match sign {
        '-' => (RED, Some(RED_BG)),
        '+' => (GREEN, Some(GREEN_BG)),
        _ => (DIM, None),
    };
    let code_fill = if bg.is_some() { TEXT } else { MUTED };
    Line {
        mark: Mark::None,
        col: 5,
        segs: vec![
            seg(format!("{num:>2} "), DIM, REGULAR),
            seg(format!("{sign} "), sign_fill, REGULAR),
            seg(code, code_fill, REGULAR),
        ],
        bg,
    }
}

/// The transcript blocks after the prompt, `BLOCKS` of them.
fn blocks(max_cols: usize) -> Vec<Vec<Line>> {
    let file = "src/checkout/retry.ts";
    let pr_url = format!("https://github.com/{}/app/pull/1287", cast::COMPANY.to_lowercase());
    vec![
        say("I'll find where checkout retries are handled.", max_cols),
        vec![tool("Read", file), result(vec![seg("Read ", MUTED, REGULAR), seg("148", SOFT, BOLD), seg(" lines", MUTED, REGULAR)])],
        say(
            "The retry reuses the order's idempotency key, so after a webhook timeout the processor rejects every retry as a duplicate. I'll key each attempt and give the webhook more time.",
            max_cols,
        ),
        vec![
            tool("Update", file),
            result(vec![
                seg(format!("Updated {file} with "), MUTED, REGULAR),
                seg("3", SOFT, BOLD),
                seg(" additions and ", MUTED, REGULAR),
                seg("2", SOFT, BOLD),
                seg(" removals", MUTED, REGULAR),
            ]),
            diff(41, ' ', "for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {"),
            diff(42, '-', "  const key = order.idempotencyKey;"),
            diff(43, '-', "  const res = await charge(order, { key, timeout: 5_000 });"),
            diff(42, '+', "  const key = `${order.id}:attempt-${attempt}`;"),
            diff(43, '+', "  const res = await charge(order, { key, timeout: 15_000 });"),
            diff(44, '+', "  if (res.status === \"webhook_timeout\") continue;"),
            diff(45, ' ', "  if (res.ok) return res;"),
        ],
        vec![
            tool("Bash", "bun test checkout"),
            result(vec![seg("42 pass", GREEN, REGULAR), seg(", 0 fail", MUTED, REGULAR)]),
        ],
        vec![tool("Bash", "gh pr create --fill"), result(vec![seg(pr_url, SOFT, REGULAR)])],
        say("Fixed. Opened PR #1287: retry the checkout after a webhook timeout.", max_cols),
    ]
}

/// A small eight-ray spark. `phase` 0..1 rotates and pulses it; it loops seamlessly.
fn spark<'a>(cx: f32, cy: f32, r: f32, phase: f32, fill: &str) -> Svgr<'a> {
    let pulse = 0.5 - 0.5 * (phase * std::f32::consts::TAU).cos();
    let rot = phase * 90.0;
    let inner = r * 0.16;
    let mut d = String::new();
    for k in 0..8 {
        let len = if k % 2 == 0 { r * (1.0 - 0.18 * pulse) } else { r * (0.58 + 0.3 * pulse) };
        let a = (k as f32 * 45.0 + rot - 90.0).to_radians();
        d.push_str(&format!(
            "M{:.2} {:.2} L{:.2} {:.2} ",
            cx + inner * a.cos(),
            cy + inner * a.sin(),
            cx + len * a.cos(),
            cy + len * a.sin()
        ));
    }
    fframes::svgr!(<path d={d} stroke={fill.to_owned()} stroke-width={r * 0.3} stroke-linecap="round" fill="none" />)
}

/// The text segments of a line from column `col`, positioned by column so the grid holds.
/// Leading spaces become column offsets (SVG would collapse them).
fn draw_segs<'a>(cw: f32, col: usize, segs: &[Seg], baseline: f32) -> Vec<Svgr<'a>> {
    let mut c = col;
    let mut out = Vec::new();
    for s in segs {
        let lead = s.text.chars().take_while(|ch| *ch == ' ').count();
        let body = s.text.trim_start().trim_end().to_owned();
        if !body.is_empty() {
            out.push(fframes::svgr!(<text x={col_x(cw, (c + lead) as f32)} y={baseline} font-size={FS} font-weight={s.weight} fill={s.fill}>{body}</text>));
        }
        c += s.text.chars().count();
    }
    out
}

fn draw_line<'a>(cw: f32, line: &Line, top: f32, alpha: f32, done: bool) -> Svgr<'a> {
    let bg = line.bg.map(|fill| {
        let x = col_x(cw, line.col as f32) - cw;
        fframes::svgr!(<rect x={x} y={top} width={WIN_W - X0 - x} height={LH} fill={fill} />)
    });
    let mark = match line.mark {
        Mark::None => None,
        Mark::Dot => Some(fframes::svgr!(<circle cx={col_x(cw, 0.5)} cy={top + MID} r="3.2" fill={TEXT} />)),
        Mark::Tool => {
            let fill = if done { GREEN } else { DIM };
            Some(fframes::svgr!(<circle cx={col_x(cw, 0.5)} cy={top + MID} r="3.2" fill={fill} />))
        }
        Mark::Corner => {
            let x = col_x(cw, 2.5);
            Some(fframes::svgr!(<path d={format!("M{x} {} V{} H{}", top + 2.5, top + MID, x + cw * 1.3)} stroke={DIM} stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none" />))
        }
    };
    fframes::svgr!(<g opacity={alpha}>
        {bg}
        {mark}
        {draw_segs(cw, line.col, &line.segs, top + BASE)}
    </g>)
}

fn welcome<'a>(cw: f32, top: f32) -> Svgr<'a> {
    let cwd = format!("cwd: ~/{}/app", cast::COMPANY.to_lowercase());
    let help = "/help for help, /status for your current setup";
    let inner_cols = help.chars().count().max(cwd.chars().count()) + 2;
    let x = BOX_X;
    let w = col_x(cw, inner_cols as f32) + 12.0 - x;
    let line = |i: f32| top + 12.0 + i * LH;
    fframes::svgr!(<g>
        <rect x={x + 0.5} y={top + 0.5} width={w} height={WELCOME_H - 1.0} rx="7" fill="none" stroke={ACCENT} stroke-width="1" />
        {spark(col_x(cw, 0.5), line(0.0) + MID, 6.0, 0.0, ACCENT)}
        <text x={col_x(cw, 2.0)} y={line(0.0) + BASE} font-size={FS} font-weight={REGULAR} fill={TEXT}>"Welcome to "</text>
        <text x={col_x(cw, 13.0)} y={line(0.0) + BASE} font-size={FS} font-weight={BOLD} fill={TEXT}>"Claude Code"</text>
        <text x={col_x(cw, 2.0)} y={line(1.0) + BASE} font-size={FS} font-weight={REGULAR} fill={MUTED}>{help}</text>
        <text x={col_x(cw, 2.0)} y={line(2.0) + BASE} font-size={FS} font-weight={REGULAR} fill={MUTED}>{cwd}</text>
    </g>)
}

pub fn render<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    let cw = char_w(ctx);
    let max_cols = ((WIN_W - 2.0 * X0) / cw) as usize;

    // Transcript, laid out from y = 0 and moved into place below.
    let mut items: Vec<Svgr> = vec![welcome(cw, 0.0)];
    let mut y = WELCOME_H;
    if view.submitted {
        y += LH;
        let echo = fit_end(&view.prompt, max_cols.saturating_sub(2));
        items.push(fframes::svgr!(<g>
            <text x={col_x(cw, 0.0)} y={y + BASE} font-size={FS} font-weight={REGULAR} fill={MUTED}>">"</text>
            <text x={col_x(cw, 2.0)} y={y + BASE} font-size={FS} font-weight={REGULAR} fill={MUTED}>{echo}</text>
        </g>));
        y += LH;
        for (b, lines) in blocks(max_cols).iter().enumerate() {
            let reveal = (view.progress - b as f32).clamp(0.0, 1.0);
            if reveal <= 0.0 {
                break;
            }
            let p = reveal * lines.len() as f32;
            y += GAP * p.min(1.0);
            let done = reveal >= 1.0;
            for (i, line) in lines.iter().enumerate() {
                let alpha = (p - i as f32).clamp(0.0, 1.0);
                if alpha > 0.0 {
                    items.push(draw_line(cw, line, y + i as f32 * LH, alpha, done));
                }
            }
            y += LH * p;
        }
    }
    let offset = CONTENT_TOP + (CONTENT_BOTTOM - CONTENT_TOP - y).min(0.0);

    let working = view.working.then(|| {
        let verb = "Working…";
        let meta = format!("({}s · esc to interrupt)", view.elapsed_s);
        let meta_col = 3.0 + verb.chars().count() as f32;
        fframes::svgr!(<g>
            {spark(col_x(cw, 0.5), WORK_TOP + MID, 6.0, view.spin, ACCENT)}
            <text x={col_x(cw, 2.0)} y={WORKING_BASELINE} font-size={FS} font-weight={MEDIUM} fill={ACCENT}>{verb}</text>
            <text x={col_x(cw, meta_col)} y={WORKING_BASELINE} font-size={FS} font-weight={REGULAR} fill={MUTED}>{meta}</text>
        </g>)
    });

    let input = if view.submitted { String::new() } else { fit_end(&view.prompt, max_prompt_cols(cw)) };
    let caret = view.caret.then(|| {
        let x = col_x(cw, 2.0 + input.chars().count() as f32);
        fframes::svgr!(<rect x={x} y={BOX_LINE_TOP + 2.5} width={cw} height="16" fill={TEXT} fill-opacity="0.85" />)
    });

    let title = format!("claude — ~/{}/app", cast::COMPANY.to_lowercase());
    fframes::svgr!(<g font-family={MONO}>
        <rect x="0" y="0" width={WIN_W} height={WIN_H} fill={BG} />
        <defs><clipPath id="terminal-transcript-clip"><rect x="0" y={TITLE_H} width={WIN_W} height={CONTENT_BOTTOM - TITLE_H} /></clipPath></defs>
        <g clip-path="url(#terminal-transcript-clip)">
            <g transform={format!("translate(0 {offset})")}>{items}</g>
        </g>
        {working}
        <rect x={BOX_X + 0.5} y={BOX_Y + 0.5} width={BOX_W - 1.0} height={BOX_H - 1.0} rx="6" fill="none" stroke={BORDER} stroke-width="1" />
        <text x={col_x(cw, 0.0)} y={PROMPT_BASELINE} font-size={FS} font-weight={REGULAR} fill={MUTED}>">"</text>
        <text x={col_x(cw, 2.0)} y={PROMPT_BASELINE} font-size={FS} font-weight={REGULAR} fill={TEXT}>{input.clone()}</text>
        {caret}
        <text x={col_x(cw, 0.0)} y={HINT_BASELINE} font-size="11.5" font-weight={REGULAR} fill={DIM}>"? for shortcuts"</text>
        <text x={WIN_W - X0} y={HINT_BASELINE} text-anchor="end" font-size="11.5" font-weight={REGULAR} fill={DIM}>"Opus 5.5"</text>
        <rect x="0" y="0" width={WIN_W} height={TITLE_H} fill={TITLE_BG} />
        <rect x="0" y={TITLE_H - 0.5} width={WIN_W} height="0.5" fill="#000000" fill-opacity="0.6" />
        <circle cx="18" cy={TITLE_H / 2.0} r="5.5" fill="#ff5f57" />
        <circle cx="36" cy={TITLE_H / 2.0} r="5.5" fill="#febc2e" />
        <circle cx="54" cy={TITLE_H / 2.0} r="5.5" fill="#28c840" />
        <text x={WIN_W / 2.0} y={TITLE_H / 2.0 + 4.2} text-anchor="middle" font-family={SANS} font-size="12" font-weight={MEDIUM} fill={MUTED}>{title}</text>
    </g>)
}
