//! Gallery for Substrate Mail:
//!   cargo build --release --bin wf_substrate_mail
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/substrate/shell.rs"]
mod shell;
#[allow(dead_code)]
#[path = "../apps/substrate/mail.rs"]
mod mail;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use mail::View;
use shell::{App, Dot, Shell};
use std::process::ExitCode;

fn mail_shell() -> Shell {
    Shell {
        active: App::Mail,
        dots: vec![(App::Messages, Dot::Unread), (App::Agents, Dot::NeedsYou)],
        inbox_dot: Some(Dot::Unread),
        search: String::new(),
        highlight: Vec::new(),
    }
}

fn draw<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={kit::SANS}>
        {shell::frame(ctx, &mail_shell())}
        {mail::page(ctx, view)}
    </g>)
}

fn shot_inbox<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    draw(ctx, &View::story())
}

fn shot_filter<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let v = View {
        filter: kit::typed("northwind", kit::span(t, 0.2, 1.0)).to_owned(),
        filtered: kit::smooth(t, 1.1, 1.8),
        selected: if t >= 2.0 { Some(mail::STORY_FILTERED_INDEX) } else { None },
        open: kit::ease_out(t, 2.1, 2.7),
        ..View::story()
    };
    draw(ctx, &v)
}

fn shot_agent_reading<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let v = View { agent_reading: kit::span(t, 0.3, 3.0), linked: kit::smooth(t, 2.8, 3.8), ..View::filtered() };
    draw(ctx, &v)
}

fn shot_thread<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    draw(ctx, &View::filtered())
}

fn with_sheet<'a>(ctx: &FFramesContext<'a, '_>, view: &View) -> Svgr<'a> {
    fframes::svgr!(<g font-family={kit::SANS}>
        {draw(ctx, &View::filtered())}
        {shell::sheet(ctx, "Email", 1.0, mail::sheet_body(ctx, view))}
    </g>)
}

fn shot_sheet<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    with_sheet(ctx, &View::filtered())
}

fn shot_sheet_agent<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let v = View {
        agent_reading: kit::span(t, 0.2, 2.2),
        date_flash: kit::smooth(t, 1.9, 2.2),
        linked: kit::smooth(t, 2.3, 3.3),
        ..View::filtered()
    };
    with_sheet(ctx, &v)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "substrate-mail",
        chrome: Chrome::Full,
        shots: vec![
            Shot { name: "inbox", seconds: 2.0, draw: shot_inbox },
            Shot { name: "filter", seconds: 3.5, draw: shot_filter },
            Shot { name: "agent-reading", seconds: 4.0, draw: shot_agent_reading },
            Shot { name: "thread", seconds: 2.0, draw: shot_thread },
            Shot { name: "sheet", seconds: 2.0, draw: shot_sheet },
            Shot { name: "sheet-agent", seconds: 3.5, draw: shot_sheet_agent },
        ],
    })
}
