//! Gallery for the Google Calendar wireframe:
//!   cargo run --release --bin wf_gcal -- frame 1s,5s,6.5s -o wireframes/gcal --svg
// The app module is compiled into this binary so that a broken app cannot break the
// library. `kit` and `cast` are re-exported under the same paths the library uses.
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
// The anchor functions are for the video director, not for this gallery.
#[allow(dead_code)]
#[path = "../apps/gcal.rs"]
mod gcal;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;

fn week<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    gcal::render(ctx, &gcal::View::default())
}

fn drag<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let lift = kit::ease_out(t, 0.6, 0.85);
    let drop = kit::ease_out(t, 2.45, 2.7);
    let view = gcal::View {
        review_start: 13.0 + 2.0 * kit::smooth(t, 0.9, 2.35),
        dragging: lift * (1.0 - drop),
        hover_review: t >= 0.3,
        toast: kit::ease_out(t, 2.75, 3.15),
    };
    gcal::render(ctx, &view)
}

fn moved<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    gcal::render(ctx, &gcal::View { review_start: 15.0, toast: 1.0, ..gcal::View::default() })
}

fn main() -> ExitCode {
    run(Gallery {
        app: "gcal",
        chrome: Chrome::Browser { title: "Google Calendar", color: "#4285f4", url: "calendar.google.com/calendar/u/0/r/week" },
        shots: vec![
            Shot { name: "week", seconds: 2.0, draw: week },
            Shot { name: "drag", seconds: 3.5, draw: drag },
            Shot { name: "moved", seconds: 2.0, draw: moved },
        ],
    })
}
