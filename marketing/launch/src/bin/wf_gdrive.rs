//! Gallery for the Google Drive wireframe:
//!   cargo run --release --bin wf_gdrive -- frame 1s,5s -o wireframes/gdrive --svg
// The app module is compiled into this binary so that a broken app cannot break the
// library. `kit` and `cast` are re-exported under the same paths the library uses.
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/gdrive.rs"]
mod gdrive;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;

const QUERY: &str = "onboarding";

fn my_drive<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    gdrive::render(ctx, &gdrive::View::default())
}

fn search_typing<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let view = gdrive::View {
        query: kit::typed(QUERY, kit::span(t, 0.6, 1.8)).to_owned(),
        search_focus: t >= 0.3,
        results: kit::span(t, 2.1, 2.9),
        ..gdrive::View::default()
    };
    gdrive::render(ctx, &view)
}

fn results_hover<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = gdrive::View { query: QUERY.to_owned(), results: 1.0, hover: Some(0), ..gdrive::View::default() };
    gdrive::render(ctx, &view)
}

fn link_copied<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let view = gdrive::View {
        query: QUERY.to_owned(),
        results: 1.0,
        hover: Some(0),
        selected: (t >= 0.6).then_some(0),
        toast: kit::ease_out(t, 1.4, 1.8),
        ..gdrive::View::default()
    };
    gdrive::render(ctx, &view)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "gdrive",
        chrome: Chrome::Browser { title: "My Drive - Google Drive", color: "#fbbc04", url: "drive.google.com/drive/u/0/my-drive" },
        shots: vec![
            Shot { name: "my-drive", seconds: 2.0, draw: my_drive },
            Shot { name: "search-typing", seconds: 3.5, draw: search_typing },
            Shot { name: "results-hover", seconds: 2.0, draw: results_hover },
            Shot { name: "link-copied", seconds: 3.0, draw: link_copied },
        ],
    })
}
