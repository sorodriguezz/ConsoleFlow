/* What comes out of a letter when it is typed. It is drawn over the terminal and never in it, only while something is still
   in the air: at rest there is no canvas and nothing runs. */

export const TYPING = ["none", "fire", "sparks", "stars", "confetti", "wave", "trail"] as const;
export type TypingEffect = (typeof TYPING)[number];

export interface Spot {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Bit {
  kind: Exclude<TypingEffect, "none">;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** How far it falls faster each second. Fire goes up by itself. */
  pull: number;
  size: number;
  turn: number;
  spin: number;
  age: number;
  life: number;
  color: string;
  wide: number;
}
export interface Shades {
  accent: string;
  /** For what has several colours. */
  many: string[];
}

/** What goes up from the first line has where to go. */
const ABOVE = 32;
/** More than these are not told apart, and a key held down would not stop adding. */
const MOST = 320;
const between = (from: number, to: number) => from + Math.random() * (to - from);
const some = <T,>(all: T[]): T => all[Math.floor(Math.random() * all.length)];
/** Some more or less, for half of one to be one every two letters. */
const times = (count: number, level: number) => Math.floor(count * level + Math.random());

const FLAME: [number, [number, number, number]][] = [[0, [255, 236, 150]], [0.25, [255, 180, 45]], [0.6, [255, 88, 24]], [1, [150, 22, 12]]];
function flame(at: number) {
  const next = Math.max(1, FLAME.findIndex(([end]) => at <= end));
  const [[from, a], [to, b]] = [FLAME[next - 1], FLAME[next]];
  const part = Math.min(1, (at - from) / (to - from));
  return a.map((one, i) => Math.round(one + (b[i] - one) * part)).join();
}

export function bitsOf(kind: TypingEffect, spot: Spot, level: number, shades: Shades): Bit[] {
  if (kind === "none") return [];
  const { x, y, width, height } = spot;
  const base: Bit = { kind, x: x + width / 2, y: y + height / 2, vx: 0, vy: 0, pull: 0, size: 1, turn: 0, spin: 0, age: 0, life: 0.5, color: shades.accent, wide: width };
  const unit = height / 18;
  const make = (count: number, one: () => Partial<Bit>) => Array.from({ length: times(count, level) }, () => ({ ...base, ...one() }));
  switch (kind) {
    case "fire":
      return make(14, () => ({ x: x + between(-0.1, 1.1) * width, y: y + height * between(0.1, 0.7), vx: between(-10, 10) * unit, vy: between(-70, -22) * unit, pull: -60 * unit, size: between(3.2, 6.8) * unit, life: between(0.35, 0.85) }));
    case "sparks":
      return make(9, () => {
        const [way, speed] = [between(-Math.PI, 0), between(50, 170) * unit];
        return { vx: Math.cos(way) * speed, vy: Math.sin(way) * speed, pull: 330 * unit, size: between(0.8, 1.6) * unit, life: between(0.25, 0.55), color: some(["#fff4c2", "#ffd35c", "#ff9d2e"]) };
      });
    case "stars":
      return make(4, () => ({ x: x + between(-0.5, 1.5) * width, y: y + between(-0.1, 1) * height, vx: between(-14, 14) * unit, vy: between(-34, -8) * unit, size: between(2.5, 5.5) * unit, turn: between(0, 1), spin: between(-2, 2), life: between(0.45, 0.9), color: Math.random() < 0.3 ? shades.many[0] : shades.accent }));
    case "confetti":
      return make(7, () => ({ vx: between(-85, 85) * unit, vy: between(-165, -70) * unit, pull: 420 * unit, size: between(1.6, 3) * unit, turn: between(0, 6), spin: between(-12, 12), life: between(0.55, 0.95), color: some(shades.many) }));
    case "wave":
      return [{ ...base, size: height * (0.6 + 0.7 * level), life: 0.42 }];
    case "trail":
      return [{ ...base, y, size: height, life: 0.35 + 0.45 * level }];
  }
}

function drawBit(to: CanvasRenderingContext2D, one: Bit) {
  const at = one.age / one.life;
  const left = 1 - at;
  switch (one.kind) {
    case "fire": {
      const size = one.size * (0.35 + 0.65 * left);
      const color = flame(at);
      // It catches little by little: the letter is read through it.
      const strong = 0.62 * left * Math.min(1, 0.25 + at * 4);
      const glow = to.createRadialGradient(one.x, one.y, 0, one.x, one.y, size);
      glow.addColorStop(0, `rgba(${color}, ${strong})`);
      glow.addColorStop(1, `rgba(${color}, 0)`);
      to.fillStyle = glow;
      to.fillRect(one.x - size, one.y - size, size * 2, size * 2);
      return;
    }
    case "sparks":
      to.globalAlpha = left;
      to.strokeStyle = one.color;
      to.lineWidth = one.size;
      to.beginPath();
      to.moveTo(one.x, one.y);
      to.lineTo(one.x - one.vx * 0.035, one.y - one.vy * 0.035);
      to.stroke();
      return;
    case "stars": {
      const size = one.size * Math.sin(Math.PI * Math.min(1, at * 0.9 + 0.1));
      to.globalAlpha = Math.min(1, left * 1.6);
      to.fillStyle = one.color;
      to.translate(one.x, one.y);
      to.rotate(one.turn);
      to.beginPath();
      to.moveTo(0, -size);
      for (const [x, y] of [[size, 0], [0, size], [-size, 0], [0, -size]]) to.quadraticCurveTo(0, 0, x, y);
      to.fill();
      return;
    }
    case "confetti":
      to.globalAlpha = Math.min(1, left * 2);
      to.fillStyle = one.color;
      to.translate(one.x, one.y);
      to.rotate(one.turn);
      // It turns in the air too: at times only its edge is seen.
      to.fillRect(-one.size, (-one.size / 2) * Math.cos(one.turn * 1.7), one.size * 2, one.size * Math.cos(one.turn * 1.7));
      return;
    case "wave":
      to.globalAlpha = left * 0.8;
      to.strokeStyle = one.color;
      to.lineWidth = 0.5 + 1.8 * left;
      to.beginPath();
      to.arc(one.x, one.y, one.size * (1 - left ** 3), 0, Math.PI * 2);
      to.stroke();
      return;
    case "trail":
      to.globalAlpha = 0.5 * left * left;
      to.fillStyle = one.color;
      to.shadowColor = one.color;
      to.shadowBlur = one.size * 0.7;
      to.fillRect(one.x - one.wide / 2, one.y, one.wide, one.size);
  }
}

/** The ones of a terminal, over it. */
export class Bursts {
  private canvas: HTMLCanvasElement | null = null;
  private bits: Bit[] = [];
  private frame = 0;
  private last = 0;
  constructor(private readonly over: HTMLElement) {}

