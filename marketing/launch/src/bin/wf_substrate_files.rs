//! Gallery for the Substrate Files page:
//!   cargo build --release --bin wf_substrate_files
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/files.rs"]
mod files;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;

fn scene<'a>(ctx: &FFramesContext<'a, '_>, view: &files::View, sheet: Option<f32>) -> Svgr<'a> {
    let sheet_svg = sheet.map(|slide| shell::sheet(ctx, "File", slide, files::sheet_body(ctx, view)));
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &shell::Shell::new(shell::App::Files))}
        {files::page(ctx, view)}
        {sheet_svg}
    </g>)
}

fn found_view() -> files::View {
    let mut v = files::View::story();
    v.query = files::MATCH_TERM.to_owned();
    v.search_focus = true;
    v.filtered = 1.0;
    v.agent_found = 1.0;
    v.selected = Some(files::STORY_INDEX);
    v
}

fn shot_files<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &files::View::story(), None)
}

fn shot_agent_search<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = files::View::story();
    v.search_focus = t > 0.2;
    v.query = kit::typed(files::MATCH_TERM, kit::span(t, 0.4, 1.6)).to_owned();
    v.filtered = kit::span(t, 1.7, 2.6);
    v.agent_found = kit::ease_out(t, 2.7, 3.2);
    v.selected = (t > 2.9).then_some(files::STORY_INDEX);
    scene(ctx, &v, None)
}

fn shot_found<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &found_view(), None)
}

fn shot_sheet<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &found_view(), Some(1.0))
}

fn shot_sheet_reveal<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut v = found_view();
    v.agent_found = kit::ease_out(t, 2.5, 3.0);
    v.preview = kit::ease_out(t, 0.3, 1.2);
    v.linked = kit::span(t, 1.2, 2.4);
    scene(ctx, &v, Some(1.0))
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-files",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "files", seconds: 2.0, draw: shot_files },
            Shot { name: "agent-search", seconds: 4.0, draw: shot_agent_search },
            Shot { name: "found", seconds: 2.0, draw: shot_found },
            Shot { name: "sheet", seconds: 2.0, draw: shot_sheet },
            Shot { name: "sheet-reveal", seconds: 3.5, draw: shot_sheet_reveal },
        ],
    })
}
