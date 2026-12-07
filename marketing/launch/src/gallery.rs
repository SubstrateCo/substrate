//! Wireframe gallery: shows one app's states ("shots") one after another, so each
//! wireframe can be reviewed and exported as PNG and SVG on its own.
//!
//! Each shot lasts `seconds` and receives `t`, the seconds since the shot started, so a
//! shot can also demonstrate an animated state (typing, a row sliding in).
use crate::kit::{self, Tab};
use crate::run_cli;
use fframes::{AudioMap, Color, Duration, FFramesContext, Frame, Svgr, Video};
use std::process::ExitCode;

/// Draws one state of an app at local time `t`.
pub type Draw = for<'a, 'b, 'c> fn(&'b FFramesContext<'a, 'c>, f32) -> Svgr<'a>;

#[derive(Debug, Clone, Copy)]
pub struct Shot {
    pub name: &'static str,
    pub seconds: f32,
    pub draw: Draw,
}

#[derive(Debug, Clone, Copy)]
pub enum Chrome {
    /// A web app: the shot draws the page (`PAGE_W` x `PAGE_H`) and the gallery adds the
    /// browser chrome with this tab title, favicon color and address.
    Browser { title: &'static str, color: &'static str, url: &'static str },
    /// A native app: the shot draws the whole window (`WIN_W` x `WIN_H`).
    Native,
    /// Substrate: the shot draws `SUB_W` x `SUB_H`, shown edge to edge at 1.6x.
    Full,
}

#[derive(Debug)]
pub struct Gallery {
    pub app: &'static str,
    pub chrome: Chrome,
    pub shots: Vec<Shot>,
}

impl Gallery {
    fn shot_at(&self, seconds: f32) -> (usize, &Shot, f32) {
        let mut start = 0.0;
        for (index, shot) in self.shots.iter().enumerate() {
            if seconds < start + shot.seconds || index + 1 == self.shots.len() {
                return (index, shot, seconds - start);
            }
            start += shot.seconds;
        }
        unreachable!("a gallery has at least one shot")
    }
}

impl Video for Gallery {
    const FPS: usize = 30;
    const WIDTH: usize = crate::WIDTH;
    const HEIGHT: usize = crate::HEIGHT;
    const BACKGROUND_COLOR: Color = Color::BLACK;

    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(self.shots.iter().map(|shot| shot.seconds).sum())
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::none()
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let (index, shot, t) = self.shot_at(frame.seconds());
        let body = (shot.draw)(ctx, t);
        if matches!(self.chrome, Chrome::Full) {
            return fframes::svgr!(
                <svg xmlns="http://www.w3.org/2000/svg" width={crate::WIDTH} height={crate::HEIGHT} viewBox="0 0 1920 1080">
                    <rect width="1920" height="1080" fill="#08090a" />
                    <g transform="scale(1.6)">{body}</g>
                </svg>
            );
        }
        let content = match self.chrome {
            Chrome::Browser { title, color, url } => {
                let tabs = [Tab { title, color, unread: 0 }];
                fframes::svgr!(<g>
                    {kit::browser_chrome(ctx, &tabs, 0, url)}
                    <g transform={format!("translate(0 {})", kit::BROWSER_CHROME_H)}>{body}</g>
                </g>)
            }
            Chrome::Native | Chrome::Full => body,
        };
        let label = format!("{} / {:02} {}   t={:.2}s", self.app, index + 1, shot.name, t);
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={crate::WIDTH} height={crate::HEIGHT} viewBox="0 0 1920 1080">
                <rect width="1920" height="1080" fill="#08090a" />
                <g transform="translate(160 70) scale(1.6)">{kit::window("gallery", content)}</g>
                <text x="160" y="1042" font-family={kit::MONO} font-weight={kit::REGULAR} font-size="24" fill="#6b6f74">{label}</text>
            </svg>
        )
    }
}

/// Runs the fframes command line (`frame`, `strip`, `inspect`, `preview`, ...) for a gallery.
pub fn run(gallery: Gallery) -> ExitCode {
    assert!(!gallery.shots.is_empty(), "a gallery needs at least one shot");
    let media = crate::media();
    run_cli(&gallery, &media)
}
