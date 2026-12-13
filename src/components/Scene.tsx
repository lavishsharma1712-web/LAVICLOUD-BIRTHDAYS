import { useEffect, useRef } from 'react';

type Vec3 = { x: number; y: number; z: number };

/**
 * Lightweight 3D scene rendered on a 2D canvas with real perspective
 * projection: a rotating wireframe sphere, an orbiting ring of particles and
 * a depth-sorted star field. No WebGL dependency, works on every device.
 */
export function Scene({ className = 'scene-canvas' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const stars: Vec3[] = Array.from({ length: 220 }, () => ({
      x: (Math.random() - 0.5) * 2,
      y: (Math.random() - 0.5) * 2,
      z: Math.random(),
    }));

    const sphere: Vec3[] = [];
    const rings = 7;
    const segments = 22;
    for (let r = 1; r < rings; r += 1) {
      const phi = (Math.PI * r) / rings;
      for (let s = 0; s < segments; s += 1) {
        const theta = (2 * Math.PI * s) / segments;
        sphere.push({
          x: Math.sin(phi) * Math.cos(theta),
          y: Math.cos(phi),
          z: Math.sin(phi) * Math.sin(theta),
        });
      }
    }

    const orbit = Array.from({ length: 42 }, (_, i) => ({
      angle: (i / 42) * Math.PI * 2,
      radius: 1.28 + (i % 5) * 0.045,
      tilt: (i % 3) * 0.18,
    }));

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const project = (p: Vec3, scale: number, cx: number, cy: number) => {
      const fov = 2.6;
      const z = p.z + fov;
      if (z <= 0.05) return null;
      return { x: cx + (p.x * scale) / z, y: cy + (p.y * scale) / z, z: p.z };
    };

    const rotate = (p: Vec3, ax: number, ay: number): Vec3 => {
      const cosY = Math.cos(ay);
      const sinY = Math.sin(ay);
      const x1 = p.x * cosY - p.z * sinY;
      const z1 = p.x * sinY + p.z * cosY;
      const cosX = Math.cos(ax);
      const sinX = Math.sin(ax);
      const y2 = p.y * cosX - z1 * sinX;
      const z2 = p.y * sinX + z1 * cosX;
      return { x: x1, y: y2, z: z2 };
    };

    let t = 0;
    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.46;
      const scale = Math.min(width, height) * 0.62;

      // depth-sorted star field
      for (const star of stars) {
        const drift = reduce ? 0 : t * 0.00006;
        const p = rotate({ ...star, z: ((star.z + drift) % 1) - 0.5 }, 0.1, t * 0.00004);
        const proj = project(p, scale * 1.7, cx, cy);
        if (!proj) continue;
        const depth = Math.max(0.12, 1 - (p.z + 0.5));
        const size = depth * 1.9;
        const hue = 250 + (star.x + 0.5) * 80;
        ctx.fillStyle = `hsla(${hue}, 90%, ${72 + depth * 12}%, ${0.16 + depth * 0.55})`;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, size, 0, Math.PI * 2);
        ctx.fill();
      }

      // glowing core
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, scale * 0.42);
      glow.addColorStop(0, 'rgba(139,92,246,0.34)');
      glow.addColorStop(0.45, 'rgba(34,211,238,0.12)');
      glow.addColorStop(1, 'rgba(5,4,13,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, scale * 0.42, 0, Math.PI * 2);
      ctx.fill();

      // wireframe sphere
      const ay = t * 0.00016;
      const ax = 0.32 + Math.sin(t * 0.00011) * 0.1;
      const projected = sphere
        .map((p) => {
          const rp = rotate(p, ax, ay);
          return { proj: project(rp, scale, cx, cy), depth: rp.z };
        })
        .filter((item) => item.proj)
        .sort((a, b) => a.depth - b.depth);

      for (const item of projected) {
        const proj = item.proj!;
        const front = (item.depth + 1) / 2;
        ctx.fillStyle = `rgba(${140 + front * 60}, ${190 + front * 40}, 255, ${0.08 + front * 0.34})`;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, 0.7 + front * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // orbit ring
      for (const item of orbit) {
        const angle = item.angle + t * 0.00042;
        const p = rotate(
          { x: Math.cos(angle) * item.radius, y: Math.sin(angle * 0.5) * item.tilt, z: Math.sin(angle) * item.radius },
          ax * 0.6,
          ay * 0.4,
        );
        const proj = project(p, scale, cx, cy);
        if (!proj) continue;
        const front = (p.z + 1.4) / 2.8;
        ctx.fillStyle = `rgba(244, 114, 182, ${0.18 + front * 0.6})`;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, 1 + front * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reduce) {
        t += 16;
        raf = requestAnimationFrame(draw);
      }
    };

    draw();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
