//! Substrate launch video, made with fframes.
//!
//! - `cast`: the people shown in every app. Edit it to use real team members.
//! - `kit`: shared drawing helpers (fonts, text measuring, avatars, window chrome).
//! - `apps`: one wireframe module per app (Slack, Linear, ... and Substrate).
//! - `gallery`: shows one app's wireframe states for review and export.
//! - `video`: the launch video itself.
use fframes::{EncoderOptions, RenderOptions, StaticMediaProvider, Video, cli, include_media_dir};
use fframes_skia_renderer::{
    SkiaFFramesRenderer, SkiaPipelineConcurrencyPolicy, SkiaPipelineConfig, vulkan::SkiaVulkanCtx,
};
use std::process::ExitCode;

pub mod apps;
pub mod cast;
pub mod gallery;
pub mod kit;
pub mod video;

// Every file of `media/` is embedded into the binary. Fonts are used by family name.
include_media_dir!(pub struct LaunchMedia, "media");

/// Loads the embedded media (fonts, images).
pub fn media() -> LaunchMedia {
    LaunchMedia::prepare().expect("media")
}

pub const WIDTH: usize = 1920;
pub const HEIGHT: usize = 1080;

/// Runs the fframes command line for `video` on the Skia GPU backend.
pub fn run_cli<V: Video + Send + Sync>(video: &V, media: &LaunchMedia) -> ExitCode {
    let gpu = SkiaVulkanCtx::new(WIDTH, HEIGHT).expect("GPU context");
    cli::new(
        video,
        RenderOptions {
            media: Some(media),
            default_font: kit::SANS,
            video_encoder_options: EncoderOptions {
                preferred_encoder: Some("libx264"),
                codec_params: Some(&[("crf", "18"), ("preset", "medium"), ("tune", "animation")]),
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .backend(
        SkiaFFramesRenderer::new_vulkan(
            &gpu,
            SkiaPipelineConfig {
                concurrency_policy: SkiaPipelineConcurrencyPolicy::MaxPerformance,
                ..Default::default()
            },
        )
        .expect("skia renderer"),
    )
    .preview(fframes_native_player::cli_preview)
    .run()
}
