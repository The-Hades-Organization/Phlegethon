// React Bits FloatingLines, reduced to one look: the two streams that cross in the Compare tab. Its settings became
// constants of the shader, and the pointer, the parallax, the click swirl, the intro, the dashes and the light mode are
// gone. The canvas is in GlCanvas.tsx.
import GlCanvas, { type Scene, vec3, cover } from "./GlCanvas";

const RATIO = 0.6;
const COUNT = 12;
/** Phase of the first line and from one line to the next one, and where the stream starts. */
const STREAMS = [
  { offset: 1, step: 0.2, shift: 10 },
  { offset: 2, step: 0.15, shift: 5 },
];
const STREAM = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec2 uLine[${COUNT * STREAMS.length}];
out vec4 outColor;
const float RATIO = ${RATIO};
const float WIDTH = 0.75 * RATIO;
const float SOFT = 0.75 * RATIO;
const float REACH = 11.0 * RATIO * 5.081404;
const vec3 FIRST = ${vec3("#e0552b")};
const vec3 LAST = ${vec3("#f7a24f")};

vec2 warp(vec2 p, float rotate) {
  float angle = rotate * log(length(p) + 1.0);
  return p * mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
}

void stream(vec2 r, int first, float lift, float strength, float blur, inout vec3 light, inout vec3 bloom) {
  float width = WIDTH * (1.0 + blur * 2.5);
  float soft = SOFT * (1.0 + blur * 7.0);
  float energy = (WIDTH + SOFT) / (width + soft) * strength;
  float cut = REACH + width * 2.0 + soft;
  float sx = sin(r.x);
  float cx = cos(r.x);

  for (int i = 0; i < ${COUNT}; i++) {
    vec2 line = uLine[first + i];
    float m = r.y + lift - (sx * line.x + cx * line.y);
    float d = abs(m) / max(length(vec2(dFdx(m), dFdy(m))), 1e-5);
    if (d >= cut) continue;
    float core = smoothstep(width + soft, width - soft, d);
    float fall = 1.0 - d / cut;
    float halo = exp(-d / (2.6 * RATIO)) * 0.3 + exp(-d / (11.0 * RATIO)) * 0.02 * fall * fall;
    vec3 color = mix(pow(FIRST, vec3(2.2)), pow(LAST, vec3(2.2)), smoothstep(0.0, ${COUNT - 1}.0, float(i)));
    light += color * core * energy;
    bloom += color * halo * strength;
  }
}

void main() {
  vec2 screen = (2.0 * gl_FragCoord.xy - uSize) / uSize.y;
  screen.y = -screen.y;
  vec3 light = vec3(0.0);
  vec3 bloom = vec3(0.0);
  stream(warp(screen, -0.4) * vec2(-1.0, 1.0), 0, 0.5, 0.2, 0.5, light, bloom);
  stream(warp(screen, 0.2), ${COUNT}, 0.0, 1.0, 0.0, light, bloom);
  vec3 capped = 0.28 * (1.0 - exp(-bloom / 0.28));
  vec3 glow = pow(1.0 - exp(-(light + capped) * 1.2), vec3(1.0 / 2.2));
  outColor = vec4(glow, max(glow.r, max(glow.g, glow.b)));
}`;

const scene: Scene = {
  ratio: RATIO,
  start: 4,
  rate: 0.6,
  fragments: [STREAM],
  setup(gl, [stream]) {
    const lines = new Float32Array(COUNT * STREAMS.length * 2);
    return (width, height, time) => {
      STREAMS.forEach(({ offset, step, shift }, n) => {
        for (let i = 0; i < COUNT; i++) {
          const start = offset + step * i;
          const phase = 0.08 * i + shift + start + time * 0.1;
          const height = Math.sin(start + time * 0.2) * 0.3;
          lines.set([Math.cos(phase) * height, Math.sin(phase) * height], (n * COUNT + i) * 2);
        }
      });
      gl.useProgram(stream.handle);
      gl.uniform2fv(stream.at("uLine"), lines);
      cover(gl, stream, width, height, time);
    };
  },
};

export default function FloatingLines({ paused }: { paused: boolean }) {
  return <GlCanvas scene={scene} paused={paused} />;
}
