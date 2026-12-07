//! Gallery for the Substrate Interactions page:
//!   cargo build --release --bin wf_substrate_interactions
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/interactions.rs"]
mod interactions;

use fframes::{FFramesContext, Svgr};
use interactions::View;
use launch::gallery::{Chrome, Gallery, Shot, run};
use shell::{App, Shell};
use std::process::ExitCode;

fn scene<'a>(ctx: &FFramesContext<'a, '_>, view: &View, sheet: Option<&View>) -> Svgr<'a> {
    let sheet_svg = sheet.map(|sv| shell::sheet(ctx, "Company", 1.0, interactions::sheet_body(ctx, sv)));
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &Shell::new(App::Interactions))}
        {interactions::page(ctx, view)}
        {sheet_svg}
    </g>)
}

fn shot_company<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &View::story(), None)
}

fn shot_agent_search<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let view = View { agent_scan: kit::span(t, 0.2, 2.6), found: kit::ease_out(t, 2.8, 3.6), ..View::story() };
    scene(ctx, &view, None)
}

fn shot_found<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = View { agent_scan: 1.0, found: 1.0, ..View::story() };
    scene(ctx, &view, None)
}

fn shot_sheet<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = View::story();
    scene(ctx, &view, Some(&view))
}

fn shot_sheet_agent<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let page = View::story();
    let sheet = View { agent_scan: kit::span(t, 0.2, 2.2), found: kit::ease_out(t, 2.4, 3.2), ..View::story() };
    scene(ctx, &page, Some(&sheet))
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-interactions",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "company", seconds: 2.0, draw: shot_company },
            Shot { name: "agent-search", seconds: 4.0, draw: shot_agent_search },
            Shot { name: "found", seconds: 2.0, draw: shot_found },
            Shot { name: "sheet", seconds: 2.0, draw: shot_sheet },
            Shot { name: "sheet-agent", seconds: 3.5, draw: shot_sheet_agent },
        ],
    })
}
