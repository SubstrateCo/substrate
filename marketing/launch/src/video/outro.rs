//! End card at the end of the second workday.
use super::act2::Act2;
use crate::apps::substrate::shell;
use crate::kit::{self, REGULAR, SANS, SEMIBOLD};
use fframes::{AudioMap, Duration, FFramesContext, Frame, Scene, Svgr};

const SECONDS: f32 = 5.6;
/// When the name appears.
const NAME_AT: f32 = 0.7;
const WORKSPACE_AT: f32 = 2.6;

#[derive(Debug, Default)]
pub struct Outro {
    /// The second telling, for its last picture.
    after: Act2,
}

impl Scene for Outro {
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(SECONDS)
    }

    fn name(&self) -> &'static str {
        "Outro"
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::from(super::script::tracks(&[
            (NAME_AT, super::script::Sound::Swish),
            (WORKSPACE_AT, super::script::Sound::Chime),
        ], true))
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        let fade = kit::smooth(t, 0.0, 0.9);
        let name_in = kit::ease_out(t, NAME_AT, NAME_AT + 0.7);
        let line_in = kit::ease_out(t, NAME_AT + 0.5, NAME_AT + 1.1);
        let workspace_in = kit::ease_out(t, WORKSPACE_AT, WORKSPACE_AT + 0.7);

        let minutes = self.after.minutes(self.after.seconds());

        fframes::svgr!(<g>
            {super::clock::stage(minutes, t / SECONDS)}
            {(fade < 1.0).then(|| fframes::svgr!(<g opacity={1.0 - fade}>{self.after.still(ctx, self.after.seconds())}</g>))}
            <g opacity={name_in} transform={format!("translate(168 {})", 380.0 + (1.0 - name_in) * 30.0)}>
                {shell::logo_mark(0.0, 0.0, 122.0)}
                <text x="150" y="108" font-family={SANS} font-weight={SEMIBOLD} font-size="136" letter-spacing="-5" fill="#f4f8ff">"Substrate"</text>
            </g>
            <text x="168" y="608" font-family={SANS} font-weight={REGULAR} font-size="52" fill="#e3eeff" opacity={line_in}
                transform={format!("translate(0 {})", (1.0 - line_in) * 18.0)}>"Your team and your agents"</text>
            <text x="168" y="676" font-family={SANS} font-weight={SEMIBOLD} font-size="52" fill="#89c4ff" opacity={workspace_in}
                transform={format!("translate({} 0)", (1.0 - workspace_in) * 26.0)}>"in one workspace."</text>
        </g>)
    }
}
