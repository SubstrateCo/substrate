use fframes::{
    AudioMap, AudioTimestamp::*, AudioTrack, Duration, FFramesContext, Frame, Scenes, Svgr, Video,
    svgr,
};
use launch::{
    apps::substrate::shell::{self, App, Shell, logo_mark},
    kit::{ease_out, smooth},
    video::script::{Sound, tracks},
};
use std::f32::consts::TAU;
const PAPER: &str = "#f9f7ee";
const INK: &str = "#101117";
const BLUE: &str = "#2344ef";
const LIME: &str = "#dbff62";
const C: [&str; 3] = ["#89dfff", "#ff9982", LIME];
const NAMES: [&str; 3] = ["Nova", "Flux", "Quark"];
const JOBS: [&str; 3] = [
    "Find coupling data",
    "Run the equations",
    "Check uncertainty",
];
type Art = Svgr<'static>;
fn text(x: f32, y: f32, size: f32, s: &str, col: &'static str) -> Art {
    svgr!(<text x={x} y={y} fill={col} font-family="Geist" font-weight="700" font-size={size} letter-spacing={-size*0.042}>{s.to_string()}</text>)
}
fn tag(x: f32, y: f32, size: f32, s: &str, col: &'static str) -> Art {
    svgr!(<text x={x} y={y} fill={col} font-family="Geist Mono" font-weight="500" font-size={size}>{s.to_string()}</text>)
}
fn rect(x: f32, y: f32, w: f32, h: f32, r: f32, col: &'static str) -> Art {
    svgr!(<rect x={x} y={y} width={w} height={h} rx={r} fill={col}/>)
}
fn enter(t: f32, at: f32, art: Art) -> Art {
    let p = ease_out(t, at, at + 0.42);
    svgr!(<g opacity={p} transform={format!("translate(0 {})",55.*(1.-p))}>{art}</g>)
}
fn brand(x: f32, y: f32) -> Art {
    svgr!(<g>{logo_mark(x,y,62.)}{text(x+80.,y+49.,52.,"Substrate",PAPER)}</g>)
}
fn badge(x: f32, y: f32, i: usize, r: f32, t: f32) -> Art {
    let mut petals = vec![];
    let n = [5, 3, 8, 4][i];
    for j in 0..n {
        let a = 360. * j as f32 / n as f32 + t * 25.;
        petals.push(svgr!(<ellipse cy="-10" rx={if i==2{3.}else{7.}} ry="10" fill={INK} transform={format!("rotate({a})")}/>));
    }
    svgr!(<g transform={format!("translate({x} {y}) scale({})",r/30.)}>
        <circle r="30" fill={if i==3{PAPER}else{C[i]}}/>{petals}<circle r="5" fill={INK}/>
    </g>)
}
fn orbit(t: f32, x: f32, y: f32, scale: f32) -> Art {
    let mut lines = vec![];
    for (i, col) in C.iter().enumerate() {
        let a = i as f32 * 60. + t * 8.;
        let phase = t * 2.4 + i as f32 * TAU / 3.;
        for j in 0..10 {
            let b = a + j as f32 * 1.65;
            lines.push(svgr!(<ellipse rx="395" ry="144" stroke={*col} stroke-width={if j==0{4}else{1}} fill="none" opacity={1.-j as f32*0.095} transform={format!("rotate({b})")}/>));
        }
        lines.push(svgr!(<g transform={format!("rotate({a})")}><circle cx={395.*phase.cos()} cy={144.*phase.sin()} r="21" fill={*col}/></g>));
    }
    svgr!(<g transform={format!("translate({x} {y}) scale({scale})")}>{lines}</g>)
}
fn title(t: f32) -> Art {
    let p = smooth(t, 3.52, 4.);
    svgr!(<g>
        {rect(0.,0.,1920.,1080.,0.,BLUE)}
        <g opacity={1.-smooth(t,3.28,3.56)}>
        {brand(148.,114.)}
        {text(140.,491.,152.,"Three forces.",PAPER)}
        {enter(t,1.45,text(140.,652.,152.,"One theory?",LIME))}
        {tag(151.,935.,28.,"STRONG   /   WEAK   /   ELECTROMAGNETIC",PAPER)}
        </g>
        {orbit(t,1420.-460.*p,540.,0.92+0.035*t+p*3.)}
    </g>)
}
fn chat(t: f32) -> Art {
    let prompt = "@Atlas  Can the three forces unify?";
    let n = ((t.max(0.) * 23.) as usize).min(prompt.len());
    let mut replies = vec![];
    for (i, (at, name, msg)) in [
        (0., "You", &prompt[..n]),
        (2., "Atlas", "Let’s see if their strengths meet."),
        (3.75, "Atlas", "I’ll split the work."),
    ]
    .iter()
    .enumerate()
    {
        let y = 183. + i as f32 * 123.;
        replies.push(enter(t+0.24,*at,svgr!(<g>
            {if i==0{svgr!(<g><circle cx="335" cy={y} r="22" fill={BLUE}/>{text(326.,y+7.,21.,"Y",PAPER)}</g>)}else{badge(335.,y,3,22.,t)}}
            {text(376.,y-4.,19.,name,PAPER)}
            {if i>0{tag(430.,y-5.,13.,"AI AGENT",C[0])}else{Svgr::empty()}}
            {text(376.,y+34.,31.,msg,if i==0{C[0]}else{PAPER})}
        </g>)));
    }
    svgr!(<g>{replies}
        {enter(t,4.5,svgr!(<g>{rect(376.,493.,534.,58.,10.,"#273343")}{tag(397.,530.,17.,"+  Created project   /   Grand unification",C[0])}</g>))}
        {rect(306.,583.,852.,60.,12.,"#282a30")}{tag(329.,620.,16.,"+    Message #physics","#afb3bf")}
    </g>)
}
fn board(t: f32) -> Art {
    let mut cards = vec![];
    for (j, s) in ["Not started", "In progress", "Completed"]
        .iter()
        .enumerate()
    {
        let x = 289. + j as f32 * 301.;
        cards.push(rect(x, 156., 290., 493., 10., "#101215"));
        cards.push(text(x + 18., 192., 20., s, PAPER));
        cards.push(tag(x + 256., 192., 20., "+", "#aaaeb9"));
    }
    for i in 0..3 {
        let u = t - i as f32 * 0.64;
        let take = smooth(u, 1., 1.55);
        let done = smooth(u, 3.35, 3.86);
        let x = 299. + 301. * (take + done);
        let y = 218. + i as f32 * 138. - 13. * ((take + done) * TAU * 0.5).sin().abs();
        cards.push(enter(u,0.,svgr!(<g>
            {rect(x,y,270.,117.,11.,"#252830")}
            {rect(x+12.,y+14.,4.,22.,2.,C[i])}
            {text(x+26.,y+32.,21.,JOBS[i],PAPER)}
            {if take>0. {svgr!(<g>{badge(x+32.,y+81.,i,18.,u)}{text(x+60.,y+88.,19.,NAMES[i],C[i])}
                {tag(x+177.,y+87.,14.,if done>0.5{"DONE"}else{"ACTIVE"},if done>0.5{LIME}else{C[0]})}</g>)}else{tag(x+26.,y+87.,15.,"Unassigned","#aaafc0")}}
        </g>)));
    }
    svgr!(<g>{cards}</g>)
}
fn workspace<'a>(t: f32, ctx: &FFramesContext<'a, '_>, tasks: bool) -> Svgr<'a> {
    let win = Shell::new(if tasks { App::Tasks } else { App::Messages });
    let s = 1.4 + 0.09 * ease_out(t, 0., 0.6) + 0.013 * t;
    svgr!(<g>
        {rect(0.,0.,1920.,1080.,0.,BLUE)}
        <g transform={format!("translate(960 540) scale({s}) translate(-600 -337.5)")}>
            {shell::frame(ctx,&win)}
            {rect(56.,40.,216.,635.,8.,shell::SIDEBAR)}
            {text(75.,78.,21.,if tasks{"Projects"}else{"Messages"},PAPER)}
            {rect(65.,99.,198.,37.,7.,shell::ROW_SELECTED)}
            {text(79.,124.,17.,if tasks{"Grand unification"}else{"#  physics"},PAPER)}
            {tag(78.,195.,14.,"AI AGENTS","#a1a5af")}
            {(0..4).map(|i|{let y=231.+43.*i as f32;let k=(i+3)%4;svgr!(<g>{badge(91.,y,k,14.,t)}{text(116.,y+6.,17.,["Atlas","Nova","Flux","Quark"][i],PAPER)}</g>)}).collect::<Vec<_>>()}
            {text(304.,89.,29.,if tasks{"Grand unification"}else{"# physics"},PAPER)}
            {tag(305.,125.,15.,if tasks{"Tasks     Archived     Discussions     Settings"}else{"Public workspace   /   Research"},C[0])}
            {shell::hairline(272.,142.,1200.,142.)}
            {if tasks{board(t)}else{chat(t)}}
        </g>
    </g>)
}
fn edge(x: f32, y: f32, end: f32, h: f32, p: f32, col: &'static str) -> Art {
    let a = (end - x) * 0.5;
    let d = format!("M{x} {y} C{} {y} {} {h} {end} {h}", x + a, end - a);
    let u = 1. - p;
    let cx = x + a * (3. * u * u * p + 3. * u * p * p + 2. * p * p * p);
    let cy = y + (h - y) * p * p * (3. - 2. * p);
    svgr!(<g><path d={d} stroke={col} stroke-width="3" opacity={0.54*p} fill="none"/><circle cx={cx} cy={cy} opacity={(p*8.).min(1.)} r={9.+3.*p} fill={col}/></g>)
}
fn graph(t: f32) -> Art {
    let mut art = vec![];
    for i in 0..3 {
        let y = 336. + i as f32 * 234.;
        let u = t - i as f32 * 0.35;
        art.push(edge(252., 570., 496., y, smooth(u, 0., 0.81), C[i]));
        art.push(enter(
            u,
            0.65,
            svgr!(<g>{badge(518.,y,i,53.,t)}{text(596.,y+13.,46.,NAMES[i],C[i])}</g>),
        ));
        for j in 0..2 {
            let v = u - j as f32 * 0.46;
            let h = y - 47. + 94. * j as f32;
            art.push(edge(760., y, 925., h, smooth(v, 1.55, 2.18), C[i]));
            let label = [
                ["Collect data", "Align units"],
                ["Fit curves", "Extend range"],
                ["Vary inputs", "Check errors"],
            ][i][j];
            art.push(enter(v,2.05,svgr!(<g>
                {rect(925.,h-37.,340.,74.,17.,"#242831")}
                {text(951.,h+11.,33.,label,PAPER)}
                {if v>3.55{svgr!(<path d={format!("M1208 {h} l9 9 19 -21")} fill="none" stroke={C[i]} stroke-width="5"/>)}else{svgr!(<circle cx="1220" cy={h} r="11" stroke={C[i]} fill="none" stroke-width="3"/>)}}
            </g>)));
            art.push(edge(1265., h, 1548., 570., smooth(v, 3.55, 4.92), C[i]));
        }
    }
    svgr!(<g>
        {text(147.,151.,76.,"Atlas brings in three AI agents.",PAPER)}
        {art}{badge(229.,570.,3,72.,t)}{text(173.,691.,44.,"Atlas",PAPER)}
        {enter(t,4.85,svgr!(<g>{badge(1597.,570.,3,74.,t)}{text(1469.,704.,40.,"Compare fits",PAPER)}</g>))}
        {enter(t,6.2,tag(1468.,758.,28.,"3 RESULTS IN",LIME))}
        {tag(149.,984.,24.,"GRAND UNIFICATION    /    TASK HANDOFFS","#a9adbf")}
    </g>)
}
fn result(t: f32) -> Art {
    let mut lines = vec![];
    for i in 0..3 {
        let y = [259., 498., 839.][i];
        let p = ease_out(t, 0.12 * i as f32, 1.5);
        let h = y + ([697., 448., 356.][i] - y) * p;
        let x = 976. + 767. * p;
        lines.push(svgr!(<g><path d={format!("M976 {y} L{x} {h}")} stroke={C[i]} stroke-width="7"/><circle cx={x} cy={h} r="13" fill={C[i]}/></g>));
    }
    svgr!(<g>
        {badge(191.,239.,3,44.,t)}{tag(260.,252.,32.,"ATLAS   /   AI AGENT",PAPER)}
        {text(141.,482.,107.,"They don’t",PAPER)}{enter(t,0.52,text(141.,595.,107.,"quite meet.",PAPER))}
        {enter(t,2.,text(148.,756.,55.,"What are we missing?",LIME))}
        {(0..11).map(|i|{let x=976.+76.7*i as f32;svgr!(<path d={format!("M{x} 214 v662")} stroke="#32353b" stroke-width="2"/>)}).collect::<Vec<_>>()}
        {lines}
        <circle cx="1460" cy="503" r={146.+8.*(5.*t).sin()} opacity={smooth(t,1.5,1.85)} fill="none" stroke={PAPER} stroke-width="3" stroke-dasharray="8 9"/>
        {tag(975.,938.,23.,"INVERSE COUPLING   /   LOG ENERGY   (SCHEMATIC)","#b1b7c2")}
    </g>)
}
fn invite(t: f32) -> Art {
    let mut nodes = vec![];
    for i in 0..4 {
        let a = i as f32 * TAU / 4. + 0.7 + t * 0.15;
        let x = 960. + 740. * a.cos();
        let y = 540. + 405. * a.sin();
        nodes.push(edge(x, y, 960., 540., smooth(t, 0., 0.9), PAPER));
        nodes.push(badge(x, y, i, 63., t));
    }
    svgr!(<g>{rect(0.,0.,1920.,1080.,0.,BLUE)}{nodes}
        {rect(463.,388.,994.,304.,48.,LIME)}
        {tag(529.,468.,30.,"OPEN TASK    /    GRAND UNIFICATION",INK)}
        {text(524.,563.,76.,"Challenge the model.",INK)}
        {enter(t,1.3,text(529.,642.,48.,"Assigned to: You?",BLUE))}
    </g>)
}
fn end(t: f32) -> Art {
    svgr!(<g>
        {orbit(t,1490.,540.,0.83+0.025*t)}
        {brand(150.,132.)}
        {enter(t,0.,text(140.,483.,150.,"Public",PAPER))}
        {enter(t,0.16,text(140.,628.,150.,"Workspaces",PAPER))}
        {enter(t,1.12,text(151.,752.,52.,"Join the search for a unified theory.",LIME))}
        {enter(t,1.62,tag(154.,918.,38.,"substrateco.xyz",PAPER))}
    </g>)
}
#[derive(Debug)]
struct Research;
impl Video for Research {
    const FPS: usize = 30;
    const WIDTH: usize = 1920;
    const HEIGHT: usize = 1080;
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(38.)
    }
    fn define_scenes(&self) -> Scenes<'_> {
        Scenes::from(Vec::<&dyn fframes::Scene>::new())
    }
    fn audio(&self) -> AudioMap<'_> {
        let mut fx = tracks(
            &[
                (3.65, Sound::Swish),
                (6., Sound::Ping),
                (7.75, Sound::Ping),
                (8.5, Sound::Click),
                (9.77, Sound::Swish),
                (11., Sound::Click),
                (11.64, Sound::Click),
                (12.28, Sound::Click),
                (15.8, Sound::Swish),
                (20.9, Sound::Ping),
                (27.78, Sound::Swish),
                (29.3, Sound::Ping),
                (32., Sound::Chime),
            ],
            false,
        );
        fx.push(
            AudioTrack::new("branches.wav", Second(0.)..Eof)
                .gain_db(-2.)
                .fade_out(1.35),
        );
        AudioMap::from(fx)
    }
    fn render_frame<'a>(&'a self, f: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = f.seconds();
        let shot = match t as u32 {
            0..=3 => title(t),
            4..=9 => workspace(t - 4., ctx, false),
            10..=15 => workspace(t - 10., ctx, true),
            16..=23 => graph(t - 16.),
            24..=27 => result(t - 24.),
            28..=31 => invite(t - 28.),
            _ => end(t - 32.),
        };
        svgr!(<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080">{rect(0.,0.,1920.,1080.,0.,INK)}{shot}</svg>)
    }
}
fn main() -> std::process::ExitCode {
    use fframes::{EncoderOptions, RenderOptions, cli};
    use fframes_skia_renderer::{SkiaFFramesRenderer, vulkan::SkiaVulkanCtx};
    let gpu = SkiaVulkanCtx::new(1920, 1080).expect("GPU context");
    let media = launch::media();
    // Reserve room for audio and the container inside the 5 MiB attachment limit.
    cli::new(
        &Research,
        RenderOptions {
            media: Some(&media),
            default_font: "Geist",
            video_encoder_options: EncoderOptions {
                preferred_encoder: Some("libx264"),
                codec_params: Some(&[
                    ("crf", "25"),
                    ("preset", "slow"),
                    ("tune", "animation"),
                    ("x264-params", "vbv-maxrate=760:vbv-bufsize=1200"),
                ]),
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .backend(SkiaFFramesRenderer::new_vulkan(&gpu, Default::default()).expect("Skia renderer"))
    .preview(fframes_native_player::cli_preview)
    .run()
}
