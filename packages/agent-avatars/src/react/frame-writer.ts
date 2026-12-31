import type { Palette } from "../config/resolve.ts";
import type { EyeFrame, Frame, ParticleFrame } from "../motion/frame/frame.ts";
import type { ParticleKind } from "../motion/pose.ts";

const PARTICLE_STROKE_WIDTH = 1.6;

interface ParticleStyle {
  d: string;
  stroked: boolean;
  color: string;
}

const PARTICLES: Record<ParticleKind, ParticleStyle> = {
  z: { d: "M-3 -3.2H3L-3 3.2H3", stroked: true, color: "currentColor" },
  heart: {
    d: "M0 3.4C-.7 2.9-4 .7-4-1.3-4-3-2.7-4-1.6-4-.7-4-.2-3.4 0-2.6.2-3.4.7-4 1.6-4 2.7-4 4-3 4-1.3 4 .7.7 2.9 0 3.4Z",
    stroked: false,
    color: "#ff5d8f",
  },
  question: {
    d: "M-2.6-2.6C-2.6-6 2.8-6 2.8-2.6 2.8-.4 0-.6 0 1.8M0 4.8V4.9",
    stroked: true,
    color: "currentColor",
  },
  exclaim: { d: "M0-5.2V1.4M0 4.6V4.7", stroked: true, color: "currentColor" },
  dots: {
    d: "M-1.6 0A1.6 1.6 0 1 0 1.6 0 1.6 1.6 0 1 0-1.6 0Z",
    stroked: false,
    color: "currentColor",
  },
  sweat: {
    d: "M0-4.2C1.6-1.6 3 .2 3 1.6A3 3 0 0 1-3 1.6C-3 .2-1.6-1.6 0-4.2Z",
    stroked: false,
    color: "#7cc8ff",
  },
};

interface AvatarNodes {
  group: SVGGElement;
  body: SVGPathElement;
  eyes: SVGPathElement[];
  svg: SVGSVGElement;
}

export function collectNodes(svg: SVGSVGElement): AvatarNodes {
  let group: SVGGElement | undefined;
  const svgChildren = svg.children;
  for (let i = 0; i < svgChildren.length; i++) {
    const el = svgChildren[i];
    if (el instanceof SVGGElement && el.getAttribute("data-part") === "group") {
      group = el;
      break;
    }
  }
  if (!group) throw new Error('Agent avatar markup is missing "group".');

  let body: SVGPathElement | undefined;
  const eyes: SVGPathElement[] = [];
  const groupChildren = group.children;
  for (let i = 0; i < groupChildren.length; i++) {
    const el = groupChildren[i];
    if (!(el instanceof SVGPathElement)) continue;
    const part = el.getAttribute("data-part");
    if (part === "body" && !body) body = el;
    else if (part === "eye") eyes.push(el);
  }
  if (!body) throw new Error('Agent avatar markup is missing "body".');

  return { group, body, eyes, svg };
}

export class FrameWriter {
  private readonly nodes: AvatarNodes;
  private readonly paths: SVGPathElement[];
  private previous?: Frame;
  private palette?: Palette;
  private outline?: string | null;
  private kinds?: (ParticleKind | undefined)[];
  private particleTransforms?: number[];

  constructor(nodes: AvatarNodes) {
    this.nodes = nodes;
    // A remounted controller can take over an SVG that already displayed particles.
    const paths: SVGPathElement[] = [];
    const children = nodes.svg.children;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (el instanceof SVGPathElement && el.getAttribute("data-part") === "particle") {
        el.setAttribute("opacity", "0");
        paths.push(el);
      }
    }
    this.paths = paths;
  }

  matchesAppearance(palette: Palette, outline: string | null): boolean {
    return (
      this.palette !== undefined &&
      palette.body === this.palette.body &&
      palette.eye === this.palette.eye &&
      outline === this.outline
    );
  }

  write(frame: Frame, palette: Palette, outline: string | null): void {
    const prev = this.previous;
    if (frame === prev && this.matchesAppearance(palette, outline)) return;
    const n = this.nodes;
    if (frame.transform !== prev?.transform) n.group.setAttribute("transform", frame.transform);
    if (frame.body !== prev?.body) n.body.setAttribute("d", frame.body);
    if (palette.body !== this.palette?.body) n.body.setAttribute("fill", palette.body);
    if (outline !== this.outline) n.body.style.stroke = outline ?? "none";
    for (let i = 0; i < frame.eyes.length; i++) {
      this.writeEye(n.eyes[i]!, frame.eyes[i]!, prev?.eyes[i], palette);
    }
    for (let i = 0; i < frame.particles.length; i++) {
      let node = this.paths[i];
      if (!node) {
        node = n.svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
        node.setAttribute("data-part", "particle");
        node.setAttribute("stroke-width", String(PARTICLE_STROKE_WIDTH));
        node.setAttribute("stroke-linecap", "round");
        node.setAttribute("stroke-linejoin", "round");
        n.svg.appendChild(node);
        this.paths.push(node);
      }
      this.writeParticle(i, frame.particles[i]!, prev?.particles[i]);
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

  private writeParticle(index: number, particle: ParticleFrame, last?: ParticleFrame) {
    const node = this.paths[index]!;
    const kinds = (this.kinds ??= []);
    if (particle.kind !== kinds[index]) {
      const style = PARTICLES[particle.kind];
      node.setAttribute("d", style.d);
      node.setAttribute("fill", style.stroked ? "none" : style.color);
      node.setAttribute("stroke", style.stroked ? style.color : "none");
      kinds[index] = particle.kind;
    }
    if (particle.opacity !== last?.opacity) node.setAttribute("opacity", String(particle.opacity));
    const moved = !last || particle.x !== last.x || particle.y !== last.y;
    if (moved || particle.rotate !== last.rotate || particle.scale !== last.scale) {
      const rx = Math.round(particle.x * 100);
      const ry = Math.round(particle.y * 100);
      const rr = Math.round(particle.rotate * 10);
      const rs = Math.round(particle.scale * 100);
      const cache = (this.particleTransforms ??= []);
      const base = index * 4;
      const samePosition = cache[base] === rx && cache[base + 1] === ry;
      if (samePosition && cache[base + 2] === rr && cache[base + 3] === rs) return;
      cache[base] = rx;
      cache[base + 1] = ry;
      cache[base + 2] = rr;
      cache[base + 3] = rs;
      node.setAttribute(
        "transform",
        `translate(${particle.x.toFixed(2)} ${particle.y.toFixed(2)}) rotate(${particle.rotate.toFixed(1)}) scale(${particle.scale.toFixed(2)})`,
      );
    }
  }
}
