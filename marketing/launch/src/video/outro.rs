//! The end card. The day in Substrate fades, then the name, the line, and one callback.
use super::act2::Act2;
use crate::apps::substrate::shell;
use crate::kit::{self, REGULAR, SANS, SEMIBOLD};
use fframes::{AudioMap, Duration, FFramesContext, Frame, Scene, Svgr};

const SECONDS: f32 = 5.6;
/// When the name appears.
const NAME_AT: f32 = 0.7;
/// When the last line appears: the dinner from the first telling.
const DINNER_AT: f32 = 2.6;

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
        AudioMap::none()
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        // The resting window stays faintly behind the name.
        let fade = kit::smooth(t, 0.0, 0.9);
        let name_in = kit::ease_out(t, NAME_AT, NAME_AT + 0.7);
        let line_in = kit::ease_out(t, NAME_AT + 0.5, NAME_AT + 1.1);
        let dinner_in = kit::ease_out(t, DINNER_AT, DINNER_AT + 0.7);

        let word = "Substrate";
        let word_w = kit::tw(ctx, word, 150.0, SEMIBOLD) - 4.5 * word.len() as f32;
        let mark = 132.0;
        let total = mark + 44.0 + word_w;
        let left = 960.0 - total / 2.0;

        fframes::svgr!(<g>
            <rect width="1920" height="1080" fill="#08090a" />
            <g opacity={(1.0 - fade * 0.9) * 0.78}>{self.after.still(ctx, self.after.seconds())}</g>
            <g opacity={name_in} transform={format!("translate(0 {})", (1.0 - name_in) * 30.0)}>
                {shell::logo_mark(left, 490.0 - mark / 2.0 - 46.0, mark)}
                <text x={left + mark + 44.0} y="496" font-family={SANS} font-weight={SEMIBOLD} font-size="150" letter-spacing="-4.5" fill="#f4f5f6">{word}</text>
            </g>
            <text x="960" y="618" text-anchor="middle" font-family={SANS} font-weight={REGULAR} font-size="54" fill="#a9adb2" opacity={line_in}
                transform={format!("translate(0 {})", (1.0 - line_in) * 18.0)}>"Where you work."</text>
            <text x="960" y="706" text-anchor="middle" font-family={SANS} font-weight={REGULAR} font-size="40" fill="#7aaeef" opacity={dinner_in}
                transform={format!("translate(0 {})", (1.0 - dinner_in) * 14.0)}>"Dinner's at 6:30."</text>
        </g>)
    }
}
