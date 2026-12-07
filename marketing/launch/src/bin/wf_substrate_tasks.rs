//! Gallery for the Substrate Tasks page:
//!   cargo build --release --bin wf_substrate_tasks
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/tasks.rs"]
mod tasks;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use shell::{App, Shell, TaskStatus};
use std::process::ExitCode;

fn tasks_shell() -> Shell {
    Shell::new(App::Tasks)
}

fn board_page<'a>(ctx: &FFramesContext<'a, '_>, view: &tasks::View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &tasks_shell())}
        {tasks::page(ctx, view)}
    </g>)
}

fn sheet_page<'a>(ctx: &FFramesContext<'a, '_>, view: &tasks::View) -> Svgr<'a> {
    let board_view = tasks::View { selected: true, ..view.clone() };
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &tasks_shell())}
        {tasks::page(ctx, &board_view)}
        {shell::sheet(ctx, "Task", 1.0, tasks::sheet_body(ctx, view))}
    </g>)
}

fn shot_board<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    board_page(ctx, &tasks::View::story())
}

fn shot_agent_moves<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let view = tasks::View {
        agent_on_card: kit::span(t, 0.2, 0.8),
        move_anim: kit::span(t, 1.1, 2.5),
        flash: kit::span(t, 2.5, 2.7) * (1.0 - kit::span(t, 2.8, 3.7)),
        ..tasks::View::story()
    };
    board_page(ctx, &view)
}

fn shot_board_in_review<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    board_page(ctx, &tasks::View { status: TaskStatus::InReview, ..tasks::View::story() })
}

fn shot_sheet_in_progress<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    sheet_page(ctx, &tasks::View::story())
}

fn shot_sheet_agent_working<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let switched = t >= 2.3;
    let view = tasks::View {
        status: if switched { TaskStatus::InReview } else { TaskStatus::InProgress },
        agent_working: kit::span(t, 0.2, 0.6) * (1.0 - kit::span(t, 2.4, 2.8)),
        subtasks_done: 2.0 + kit::span(t, 1.0, 1.6),
        status_flash: if switched { 1.0 - kit::span(t, 2.5, 3.4) } else { 0.0 },
        discussion: kit::span(t, 2.8, 3.4),
        ..tasks::View::story()
    };
    sheet_page(ctx, &view)
}

fn shot_sheet_in_review<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let view = tasks::View { status: TaskStatus::InReview, subtasks_done: 3.0, discussion: 1.0, ..tasks::View::story() };
    sheet_page(ctx, &view)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-tasks",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "board", seconds: 2.0, draw: shot_board },
            Shot { name: "agent-moves-card", seconds: 4.0, draw: shot_agent_moves },
            Shot { name: "board-in-review", seconds: 2.0, draw: shot_board_in_review },
            Shot { name: "sheet-in-progress", seconds: 2.0, draw: shot_sheet_in_progress },
            Shot { name: "sheet-agent-working", seconds: 4.0, draw: shot_sheet_agent_working },
            Shot { name: "sheet-in-review", seconds: 2.0, draw: shot_sheet_in_review },
        ],
    })
}
