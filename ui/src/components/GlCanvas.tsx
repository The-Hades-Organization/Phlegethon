// The canvas behind the four animated backgrounds: one WebGL 2 triangle over the whole area, 20 frames per second, and
// no work at all while it is paused, off screen or in a hidden tab.
import { useEffect, useRef, useState } from "react";

const FPS = 20;
const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export interface Program {
  handle: WebGLProgram;
  /** Location of a uniform, found once. */
  at: (name: string) => WebGLUniformLocation | null;
}
export interface Scene {
  /** Canvas pixels for each CSS pixel. */
  ratio: number;
  /** Time of the first frame, which is also the still one, and how much it grows per second. */
  start: number;
  rate: number;
  /** One complete fragment shader for each program. */
  fragments: string[];
  /** Runs once with the context; returns what draws a frame. */
  setup: (
    gl: WebGL2RenderingContext,
    programs: Program[],
  ) => (width: number, height: number, time: number) => void;
}

/** "#rrggbb" as a GLSL literal. */
export const vec3 = (hex: string) =>
  `vec3(${[1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(6)).join(", ")})`;
/** Draws the triangle with one of the programs, over the target in use. */
export function cover(
  gl: WebGL2RenderingContext,
  program: Program,
  width: number,
  height: number,
  time: number,
) {
  gl.viewport(0, 0, width, height);
  gl.useProgram(program.handle);
  gl.uniform2f(program.at("uSize"), width, height);
  gl.uniform1f(program.at("uTime"), time);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function link(gl: WebGL2RenderingContext, fragment: string): Program {
  const handle = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(handle, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(handle);
  const found = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!found.has(name)) found.set(name, gl.getUniformLocation(handle, name));
    return found.get(name)!;
  };
  return { handle, at };
}

export default function GlCanvas({ scene, paused }: { scene: Scene; paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [generation, setGeneration] = useState(0);
  const pausedRef = useRef(paused);
  const wakeRef = useRef<() => void>(undefined);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    });
    if (!gl) return;
    const programs = scene.fragments.map(fragment => link(gl, fragment));
    // with this extension the browser compiles on its own while the page keeps answering
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    let draw: ReturnType<Scene["setup"]> | undefined;
    let time = scene.start;
    let last = 0;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visible = true;

    const request = () => {
      timer = undefined;
      raf = requestAnimationFrame(frame);
    };
    const wake = () => {
      if (!raf && !timer && visible && !document.hidden && !gl.isContextLost()) request();
    };
    const frame = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || gl.isContextLost()) return;
      if (!draw) {
        if (
          parallel &&
          !programs.every(({ handle }) => gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR))
        )
          return request();
        if (!programs.every(({ handle }) => gl.getProgramParameter(handle, gl.LINK_STATUS))) return;
        gl.bindVertexArray(gl.createVertexArray());
        draw = scene.setup(gl, programs);
      }
      const moving = !pausedRef.current;
      if (moving && last) time += Math.min(0.05, (now - last) / 1000) * scene.rate;
      last = moving ? now : 0;
      draw(canvas.width, canvas.height, time);
      // a timer instead of skipped frames: between two frames the page does not wake up at all
      if (moving) timer = setTimeout(request, 1000 / FPS - 4);
    };
    wakeRef.current = wake;

    const resizes = new ResizeObserver(() => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scene.ratio));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scene.ratio));
      draw?.(canvas.width, canvas.height, time);
      wake();
    });
    resizes.observe(canvas);
    const intersections = new IntersectionObserver(entries => {
      visible = entries.at(-1)!.isIntersecting;
      last = 0;
      wake();
    });
    intersections.observe(canvas);
    const onVisibility = () => {
      last = 0;
      wake();
    };
    const onLost = (e: Event) => e.preventDefault();
    const onRestored = () => setGeneration(n => n + 1);
    document.addEventListener("visibilitychange", onVisibility);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      resizes.disconnect();
      intersections.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      // frees everything of the context; a connected canvas still needs it (a development remount)
      if (!canvas.isConnected) gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [scene, generation]);

  useEffect(() => {
    pausedRef.current = paused;
    wakeRef.current?.();
  }, [paused]);

  return <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" aria-hidden />;
}
