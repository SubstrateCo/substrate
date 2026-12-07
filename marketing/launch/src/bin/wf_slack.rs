//! Gallery for the Slack wireframe:
//!   cargo build --release --bin wf_slack; wf_slack frame 1s -o wireframes/slack --svg
mod kit {
    pub use launch::kit::*;
}
mod cast {
    pub use launch::cast::*;
}
#[path = "../apps/slack.rs"]
#[allow(dead_code)] // anchor helpers are for the video director
mod slack;

use fframes::{FFramesContext, Svgr};
use launch::gallery::{Chrome, Gallery, Shot, run};
use std::process::ExitCode;

/// Pile-up badges after `k` of the five pile-up messages arrived.
fn pile_badges(view: &mut slack::View, k: u32) {
    view.channel_unread = vec![("general", k), ("eng", 2 + k), ("sales", (k + 1) / 2)];
    view.dm_unread = vec![(cast::ENGINEER, 1 + u32::from(k >= 3))];
    if k >= 2 {
        view.dm_unread.push((cast::SALES, 1));
    }
    if k >= 4 {
        view.dm_unread.push((cast::ACCOUNTANT, 1));
    }
    view.rail_activity_badge = 3 + 2 * k;
}

fn first_message<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    slack::render(ctx, &slack::View::story_upto(1))
}

fn message_arrives<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut view = slack::View::story_upto(1);
    let mut next = slack::story_messages()[3].clone();
    next.enter = kit::span(t, 1.5, 2.1);
    next.highlight = 1.0 - kit::smooth(t, 2.2, 3.0);
    view.messages.push(next);
    view.typing = Some(cast::SALES);
    view.typing_show = kit::smooth(t, 0.3, 0.6) * (1.0 - kit::smooth(t, 1.4, 1.6));
    slack::render(ctx, &view)
}

fn typing_reply<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut view = slack::View::story_upto(1);
    let reply = slack::story_messages()[1].text.clone();
    view.draft = kit::typed(&reply, kit::span(t, 0.5, 2.6)).to_owned();
    view.caret = t < 2.6 || (t * 2.0).fract() < 0.55;
    slack::render(ctx, &view)
}

fn conversation<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    slack::render(ctx, &slack::View::story_upto(7))
}

fn pile_up<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut view = slack::View::story_upto(12);
    view.new_divider_before = Some(7);
    pile_badges(&mut view, 5);
    slack::render(ctx, &view)
}

fn pile_up_animated<'a>(ctx: &FFramesContext<'a, '_>, t: f32) -> Svgr<'a> {
    let mut view = slack::View::story_upto(12);
    view.new_divider_before = Some(7);
    let starts = [0.2, 1.2, 2.0, 2.6, 3.05];
    let mut arrived = 0;
    for (i, start) in starts.iter().enumerate() {
        let message = &mut view.messages[7 + i];
        message.enter = kit::span(t, *start, start + 0.5);
        message.highlight = 1.0 - kit::smooth(t, start + 0.5, start + 1.6);
        if t >= start + 0.25 {
            arrived += 1;
        }
    }
    pile_badges(&mut view, arrived);
    slack::render(ctx, &view)
}

fn announcement<'a>(ctx: &FFramesContext<'a, '_>, _t: f32) -> Svgr<'a> {
    let mut view = slack::View::story_upto(13);
    pile_badges(&mut view, 5);
    slack::render(ctx, &view)
}

fn main() -> ExitCode {
    run(Gallery {
        app: "slack",
        chrome: Chrome::Browser { title: "Slack", color: "#e01e5a", url: "app.slack.com/client/lumen/team" },
        shots: vec![
            Shot { name: "first-message", seconds: 2.0, draw: first_message },
            Shot { name: "message-arrives", seconds: 3.0, draw: message_arrives },
            Shot { name: "typing-reply", seconds: 3.5, draw: typing_reply },
            Shot { name: "conversation", seconds: 2.0, draw: conversation },
            Shot { name: "pile-up", seconds: 2.0, draw: pile_up },
            Shot { name: "pile-up-animated", seconds: 4.0, draw: pile_up_animated },
            Shot { name: "announcement", seconds: 2.0, draw: announcement },
        ],
    })
}