  /** `spot` is counted from the corner of what it is over. */
  burst(kind: TypingEffect, spot: Spot, level: number, shades: Shades) {
    this.bits = [...this.bits, ...bitsOf(kind, spot, level, shades)].slice(-MOST);
    if (this.frame || this.bits.length === 0) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.step);
  }
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.bits = [];
    this.canvas?.remove();
    this.canvas = null;
  }
  private readonly step = (now: number) => {
    const past = Math.min(0.04, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.bits = this.bits.filter((one) => (one.age += past) < one.life);
    const { clientWidth: width, clientHeight: height } = this.over;
    if (this.bits.length === 0 || !width || !height) return this.stop();
    if (!this.canvas) {
      this.canvas = document.createElement("canvas");
      this.canvas.className = "typed-over";
      this.canvas.setAttribute("aria-hidden", "true");
      this.canvas.style.cssText = `top: ${-ABOVE}px; height: calc(100% + ${ABOVE}px)`;
      this.over.append(this.canvas);
    }
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const [wide, high] = [Math.round(width * scale), Math.round((height + ABOVE) * scale)];
    if (this.canvas.width !== wide || this.canvas.height !== high) Object.assign(this.canvas, { width: wide, height: high });
    const to = this.canvas.getContext("2d");
    if (!to) return this.stop();
    to.setTransform(1, 0, 0, 1, 0, 0);
    to.clearRect(0, 0, wide, high);
    for (const one of this.bits) {
      one.vy += one.pull * past;
      one.x += one.vx * past;
      one.y += one.vy * past;
      one.turn += one.spin * past;
      to.save();
      to.setTransform(scale, 0, 0, scale, 0, ABOVE * scale);
      if (one.kind === "fire" || one.kind === "sparks") to.globalCompositeOperation = "lighter";
      drawBit(to, one);
      to.restore();
    }
    this.frame = requestAnimationFrame(this.step);
  };
}

/** One letter of what is on screen, by its cell. */
export interface Cell {
  chars: string;
  x: number;
  y: number;
  width: number;
}
/** Which of the letters that wait are already drawn before the cursor: the first ones of them, the last thing there. Asked
 *  to what is on screen: of a password, that is not drawn, nothing is said. */
export function drawnOf(waiting: string[], before: Cell[]): Cell[] {
  for (let count = Math.min(waiting.length, before.length); count > 0; count--) {
    const last = before.slice(-count);
    if (last.every((one, at) => (one.chars || " ") === waiting[at])) return last;
  }
  return [];
}
