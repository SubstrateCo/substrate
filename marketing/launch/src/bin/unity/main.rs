use fframes::{
    AudioMap, AudioTimestamp::*, AudioTrack, Duration, FFramesContext, Frame, Scenes, Shader,
    ShaderUniforms, Svgr, Video, svgr,
};
use launch::kit::smooth;

#[derive(Debug)]
struct Unity(Shader, Shader);

fn words(t: f32, start: f32, end: f32, y: f32, size: f32, line: &str) -> Svgr<'static> {
    let a = smooth(t, start, start + 0.64);
    let alpha = a * (1. - smooth(t, end - 0.42, end));
    let tracking = (1. - a) * 4. + (t - start) * 0.48;
    svgr!(<text x="960" y={y} text-anchor="middle" fill="#fff6e7" opacity={alpha} font-family="EB Garamond" font-size={size} font-weight="400" letter-spacing={tracking}>{line.to_string()}</text>)
}
fn lockup(t: f32) -> Svgr<'static> {
    let u = t - 30.;
    let open = smooth(u, 0., 1.24);
    let logo = smooth(u, 1.32, 2.18);
    let width = 255. * open;
    let mut rings = vec![];
    for i in 0..3 {
        let angle = i as f32 * 60. + u * 8.;
        rings.push(svgr!(<ellipse rx="64" ry="23" stroke="#f1cd93" stroke-width="2.2" fill="none" transform={format!("rotate({angle})")}/>));
    }
    svgr!(<g opacity={open}>
        <g transform="translate(960 317)">{rings}<circle r="6" fill="#fff5d8"/></g>
        <text x="960" y="465" text-anchor="middle" font-family="Geist" font-weight="500" font-size="48" letter-spacing={16.+(1.-open)*24.} fill="#ffdb9c">"AI LAB"</text>
        <text x="960" y="623" text-anchor="middle" font-family="EB Garamond" font-weight="400" font-size="160" letter-spacing={2.+(1.-open)*11.} fill="url(#pearl)">"Workspaces"</text>
        <path d={format!("M{} 683 H931 M989 683 H{}",931.-width,989.+width)} stroke="#cf9855" opacity="0.64" stroke-width="1.5"/>
        <path d="M960 674 l9 9 -9 9 -9 -9 Z" fill="#ffe1a8"/>
        <g opacity={logo} transform={format!("translate(0 {})",12.*(1.-logo))}>
            <text x="960" y="774" text-anchor="middle" font-family="Geist" font-weight="500" font-size="33" letter-spacing="7" fill="#ffefd2">"POWERED BY SUBSTRATE"</text>
        </g>
    </g>)
}
fn captions(t: f32) -> Svgr<'static> {
    match t as i32 {
        0..=2 => words(t, -0.36, 3., 581., 111., "One universe."),
        3..=5 => words(t, 2.98, 5.5, 581., 111., "Four fundamental forces."),
        6..=8 => words(t, 6., 9., 906., 93., "Gravity"),
        9..=11 => words(t, 9., 12., 906., 93., "Electromagnetism"),
        12..=14 => words(t, 12., 15., 906., 93., "The strong nuclear force"),
        15..=17 => words(t, 15., 18., 906., 93., "The weak nuclear force"),
        18..=20 => words(t, 18., 21., 885., 91., "Can one theory"),
        21..=23 => words(t, 21.07, 24., 575., 110., "unite all four?"),
        24..=29 => svgr!(<g>
            {words(t,24.,29.94,477.,74.,"Join the search for a")}
            {words(t,24.87,29.94,621.,127.,"Theory of Everything.")}
        </g>),
        30..=35 => lockup(t),
        _ => Svgr::empty(),
    }
}
impl Video for Unity {
    const FPS: usize = 30;
    const WIDTH: usize = 1920;
    const HEIGHT: usize = 1080;
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(36.)
    }
    fn define_scenes(&self) -> Scenes<'_> {
        Scenes::from(Vec::<&dyn fframes::Scene>::new())
    }
    fn audio(&self) -> AudioMap<'_> {
        let phrase = |start, end, offset, gain| {
            AudioTrack::new("field.wav", Second(start)..Second(end))
                .offset(offset)
                .gain_db(gain)
                .fade_in(0.018)
                .fade_out(0.12)
        };
        AudioMap::from([
            phrase(0., 9., 0., -2.),
            phrase(9., 21., 33., -1.),
            phrase(21., 24., 45., -0.5),
            phrase(24., 30., 36., -0.5),
            phrase(30., 35., 48., -2.).fade_out(1.8),
            phrase(30., 34., 51., -4.),
        ])
    }
    fn render_frame<'a>(&'a self, f: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = f.seconds();
        let (Some(earth), Some(cloud)) = (ctx.get_image("terra.jpg"), ctx.get_image("vapour.png"))
        else {
            return Svgr::empty();
        };
        let (shader, shot, clock) = match t as i32 {
            0..=5 => (&self.1, 0., t),
            6..=8 => (&self.1, 1., t - 6.),
            9..=11 => (&self.1, 2., t - 9.),
            12..=17 => (&self.1, 3., t - 12.),
            18..=20 => (&self.1, 4., t - 18.),
            21..=23 => (&self.1, 5., 0.),
            24..=29 => (&self.1, 0., t - 18.),
            _ => (&self.0, 6., (t - 30.) * 0.78),
        };
        let img = shader.draw(
            &f,
            ShaderUniforms::new()
                .float("shot", shot)
                .float("clock", clock)
                .image("earth", earth)
                .image("vapour", cloud),
        );
        let light = match t as i32 {
            5 if t >= 5.42 => 0.,
            21..=23 => 0.,
            24..=29 => 0.48,
            30..=35 => 0.76 - 0.5 * smooth(t, 30., 31.7),
            _ => 1.,
        };
        svgr!(<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
            <defs>
                <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stop-color="#000104" stop-opacity="0"/>
                    <stop offset="0.8" stop-color="#000104" stop-opacity="0.85"/>
                    <stop offset="1" stop-color="#000104"/>
                </linearGradient>
                <linearGradient id="pearl" x1="0" y1="0" x2="0.23" y2="1">
                    <stop offset="0" stop-color="#f0b064"/><stop offset="0.36" stop-color="#fffbf0"/>
                    <stop offset="0.68" stop-color="#fff6da"/><stop offset="1" stop-color="#c58b53"/>
                </linearGradient>
            </defs>
            <rect width="1920" height="1080" fill="#000104"/>
            <image href={img.href()} width="1920" height="1080" opacity={light}/>
            <rect y="556" width="1920" height="460" fill="url(#fade)" opacity={if t>=30.{0.26}else{1.}}/>
            <rect width="1920" height="94" fill="#000000"/>
            <rect y="986" width="1920" height="94" fill="#000000"/>
            {captions(t)}
        </svg>)
    }
}
fn main() -> std::process::ExitCode {
    use fframes::{EncoderOptions, RenderOptions, cli};
    use fframes_skia_renderer::{SkiaFFramesRenderer, vulkan::SkiaVulkanCtx};
    let gpu = SkiaVulkanCtx::new(1920, 1080).expect("GPU context");
    let media = launch::media();
    let film = Unity(
        Shader::sksl(concat!(
            include_str!("../forces/space.sksl"),
            include_str!("depth.sksl")
        )),
        Shader::sksl(concat!(
            include_str!("../forces/space.sksl"),
            include_str!("everything.sksl")
        )),
    );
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
                        ("crf", "25"),
                        ("x264-params", "vbv-maxrate=640:vbv-bufsize=780"),
                    ]
                } else {
                    &[("crf", "16"), ("preset", "medium")]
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
