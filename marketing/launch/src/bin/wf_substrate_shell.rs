//! Gallery for the Substrate shell (tokens, icons, frame, building blocks):
//!   cargo build --release --bin wf_substrate_shell
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use shell::*;
use std::process::ExitCode;

fn demo_shell() -> Shell {
    Shell {
        active: App::Messages,
        dots: vec![(App::Messages, Dot::Unread), (App::Agents, Dot::NeedsYou), (App::Mail, Dot::Unread)],
        inbox_dot: Some(Dot::Unread),
        search: String::new(),
        highlight: Vec::new(),
    }
}

fn demo_groups() -> Vec<SidebarGroup<'static>> {
    vec![
        SidebarGroup {
            title: Some("Channels"),
            rows: vec![
                row(RowIcon::Icon(Icon::Hash), "general").selected(),
                row(RowIcon::Icon(Icon::Hash), "engineering").bold().unread(3),
                row(RowIcon::Icon(Icon::LockKeyhole), "leadership"),
                row(RowIcon::Icon(Icon::Hash), "sales"),
            ],
        },
        SidebarGroup {
            title: Some("Direct messages"),
            rows: vec![
                row(RowIcon::Agent(Some(Dot::Unread)), cast::AGENT_NAME),
                row(RowIcon::Person(cast::ENGINEER), cast::ENGINEER.name).bold().unread(1),
                row(RowIcon::Person(cast::SALES), cast::SALES.name),
                row(RowIcon::Person(cast::SUCCESS), cast::SUCCESS.name),
            ],
        },
    ]
}

/// Skeleton message rows in the main pane (x, y top, w).
fn skeleton_messages<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32, w: f32) -> Svgr<'a> {
    let people = [cast::ENGINEER, cast::SALES, cast::SUCCESS];
    let widths = [[0.82, 0.55], [0.7, 0.0], [0.9, 0.4]];
    let rows: Vec<Svgr> = people
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let ry = y + i as f32 * 72.0;
            let lines: Vec<Svgr> = widths[i]
                .iter()
                .enumerate()
                .filter(|(_, f)| **f > 0.0)
                .map(|(l, f)| skeleton(x + 64.0, ry + 30.0 + l as f32 * 16.0, (w - 80.0) * f, 6.0))
                .collect();
            fframes::svgr!(<g>
                {person_avatar(ctx, p, x + 16.0, ry, 36.0)}
                <text x={x + 64.0} y={ry + 14.0} font-size="14" font-weight={kit::SEMIBOLD} fill={FOREGROUND}>{p.name}</text>
                {skeleton(x + 72.0 + kit::tw(ctx, p.name, 14.0, kit::SEMIBOLD), ry + 6.0, 36.0, 5.0)}
                {lines}
            </g>)
        })
        .collect();
    fframes::svgr!(<g>{rows}</g>)
}

fn shell_page<'a>(ctx: &FFramesContext<'a, '_>, shell_state: &Shell) -> Svgr<'a> {
    let groups = demo_groups();
    let (mx, my, mw, _) = main_rect(true, 0.0);
    fframes::svgr!(<g font-family={kit::SANS}>
        {frame(ctx, shell_state)}
        {sidebar(ctx, "Messages", &groups)}
        {pane_header(ctx, mx, my, mw, Some(Icon::Hash), "general", &[Icon::Users, Icon::Search, Icon::MoreHorizontal])}
        {skeleton_messages(ctx, mx, my + 72.0, mw)}
    </g>)
}

fn shot_shell<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    shell_page(ctx, &demo_shell())
}

