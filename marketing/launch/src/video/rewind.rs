//! The turn. The old day plays backwards to 9:02 that morning, and the first request
//! dissolves into the same request in Substrate.
use super::act1::Act1;
use super::act2::Act2;
use super::desktop::{self, Mode};
use crate::kit;
use fframes::{AudioMap, AudioTimestamp::*, AudioTrack, Duration, FFramesContext, Frame, Scene, Svgr};

/// Seconds the whole day takes to run backwards.
const REWIND: f32 = 2.6;
/// Seconds the old screen takes to dissolve into Substrate.
const HANDOFF: f32 = 0.8;
/// The moment of the old day the rewind lands on: the first request, just arrived.
const LAND: f32 = 2.9;

#[derive(Debug, Default)]
pub struct Rewind {
    /// The first telling, played backwards. Same script as the scene before.
    before: Act1,
    /// The second telling, for its first picture. Same script as the scene after.
    after: Act2,
}

impl Scene for Rewind {
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(REWIND + HANDOFF)
    }

    fn name(&self) -> &'static str {
        "Rewind"
    }

    fn audio(&self) -> AudioMap<'_> {
        // A tape winding back for as long as the day runs back.
        AudioMap::from(vec![AudioTrack::new("rewind.wav", Second(0.0)..Second(REWIND)).gain_db(-15.0).fade_in(0.05).fade_out(0.1).rate(1.06)])
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        let end = self.before.seconds();
        // Slow start, fast middle, soft landing: like a tape.
        let p = kit::span(t, 0.0, REWIND);
        let eased = p * p * (3.0 - 2.0 * p);
        let moment = end + (LAND - end) * eased;
        let handoff = kit::smooth(t, REWIND, REWIND + HANDOFF);
        let rewinding = p < 1.0;

        let mode = if handoff > 0.0 { Mode::Substrate } else { Mode::Rewind };
        let old_time = self.before.minutes(moment);
        let minutes = old_time + (self.after.minutes(0.0) - old_time) * kit::smooth(p, 0.86, 1.0);
        // The pill opens to say "rewind", and stays open as the new telling begins.
        let label = kit::smooth(t, 0.0, 0.3);

        fframes::svgr!(<g>
            {(handoff < 1.0).then(|| self.before.frame_at(ctx, moment))}
            {desktop::rewind_streaks(if rewinding { kit::span(t, 0.0, 0.2) * (1.0 - kit::span(t, REWIND - 0.25, REWIND)) } else { 0.0 }, t * 3.0)}
            {(handoff > 0.0).then(|| fframes::svgr!(<g opacity={handoff}>{self.after.still(ctx, 0.0)}</g>))}
            {desktop::hud(ctx, minutes, mode, 1.0 - kit::smooth(t, 0.0, 0.25) + handoff, label)}
            {super::clock::replay(minutes, t, handoff)}
        </g>)
    }
}
