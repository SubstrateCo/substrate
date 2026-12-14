use fframes::{
    AudioMap, AudioTimestamp::*, AudioTrack, Duration, FFramesContext, Frame, Scenes, Shader,
    ShaderUniforms, Svgr, Video, svgr,
};
use launch::kit::smooth;

#[derive(Debug)]
struct Forces(Shader);

fn cut(t: f32) -> (f32, f32) {
    if t < 3. {
        return (0., t);
    }
    for (i, at) in [3., 3.46, 3.86, 4.21, 4.51, 4.76, 4.96, 5.12, 5.25, 5.42]
        .windows(2)
        .enumerate()
    {
        if t < at[1] {
            return ([4., 1., 3., 6., 4., 1., 3., 6., 0.][i], t - at[0] + 1.6);
        }
    }
    match t as i32 {
        6..=35 => ((t / 6.).floor(), t % 6.),
        36..=38 => (3., t - 33.),
        39..=44 => (6., t - 39.),
        45..=47 => (3., (t - 45.) * 0.13),
        48..=50 => (2., (t - 48.) * 1.7 + 1.2),
        _ => (0., 0.),
    }
}
fn serif(y: f32, size: f32, s: &str) -> Svgr<'static> {
    svgr!(<text x="960" y={y} fill="#fff9ea" font-family="EB Garamond" font-size={size} font-weight="400" text-anchor="middle" letter-spacing={-0.017*size}>{s.to_owned()}</text>)
}
fn small(y: f32, s: &str) -> Svgr<'static> {
    svgr!(<text x="960" y={y} fill="#f8e5c5" font-family="Geist" font-weight="500" font-size="34" letter-spacing="6" text-anchor="middle">{s.to_owned()}</text>)
}
fn caption(t: f32) -> Svgr<'static> {
    if t < 3. {
        let words = ["One", "universe.", "Four", "forces."];
        return svgr!(<g>{serif(585.,158.,words[(t/0.75) as usize])}</g>);
    }
    if t < 6. {
        return Svgr::empty();
    }
    if t >= 51. {
        return svgr!(<g opacity={smooth(t,51.,51.42)}>
            {serif(545.,109.,"Open AI Lab Workspaces")}
            <g opacity={smooth(t,51.57,52.18)}>{small(643.,"POWERED BY SUBSTRATE")}</g>
        </g>);
    }
    let (start, len, label, phrase) = match t as i32 {
        6..=8 => (6., 3., "I    /    GRAVITY", "It pulled gas into stars."),
        9..=11 => (
            9.,
            3.,
            "I    /    GRAVITY",
            "Some collapsed into black holes.",
        ),
        12..=17 => (
            12.,
            6.,
            "II    /    ELECTROMAGNETISM",
            "Starlight crossed space to reach Earth.",
        ),
        18..=23 => (
            18.,
            6.,
            "III    /    THE STRONG FORCE",
            "Inside every proton, it binds quarks.",
        ),
        24..=29 => (
            24.,
            6.,
            "IV    /    THE WEAK FORCE",
            "It lets our Sun turn protons into neutrons.",
        ),
        30..=35 => (
            30.,
            6.,
            "1960s    /    ELECTROWEAK THEORY",
            "One theory united two forces.",
        ),
        36..=38 => (
            36.,
            3.,
            "GRAND UNIFICATION",
            "Can the strong force join them?",
        ),
        39..=41 => (39., 3., "ONE PREDICTION", "A proton could decay."),
        42..=44 => (42., 3., "DEEP UNDERGROUND", "We built detectors to watch."),
        45..=47 => (45., 3., "", "No one has seen it happen."),
        _ => (48., 3., "", "Help us find out why."),
    };
    let u = t - start;
    let opacity = smooth(u, 0., 0.39) * (1. - smooth(u, len - 0.4, len));
    svgr!(<g opacity={opacity}>
        {small(789.,label)}
        <g opacity={smooth(u,0.14,0.58)}>{serif(889.,79.,phrase)}</g>
        {if start==30.{svgr!(<g>{small(206.,"ELECTROMAGNETIC    +    WEAK")}</g>)}else{Svgr::empty()}}
    </g>)
}
impl Video for Forces {
    const FPS: usize = 30;
    const WIDTH: usize = 1920;
    const HEIGHT: usize = 1080;
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(55.)
    }
    fn define_scenes(&self) -> Scenes<'_> {
        Scenes::from(Vec::<&dyn fframes::Scene>::new())
    }
    fn audio(&self) -> AudioMap<'_> {
        AudioMap::from([AudioTrack::new("field.wav", Second(0.)..Eof)
            .gain_db(-1.)
            .fade_out(1.9)])
    }
    fn render_frame<'a>(&'a self, f: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = f.seconds();
        let (shot, clock) = cut(t);
        let (Some(earth), Some(cloud)) = (ctx.get_image("terra.jpg"), ctx.get_image("vapour.png"))
        else {
            return Svgr::empty();
        };
        let img = self.0.draw(
            &f,
            ShaderUniforms::new()
                .float("shot", shot)
                .float("clock", clock)
                .image("earth", earth)
                .image("vapour", cloud),
        );
        let show = if (5.42..6.).contains(&t) || t >= 51. {
            0.
        } else if t < 3. {
            0.55
        } else if (45.0..48.).contains(&t) {
            0.37
        } else {
            1.
        };
        svgr!(<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
            <defs><linearGradient id="fall" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="#010206" stop-opacity="0"/>
                <stop offset="0.64" stop-color="#010206" stop-opacity="0.75"/>
                <stop offset="1" stop-color="#010206" stop-opacity="1"/>
            </linearGradient></defs>
            <rect width="1920" height="1080" fill="#000000"/>
            <image href={img.href()} width="1920" height="1080" opacity={show}/>
            <rect y="568" width="1920" height="430" fill="url(#fall)"/>
            <rect width="1920" height="88" fill="#000000"/>
            <rect y="992" width="1920" height="88" fill="#000000"/>
            {caption(t)}
        </svg>)
    }
}
fn main() -> std::process::ExitCode {
    use fframes::{EncoderOptions, RenderOptions, cli};
    use fframes_skia_renderer::{SkiaFFramesRenderer, vulkan::SkiaVulkanCtx};
    let gpu = SkiaVulkanCtx::new(1920, 1080).expect("GPU context");
    let media = launch::media();
    let film = Forces(Shader::sksl(concat!(
        include_str!("space.sksl"),
        include_str!("matter.sksl")
    )));
    let small = std::env::var_os("THREAD_CUT").is_some();
    cli::new(
        &film,
        RenderOptions {
            media: Some(&media),
            default_font: "Geist",
            video_encoder_options: EncoderOptions {
                preferred_encoder: Some("libx264"),
                codec_params: Some(if small {
                    &[
                        ("preset", "slow"),
                        ("crf", "29"),
                        ("x264-params", "vbv-maxrate=412:vbv-bufsize=520"),
                    ]
                } else {
                    &[("crf", "17"), ("preset", "medium")]
                }),
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .backend(SkiaFFramesRenderer::new_vulkan(&gpu, Default::default()).expect("Skia renderer"))
    .preview(fframes_native_player::cli_preview)
    .run()
}
