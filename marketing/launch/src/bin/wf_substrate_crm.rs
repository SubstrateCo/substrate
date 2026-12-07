//! Gallery for the Substrate CRM page (Deals pipeline and Deal sheet):
//!   cargo build --release --bin wf_substrate_crm
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/crm.rs"]
mod crm;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;

fn scene<'a>(ctx: &FFramesContext<'a, '_>, view: &crm::View, sheet: Option<&crm::SheetView>) -> Svgr<'a> {
    let sheet_svg = sheet.map(|s| shell::sheet(ctx, "Deal", 1.0, crm::sheet_body(ctx, s)));
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &shell::Shell::new(shell::App::Crm))}
        {crm::page(ctx, view)}
        {sheet_svg}
    </g>)
}

fn shot_pipeline<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &crm::View::story(), None)
}

fn shot_agent_moves<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let changed = t >= 1.0;
    let view = crm::View {
        amount: if changed { crm::AMOUNT_AFTER } else { crm::AMOUNT_BEFORE }.to_owned(),
        amount_flash: if changed { 1.0 - kit::span(t, 1.0, 1.7) } else { 0.0 },
        agent_on_card: kit::smooth(t, 0.1, 0.6) * (1.0 - kit::smooth(t, 3.3, 3.8)),
        move_anim: kit::span(t, 1.7, 2.9),
        won: t >= 2.9,
        flash: kit::span(t, 2.8, 2.95) * (1.0 - kit::span(t, 2.95, 3.7)),
    };
    scene(ctx, &view, None)
}

fn shot_pipeline_won<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &crm::View::won(), None)
}

fn shot_sheet_negotiation<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &crm::View::story(), Some(&crm::SheetView::story()))
}

fn shot_sheet_agent<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let changed = t >= 1.0;
    let amount = if changed { crm::AMOUNT_AFTER } else { crm::AMOUNT_BEFORE }.to_owned();
    let stage_anim = kit::span(t, 1.8, 2.6);
    let won = t >= 2.6;
    let sheet = crm::SheetView {
        stage: crm::FROM_STAGE,
        stage_anim,
        won,
        amount: amount.clone(),
        amount_flash: if changed { 1.0 - kit::span(t, 1.0, 1.7) } else { 0.0 },
        stage_flash: kit::span(t, 2.1, 2.2) * (1.0 - kit::span(t, 2.2, 2.9)),
        agent_working: kit::smooth(t, 0.1, 0.5) * (1.0 - kit::smooth(t, 3.3, 3.8)),
        discussion: kit::smooth(t, 2.8, 3.3),
    };
    let page = crm::View { amount, move_anim: stage_anim, won, ..crm::View::story() };
    scene(ctx, &page, Some(&sheet))
}

fn shot_sheet_won<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    scene(ctx, &crm::View::won(), Some(&crm::SheetView::won()))
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-crm",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "pipeline", seconds: 2.0, draw: shot_pipeline },
            Shot { name: "agent-moves-deal", seconds: 4.0, draw: shot_agent_moves },
            Shot { name: "pipeline-won", seconds: 2.0, draw: shot_pipeline_won },
            Shot { name: "sheet-negotiation", seconds: 2.0, draw: shot_sheet_negotiation },
            Shot { name: "sheet-agent-working", seconds: 4.0, draw: shot_sheet_agent },
            Shot { name: "sheet-won", seconds: 2.0, draw: shot_sheet_won },
        ],
    })
}
