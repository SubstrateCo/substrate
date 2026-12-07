use launch::{run_cli, video::LaunchVideo};
use std::process::ExitCode;

fn main() -> ExitCode {
    let media = launch::media();
    let video = LaunchVideo::default();
    if std::env::args().any(|arg| arg == "--cues") {
        for (name, at) in video.act1.script().cues() {
            println!("{at:7.2}s  {name}");
        }
        println!("{:7.2}s  (end of act 1)", video.act1.seconds());
        println!("--- act 2 (scene time)");
        for (name, at) in video.act2.script().cues() {
            println!("{at:7.2}s  {name}");
        }
        println!("{:7.2}s  (end of act 2)", video.act2.seconds());
        return ExitCode::SUCCESS;
    }
    run_cli(&video, &media)
}
