//! Gallery for the Substrate Calendar page:
//!   cargo build --release --bin wf_substrate_calendar
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/calendar.rs"]
mod calendar;

use calendar::View;
use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;

fn scene<'a>(ctx: &FFramesContext<'a, '_>, view: &View, sheet: f32) -> Svgr<'a> {
    let sheet_svg = (sheet > 0.0).then(|| shell::sheet(ctx, "Event", sheet, calendar::sheet_body(ctx, view)));
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &calendar::shell_state())}
        {calendar::page(ctx, view)}
        {sheet_svg}
    </g>)
}

fn week<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &View::story(), 0.0)
}

fn agent_moves<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = View::story();
    v.agent_on_event = kit::ease_out(t, 0.2, 0.6) * (1.0 - kit::smooth(t, 3.3, 3.7));
    v.moving = kit::smooth(t, 0.8, 1.1) * (1.0 - kit::smooth(t, 2.7, 3.0));
    v.review_start = calendar::REVIEW_FROM + (calendar::REVIEW_TO - calendar::REVIEW_FROM) * kit::smooth(t, 1.1, 2.7);
    v.flash = kit::span(t, 2.75, 2.9) * (1.0 - kit::span(t, 3.0, 3.9));
    scene(ctx, &v, 0.0)
}

fn moved<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut v = View::story();
    v.review_start = calendar::REVIEW_TO;
    scene(ctx, &v, 0.0)
}

fn sheet<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut v = View::story();
    v.selected = true;
    scene(ctx, &v, 1.0)
}

fn sheet_agent<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = View::story();
    v.selected = true;
    v.agent_working = kit::ease_out(t, 0.2, 0.6) * (1.0 - kit::smooth(t, 2.6, 3.0));
    v.review_start = calendar::REVIEW_FROM + (calendar::REVIEW_TO - calendar::REVIEW_FROM) * kit::smooth(t, 0.9, 2.1);
    v.when_flash = kit::span(t, 2.1, 2.25) * (1.0 - kit::span(t, 2.4, 3.3));
    scene(ctx, &v, 1.0)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-calendar",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "week", seconds: 2.0, draw: week },
            Shot { name: "agent-moves-event", seconds: 4.0, draw: agent_moves },
            Shot { name: "moved", seconds: 2.0, draw: moved },
            Shot { name: "sheet", seconds: 2.0, draw: sheet },
            Shot { name: "sheet-agent", seconds: 3.5, draw: sheet_agent },
        ],
    })
}
