"use client";

import { useEffect, useRef } from "react";

const glyphs = "dots.code---0011++//><:[]   ";
const blocks = [[-1,-1],[1,-1],[0,0],[-1,1],[1,1]];

type Point = [number, number];

function paint(canvas: HTMLCanvasElement, mode: number, animate: boolean, dark: boolean) {
  const ctx = canvas.getContext("2d")!;
  const ink = dark ? "#a4e7da" : "#102322";
  const paper = dark ? "#102522" : "#a4e7da";
  const contrast = dark ? "#000806" : "#e6fff9";
  const pointer = { x: 0, y: 0, active: false };
  let width = 0, height = 0, scale = 1, frame = 0, previous = 0, time = 0;
  let dx = 0, dy = 0, over = 0, visible = false;
  let impact = -2;

  // Cache rows of characters. Each frame moves strips instead of typesetting thousands of glyphs.
  const strip = document.createElement("canvas");
  strip.width = 2400;
  strip.height = 60;
  const type = strip.getContext("2d")!;
  type.font = "bold 16px monospace";
  for (let i = 0; i < 240; i++) {
    for (let row = 0; row < 3; row++) {
      type.fillStyle = [ink, paper, contrast][row];
      type.fillText(glyphs[(i + Math.floor(i / 8) * 3) % glyphs.length], i * 10, row * 20 + 16);
    }
  }

  function face(origin: Point, u: Point, v: Point, color: string, row: number, opacity: number) {
    const w = Math.hypot(...u), h = Math.hypot(...v);
    ctx.save();
    ctx.transform(u[0]/w, u[1]/w, v[0]/h, v[1]/h, ...origin);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    for (let y = 0; y < h; y += 9) {
      const offset = (y * 17 + time * 32 + Math.sin(y * .06 + time) * 25 + 100) % 600;
      ctx.globalAlpha = opacity * (.7 + .3 * Math.sin(y * .8 - time));
      ctx.drawImage(strip, offset, row * 20, w * 2, 20, 0, y, w, 9);
    }
    ctx.restore();
  }

  function draw() {
    if (!width || !height) return;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(scale, scale);
    const half = width / scale / 2;
    const t = time;
    const intro = animate ? Math.min(1, t / .85) : 1;
    const wave = (x: number) => Math.sin(x * .023 - t * 2) * 25 + Math.sin(x * .011 + t) * 40;
    const px = dx * half, py = dy * height / scale / 2;
    const pulse = Math.min(1, t - impact);

    // Bend the character field around the pointer and the moving signal.
    for (let y = -290; y < 300; y += 11) {
      const start = 250 + 90 * Math.sin(t * .5 + y * .014) + 55 * Math.sin(y * .044 - t);
      for (let x = -half; x < half; x += 42) {
        const distance = Math.hypot(x - px, y - py);
        const ripple = Math.exp(-Math.abs(distance - pulse * 440) / 40) * (1 - pulse);
        const bend = over * Math.exp(-distance * .012) + ripple;
        const band = Math.exp(-Math.abs(y - wave(x)) * .009);
        const fade = Math.min(1, (x + half) / 140, (half - x) / 110, (300 - Math.abs(y)) / 88);
        ctx.globalAlpha = Math.min(1, Math.max(0, fade) * (.06 + .36 * band + .58 * bend));
        ctx.drawImage(strip, (start + (x + half) * 1.8 + 80 * bend + (t * 40) % 180) % 2200,
          0, 76, 20, x, y + 4 * Math.sin(x * .013 + y * .042 + t) + (y - py) * bend, 42, 11);
      }
    }
    // Disperse pixels along the same wave as the text, then draw them back to the grid.
    ctx.fillStyle = ink;
    for (let i = 0; i < 640; i++) {
      const phase = (i * .618034 + t * .085) % 1;
      const x = (phase * 2 - 1) * half;
      const y = wave(x) + Math.sin(i * 417.1 + t * .5) * (50 + 155 * Math.sin(i * 2.7));
      const angle = Math.atan2(y - py, x - px);
      const radius = Math.hypot(x - px, y - py);
      const push = 110 * (over * Math.exp(-radius / 80) + (1 - pulse) * Math.exp(-Math.abs(radius - pulse * 440) / 90));
      const size = 1 + i % 4;
      ctx.globalAlpha = Math.sin(phase * Math.PI) * (.28 + .26 * Math.sin(t * 2 + i));
      ctx.fillRect(x + Math.cos(angle) * push, y + Math.sin(angle) * push, size, size);
    }
    ctx.globalAlpha = 1;
    ctx.translate(dx * 12, dy * 9 + Math.sin(t * 1.2) * 5);
    const tilt = .12 + Math.sin(t * .56) * .045 + dx * .07;
    ctx.transform(1, -tilt, .055 + dy * .06, 1, 0, 0);
    const zoom = 1 - .12 * Math.sin(pulse * Math.PI) - .06 * over;
    ctx.scale(zoom, zoom);
    function box(x: number, y: number, w: number, h: number, depth: number, seed: number): Point {
      const spread = (1 - intro) ** 3;
      x += spread * (seed % 2 ? -210 : 185);
      y += spread * (seed % 3 - 1) * 240;
      const a = depth * (.85 + dx * .28);
      const b = depth * (.62 - dy * .24);
      face([x, y], [w, 0], [a, b], contrast, 0, .46);
      face([x, y], [a, b], [0, h], paper, 0, .94);
      face([x + a, y + b], [w, 0], [0, h], ink, 1, .49);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.3;
      ctx.strokeRect(x + a, y + b, w, h);
      ctx.beginPath();
      ctx.moveTo(x + a, y + b + h);
      ctx.lineTo(x, y + h);
      ctx.lineTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w + a, y + b);
      ctx.moveTo(x, y);
      ctx.lineTo(x + a, y + b);
      ctx.stroke();
      return [x + a, y + b];
    }

    if (mode === 0) {
      blocks.forEach(([x,y], i) => {
        const gap = 142 + 8 * Math.sin(t * 1.25) + over * 10 + Math.sin(pulse * Math.PI) * 24;
        box(x * gap - 76, y * gap - 71 + Math.cos(t * 1.6 + i * 2) * 5, 116, 116, 43, i);
      });
    } else if (mode === 1) {
      const front = box(-220, -164, 405, 287, 34, 0);
      ctx.translate(...front);
      ctx.fillStyle = paper;
      ctx.fillRect(14, 45, 376, 225);
      for (let i = 0; i < 3; i++) ctx.fillRect(17 + i * 19, 18, 10, 10);
      ctx.fillStyle = ink;
      ctx.fillRect(85, 45, 2, 225);
      for (let i = 0; i < 8; i++) ctx.fillRect(105, 70 + i * 21, 70 + (i * 33 + t * 25) % 173, 7);
      ctx.fillRect(106, 240, 264, 13);
    } else {
      for (let i = -8; i <= 8; i++) {
        const h = 25 + (1 - Math.abs(i) / 9) * (90 + 230 * (.5 + .5 * Math.cos(t * 4 + i * 1.43)));
        box(i * 26 - 14, -h / 2 - 6, 15, h, 11, i + 8);
      }
    }
    ctx.restore();
  }

  function tick(now: number) {
    if (now - previous >= 32) {
      time += Math.min(.06, (now - previous) / 1000);
      previous = now;
      dx += (pointer.x - dx) * .12;
      dy += (pointer.y - dy) * .12;
      over += (Number(pointer.active) - over) * .12;
      draw();
    }
    frame = requestAnimationFrame(tick);
  }
  function move(e: PointerEvent) {
    pointer.x = e.offsetX / width * 2 - 1;
    pointer.y = e.offsetY / height * 2 - 1;
    pointer.active = true;
  }
  function leave() { pointer.active = false; pointer.x = pointer.y = 0; }
  function burst(e: PointerEvent) { move(e); impact = time; }
  const resize = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    scale = Math.min(width / 600, height / 600);
    draw();
  });
  const observer = new IntersectionObserver(([entry]) => {
    if (visible === entry.isIntersecting || !animate) return;
    visible = entry.isIntersecting;
    if (visible) frame = requestAnimationFrame(tick);
    else cancelAnimationFrame(frame);
  });
  resize.observe(canvas);
  observer.observe(canvas);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerdown", burst);
  canvas.addEventListener("pointerleave", leave);
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    observer.disconnect();
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerdown", burst);
    canvas.removeEventListener("pointerleave", leave);
  };
}

export function Field({ mode, animate, dark }: { mode: number; animate: boolean; dark: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => paint(ref.current!, mode, animate, dark), [mode, animate, dark]);
  return <canvas ref={ref} aria-hidden="true"/>;
}
