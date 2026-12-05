import type { Palette } from "../config/resolve.ts";
import type { EyeFrame, Frame, ParticleFrame } from "../motion/frame/frame.ts";
import { PARTICLES } from "../render/paint.ts";

interface AvatarNodes {
  fragments: { group: SVGGElement; paths: SVGPathElement[]; front: boolean }[];
  group: SVGGElement;
  body: SVGPathElement;
  outline: SVGPathElement;
  eyes: SVGPathElement[];
  particles: SVGPathElement[];
}

type ElementType<T extends Element> = abstract new () => T;

function all<T extends Element>(svg: SVGSVGElement, part: string, type: ElementType<T>): T[] {
  return Array.from(svg.querySelectorAll(`[data-part="${part}"]`)).filter(
    (el): el is T => el instanceof type,
  );
}

function one<T extends Element>(svg: SVGSVGElement, part: string, type: ElementType<T>): T {
  const el = all(svg, part, type).at(0);
  if (!el) throw new Error(`Agent avatar markup is missing "${part}".`);
  return el;
}

export function collectNodes(svg: SVGSVGElement): AvatarNodes {
  return {
    fragments: ["back", "front"].flatMap((layer) =>
      all(svg, `fragment-${layer}`, SVGGElement).map((group) => ({
        group,
        paths: Array.from(group.querySelectorAll("path")),
        front: layer === "front",
      })),
    ),
    group: one(svg, "group", SVGGElement),
    body: one(svg, "body", SVGPathElement),
    outline: one(svg, "outline", SVGPathElement),
    eyes: all(svg, "eye", SVGPathElement),
    particles: all(svg, "particle", SVGPathElement),
  };
}

export class FrameWriter {
  private readonly nodes: AvatarNodes;
  private readonly cache = new Map<Element, Record<string, string>>();

  constructor(nodes: AvatarNodes) {
    this.nodes = nodes;
  }

  private set(el: Element, attrs: Record<string, string | number>) {
    let seen = this.cache.get(el);
    if (!seen) {
      seen = {};
      this.cache.set(el, seen);
    }
    for (const name in attrs) {
      const value = String(attrs[name]);
      if (seen[name] !== value) {
        seen[name] = value;
        el.setAttribute(name, value);
      }
    }
  }

  write(frame: Frame, palette: Palette, outline: string | null): void {
    const n = this.nodes;
    for (const front of [false, true]) {
      const fragments = frame.fragments.filter((fragment) => fragment.depth > 0 === front);
      n.fragments
        .filter((slot) => slot.front === front)
        .forEach((slot, i) => {
          const fragment = fragments.at(i);
          this.set(slot.group, { opacity: fragment ? 1 : 0 });
          if (!fragment) return;
          const body = slot.paths.at(0);
          if (body) this.set(body, { d: fragment.body, fill: palette.from });
        });
    }
    this.set(n.group, { transform: frame.transform });
    this.set(n.body, { d: frame.body, fill: palette.from });
    this.set(n.outline, { d: outline ? frame.body : "" });
    n.outline.style.stroke = outline ?? "none";
    n.eyes.forEach((nodes, i) => {
      const eye = frame.eyes.at(i);
      if (eye) this.writeEye(nodes, eye, palette);
    });
    n.particles.forEach((node, i) => {
      const particle = frame.particles.at(i);
      if (particle) this.writeParticle(node, particle);
      else this.set(node, { opacity: 0 });
    });
  }

  private writeEye(node: SVGPathElement, eye: EyeFrame, palette: Palette) {
    const paint = eye.stroked
      ? { fill: "none", stroke: palette.eye, "stroke-width": eye.strokeWidth }
      : { fill: palette.eye, stroke: "none", "stroke-width": 0 };
    this.set(node, { d: eye.d, opacity: eye.opacity, ...paint });
  }

  private writeParticle(node: SVGPathElement, particle: ParticleFrame) {
    const style = PARTICLES[particle.kind];
    this.set(node, {
      d: style.d,
      fill: style.stroked ? "none" : style.color,
      stroke: style.stroked ? style.color : "none",
      opacity: particle.opacity,
      transform: `translate(${particle.x.toFixed(2)} ${particle.y.toFixed(2)}) rotate(${particle.rotate.toFixed(1)}) scale(${particle.scale.toFixed(2)})`,
    });
  }
}
