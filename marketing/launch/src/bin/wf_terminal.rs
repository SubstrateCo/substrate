//! Gallery for the Claude Code terminal wireframe:
//!   cargo build --release --bin wf_terminal
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
// The anchor helpers are for the video director; this gallery does not call them.
#[allow(dead_code)]
#[path = "../apps/terminal.rs"]
mod terminal;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;
use terminal::{BLOCKS, STORY_PROMPT, View};

fn blink(t: f32) -> bool {
    (t * 1.8).fract() < 0.6
}

fn empty<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    terminal::render(ctx, &View::story())
}

fn typing<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let p = kit::span(t, 0.3, 3.0);
    let prompt = kit::typed(STORY_PROMPT, p).to_owned();
    let caret = if p > 0.0 && p < 1.0 { true } else { blink(t) };
    terminal::render(ctx, &View { prompt, caret, ..View::story() })
}

fn working<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let progress = BLOCKS as f32 * kit::span(t, 0.2, 3.6);
    terminal::render(
        ctx,
        &View {
            prompt: STORY_PROMPT.to_owned(),
            submitted: true,
            progress,
            working: t < 3.9,
            elapsed_s: 1 + (t * 6.0) as u32,
            spin: (t * 1.2).fract(),
            caret: true,
        },
    )
}

fn mid<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    terminal::render(
        ctx,
        &View { prompt: STORY_PROMPT.to_owned(), submitted: true, progress: 4.0, working: true, elapsed_s: 12, spin: 0.3, caret: true },
    )
}

fn done<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    terminal::render(
        ctx,
        &View { prompt: STORY_PROMPT.to_owned(), submitted: true, progress: BLOCKS as f32, working: false, elapsed_s: 24, spin: 0.0, caret: true },
    )
}

fn main() -> ExitCode {
    run(Gallery {
        app: "terminal",
        chrome: Chrome::Native,
        shots: vec![
            Shot { name: "empty", seconds: 2.0, draw: empty },
            Shot { name: "typing", seconds: 3.5, draw: typing },
            Shot { name: "working", seconds: 4.0, draw: working },
            Shot { name: "mid", seconds: 2.0, draw: mid },
            Shot { name: "done", seconds: 2.0, draw: done },
        ],
    })
}
