//! A script is the list of everything the user does, in order: cursor moves, clicks, typed
//! text and named moments ("cues"). It is built once. The picture and the sound are both
//! read from it, so a key sound always lands on the frame its character appears.
use crate::kit::CursorKind;
use fframes::{AudioTimestamp::*, AudioTrack};

/// Deterministic 0.0..1.0 noise for humanized timing.
pub fn noise(seed: f32) -> f32 {
    let v = (seed * 12.9898 + 78.233).sin() * 43_758.547;
    v - v.floor()
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Sound {
    /// One key press; the number picks the recording.
    Key(u8),
    /// A lighter key press inside a fast run.
    KeySoft(u8),
    /// The larger keys: space, enter, backspace.
    KeyBig,
    /// Mouse button down.
    Click,
    /// Mouse button up, a moment later and lighter.
    ClickUp,
    /// A message arrived.
    Ping,
    /// A row or toast popped in.
    Pop,
    /// A tab or window switch.
    Swish,
    /// A calm confirmation (Substrate).
    Bell,
    /// A message arrived in Substrate: one soft tone, not the knock of the old chat.
    Chime,
    /// The ringing in the ears after the flashbang.
    Ring,
}

#[derive(Debug, Clone, Copy)]
struct Move {
    start: f32,
    end: f32,
    from: (f32, f32),
    to: (f32, f32),
    /// Sideways bow of the path, in pixels.
    bow: f32,
    /// How far the cursor shoots past the target before it settles, 0.0 = none.
    overshoot: f32,
    kind: CursorKind,
}

#[derive(Debug, Clone, Copy)]
struct Cam {
    start: f32,
    end: f32,
    to: (f32, f32, f32),
}

#[derive(Debug, Default)]
pub struct Script {
    pub end: f32,
    moves: Vec<Move>,
    clicks: Vec<f32>,
    cues: Vec<(&'static str, f32)>,
    /// Text states per field: (field, time, text shown from that time).
    typing: Vec<(&'static str, f32, String)>,
    pub sounds: Vec<(f32, Sound)>,
    cams: Vec<Cam>,
    start_pos: (f32, f32),
    start_cam: (f32, f32, f32),
}

impl Script {
    /// Time of a cue. A missing cue is "never", so its state stays off.
    pub fn at(&self, name: &str) -> f32 {
        self.cues.iter().find(|(cue, _)| *cue == name).map_or(f32::INFINITY, |(_, t)| *t)
    }

    /// True from the cue on.
    pub fn after(&self, name: &str, t: f32) -> bool {
        t >= self.at(name)
    }

    /// 0.0 to 1.0 over `seconds`, starting at the cue (plus `delay`).
    pub fn ramp(&self, name: &str, t: f32, delay: f32, seconds: f32) -> f32 {
        let start = self.at(name) + delay;
        if !start.is_finite() {
            return 0.0;
        }
        crate::kit::span(t, start, start + seconds)
    }

    /// The text of a typed field at time `t`.
    pub fn typed(&self, field: &str, t: f32) -> &str {
        self.typing
            .iter()
            .filter(|(name, at, _)| *name == field && *at <= t)
            .next_back()
            .map_or("", |(_, _, text)| text.as_str())
    }

    /// True while the user is typing (a key landed in the last 0.4 s): the caret stays lit.
    pub fn typing_now(&self, t: f32) -> bool {
        self.typing.iter().any(|(_, at, _)| *at <= t && t - *at < 0.4)
    }

    /// Cursor position, shape and click feedback (0.0 to 1.0, 0.0 = no click) at `t`.
    pub fn cursor(&self, t: f32) -> (f32, f32, CursorKind, f32) {
        let mut pos = self.start_pos;
        let mut kind = CursorKind::Arrow;
        for mv in &self.moves {
            if t < mv.start {
                break;
            }
            kind = mv.kind;
            if t >= mv.end {
                pos = mv.to;
                continue;
            }
            let p = (t - mv.start) / (mv.end - mv.start);
            // Fast start, soft landing, like a hand.
            let eased = 1.0 - (1.0 - p).powi(3);
            let over = (p * std::f32::consts::PI).sin() * (1.0 - p) * mv.overshoot;
            let along = eased + over;
            let (dx, dy) = (mv.to.0 - mv.from.0, mv.to.1 - mv.from.1);
            let len = (dx * dx + dy * dy).sqrt().max(1.0);
            let side = (p * std::f32::consts::PI).sin() * mv.bow;
            pos = (mv.from.0 + dx * along - dy / len * side, mv.from.1 + dy * along + dx / len * side);
        }
        let press = self
            .clicks
            .iter()
            .filter(|at| **at <= t)
            .next_back()
            .map_or(0.0, |at| ((t - at) / 0.32).min(1.0));
        let press = if press >= 1.0 { 0.0 } else { press.max(0.001) };
        (pos.0, pos.1, kind, if self.clicks.iter().any(|at| *at <= t) { press } else { 0.0 })
    }

    /// Camera at `t`: the point of the desktop shown in the middle of the screen, and the zoom.
    pub fn camera(&self, t: f32) -> (f32, f32, f32) {
        let mut cam = self.start_cam;
        for key in &self.cams {
            if t < key.start {
                break;
            }
            let p = crate::kit::smooth(t, key.start, key.end);
            cam = (
                cam.0 + (key.to.0 - cam.0) * p,
                cam.1 + (key.to.1 - cam.1) * p,
                cam.2 + (key.to.2 - cam.2) * p,
            );
        }
        cam
    }

    /// All cues in time order, for tuning.
    pub fn cues(&self) -> Vec<(&'static str, f32)> {
        let mut cues = self.cues.clone();
        cues.sort_by(|a, b| a.1.total_cmp(&b.1));
        cues
    }
}

/// Writes a [`Script`] with a running clock.
#[derive(Debug)]
pub struct Builder {
    script: Script,
    pub t: f32,
    pos: (f32, f32),
    kind: CursorKind,
    /// Speed of the hand: 1.0 calm, 2.0 and more frantic. Shortens moves and typing.
    pub hurry: f32,
    /// How sloppy the hand is: 0.0 precise, 1.0 overshoots targets.
    pub sloppy: f32,
    seed: f32,
    last_key: u8,
}

/// The fastest typing shown, in characters per second.
const MAX_CPS: f32 = 20.0;

impl Builder {
    pub fn new(cursor: (f32, f32), camera: (f32, f32, f32)) -> Self {
        Self {
            script: Script { start_pos: cursor, start_cam: camera, ..Default::default() },
            t: 0.0,
            pos: cursor,
            kind: CursorKind::Arrow,
            hurry: 1.0,
            sloppy: 0.0,
            seed: 1.0,
            last_key: 0,
        }
    }

    fn rand(&mut self) -> f32 {
        self.seed += 1.0;
        noise(self.seed)
    }

    pub fn wait(&mut self, seconds: f32) {
        self.t += seconds;
    }

    /// Like [`Builder::wait`], but shorter when the user hurries.
    pub fn pause(&mut self, seconds: f32) {
        self.t += seconds / self.hurry;
    }

    pub fn cue(&mut self, name: &'static str) {
        self.script.cues.push((name, self.t));
    }

    /// A cue at another time than now.
    pub fn cue_at(&mut self, name: &'static str, t: f32) {
        self.script.cues.push((name, t));
    }

    pub fn sound(&mut self, sound: Sound) {
        self.script.sounds.push((self.t, sound));
    }

    pub fn sound_at(&mut self, t: f32, sound: Sound) {
        self.script.sounds.push((t, sound));
    }

    /// Moves the cursor to `to` and waits until it arrives.
    pub fn move_to(&mut self, to: (f32, f32), kind: CursorKind) {
        let (dx, dy) = (to.0 - self.pos.0, to.1 - self.pos.1);
        let dist = (dx * dx + dy * dy).sqrt();
        let seconds = (0.2 + dist / 2400.0) / self.hurry.powf(0.8);
        let bow = (self.rand() - 0.5) * dist * 0.14;
        let overshoot = self.sloppy * (0.15 + self.rand() * 0.2);
        self.script.moves.push(Move {
            start: self.t,
            end: self.t + seconds,
            from: self.pos,
            to,
            bow,
            overshoot,
            kind,
        });
        self.pos = to;
        self.kind = kind;
        self.t += seconds;
    }

    /// Presses the mouse button here.
    pub fn click(&mut self) {
        self.pause(0.07);
        self.script.clicks.push(self.t);
        self.sound(Sound::Click);
        self.sound_at(self.t + 0.085, Sound::ClickUp);
        self.pause(0.13);
    }

    pub fn click_at(&mut self, to: (f32, f32), kind: CursorKind) {
        self.move_to(to, kind);
        self.click();
    }

    /// Types `text` into `field`, after what the field already holds. `cps` is characters
    /// per second before `hurry`. The rhythm is a person's: quick inside a word, a small
    /// gap after each word, a longer one after punctuation. One key sound per character.
    pub fn type_text(&mut self, field: &'static str, text: &str, cps: f32) {
        // Faster than this and single keys blur into noise.
        let rate = (cps * self.hurry).min(MAX_CPS);
        let mut shown = self.script.typed(field, self.t).to_owned();
        let mut in_word = 0;
        for ch in text.chars() {
            let gap = match ch {
                ' ' => 0.9,
                '.' | ',' | ':' | '?' => 1.5,
                _ if in_word == 0 => 1.25 + self.rand() * 0.5,
                _ => 0.75 + self.rand() * 0.4,
            };
            self.t += gap / rate;
            shown.push(ch);
            self.script.typing.push((field, self.t, shown.clone()));
            // Never the same recording twice in a row.
            self.last_key = (self.last_key + 1 + (self.rand() * 4.0) as u8) % 12;
            let sound = if ch == ' ' {
                Sound::KeyBig
            } else if in_word > 0 && in_word % 2 == 1 && rate > 11.0 {
                Sound::KeySoft(self.last_key)
            } else {
                Sound::Key(self.last_key)
            };
            self.sound(sound);
            in_word = if ch.is_alphanumeric() { in_word + 1 } else { 0 };
        }
    }

    /// Deletes `count` characters from `field`.
    pub fn backspace(&mut self, field: &'static str, count: usize, cps: f32) {
        let mut shown = self.script.typed(field, self.t).to_owned();
        for _ in 0..count {
            self.t += (0.7 + self.rand() * 0.5) / (cps * self.hurry).min(22.0);
            shown.pop();
            self.script.typing.push((field, self.t, shown.clone()));
            self.sound(Sound::KeyBig);
        }
    }

    /// Empties `field` at once (after sending).
    pub fn clear(&mut self, field: &'static str) {
        self.script.typing.push((field, self.t, String::new()));
    }

    /// Presses Enter (or another single large key).
    pub fn enter(&mut self) {
        self.pause(0.14);
        self.sound(Sound::KeyBig);
        self.pause(0.06);
    }

    /// Starts a camera move now; it does not wait for it.
    pub fn look(&mut self, center: (f32, f32), zoom: f32, seconds: f32) {
        self.script.cams.push(Cam { start: self.t, end: self.t + seconds, to: (center.0, center.1, zoom) });
    }

    pub fn finish(mut self) -> Script {
        self.script.end = self.t;
        self.script.sounds.sort_by(|a, b| a.0.total_cmp(&b.0));
        self.script
    }
}

/// The sound files for a list of script sounds. `calm` plays everything softer (Substrate).
pub fn tracks(sounds: &[(f32, Sound)], calm: bool) -> Vec<AudioTrack<'static>> {
    const KEYS: [&str; 12] = [
        "key01.wav", "key02.wav", "key03.wav", "key04.wav", "key05.wav", "key06.wav", "key07.wav", "key08.wav",
        "key09.wav", "key10.wav", "key11.wav", "key12.wav",
    ];
    // Seconds of silence at the start of each file, measured with ffmpeg silencedetect
    // (-30 dB). Playback skips it, so the sound starts on the frame of its event.
    const KEY_LEAD: [f32; 12] = [0.041, 0.012, 0.009, 0.055, 0.055, 0.016, 0.013, 0.068, 0.018, 0.019, 0.038, 0.063];
    const POPS: [(&str, f32); 3] = [("pop1.ogg", 0.137), ("pop2.ogg", 0.112), ("pop3.ogg", 0.091)];
    const SWISHES: [(&str, f32); 4] = [("swish1.wav", 0.022), ("swish2.wav", 0.014), ("swish3.wav", 0.01), ("swish4.wav", 0.01)];
    let soft = if calm { -3.0 } else { 0.0 };
    sounds
        .iter()
        .enumerate()
        .map(|(index, (at, sound))| {
            let pick = noise(index as f32 * 3.7);
            let at = *at;
            match *sound {
                // Keys play only their attack (0.11 s), with small pitch and level changes,
                // so a run of keys stays a run of separate presses.
                Sound::Key(n) | Sound::KeySoft(n) => {
                    let key = n as usize % 12;
                    let level = if matches!(sound, Sound::KeySoft(_)) { -13.0 } else { -6.0 };
                    AudioTrack::new(KEYS[key], Second(at)..Second(at + 0.11))
                        .offset(KEY_LEAD[key])
                        .rate(0.95 + pick * 0.1)
                        .gain_db(level - pick * 2.5 + soft)
                        .fade_out(0.03)
                }
                // Space, enter and backspace: lower and a little louder.
                Sound::KeyBig => {
                    let key = [1, 2, 6][(pick * 3.0) as usize % 3];
                    AudioTrack::new(KEYS[key], Second(at)..Second(at + 0.14))
                        .offset(KEY_LEAD[key])
                        .rate(0.84)
                        .gain_db(-6.0 + soft)
                        .fade_out(0.04)
                }
                // A mouse click is a small mechanical switch: a real key-switch recording, pitched
                // up and cut to its attack, once for the press and once, lighter, for the release.
                Sound::Click => AudioTrack::new("key03.wav", Second(at)..Second(at + 0.05)).offset(0.009).rate(1.55).gain_db(-7.0 + soft).fade_out(0.02),
                Sound::ClickUp => AudioTrack::new("key07.wav", Second(at)..Second(at + 0.04)).offset(0.013).rate(1.8).gain_db(-13.0 + soft).fade_out(0.02),
                // A soft, low knock. Two in a row make the "knock-knock" of a chat notification.
                Sound::Ping => AudioTrack::new("pop2.ogg", Second(at)..Eof).offset(0.112).rate(0.72).gain_db(-11.0),
                Sound::Pop => {
                    let (file, lead) = POPS[(pick * 3.0) as usize % 3];
                    AudioTrack::new(file, Second(at)..Eof).offset(lead).gain_db(-7.0 + soft)
                }
                Sound::Swish => {
                    let (file, lead) = SWISHES[(pick * 4.0) as usize % 4];
                    AudioTrack::new(file, Second(at)..Eof).offset(lead).gain_db(-22.0)
                }
                Sound::Bell => AudioTrack::new("bell.wav", Second(at)..Eof).gain_db(5.0).rate(0.8),
                Sound::Ring => AudioTrack::new("ring.wav", Second(at)..Eof).gain_db(-13.0),
                Sound::Chime => AudioTrack::new("bell.wav", Second(at)..Eof).offset(0.003).rate(1.12).gain_db(4.0),
            }
        })
        .collect()
}