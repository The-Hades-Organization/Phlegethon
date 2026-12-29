// React Bits Silk, reduced to one look: the lava river of the Days tab. Its settings became constants of the shader, and
// the pointer, the click ripples, the intro, the grain and the light mode are gone. The canvas is in GlCanvas.tsx.
import GlCanvas, { cover, type Scene, vec3 } from "./GlCanvas";

const RATIO = 0.4;
const SILK = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform float uTime;
out vec4 outColor;

float silk(vec2 uv) {
  float c = cos(0.1);
  float s = sin(0.1);
  vec2 tex = mat2(c, -s, s, c) * (uv * 0.8) * 0.8;
  tex.y += 0.03 * sin(8.0 * tex.x - uTime);
  float fold = tex.x + tex.y + cos(3.0 * tex.x + 5.0 * tex.y) + 0.02 * uTime;
  return 0.6 + 0.4 * sin(5.0 * fold + sin(20.0 * (tex.x + tex.y - 0.1 * uTime)));
}
`;
/** The bright crests, small and blurred by the mipmaps. */
const CRESTS = `${SILK}
void main() {
  float n = clamp((silk(gl_FragCoord.xy / uSize) - 0.2) / 0.8, 0.0, 1.0);
  outColor = vec4(pow(n, 6.0), 0.0, 0.0, 1.0);
}`;
const CLOTH = `${SILK}
uniform sampler2D uCrests;
const vec3 COLOR = ${vec3("#c2401f")};
const vec3 SHEEN = ${vec3("#f7a24f")};

vec3 softClip(vec3 c) {
  vec3 over = max(c - 0.75, 0.0);
  return min(c, 0.75) + 0.25 * (1.0 - exp(-over * 4.0));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 pixel = ${RATIO} / uSize;
  float pattern = silk(uv);
  float n = clamp((pattern - 0.2) / 0.8, 0.0, 1.0);

  float gx = silk(uv + vec2(pixel.x, 0.0)) - pattern;
  float gy = silk(uv + vec2(0.0, pixel.y)) - pattern;
  vec3 normal = normalize(vec3(-gx * 26.0, -gy * 26.0, 1.0));
  vec3 toLight = normalize(vec3(-0.55, 0.7, 0.85));
  float relief = 1.0 + (dot(normal, toLight) - toLight.z) * 0.54;
  vec3 halfway = normalize(toLight + vec3(0.0, 0.0, 1.0));
  float gloss = pow(max(dot(normal, halfway), 0.0), 48.0) * smoothstep(0.25, 0.85, n);
  float shine = (gloss * 0.85 + pow(n, 5.0) * 0.4) * 0.5;

  float bloom = textureLod(uCrests, uv, 1.0).r * 0.35;
  bloom += textureLod(uCrests, uv, 2.0).r * 0.3;
  bloom += textureLod(uCrests, uv, 3.0).r * 0.2;
  bloom += textureLod(uCrests, uv, 4.0).r * 0.15;

  float shade = 0.149 + 0.851 * pow(n, 1.42);
  vec3 tone = mix(COLOR, pow(COLOR, vec3(1.45)), (1.0 - n) * 0.3);
  vec3 extra = mix(COLOR, SHEEN, 0.8) * (shine + bloom * 0.165);
  outColor = vec4(clamp(softClip(tone * shade * relief + extra), 0.0, 1.0), 1.0);
}`;

const scene: Scene = {
  ratio: RATIO,
  start: 3,
  rate: 0.22,
  fragments: [CRESTS, CLOTH],
  setup(gl, [crests, cloth]) {
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    let size = "";
    return (width, height, time) => {
      const w = Math.max(1, Math.round(width / 4));
      const h = Math.max(1, Math.round(height / 4));
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      if (size !== `${w}x${h}`) {
        size = `${w}x${h}`;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      }
      cover(gl, crests, w, h, time);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      cover(gl, cloth, width, height, time);
    };
  },
};

export default function Silk({ paused }: { paused: boolean }) {
  return <GlCanvas scene={scene} paused={paused} />;
}
