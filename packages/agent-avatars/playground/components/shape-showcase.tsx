import { useEffect, useRef, useState } from "react";

import { encodeAvatarCode, readableEyeColors } from "../../src/config/code.ts";
import {
  AgentAvatar,
  AMBIENT_LEVELS,
  AVAILABLE_BODIES,
  BODY_COLOR_NAMES,
  DEFAULT_CONFIG,
  AVAILABLE_GESTURES,
  MOODS,
  WORLDS,
  type AgentAvatarHandle,
  type AmbientLevel,
  type AvatarBody,
  type BodyColorName,
  type Gesture,
  type World,
} from "../../src/index.ts";
import "./shape-showcase.css";

const FEATURED: readonly AvatarBody[] = [
  "cloud",
  "star",
  "clover",
  "shield",
  "flower",
  "egg",
  "diamond",
  "gear",
  "ghost",
];
function look(body: AvatarBody, color: BodyColorName) {
  const config = { ...DEFAULT_CONFIG, body, color };
  return { ...config, eyeColor: readableEyeColors(encodeAvatarCode(config))[0] ?? "ink" };
}

function bodyDescription(body: AvatarBody): string {
  return FEATURED.includes(body) ? "New silhouette" : "Existing silhouette";
}

function GesturePreview({
  gesture,
  body,
  color,
  running,
  world,
}: {
  gesture: Gesture;
  body: AvatarBody;
  color: BodyColorName;
  running: boolean;
  world: World;
}) {
  const avatar = useRef<AgentAvatarHandle>(null);
  useEffect(() => {
    if (!running || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const play = () => avatar.current?.play(gesture);
    play();
    const timer = window.setInterval(play, 4200);
    return () => window.clearInterval(timer);
  }, [gesture, running]);
  return (
    <AgentAvatar
      {...look(body, color)}
      ref={avatar}
      size={100}
      mood="waiting"
      world={world}
      ambient="off"
      animated={running}
      sleepAfter={0}
      seed={`${body}-${gesture}`}
      label={`${body}: ${gesture}`}
    />
  );
}

export function AvatarShowcase() {
  const [color, setColor] = useState<BodyColorName>("ink");
  const [dark, setDark] = useState(false);
  const [running, setRunning] = useState(true);
  const [all, setAll] = useState(true);
  const [world, setWorld] = useState<World>("floor");
  const [ambient, setAmbient] = useState<AmbientLevel>("lively");
  const bodies = all ? AVAILABLE_BODIES : FEATURED;
  return (
    <div className={`shape-showcase page${dark ? " dark" : ""}`}>
      <header className="showcase-header">
        <p className="eyebrow">Substrate / Character studies</p>
        <h1>
          Less light.
          <br />
          More character.
        </h1>
        <p className="showcase-intro">
          Flat colors. Every mood and gesture, using the real avatar renderer. Start with solid ink:
          expression should come from the eyes and movement, not gloss.
        </p>
        <a href="?">Open the interactive avatar lab ↗</a>
      </header>

      <section aria-labelledby="shapes-heading">
        <h2 id="shapes-heading">Living silhouettes. No special effects.</h2>
        <div className="featured-shapes">
          {FEATURED.map((body) => (
            <figure key={body}>
              <AgentAvatar
                {...look(body, color)}
                size={160}
                ambient={ambient}
                animated={running}
                seed={body}
                sleepAfter={0}
                label={body}
              />
              <figcaption>{body}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <div className="showcase-controls" aria-label="Gallery controls">
        <label>
          Color
          <select
            value={color}
            onChange={(event) => {
              const selected = BODY_COLOR_NAMES.find((name) => name === event.target.value);
              if (selected) setColor(selected);
            }}
          >
            {BODY_COLOR_NAMES.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Motion world
          <select
            value={world}
            onChange={(event) => {
              const selected = WORLDS.find((name) => name === event.target.value);
              if (selected) setWorld(selected);
            }}
          >
            <option value="floor">Grounded</option>
            <option value="space">Floating</option>
          </select>
        </label>
        <label>
          Unprompted actions
          <select
            value={ambient}
            onChange={(event) => {
              const selected = AMBIENT_LEVELS.find((name) => name === event.target.value);
              if (selected) setAmbient(selected);
            }}
          >
            {AMBIENT_LEVELS.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <button aria-pressed={dark} onClick={() => setDark(!dark)}>
          {dark ? "Light background" : "Dark background"}
        </button>
        <button aria-pressed={!running} onClick={() => setRunning(!running)}>
          {running ? "Pause animations" : "Resume animations"}
        </button>
        <button aria-pressed={all} onClick={() => setAll(!all)}>
          {all ? "Show the new shapes" : `Show all ${AVAILABLE_BODIES.length} shapes`}
        </button>
      </div>

      <nav className="showcase-jumps" aria-label="Jump to a shape">
        {bodies.map((body) => (
          <a key={body} href={`#shape-${body}`}>
            {body}
          </a>
        ))}
      </nav>

      <main>
        {bodies.map((body) => (
          <section key={body} className="shape-section" aria-labelledby={`shape-${body}`}>
            <div className="shape-title">
              <h2 id={`shape-${body}`}>{body}</h2>
              <span>{bodyDescription(body)} / solid</span>
            </div>
            <h3>16 states + speaking</h3>
            <div className="animation-grid">
              {MOODS.map((mood) => (
                <figure key={mood}>
                  <AgentAvatar
                    {...look(body, color)}
                    mood={mood}
                    size={100}
                    world={world}
                    ambient={ambient}
                    animated={running}
                    sleepAfter={0}
                    seed={`${body}-${mood}`}
                    label={`${body}: ${mood}`}
                  />
                  <figcaption>{mood}</figcaption>
                </figure>
              ))}
              <figure>
                <AgentAvatar
                  {...look(body, color)}
                  speaking
                  mood="listening"
                  size={100}
                  world={world}
                  ambient={ambient}
                  animated={running}
                  sleepAfter={0}
                  seed={`${body}-speaking`}
                  label={`${body}: speaking`}
                />
                <figcaption>speaking</figcaption>
              </figure>
            </div>
            <h3>10 gestures / replay every 4.2 seconds</h3>
            <div className="animation-grid">
              {AVAILABLE_GESTURES.map((gesture) => (
                <figure key={gesture}>
                  <GesturePreview {...{ gesture, body, color, running, world }} />
                  <figcaption>{gesture}</figcaption>
                </figure>
              ))}
            </div>
            <h3>Real interface sizes</h3>
            <div className="showcase-sizes">
              {[16, 24, 32, 48, 64, 128].map((size) => (
                <figure key={size}>
                  <AgentAvatar
                    {...look(body, color)}
                    size={size}
                    ambient={ambient}
                    animated={running}
                    sleepAfter={0}
                    seed={body}
                  />
                  <figcaption>{size}px</figcaption>
                </figure>
              ))}
            </div>
          </section>
        ))}
      </main>

      <footer className="showcase-notes">
        <h2>What to keep from Grok’s approach</h2>
        <p>
          A strong silhouette, quiet idle movement, and eyes that do the talking. The default view
          uses grounded motion and no ambient tricks. Floating motion is available for comparison.
          These are our existing animations, not a copy of Grok’s timing or geometry.
        </p>
        <p>
          The snowflake uses six broad arms and a solid face core rather than tiny branches that
          disappear at avatar size. Crystal is an upright, pointed six-sided silhouette. Hexagon
          keeps its original rounded geometry. Heart has two lobes, a clear notch, and a lower tip.
        </p>
        <p>
          Cloud has three bumps over a flat base. Star is a fat five-point star with soft tips.
          Clover has four lobes and stands on two of them. Flower has eight petals. Shield has a
          flat top and a pointed base. Egg is narrow at the top. Diamond is a rounded square on its
          corner. Gear has eight flat teeth around a round core.
        </p>
        <p>
          Reduced-motion settings are respected. Offscreen avatars stop drawing until visible. On
          dark backgrounds, try a brighter color to keep the body visible.
        </p>
        <a href="https://x.ai/bot/guides/giving-grok-bot-a-voice">xAI: character and presence ↗</a>
        {" · "}
        <a href="https://github.com/jeremy-prt/bloub/blob/main/docs/measurements.md">
          Independent animation analysis (not official xAI guidance) ↗
        </a>
      </footer>
    </div>
  );
}
