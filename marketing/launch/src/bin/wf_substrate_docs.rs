//! Gallery for the Substrate Docs page:
//!   cargo build --release --bin wf_substrate_docs
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/docs.rs"]
mod docs;

use docs::View;
use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use shell::{App, Shell, TaskStatus};
use std::process::ExitCode;

fn window<'a>(ctx: &FFramesContext<'a, '_>, view: &View, sheet: Option<Svgr<'a>>) -> Svgr<'a> {
    let sheet = sheet.map(|body| shell::sheet(ctx, "Doc", 1.0, body));
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &Shell::new(App::Docs))}
        {docs::page(ctx, view)}
        {sheet}
    </g>)
}

fn shot_doc<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    window(ctx, &View::story(), None)
}

fn shot_agent_writes<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let view = View { agent_cursor: t >= 0.3, agent_text: kit::span(t, 0.7, 3.5), ..View::story() };
    window(ctx, &view, None)
}

fn shot_checks<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let checks_done = 3.0 * kit::span(t, 1.0, 3.1);
    let view = View {
        task_status: if t >= 0.5 { TaskStatus::InReview } else { TaskStatus::InProgress },
        checks_done,
        deal_won: checks_done >= 1.6,
        ..View::story()
    };
    window(ctx, &view, None)
}

fn shot_done<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    window(ctx, &View::done(), None)
}

fn shot_sheet<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = View::done();
    window(ctx, &view, Some(docs::sheet_body(ctx, &view)))
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-docs",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "doc", seconds: 2.0, draw: shot_doc },
            Shot { name: "agent-writes", seconds: 4.0, draw: shot_agent_writes },
            Shot { name: "checks", seconds: 3.5, draw: shot_checks },
            Shot { name: "doc-done", seconds: 2.0, draw: shot_done },
            Shot { name: "sheet", seconds: 2.0, draw: shot_sheet },
        ],
    })
}
