//! Gallery for the Gmail wireframe:
//!   cargo run --release --bin wf_gmail -- frame 1s -o wireframes/gmail --svg
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
// The anchors are for the video director, not the gallery.
#[allow(dead_code)]
#[path = "../apps/gmail.rs"]
mod gmail;

use fframes::{FFramesContext, Svgr};
use gmail::{Screen, View};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;

fn inbox<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    gmail::render(ctx, &View::default())
}

fn search_typing<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let query = gmail::story_query();
    let view = View {
        screen: Screen::Search,
        query: kit::typed(&query, kit::span(t, 0.5, 1.7)).to_owned(),
        search_focus: t >= 0.3,
        results: kit::span(t, 2.0, 3.1),
        ..View::default()
    };
    gmail::render(ctx, &view)
}

fn search_results<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = View { screen: Screen::Search, query: gmail::story_query(), results: 1.0, hover: Some(0), ..View::default() };
    gmail::render(ctx, &view)
}

fn thread<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = View { screen: Screen::Thread, query: gmail::story_query(), open: 1.0, ..View::default() };
    gmail::render(ctx, &view)
}

fn new_mail<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let steps = gmail::NEW_MAX as f32;
    // One mail every 0.6 s, each sliding in over 0.35 s.
    let mut arrived = 0.0;
    for k in 0..gmail::NEW_MAX {
        arrived += kit::ease_out(t, 0.4 + k as f32 * 0.6, 0.75 + k as f32 * 0.6);
    }
    let view = View { new_rows: arrived.min(steps), unread: 12 + arrived.round() as u32, ..View::default() };
    gmail::render(ctx, &view)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "gmail",
        chrome: Chrome::Browser { title: "Inbox - Gmail", color: "#ea4335", url: "mail.google.com/mail/u/0/#inbox" },
        shots: vec![
            Shot { name: "inbox", seconds: 2.0, draw: inbox },
            Shot { name: "search-typing", seconds: 3.5, draw: search_typing },
            Shot { name: "search-results", seconds: 2.0, draw: search_results },
            Shot { name: "thread", seconds: 2.0, draw: thread },
            Shot { name: "new-mail", seconds: 3.0, draw: new_mail },
        ],
    })
}
