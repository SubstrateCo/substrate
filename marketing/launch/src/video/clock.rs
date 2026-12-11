//! Both versions of the workday share one clock face.
use super::desktop::clock_label;
use crate::kit::{self, MEDIUM, MONO, SANS, SEMIBOLD};
use fframes::Svgr;

pub fn stage<'a>(minutes: f32, drift: f32) -> Svgr<'a> {
    let ticks: Vec<Svgr> = (0..120).map(|i| {
        let major = i % 10 == 0;
        let length = if major { 73 } else if i % 2 == 0 { 36 } else { 18 };
        fframes::svgr!(<path transform={format!("rotate({})", i * 3)}
            d={format!("M0 -506 v{length}")} stroke="#bbdeff"
            stroke-width={if major { 5 } else { 2 }} opacity={if major { 0.87 } else { 0.36 }} />)
    }).collect();
    let rings: Vec<Svgr> = (0..24).map(|i| {
        let r = 536.0 + (i * i) as f32 * 0.84;
        fframes::svgr!(<circle r={r} fill="none" stroke="#8fc4ff" stroke-opacity={0.28 - i as f32 * 0.01} />)
    }).collect();
    fframes::svgr!(<g>
        <defs>
            <radialGradient id="dial-light" cx="0.84" cy="0.78" r="0.79">
                <stop offset="0" stop-color="#387fff" />
                <stop offset="0.33" stop-color="#144396" />
                <stop offset="0.72" stop-color="#0b1935" />
                <stop offset="1" stop-color="#060b16" />
            </radialGradient>
        </defs>
        <rect width="1920" height="1080" fill="url(#dial-light)" />
        <g transform={format!("translate({} 540) scale({})", 1610.0 - drift * 36.0, 1.02 + drift * 0.06)}>
            {rings}
            <circle r="520" fill="#081537" fill-opacity="0.32" stroke="#8ccaff" stroke-opacity="0.6" />
            {ticks}
            <circle r="408" fill="none" stroke="#ffffff" stroke-opacity="0.16" />
            <g stroke-linecap="round">
                <path d="M0 32 V-256" stroke="#ffffff" stroke-width="22" transform={format!("rotate({})", minutes * 0.5)} />
                <path d="M0 55 V-388" stroke="#90ceff" stroke-width="12" transform={format!("rotate({})", minutes * 6.0)} />
                <path d="M0 90 V-492" stroke="#ff9977" stroke-width="4" transform={format!("rotate({})", 56.0 + drift * 26.0)} />
            </g>
            <circle r="23" fill="#ffffff" /><circle r="12" fill="#142a58" />
        </g>
    </g>)
}

pub fn opening<'a>(t: f32, minutes: f32) -> Svgr<'a> {
    let exit = kit::smooth(t, 1.05, 1.48);
    if exit >= 1.0 { return Svgr::empty(); }
    let enter = kit::ease_out(t, 0.0, 0.5);
    fframes::svgr!(<g opacity={1.0 - exit}>
        {stage(minutes, t * 0.5)}
        <g transform={format!("translate(174 {})", 510.0 - exit * 72.0)} font-family={SANS} font-weight={SEMIBOLD} letter-spacing="-6">
            <text font-size="130" fill="#f6f9ff">"Start of day"</text>
            <text y={168.0 + 42.0 * (1.0 - enter)} font-size="148" fill="#89c4ff">{clock_label(minutes)}</text>
        </g>
    </g>)
}

pub fn replay<'a>(minutes: f32, t: f32, handoff: f32) -> Svgr<'a> {
    let show = kit::smooth(t, 0.0, 0.4) * (1.0 - handoff);
    let reveal = kit::ease_out(t, 0.68, 1.16);
    fframes::svgr!(<g opacity={show}>
        <g opacity="0.92">{stage(minutes, t / 3.4)}</g>
        <g transform={format!("translate(166 {})", 520.0 + (1.0 - show) * 48.0)}>
            <path d="M4 -169 l30 -19 v38 Z M36 -169 l30 -19 v38 Z" fill="#89c4ff" />
            <text x="92" y="-152" font-family={MONO} font-weight={MEDIUM} font-size="48" fill="#89c4ff">{clock_label(minutes)}</text>
            <g font-family={SANS} font-weight={SEMIBOLD} font-size="112" letter-spacing="-5">
                <text fill="#ffffff">"Same day."</text>
                <text y={132.0 + (1.0 - reveal) * 44.0} opacity={reveal} fill="#89c4ff">"With Substrate."</text>
            </g>
        </g>
    </g>)
}
