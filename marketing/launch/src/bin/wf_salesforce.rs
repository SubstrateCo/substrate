//! Gallery for the Salesforce wireframe:
//!   cargo build --release --bin wf_salesforce
//!   wf_salesforce frame 1s,4s,7s,9s -o wireframes/salesforce --svg
// The app module is compiled into this binary so that a broken app cannot break the
// library. `kit` and `cast` are re-exported under the same paths the library uses.
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
// The gallery does not use every anchor the director needs.
#[allow(dead_code)]
#[path = "../apps/salesforce.rs"]
mod salesforce;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use salesforce::View;
use std::process::ExitCode;

fn negotiation<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    salesforce::render(ctx, &View::story())
}

/// The page with a pointer whose tip is at `at` (checks the anchor points).
fn with_cursor<'a>(page: Svgr<'a>, at: Option<(f32, f32)>) -> Svgr<'a> {
    fframes::svgr!(<g>{page}{at.map(|(x, y)| kit::cursor(x, y))}</g>)
}

fn lerp(a: (f32, f32), b: (f32, f32), p: f32) -> (f32, f32) {
    (a.0 + (b.0 - a.0) * p, a.1 + (b.1 - a.1) * p)
}

fn edit_amount<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut view = View::story();
    if t >= 0.6 {
        view.amount_editing = true;
        // The old value stays a moment, then is replaced by the typed one.
        if t >= 1.1 {
            view.amount = kit::typed("$48,000", kit::span(t, 1.2, 2.4)).to_owned();
        }
    }
    let cursor = if t < 1.0 {
        Some(lerp((560.0, 470.0), salesforce::AMOUNT_PENCIL, kit::smooth(t, 0.0, 0.5)))
    } else if (2.5..3.2).contains(&t) {
        Some(lerp((420.0, 400.0), salesforce::SAVE_BUTTON, kit::smooth(t, 2.5, 2.9)))
    } else {
        None
    };
    with_cursor(salesforce::render(ctx, &view), cursor)
}

fn mark_complete<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut view = View::story();
    view.amount = "$48,000".to_owned();
    view.hover_complete = (0.4..1.9).contains(&t);
    if t < 1.5 {
        view.stage_anim = kit::smooth(t, 0.8, 1.5);
    } else {
        view.stage = 4;
        view.stage_anim = kit::smooth(t, 1.5, 2.0);
        view.won = t >= 2.0;
    }
    view.toast = kit::ease_out(t, 2.0, 2.4);
    let cursor = (t < 2.0).then(|| lerp((700.0, 330.0), salesforce::COMPLETE_BUTTON, kit::smooth(t, 0.0, 0.4)));
    with_cursor(salesforce::render(ctx, &view), cursor)
}

fn closed_won<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut view = View::story();
    view.amount = "$48,000".to_owned();
    view.stage = 4;
    view.won = true;
    view.toast = 1.0;
    salesforce::render(ctx, &view)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "salesforce",
        chrome: Chrome::Browser { title: "Salesforce", color: "#00a1e0", url: "lumen.lightning.force.com/lightning/r/Opportunity/view" },
        shots: vec![
            Shot { name: "negotiation", seconds: 2.0, draw: negotiation },
            Shot { name: "edit-amount", seconds: 3.5, draw: edit_amount },
            Shot { name: "mark-complete", seconds: 3.0, draw: mark_complete },
            Shot { name: "closed-won", seconds: 2.0, draw: closed_won },
        ],
    })
}