/// The sheet body of the kit reference: properties, sections, tags, buttons.
fn kit_sheet_body<'a>(ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
    let w = SHEET_BODY_W;
    let status = TaskStatus::InProgress;
    let status_val = fframes::svgr!(<g>
        {status_icon(status, 0.0, 8.0, 16.0)}
        <text x="24" y={PROP_BASELINE} font-size="14" font-weight={kit::REGULAR} fill={FOREGROUND}>{status.label()}</text>
    </g>);
    let prio_val = fframes::svgr!(<g>
        {priority_icon(3, 0.0, 8.0, 16.0)}
        <text x="24" y={PROP_BASELINE} font-size="14" font-weight={kit::REGULAR} fill={FOREGROUND}>"High"</text>
    </g>);
    let assignee_val = fframes::svgr!(<g>
        {person_avatar(ctx, &cast::YOU, 0.0, 6.0, 20.0)}
        <text x="28" y={PROP_BASELINE} font-size="14" font-weight={kit::REGULAR} fill={FOREGROUND}>{cast::YOU.name}</text>
    </g>);
    let (c, _) = chip(ctx, ChipKind::Deal, cast::CLIENT_DEAL, 0.0, PROP_BASELINE);

    let mut y = 0.0;
    let title = fframes::svgr!(<text x="0" y="20" font-size="18" font-weight={kit::MEDIUM} fill={FOREGROUND}>"Fix checkout retry bug"</text>);
    y += 36.0;
    let desc = fframes::svgr!(<g>{skeleton(0.0, y, w * 0.9, 6.0)}{skeleton(0.0, y + 14.0, w * 0.6, 6.0)}</g>);
    y += 34.0;
    let props = fframes::svgr!(<g>
        {property_row(ctx, 0.0, y, w, "Status", status_val)}
        {property_row(ctx, 0.0, y + 32.0, w, "Priority", prio_val)}
        {property_row(ctx, 0.0, y + 64.0, w, "Assignee", assignee_val)}
        {property_row(ctx, 0.0, y + 96.0, w, "Due date", prop_text("Fri, Dec 11"))}
        {property_row(ctx, 0.0, y + 128.0, w, "Deal", c)}
    </g>);
    y += 172.0;
    let sec = section_title(ctx, 0.0, y, "Tags and buttons", Some("4"));
    y += 36.0;
    let mut tx = 0.0;
    let mut tags: Vec<Svgr> = Vec::new();
    for (label, tone) in [("Agent", Tone::Neutral), ("Working", Tone::Primary), ("Done", Tone::Success), ("Needs you", Tone::Warning)] {
        let (t, tw) = tag(ctx, label, tx, y, tone);
        tags.push(t);
        tx += tw + 6.0;
    }
    let (t, _) = tag_icon(ctx, "Needs you", tx, y, Tone::Warning, Some(Icon::Hand));
    tags.push(t);
    y += 32.0;
    let mut bx = 0.0;
    let mut buttons: Vec<Svgr> = Vec::new();
    for (label, kind, ic) in [
        ("Approve", ButtonKind::Primary, None),
        ("Decline", ButtonKind::Outline, None),
        ("New task", ButtonKind::Primary, Some(Icon::Plus)),
        ("Edit", ButtonKind::Ghost, Some(Icon::Pencil)),
    ] {
        let (b, bw) = button(ctx, label, bx, y, kind, ic);
        buttons.push(b);
        bx += bw + 8.0;
    }
    let (ib, _) = button(ctx, "", bx, y, ButtonKind::Ghost, Some(Icon::MoreHorizontal));
    buttons.push(ib);
    y += 44.0;
    let sec2 = section_title(ctx, 0.0, y, "Counts and skeletons", None);
    y += 36.0;
    let mut badges: Vec<Svgr> = Vec::new();
    let mut left = 0.0;
    for (n, fill) in [(1u32, PRIMARY), (3, PRIMARY), (12, PRIMARY), (120, PRIMARY), (2, WARNING)] {
        let bw = count_badge_width(ctx, n);
        let (b, _) = count_badge_color(ctx, n, left + bw, y + 9.0, fill);
        badges.push(b);
        left += bw + 10.0;
    }
    y += 32.0;
    let skel = fframes::svgr!(<g>
        {skeleton(0.0, y, w * 0.8, 6.0)}
        {skeleton(0.0, y + 16.0, w * 0.55, 6.0)}
        {skeleton(0.0, y + 32.0, w * 0.35, 4.0)}
    </g>);
    fframes::svgr!(<g>{title}{desc}{props}{sec}{tags}{buttons}{sec2}{badges}{skel}</g>)
}

