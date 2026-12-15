import type { Palette } from "../config/resolve.ts";
import type { EyeFrame, Frame, ParticleFrame } from "../motion/frame/frame.ts";
import { LAYERS, PARTICLES } from "../render/paint.ts";

interface AvatarNodes {
  group: SVGGElement;
  body: SVGPathElement;
  eyes: SVGPathElement[];
  svg: SVGSVGElement;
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
    group: one(svg, "group", SVGGElement),
    body: one(svg, "body", SVGPathElement),
    eyes: all(svg, "eye", SVGPathElement),
    svg,
  };
}

export class FrameWriter {
  private readonly nodes: AvatarNodes;
  private previous?: Frame;
  private palette?: Palette;
  private outline?: string | null;

  constructor(nodes: AvatarNodes) {
    this.nodes = nodes;
    // A remounted controller can take over an SVG that already displayed particles.
    this.paths = all(nodes.svg, "particle", SVGPathElement);
    for (const path of this.paths) path.setAttribute("opacity", "0");
  }

  write(frame: Frame, palette: Palette, outline: string | null): void {
    const n = this.nodes;
    const prev = this.previous;
    if (frame.transform !== prev?.transform) n.group.setAttribute("transform", frame.transform);
    if (frame.body !== prev?.body) n.body.setAttribute("d", frame.body);
    if (palette.from !== this.palette?.from) n.body.setAttribute("fill", palette.from);
    if (outline !== this.outline) n.body.style.stroke = outline ?? "none";
    for (let i = 0; i < frame.eyes.length; i++) {
      this.writeEye(n.eyes[i]!, frame.eyes[i]!, prev?.eyes[i], palette);
    }
    for (let i = 0; i < frame.particles.length; i++) {
      let node = this.paths.at(i);
      if (!node) {
        node = n.svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
        node.setAttribute("data-part", "particle");
        node.setAttribute("stroke-width", String(LAYERS.particleStrokeWidth));
        node.setAttribute("stroke-linecap", "round");
        node.setAttribute("stroke-linejoin", "round");
        n.svg.appendChild(node);
        this.paths.push(node);
      }
      this.writeParticle(i, frame.particles[i]!, prev?.particles.at(i));
    }
    for (let i = frame.particles.length; i < (prev?.particles.length ?? 0); i++)
      this.paths[i]!.setAttribute("opacity", "0");
    this.previous = frame;
    this.palette = palette;
    this.outline = outline;
  }

  private writeEye(
    node: SVGPathElement,
    eye: EyeFrame,
    last: EyeFrame | undefined,
    palette: Palette,
  ) {
    if (eye.d !== last?.d) node.setAttribute("d", eye.d);
    if (eye.opacity !== last?.opacity) node.setAttribute("opacity", String(eye.opacity));
    if (eye.stroked !== last?.stroked || palette.eye !== this.palette?.eye) {
      node.setAttribute("fill", eye.stroked ? "none" : palette.eye);
      node.setAttribute("stroke", eye.stroked ? palette.eye : "none");
    }
    if (eye.strokeWidth !== last?.strokeWidth)
      node.setAttribute("stroke-width", String(eye.strokeWidth));
  }

  private readonly paths: SVGPathElement[];
  private transforms?: string[];

  private writeParticle(index: number, particle: ParticleFrame, last?: ParticleFrame) {
    const node = this.paths[index]!;
    if (particle.kind !== last?.kind) {
      const style = PARTICLES[particle.kind];
      node.setAttribute("d", style.d);
      node.setAttribute("fill", style.stroked ? "none" : style.color);
      node.setAttribute("stroke", style.stroked ? style.color : "none");
    }
    if (particle.opacity !== last?.opacity) node.setAttribute("opacity", String(particle.opacity));
    const moved = particle.x !== last?.x || particle.y !== last.y;
    if (moved || particle.rotate !== last.rotate || particle.scale !== last.scale) {
      const transform = `translate(${particle.x.toFixed(2)} ${particle.y.toFixed(2)}) rotate(${particle.rotate.toFixed(1)}) scale(${particle.scale.toFixed(2)})`;
      const transforms = (this.transforms ??= []);
      if (transforms[index] === transform) return;
      transforms[index] = transform;
      node.setAttribute("transform", transform);
    }
  }
}
