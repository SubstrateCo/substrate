//! Outro: the camera pulls out of Messages. Every Substrate app is one connected
//! workspace, with the agent present in each. Then the name.
use crate::apps::substrate::shell::{self, App, Dot, Shell};
use crate::apps::substrate::{agents, calendar, crm, docs, files, interactions, mail, messages, tasks};
use crate::kit::{self, MEDIUM, REGULAR, SANS, SEMIBOLD};
use fframes::{AudioMap, Duration, FFramesContext, Frame, Scene, Svgr};

const SECONDS: f32 = 6.4;
/// Scale of a tile: a 1200 x 675 window drawn 520 x 292.5.
const TILE: f32 = 520.0 / 1200.0;
const TILE_W: f32 = 520.0;
const TILE_H: f32 = 292.5;
const COLS: [f32; 3] = [140.0, 700.0, 1260.0];
const ROWS: [f32; 3] = [61.0, 393.75, 726.5];
/// When the name appears.
const NAME_AT: f32 = 2.9;

const GRID: [[App; 3]; 3] = [
    [App::Mail, App::Tasks, App::Docs],
    [App::Agents, App::Messages, App::Crm],
    [App::Calendar, App::Files, App::Interactions],
];

#[derive(Debug, Default)]
pub struct Outro;

fn app_page<'a>(ctx: &FFramesContext<'a, '_>, app: App) -> Svgr<'a> {
    let page = match app {
        App::Mail => mail::page(ctx, &mail::View::story()),
        App::Tasks => tasks::page(ctx, &tasks::View { status: shell::TaskStatus::InReview, ..tasks::View::story() }),
        App::Docs => docs::page(ctx, &docs::View::done()),
        App::Agents => agents::page(ctx, &agents::View::story()),
        App::Crm => crm::page(ctx, &crm::View::won()),
        App::Calendar => calendar::page(ctx, &calendar::View { review_start: calendar::REVIEW_TO, ..calendar::View::story() }),
        App::Files => files::page(ctx, &files::View::story()),
        App::Interactions => interactions::page(ctx, &interactions::View { found: 1.0, ..interactions::View::story() }),
        _ => messages::page(ctx, &super::act2::final_view()),
    };
    fframes::svgr!(<g>
        {shell::frame(ctx, &Shell::new(app))}
        {page}
    </g>)
}

