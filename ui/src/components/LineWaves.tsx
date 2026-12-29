// React Bits LineWaves, reduced to one look: the live signal of the Now tab. Its settings became constants of the
// shader, and the pointer, the click ripples, the intro, the edge fade and the light mode are gone. The canvas is in
// GlCanvas.tsx.
import GlCanvas, { cover, type Scene, vec3 } from "./GlCanvas";

const RATIO = 0.6;
const START = 12;
const LINES = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform float uTime;
out vec4 outColor;
const float LINES = 20.0;
const float PIXEL = ${RATIO};
const vec3 COLOR_1 = ${vec3("#f7a24f")};
const vec3 COLOR_2 = ${vec3("#e0552b")};
const vec3 COLOR_3 = ${vec3("#a8261a")};

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), w.x), w.y);
}

float bend(vec2 p, float t) {
  vec2 q = p * 2.0;
  float w = 0.6 * sin(q.x * 0.55 + t * 0.4 + 0.6 * sin(q.y * 0.9 - t * 0.28));
  w += 0.21 * sin(q.x * 1.3 - t * 0.33 + q.y * 0.8 + 1.3);
  w += 0.12 * sin(q.y * 2.3 + q.x * 0.9 - t * 0.37 + 0.4);
  return w * 0.46;
}

float river(vec2 p, float y, float t) {
  float drift = 0.7 * (0.18 * sin(p.x * 1.6 - t * 0.33 + 0.7) + 0.1 * sin(p.x * 3.1 + t * 0.21));
  float center = 0.5 * (0.2 * sin(t * 0.17) + 0.08 * sin(t * 0.29 + 1.3));
  float near = (y - center - drift) / 0.13;
  float far = (y + 0.22 * sin(t * 0.13 + 2.0) - drift * 0.6 + 0.3) / 0.0715;
  return max(exp(-near * near), exp(-far * far) * 0.7);
}

vec3 palette(float x) {
  x = fract(x) * 3.0;
  if (x < 1.0) return mix(COLOR_1, COLOR_2, smoothstep(0.0, 1.0, x));
  if (x < 2.0) return mix(COLOR_2, COLOR_3, smoothstep(1.0, 2.0, x));
  return mix(COLOR_3, COLOR_1, smoothstep(2.0, 3.0, x));
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uSize) / uSize.y;
  float c = cos(radians(-33.0));
  float s = sin(radians(-33.0));
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  float t = uTime;

  float y = p.y + bend(p, t);
  float phi = y * LINES;
  float fw = max(fwidth(phi), 1e-5);
  float crowd = smoothstep(0.18, 0.5, fw);

  float fold = smoothstep(1.3, 2.2, fw * uSize.y / LINES);
  float shimmer = mix(1.0, smoothstep(0.15, 0.85, noise(vec2(y * 1.6 + t * 0.07, p.x * 0.55 - t * 0.22))), 0.5);
  float lit = max(river(p, y, t), fold * 0.9) * shimmer;
  float light = 0.07 + 0.93 * lit;

  float dist = abs(fract(phi + 0.5) - 0.5) / fw;
  float width = 1.5 * PIXEL * (1.0 + 1.5 * lit);
  float cover = clamp(min(dist + width * 0.5, 0.5) - max(dist - width * 0.5, -0.5), 0.0, 1.0);
  cover = mix(cover, min(width * fw, 1.0), crowd);
  float halo = exp(-dist / (2.2 * PIXEL)) * (1.0 - crowd) * 0.6;
  float thread = mix(1.0, 0.55 + 0.45 * hash(vec2(floor(phi + 0.5), 7.3)), 0.45 * (1.0 - crowd));

  vec3 tint = palette(y * 0.3 + p.x * 0.2 + (t - ${START}.0) * 0.02);
  vec3 color = clamp(tint * (cover + halo) * thread * light, 0.0, 1.0);
  float alpha = max(color.r, max(color.g, color.b));
  float dither = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  outColor = vec4(min(clamp(color + dither, 0.0, 1.0), vec3(alpha)), alpha);
}`;

const scene: Scene = {
  ratio: RATIO,
  start: START,
  rate: 0.5,
  fragments: [LINES],
  setup:
    (gl, [lines]) =>
    (width, height, time) =>
      cover(gl, lines, width, height, time),
};

export default function LineWaves({ paused }: { paused: boolean }) {
  return <GlCanvas scene={scene} paused={paused} />;
}
