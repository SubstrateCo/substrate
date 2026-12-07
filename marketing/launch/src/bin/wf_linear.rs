//! Gallery for the Linear wireframe:
//!   cargo build --release --bin wf_linear
//!   wf_linear frame 1s,3s,6s -o wireframes/linear --svg
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
// The director uses every state and anchor; this gallery shows only some of them.
#[allow(dead_code)]
#[path = "../apps/linear.rs"]
mod linear;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use linear::{Screen, Status, View};
use std::process::ExitCode;

fn list<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    linear::render(ctx, &View::default())
}

fn list_hover<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = View::default();
    let hover = Some(linear::story_row_index(&view));
    linear::render(ctx, &View { hover, ..view })
}

fn open_issue<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let view = View::default();
    let hover = (t > 0.5).then(|| linear::story_row_index(&view));
    let open = kit::ease_out(t, 1.3, 1.65);
    linear::render(ctx, &View { screen: Screen::Issue, hover, open, ..view })
}

fn issue_todo<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    linear::render(ctx, &View { screen: Screen::Issue, ..View::default() })
}

fn issue_in_review<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    linear::render(
        ctx,
        &View { screen: Screen::Issue, status: Status::InReview, pr: Some(linear::STORY_PR), ..View::default() },
    )
}

fn list_in_review<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    linear::render(ctx, &View { status: Status::InReview, ..View::default() })
}

fn main() -> ExitCode {
    run(Gallery {
        app: "linear",
        chrome: Chrome::Browser { title: "Linear", color: "#5e6ad2", url: "linear.app/lumen/team/ENG/active" },
        shots: vec![
            Shot { name: "list", seconds: 2.0, draw: list },
            Shot { name: "list-hover", seconds: 2.0, draw: list_hover },
            Shot { name: "open-issue", seconds: 3.0, draw: open_issue },
            Shot { name: "issue-todo", seconds: 2.0, draw: issue_todo },
            Shot { name: "issue-in-review", seconds: 2.0, draw: issue_in_review },
            Shot { name: "list-in-review", seconds: 2.0, draw: list_in_review },
        ],
    })
}
