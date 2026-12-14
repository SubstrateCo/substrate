// rustc -O src/bin/research/score.rs -o score.exe ; ./score.exe
// 120 BPM. Each research branch adds a voice to the same broken chord.
use std::{f32::consts::TAU, fs};
const SR: usize = 48000;
fn main() {
    let mut mix = vec![0f32; 38 * SR];
    let mut note = |at: f32, len: f32, amp: f32, midi: i32, voice: u8| {
        let hz = 440. * 2f32.powf((midi - 69) as f32 / 12.);
        let mut seed = 123456789u32;
        let mut last = 0.;
        for (i, x) in mix
            .iter_mut()
            .skip((at * SR as f32) as usize)
            .take((len * SR as f32) as usize)
            .enumerate()
        {
            let t = i as f32 / SR as f32;
            let p = t * hz * TAU;
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let noise = seed as f32 / 2147483648. - 1.;
            let v = match voice {
                0 => (p + 17. * (1. - (-45. * t).exp())).sin() * (-10. * t).exp(),
                1 => (noise - last) * (-40. * t).exp(),
                2 => (noise * 0.7 + (p + 2. * (t * 110.).sin()).sin() * 0.4) * (-19. * t).exp(),
                3 => (p.sin() + 0.42 * (2. * p).sin() + 0.21 * (3. * p).sin()) * (-3. * t).exp(),
                4 => (p + 2.6 * (-12. * t).exp() * (p * 2.01).sin()).sin() * (-5. * t).exp(),
                5 => {
                    ((p * 0.997).sin() + p.sin() + (p * 2.005).sin() * 0.45)
                        * (TAU * 0.5 * t / len).sin()
                }
                _ => noise * (t / len).powi(5),
            };
            last = noise;
            *x += v * amp * (t * 700.).min(1.) * ((len - t) * 100.).min(1.);
        }
    };
    for (bar, root) in [
        38, 38, 34, 36, 38, 41, 34, 36, 38, 41, 34, 36, 38, 33, 34, 36, 38, 34, 38,
    ]
    .iter()
    .copied()
    .enumerate()
    {
        let at = bar as f32 * 2.;
        let third = if [38, 33].contains(&root) { 3 } else { 4 };
        let chord = [root + 12, root + 19, root + 24 + third, root + 26];
        for n in chord {
            note(at, if bar == 18 { 2. } else { 2.5 }, 0.041, n, 5);
        }
        if bar == 12 || bar == 13 {
            note(at, 1.7, 0.17, 74 - bar as i32 + 12, 4);
            continue;
        }
        note(at, 1.8, 0.27, root, 3);
        if bar == 18 {
            note(at, 1.8, 0.22, 81, 4);
            continue;
        }
        for k in 0..16 {
            let t = at + k as f32 / 8.;
            if k == 0 || (bar >= 5 && [6, 10].contains(&k)) || (bar >= 8 && k == 14) {
                note(t, 0.48, 0.49, 31, 0);
            }
            if bar >= 2 && k % 8 == 4 {
                note(t, 0.3, 0.21, 54, 2);
            }
            if bar >= 4 && k % 2 == 0 {
                note(t, 0.12, if k % 4 == 0 { 0.04 } else { 0.088 }, 0, 1);
            }
            if bar >= 5 && [3, 6, 10, 14].contains(&k) {
                note(t, 0.23, 0.19, root + if k == 14 { 12 } else { 0 }, 3);
            }
            if k % 4 == 0 || (bar >= 5 && k % 2 == 0) || ((8..12).contains(&bar) && k % 4 == 3) {
                let pitch =
                    chord[[0, 1, 2, 1, 3, 2, 1, 2][k / 2]] + if k % 2 == 1 { 24 } else { 12 };
                note(t, 0.82, 0.14, pitch, 4);
                note(t + 0.375, 0.68, 0.045, pitch, 4);
            }
        }
    }
    for at in [4., 10., 16., 24., 28., 32.] {
        note(at - 0.95, 0.95, 0.12, 0, 6);
    }
    let bytes = (mix.len() * 2) as u32;
    let mut wav = b"RIFF".to_vec();
    wav.extend((bytes + 36).to_le_bytes());
    wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    wav.extend((SR as u32).to_le_bytes());
    wav.extend((SR as u32 * 2).to_le_bytes());
    wav.extend(b"\x02\0\x10\0data");
    wav.extend(bytes.to_le_bytes());
    for x in mix {
        wav.extend((((x * 1.65).tanh() * 27200.) as i16).to_le_bytes());
    }
    fs::write("media/branches.wav", wav).unwrap();
}
