//! Gallery for the Substrate Messages page:
//!   cargo build --release --bin wf_substrate_messages
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/messages.rs"]
mod messages;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use messages::{Message, MessageKind, ProposalState, Span, View};
use std::process::ExitCode;

fn draw<'a>(ctx: &FFramesContext<'a, '_>, view: &View, extra: Svgr<'a>) -> Svgr<'a> {
    let s = shell::Shell::new(shell::App::Messages);
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &s)}
        {messages::page(ctx, view)}
        {extra}
    </g>)
}

fn blink(t: f32) -> bool {
    (t * 1.8).fract() < 0.6
}

fn shot_first<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    draw(ctx, &View::story_upto(1), Svgr::empty())
}

fn shot_mention<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = View::story_upto(2);
    let sent = t >= 2.4;
    v.messages[1].enter = kit::span(t, 2.4, 3.1);
    if !sent {
        v.messages.truncate(1);
    }
    v.caret = blink(t) || t < 2.4;
    if t < 1.7 {
        let typed = kit::typed("@Sub", kit::span(t, 0.3, 1.0));
        v.draft = vec![Span::Text(typed.to_owned())];
    } else if !sent {
        v.draft = vec![messages::agent_mention()];
    }
    v.mention_picker = if t < 1.7 { kit::span(t, 0.45, 0.75) } else { 1.0 - kit::span(t, 1.7, 1.85) };
    let (sx, sy) = messages::send_center(ctx, &v);
    let (mx, my) = messages::mention_row_center(&v);
    // Cursor: to the picker row, then to Send.
    let to_send = kit::smooth(t, 1.9, 2.3);
    let to_row = kit::smooth(t, 1.1, 1.55);
    let (cx, cy) = (mx + 160.0 * (1.0 - to_row) + (sx - mx) * to_send, my + 60.0 * (1.0 - to_row) + (sy - my) * to_send);
    let press = if t < 1.9 { kit::span(t, 1.6, 1.85) } else { kit::span(t, 2.3, 2.55) };
    let cursor = kit::cursor_with(kit::CursorKind::Hand, cx, cy, press);
    draw(ctx, &v, cursor)
}

fn working_detail(t: f32) -> &'static str {
    if t < 1.0 {
        "Reading task: Checkout retries fail after webhook timeout"
    } else if t < 1.9 {
        "Reading the webhook retry handler"
    } else {
        "Moving the task to In review"
    }
}

fn shot_working<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = View::story_upto(3);
    if t < 2.7 {
        let secs = (1.0 + (t / 2.7 * 6.0).floor()).min(6.0) as u32;
        let mut p = Message::pending(&format!("Working · {secs}s"), working_detail(t)).enter(kit::span(t, 0.0, 0.5));
        if let MessageKind::AgentPending { pulse, .. } = &mut p.kind {
            *pulse = (t * 1.1).fract();
        }
        v.messages[2] = p;
    } else {
        v.messages[2] = v.messages[2].clone().reveal(kit::span(t, 2.75, 3.8));
    }
    draw(ctx, &v, Svgr::empty())
}

fn shot_reply<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    draw(ctx, &View::story_upto(3), Svgr::empty())
}

fn shot_proposal<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    draw(ctx, &View::story_upto(6), Svgr::empty())
}

fn shot_approve<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = View::story_upto(7);
    let (ax, ay) = {
        let pre = View::story_upto(6);
        messages::approve_center(ctx, &pre).unwrap_or((600.0, 400.0))
    };
    for m in &mut v.messages {
        if let MessageKind::Proposal { state, approve_hover, approve_press, fold, .. } = &mut m.kind {
            *state = if t >= 1.15 { ProposalState::Approved } else { ProposalState::Pending };
            *approve_hover = t >= 0.75 && t < 1.5;
            *approve_press = kit::span(t, 1.0, 1.4);
            *fold = kit::span(t, 1.5, 2.1);
        }
    }
    v.messages[6].enter = kit::span(t, 2.2, 2.7);
    v.messages[6] = v.messages[6].clone().reveal(kit::span(t, 2.45, 3.4));
    let arrive = kit::smooth(t, 0.1, 0.8);
    let (cx, cy) = (ax + 140.0 * (1.0 - arrive), ay + 70.0 * (1.0 - arrive));
    let leave = kit::smooth(t, 1.6, 2.2);
    let cursor = kit::cursor_with(kit::CursorKind::Hand, cx + 40.0 * leave, cy + 90.0 * leave, kit::span(t, 1.0, 1.4));
    draw(ctx, &v, cursor)
}

fn sheet_placeholder<'a>() -> Svgr<'a> {
    let w = shell::SHEET_BODY_W;
    fframes::svgr!(<g>
        {shell::skeleton(0.0, 6.0, w * 0.7, 10.0)}
        {shell::skeleton(0.0, 40.0, w * 0.9, 6.0)}
        {shell::skeleton(0.0, 54.0, w * 0.55, 6.0)}
        {shell::skeleton(0.0, 90.0, 64.0, 6.0)}
        {shell::skeleton(112.0, 90.0, w * 0.4, 6.0)}
        {shell::skeleton(0.0, 122.0, 64.0, 6.0)}
        {shell::skeleton(112.0, 122.0, w * 0.3, 6.0)}
        {shell::skeleton(0.0, 154.0, 64.0, 6.0)}
        {shell::skeleton(112.0, 154.0, w * 0.35, 6.0)}
    </g>)
}

fn shot_sheet<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut v = View::story_upto(3);
    v.sheet_w = shell::SHEET_W;
    v.messages[2].highlight = 1.0;
    let sheet = shell::sheet(ctx, "Task", 1.0, sheet_placeholder());
    draw(ctx, &v, sheet)
}

fn shot_cost<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    draw(ctx, &View::story_upto(12), Svgr::empty())
}

fn shot_pile<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = View::story_upto(18);
    // Messages 13..18 (indexes 12..17): a question, then the agent's answer at once.
    let starts = [0.1, 0.55, 1.25, 1.7, 2.4, 2.85];
    for (k, s) in starts.iter().enumerate() {
        let i = 12 + k;
        v.messages[i].enter = kit::span(t, *s, s + 0.45);
        if matches!(v.messages[i].kind, MessageKind::Agent { .. }) {
            v.messages[i] = v.messages[i].clone().reveal(kit::span(t, s + 0.2, s + 0.75));
        }
    }
    v.messages.retain(|m| m.enter > 0.0);
    v.typing = (t < 2.3).then_some(cast::ENGINEER);
    v.typing_show = kit::span(t, 1.9, 2.1);
    draw(ctx, &v, Svgr::empty())
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-messages",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "first-question", seconds: 2.0, draw: shot_first },
            Shot { name: "mention", seconds: 4.0, draw: shot_mention },
            Shot { name: "agent-working", seconds: 4.0, draw: shot_working },
            Shot { name: "agent-reply", seconds: 2.0, draw: shot_reply },
            Shot { name: "proposal", seconds: 2.0, draw: shot_proposal },
            Shot { name: "approve", seconds: 4.0, draw: shot_approve },
            Shot { name: "with-sheet", seconds: 2.0, draw: shot_sheet },
            Shot { name: "cost-joke", seconds: 2.0, draw: shot_cost },
            Shot { name: "calm-pile-up", seconds: 4.0, draw: shot_pile },
        ],
    })
}
