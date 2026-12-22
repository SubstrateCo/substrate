//! Gallery for the Substrate Agents page (the agent's Work view):
//!   cargo build --release --bin wf_substrate_agents
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/agents.rs"]
mod agents;

use agents::{View, WorkState, ENTRIES};
use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use shell::{App, Dot, Shell};
use std::process::ExitCode;

fn shell_for(view: &View) -> Shell {
    let mut s = Shell::new(App::Agents);
    if view.working() {
        s.dots.push((App::Agents, Dot::Unread));
    } else if view.needs_you > 0 {
        s.dots.push((App::Agents, Dot::NeedsYou));
    }
    s.dots.push((App::Messages, Dot::Unread));
    s
}

fn draw<'a>(ctx: &FFramesContext<'a, '_>, view: &View, sheet: bool) -> Svgr<'a> {
    let sheet_svg = sheet.then(|| shell::sheet(ctx, "Work details", 1.0, agents::sheet_body(ctx, view)));
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &shell_for(view))}
        {agents::page(ctx, view)}
        {sheet_svg}
    </g>)
}

/// The fix running from the first entry to done over about 4.4 s of `t`.
fn running(t: f32) -> View {
    let end = 4.4;
    let mut v = View::story();
    v.onboard_state = WorkState::Hidden;
    v.progress = kit::span(t, 0.3, end) * (ENTRIES - 1) as f32;
    v.elapsed_s = (kit::span(t, 0.0, end) * 48.0).round() as u32;
    v.pulse = (t * 1.25).fract();
    if t < end {
        v.fix_state = WorkState::Working;
    } else {
        v.progress = ENTRIES as f32;
    }
    v
}

fn shot_work<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    draw(ctx, &View::story(), false)
}

fn shot_working<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    draw(ctx, &running(t), false)
}

fn shot_mid<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut v = View::story();
    v.onboard_state = WorkState::Hidden;
    v.fix_state = WorkState::Working;
    v.progress = 5.6;
    v.elapsed_s = 21;
    v.pulse = 0.35;
    draw(ctx, &v, false)
}

fn shot_needs_you<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut v = View::story();
    v.onboard_state = WorkState::NeedsYou;
    v.approval_row = 1.0;
    v.needs_you = 1;
    draw(ctx, &v, false)
}

fn shot_sheet_working<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    draw(ctx, &running(t), true)
}

fn shot_sheet_done<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut v = View::story();
    v.onboard_state = WorkState::Hidden;
    draw(ctx, &v, true)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-agents",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "work", seconds: 2.0, draw: shot_work },
            Shot { name: "working", seconds: 5.0, draw: shot_working },
            Shot { name: "mid", seconds: 2.0, draw: shot_mid },
            Shot { name: "needs-you", seconds: 2.0, draw: shot_needs_you },
            Shot { name: "sheet-working", seconds: 5.0, draw: shot_sheet_working },
            Shot { name: "sheet-done", seconds: 2.0, draw: shot_sheet_done },
        ],
    })
}