impl Scene for Outro {
    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(SECONDS)
    }

    fn name(&self) -> &'static str {
        "Outro"
    }

    fn audio(&self) -> AudioMap<'_> {
        // Silent: the calm is the point.
        AudioMap::none()
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        // The Messages window shrinks from the full screen into the middle tile.
        let pull = kit::smooth(t, 0.0, 1.2);
        let scale = 1.6 + (TILE - 1.6) * pull;
        let (mx, my) = (COLS[1] * pull, ROWS[1] * pull);
        let dim = kit::smooth(t, NAME_AT - 0.5, NAME_AT + 0.4);

        // Connections between neighbours, under the tiles, drawn as they appear.
        let mut links: Vec<Svgr> = Vec::new();
        for row in 0..3 {
            for col in 0..3 {
                let (cx, cy) = (COLS[col] + TILE_W / 2.0, ROWS[row] + TILE_H / 2.0);
                let mut link = |to: (f32, f32), order: f32| {
                    let draw = kit::smooth(t, 1.0 + order * 0.06, 1.7 + order * 0.06);
                    if draw <= 0.0 {
                        return;
                    }
                    let (x2, y2) = (cx + (to.0 - cx) * draw, cy + (to.1 - cy) * draw);
                    // A small pulse of work travels along the link.
                    let travel = ((t * 0.55 + order * 0.17).fract()).clamp(0.0, 1.0);
                    let (px, py) = (cx + (to.0 - cx) * travel, cy + (to.1 - cy) * travel);
                    links.push(fframes::svgr!(<g>
                        <path d={format!("M{cx} {cy} L{x2} {y2}")} stroke={shell::PRIMARY} stroke-width="2.5" stroke-opacity="0.55" />
                        <circle cx={px} cy={py} r="5" fill={shell::PRIMARY} opacity={draw} />
                    </g>));
                };
                if col < 2 {
                    link((COLS[col + 1] + TILE_W / 2.0, cy), (row * 3 + col) as f32);
                }
                if row < 2 {
                    link((cx, ROWS[row + 1] + TILE_H / 2.0), (row * 3 + col) as f32 + 0.5);
                }
            }
        }

        let mut tiles: Vec<Svgr> = Vec::new();
        for row in 0..3 {
            for col in 0..3 {
                let app = GRID[row][col];
                if app == App::Messages {
                    continue;
                }
                let order = (row * 3 + col) as f32;
                let show = kit::ease_out(t, 0.4 + order * 0.05, 1.0 + order * 0.05);
                if show <= 0.0 {
                    continue;
                }
                let grow = 0.9 + 0.1 * show;
                let (x, y) = (COLS[col] + TILE_W * (1.0 - grow) / 2.0, ROWS[row] + TILE_H * (1.0 - grow) / 2.0);
                let clip = format!("outro-tile-{row}-{col}");
                let clip_ref = format!("url(#{clip})");
                // The agent arrives in each app.
                let agent = kit::ease_out(t, 1.3 + order * 0.06, 1.6 + order * 0.06);
                tiles.push(fframes::svgr!(<g opacity={show}>
                    <g transform={format!("translate({x} {y}) scale({})", TILE * grow)}>
                        <defs><clipPath id={clip}><rect width={kit::SUB_W} height={kit::SUB_H} rx="22" /></clipPath></defs>
                        <g clip-path={clip_ref}>{app_page(ctx, app)}</g>
                        <rect x="1" y="1" width={kit::SUB_W - 2.0} height={kit::SUB_H - 2.0} rx="22" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2.5" />
                    </g>
                    <g opacity={agent} transform={format!("translate({} {}) scale({})", COLS[col] + TILE_W - 30.0, ROWS[row] - 22.0, 0.6 + 0.4 * agent)}>
                        {shell::agent_avatar_on(0.0, 0.0, 52.0, Some(Dot::Unread), "#08090a")}
                    </g>
                </g>));
            }
        }

        let center = {
            let border = kit::smooth(t, 0.5, 1.2);
            fframes::svgr!(<g transform={format!("translate({mx} {my}) scale({scale})")}>
                <defs><clipPath id="outro-tile-center"><rect width={kit::SUB_W} height={kit::SUB_H} rx={22.0 * pull} /></clipPath></defs>
                <g clip-path="url(#outro-tile-center)">{app_page(ctx, App::Messages)}</g>
                <rect x="1" y="1" width={kit::SUB_W - 2.0} height={kit::SUB_H - 2.0} rx="22" fill="none" stroke={shell::PRIMARY} stroke-opacity={border * 0.7} stroke-width="3" />
            </g>)
        };

        // The name.
        let name_in = kit::ease_out(t, NAME_AT, NAME_AT + 0.7);
        let line_in = kit::ease_out(t, NAME_AT + 0.55, NAME_AT + 1.2);
        let word = "Substrate";
        let word_w = kit::tw(ctx, word, 150.0, SEMIBOLD) - 150.0 * 0.03 * word.len() as f32;
        let mark = 132.0;
        let total = mark + 44.0 + word_w;
        let left = 960.0 - total / 2.0;
        let name = (name_in > 0.0).then(|| {
            fframes::svgr!(<g>
                <g opacity={name_in} transform={format!("translate(0 {})", (1.0 - name_in) * 36.0)}>
                    {shell::logo_mark(left, 540.0 - mark / 2.0 - 46.0, mark)}
                    <text x={left + mark + 44.0} y={540.0 + 6.0} font-family={SANS} font-weight={SEMIBOLD} font-size="150" letter-spacing="-4.5" fill="#f4f5f6">{word}</text>
                </g>
                <text x="960" y="668" text-anchor="middle" font-family={SANS} font-weight={REGULAR} font-size="54" fill="#a9adb2" opacity={line_in}
                    transform={format!("translate(0 {})", (1.0 - line_in) * 20.0)}>"Where you work."</text>
            </g>)
        });
        let _ = MEDIUM;

        fframes::svgr!(<g>
            <rect width="1920" height="1080" fill="#08090a" />
            <g opacity={1.0 - dim * 0.84} transform={format!("translate(960 540) scale({}) translate(-960 -540)", 1.0 - dim * 0.04)}>
                <g>{links}</g>
                {tiles}
                {center}
            </g>
            {name}
        </g>)
    }
}
