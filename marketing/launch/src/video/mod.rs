//! The launch video: scenes in order.
//!
//! The same day is told twice. `act1` is the old way and ends in a loss. `rewind` plays
//! it backwards to 9:02 and dissolves into Substrate. `act2` is the same day again.
//! `outro` is the end card.
use fframes::{AudioMap, Color, Duration, FFramesContext, Frame, Scene, Scenes, Svgr, Video};

pub mod act1;
pub mod act2;
mod clock;
pub mod desktop;
pub mod outro;
pub mod rewind;
pub mod script;

#[derive(Debug, Default)]
pub struct LaunchVideo {
    pub act1: act1::Act1,
    pub rewind: rewind::Rewind,
    pub act2: act2::Act2,
    pub outro: outro::Outro,
}

impl Video for LaunchVideo {
    const FPS: usize = 30;
    const WIDTH: usize = crate::WIDTH;
    const HEIGHT: usize = crate::HEIGHT;
    const BACKGROUND_COLOR: Color = Color::BLACK;

    fn duration(&self) -> Duration<'_> {
        Duration::Auto
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::none()
    }

    fn define_scenes(&self) -> Scenes<'_> {
        Scenes::from(vec![&self.act1 as &dyn Scene, &self.rewind, &self.act2, &self.outro])
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={crate::WIDTH} height={crate::HEIGHT} viewBox="0 0 1920 1080">
                <rect width="1920" height="1080" fill="#07080a" />
                {ctx.render_scenes(&frame)}
            </svg>
        )
    }
}