/// The left half of the kit reference (main pane): chips on text lines, status icons,
/// avatars, logo.
fn kit_main<'a>(ctx: &FFramesContext<'a, '_>, x: f32, y: f32) -> Svgr<'a> {
    let kinds: [(ChipKind, &str); 15] = [
        (ChipKind::Task(TaskStatus::NotStarted), "Not started task"),
        (ChipKind::Task(TaskStatus::InProgress), "Checkout retry bug"),
        (ChipKind::Task(TaskStatus::InReview), "In review task"),
        (ChipKind::Task(TaskStatus::Completed), "Completed task"),
        (ChipKind::Task(TaskStatus::Canceled), "Canceled task"),
        (ChipKind::Deal, cast::CLIENT_DEAL),
        (ChipKind::Company, cast::CLIENT_TALK),
        (ChipKind::Contact, cast::SUCCESS.name),
        (ChipKind::Person, cast::ENGINEER.first()),
        (ChipKind::Interaction, "Call with Northwind"),
        (ChipKind::Event, "Forecast call"),
        (ChipKind::File, "pricing.pdf"),
        (ChipKind::Email, "Re: renewal terms"),
        (ChipKind::Doc, "Q4 plan"),
        (ChipKind::Channel, "engineering"),
    ];
    // Text lines with chips, wrapped by hand into 470 px lines.
    let max_w = 476.0;
    let mut lines: Vec<Svgr> = Vec::new();
    let mut lx = x;
    let mut b = y + 20.0;
    for (i, (kind, label)) in kinds.iter().enumerate() {
        let lead = if i == 0 { "See " } else { "and " };
        let lead_w = kit::tw(ctx, lead, 14.0, kit::REGULAR);
        let cw = chip_width(ctx, *kind, label);
        if lx + lead_w + cw - x > max_w {
            lx = x;
            b += 28.0;
        }
        lines.push(fframes::svgr!(<text x={lx} y={b} font-size="14" font-weight={kit::REGULAR} fill={FOREGROUND}>{lead}</text>));
        let (c, cw) = chip(ctx, *kind, label, lx + lead_w, b);
        lines.push(c);
        lx += lead_w + cw + 4.0;
    }
    let mut yy = b + 36.0;
    let st_title = section_title(ctx, x, yy, "Statuses and priority", None);
    yy += 34.0;
    let mut sx = x;
    let mut statuses: Vec<Svgr> = Vec::new();
    for s in TaskStatus::ALL {
        statuses.push(status_icon(s, sx, yy, 16.0));
        statuses.push(fframes::svgr!(<text x={sx + 22.0} y={baseline(yy + 8.0, 12.0)} font-size="12" font-weight={kit::REGULAR} fill={MUTED_FG}>{s.label()}</text>));
        sx += 22.0 + kit::tw(ctx, s.label(), 12.0, kit::REGULAR) + 16.0;
    }
    yy += 26.0;
    for lvl in 0..5u8 {
        statuses.push(priority_icon(lvl, x + lvl as f32 * 32.0, yy, 16.0));
    }
    yy += 34.0;
    let av_title = section_title(ctx, x, yy, "Avatars and logo", None);
    yy += 36.0;
    let mut ax = x;
    let mut avatars: Vec<Svgr> = Vec::new();
    for (size, dot) in [(20.0, None), (24.0, Some(Dot::Unread)), (32.0, Some(Dot::NeedsYou)), (36.0, Some(Dot::Done)), (48.0, None)] {
        avatars.push(agent_avatar(ax, yy + 48.0 - size, size, dot));
        ax += size + 14.0;
    }
    ax += 10.0;
    for (i, size) in [20.0, 24.0, 36.0].iter().enumerate() {
        avatars.push(person_avatar(ctx, &cast::EVERYONE[i], ax, yy + 48.0 - size, *size));
        ax += size + 14.0;
    }
    let ly = yy + 64.0;
    avatars.push(logo_mark(x, ly + 24.0, 24.0));
    avatars.push(logo_mark(x + 36.0, ly, 48.0));
    avatars.push(fframes::svgr!(<text x={x + 96.0} y={ly + 31.0} font-size="18" font-weight={kit::SEMIBOLD} fill={FOREGROUND}>"Substrate"</text>));
    fframes::svgr!(<g>{lines}{st_title}{statuses}{av_title}{avatars}</g>)
}

fn kit_page<'a>(ctx: &FFramesContext<'a, '_>, slide: f32, shell_state: &Shell) -> Svgr<'a> {
    let (mx, my, mw, _) = main_rect(true, 0.0);
    fframes::svgr!(<g font-family={kit::SANS}>
        {frame(ctx, shell_state)}
        {sidebar(ctx, "Messages", &demo_groups())}
        {pane_header(ctx, mx, my, mw, Some(Icon::Hash), "general", &[Icon::Users, Icon::Search, Icon::MoreHorizontal])}
        {kit_main(ctx, mx + 16.0, my + PANE_HEADER_H + 12.0)}
        {sheet(ctx, "Task", slide, kit_sheet_body(ctx))}
    </g>)
}

fn shot_kit<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    kit_page(ctx, 1.0, &demo_shell())
}

fn shot_icons<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let (cx, cy, _, _) = content_rect();
    let cols = 8;
    let cell_w = 140.0;
    let cell_h = 64.0;
    let x0 = cx + 16.0;
    let y0 = cy + 14.0;
    let cells: Vec<Svgr> = Icon::ALL
        .iter()
        .enumerate()
        .map(|(i, ic)| {
            let x = x0 + (i % cols) as f32 * cell_w;
            let y = y0 + (i / cols) as f32 * cell_h;
            let name = format!("{ic:?}");
            fframes::svgr!(<g>
                {icon(*ic, x, y + 4.0, 16.0, FOREGROUND, 1.0)}
                {icon(*ic, x + 26.0, y, 24.0, FOREGROUND, 1.0)}
                <text x={x} y={y + 44.0} font-size="11" font-weight={kit::REGULAR} fill={MUTED_FG}>{name}</text>
            </g>)
        })
        .collect();
    let mut s = demo_shell();
    s.active = App::Docs;
    fframes::svgr!(<g font-family={kit::SANS}>
        {frame(ctx, &s)}
        {cells}
    </g>)
}

fn shot_slide<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let slide = kit::ease_out(t, 0.3, 1.1);
    let pulse = (t * std::f32::consts::PI * 1.6).sin().abs() * kit::span(t, 0.0, 0.3);
    let mut s = demo_shell();
    s.highlight = vec![(App::Tasks, pulse)];
    s.search = kit::typed("checkout retry", kit::span(t, 1.2, 2.2)).to_owned();
    kit_page(ctx, slide, &s)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-shell",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "shell", seconds: 2.0, draw: shot_shell },
            Shot { name: "kit-sheet", seconds: 2.0, draw: shot_kit },
            Shot { name: "icons", seconds: 2.0, draw: shot_icons },
            Shot { name: "sheet-slide", seconds: 3.0, draw: shot_slide },
        ],
    })
}
