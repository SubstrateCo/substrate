// Compile with rustc -O and run from marketing/launch to regenerate the score.
use std::{f32::consts::TAU, fs};
const RATE: usize = 48000;
fn main() {
    let mut mix = vec![0f32; 55 * RATE];
    let mut play = |at: f32, length: f32, key: i32, level: f32, voice: i32| {
        let hz = 440. * 2f32.powf((key - 69) as f32 / 12.);
        let mut seed = (key + 1) as u32 * 743;
        let mut low = 0.;
        for (i, sample) in mix
            .iter_mut()
            .skip((at * RATE as f32) as usize)
            .take((length * RATE as f32) as usize)
            .enumerate()
        {
            let t = i as f32 / RATE as f32;
            let u = t / length;
            let a = t * hz * TAU;
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            low += 0.09 * ((seed as f32 / 2147483648. - 1.) - low);
            let v = match voice {
                // Felt hammer, with a slightly stretched fifth partial.
                0 => {
                    (a.sin()
                        + 0.43 * (a * 2.002).sin()
                        + 0.26 * (a * 3.004).sin()
                        + 0.14 * (a * 5.012).sin() * (-4. * t).exp()
                        + low * (-45. * t).exp())
                        * (-1.85 * t).exp()
                }
                1 => {
                    ((a + 12. * (1. - (-29. * t).exp())).sin()
                        + 0.36 * (2. * a).sin()
                        + 2. * low * (-12. * t).exp())
                        * (-3.25 * t).exp()
                }
                2 => {
                    let b = a + 0.08 * (33. * t).sin();
                    (b.sin()
                        + 0.53 * (b * 1.004).sin()
                        + 0.41 * (b * 1.998).sin()
                        + 0.27 * (b * 3.006).sin()
                        + 0.19 * (b * 4.003).sin()
                        + 0.12 * (b * 5.002).sin())
                        * (u * TAU * 0.5).sin()
                }
                3 => low * u.powi(3),
                4 => {
                    (a.sin()
                        + 0.47 * (2. * a).sin()
                        + 0.35 * (3. * a).sin()
                        + 0.17 * (4. * a).sin())
                        * (-7. * t).exp()
                        * (19. * t).min(1.)
                }
                _ => low * (-1.7 * t).exp(),
            };
            *sample += level * v * (t * 220.).min(1.) * ((length - t) * 28.).min(1.);
        }
    };
    for (i, key) in [62, 69, 76, 77].iter().enumerate() {
        play(i as f32 * 0.75, 2.3, *key, 0.19, 0);
    }
    for (i, t) in [3., 3.46, 3.86, 4.21, 4.51, 4.76, 4.96, 5.12, 5.25]
        .iter()
        .enumerate()
    {
        play(
            *t,
            5.42 - *t,
            [62, 65, 69, 74, 76, 77, 81, 86, 88][i],
            0.14,
            0,
        );
    }
    for (i, root) in [
        26, 22, 29, 24, 26, 22, 29, 24, 26, 29, 22, 24, 26, 22, 24, 26, 29,
    ]
    .iter()
    .copied()
    .enumerate()
    {
        let start = i as f32 * 3.;
        if i == 15 {
            continue;
        }
        let third = if root == 26 { 15 } else { 16 };
        let gain = if i < 2 {
            0.032
        } else if i < 8 {
            0.067
        } else {
            0.083
        };
        for n in [0, 7, 12, third, 26] {
            play(
                start,
                if i == 1 {
                    2.4
                } else if i == 14 {
                    2.6
                } else {
                    4.38
                },
                root + n,
                gain,
                2,
            );
        }
        if i < 2 {
            continue;
        }
        play(start, 2.1, root, 0.48, 1);
        play(start, 2., root, 0.23, 5);
        if i % 2 == 0 {
            play(start, 3., root + 36, 0.15, 0);
        }
        for k in 0..16 {
            if i == 14 && k > 12 {
                break;
            }
            if k % 4 == 0 || (i >= 6 && k % 2 == 0) || i >= 11 {
                let pitch = [12, 19, 24, 19, third, 19, 26, 24][k % 8];
                play(
                    start + k as f32 * 0.1875,
                    0.56,
                    root + pitch,
                    if i >= 10 { 0.17 } else { 0.115 },
                    4,
                );
            }
        }
    }
    for t in [6., 12., 18., 24., 30., 36., 39., 45., 48., 51.] {
        if t != 6. {
            play(t - 1.45, 1.45, 31, 0.48, 3);
        }
    }
    play(45., 0.41, 31, 0.51, 1);
    play(46.5, 0.56, 38, 0.26, 1);
    play(51., 3.8, 38, 0.15, 0);
    play(51., 3.8, 69, 0.11, 0);
    play(51., 3.8, 76, 0.085, 0);
    // Diffuse the tail of each note into a large chamber.
    for (delay, amount) in [(6389, 0.3), (9941, 0.23), (15727, 0.19), (21881, 0.11)] {
        for i in delay..mix.len() {
            mix[i] += mix[i - delay] * amount;
        }
    }
    let bytes = (mix.len() * 2) as u32;
    let mut wav = b"RIFF".to_vec();
    wav.extend((bytes + 36).to_le_bytes());
    wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    wav.extend((RATE as u32).to_le_bytes());
    wav.extend((RATE as u32 * 2).to_le_bytes());
    wav.extend(b"\x02\0\x10\0data");
    wav.extend(bytes.to_le_bytes());
    for x in mix {
        wav.extend((((x * 1.38).tanh() * 28300.) as i16).to_le_bytes());
    }
    fs::write("media/field.wav", wav).unwrap();
}
