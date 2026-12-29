// React Bits Heatwave, reduced to one look: the waves of heat that rise in the Tests tab. Its settings became constants
// of the shader, and the pointer, the click waves, the intro, the shimmer and the grain are gone. The canvas is in
// GlCanvas.tsx.
import GlCanvas, { cover, type Scene, vec3 } from "./GlCanvas";

const HEAT = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform float uTime;
out vec4 outColor;

uint hashu(uint x) {
  x ^= x >> 16u; x *= 0x7feb352du;
  x ^= x >> 15u; x *= 0x846ca68bu;
  x ^= x >> 16u; return x;
}
float hash(vec2 p) {
  ivec2 c = ivec2(floor(p));
  uint h = hashu(uint(c.x) * 0x9e3779b9u ^ hashu(uint(c.y) + 0x7f4a7c15u));
  return float(h) / 4294967295.0;
}

vec4 ramp(float v) {
  float x = clamp(v, 0.0, 1.0) * 3.0;
  vec3 w = smoothstep(vec3(0.0, 1.0, 2.0), vec3(1.0, 2.0, 3.0), vec3(x));
  vec3 c = ${vec3("#8a1f10")} * w.x;
  c = mix(c, ${vec3("#e0552b")}, w.y);
  c = mix(c, ${vec3("#f7a24f")}, w.z);
  return vec4(c, 1.0 - (1.0 - w.x) * (1.0 - w.y) * (1.0 - w.z));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 p = (uv - vec2(0.5, 0.08)) * vec2(uSize.x / uSize.y * 0.68 / 3.0, 1.0);
  float r = length(p);
  float th = atan(p.x, p.y);

  float f = fract(pow(max(r, 1e-4), 0.65) * 6.5 / 1.6 - uTime * 0.15);
  float phase = f < 0.6 ? 0.5 * f / 0.6 : 0.5 + 0.5 * (f - 0.6) / 0.4;
  float ang = exp(-pow(abs(th) / 1.36, 2.4));
  float wave = pow(sin(3.14159265 * phase), 1.6 + 2.6 * (1.0 - ang));

  float amp = 0.55 + 0.10 * smoothstep(0.14, 0.28, r)
                   + 0.10 * smoothstep(0.28, 0.43, r)
                   + 0.13 * smoothstep(0.43, 0.63, r)
                   + 0.12 * smoothstep(0.63, 0.85, r);
  amp *= smoothstep(0.02, 0.12, r);

  float v = amp * ang * mix(wave, 1.0, 0.3 * smoothstep(0.45, 0.85, r));
  v += 0.06 * exp(-th * th / 4.0) * smoothstep(0.03, 0.3, r);

  vec4 ink = ramp(v);
  float dither = (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  outColor = vec4(clamp(ink.rgb + dither * ink.a, 0.0, ink.a), ink.a);
}`;

const scene: Scene = {
  ratio: 0.35,
  start: 2,
  rate: 0.35,
  fragments: [HEAT],
  setup:
    (gl, [heat]) =>
    (width, height, time) =>
      cover(gl, heat, width, height, time),
};

export default function Heatwave({ paused }: { paused: boolean }) {
  return <GlCanvas scene={scene} paused={paused} />;
}
