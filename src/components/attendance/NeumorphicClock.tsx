'use client';

/* Neumorphic analog clock (screen 1 of the Shift screen doc reference).
 * Pure CSS/SVG — no NPM clock package needed (avoids adding a dependency the
 * other modules don't use; the reference look is fully reproducible with
 * soft dual box-shadows on a light surface). Ticks once per second; hands
 * driven by the tested clockHandAngles() from the shift-master model.
 */

import { useEffect, useState } from 'react';
import { clockHandAngles } from '@/lib/shift-master/model';

const TWO_PI = Math.PI * 2;

function Hand({
  angle,
  length,
  width,
  color,
  rounded = true,
}: {
  angle: number;
  length: number;
  width: number;
  color: string;
  rounded?: boolean;
}) {
  // 0° = 12 o'clock; rotate around the clock center (100,100)
  const rad = ((angle - 90) * Math.PI) / 180;
  const x2 = 100 + length * Math.cos(rad);
  const y2 = 100 + length * Math.sin(rad);
  return (
    <line
      x1={100}
      y1={100}
      x2={x2}
      y2={y2}
      stroke={color}
      strokeWidth={width}
      strokeLinecap={rounded ? 'round' : 'butt'}
    />
  );
}

export default function NeumorphicClock({
  size = 190,
  hour,
  minute,
  second,
  label,
  sublabel,
}: {
  size?: number;
  /** time to display; undefined → live ticking from Date */
  hour?: number;
  minute?: number;
  second?: number;
  label?: string;
  sublabel?: string;
}) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // On the server + first paint, render a neutral 10:08 face (avoids a jump);
  // once mounted, the live time takes over.
  const h = hour ?? now?.getHours() ?? 10;
  const m = minute ?? now?.getMinutes() ?? 8;
  const s = second ?? now?.getSeconds() ?? 0;

  const angles = clockHandAngles(h, m, s);
  const scale = size / 200;

  return (
    <div className="flex flex-col items-center gap-3 select-none" aria-hidden="true">
      <div
        className="relative rounded-full"
        style={{
          width: size,
          height: size,
          background: 'linear-gradient(145deg, #f0f4f8, #d8dee6)',
          boxShadow:
            '8px 8px 16px rgba(163, 177, 198, 0.55), -8px -8px 16px rgba(255, 255, 255, 0.9)',
        }}
      >
        <svg width={size} height={size} viewBox="0 0 200 200" className="block">
          {/* dial ticks: 12 majors, 60 minors */}
          {Array.from({ length: 60 }, (_, i) => {
            const a = (i * 6 - 90) * (Math.PI / 180);
            const major = i % 5 === 0;
            const r1 = major ? 78 : 82;
            const r2 = 86;
            return (
              <line
                key={i}
                x1={100 + r1 * Math.cos(a)}
                y1={100 + r1 * Math.sin(a)}
                x2={100 + r2 * Math.cos(a)}
                y2={100 + r2 * Math.sin(a)}
                stroke={major ? '#94a3b8' : '#cbd5e1'}
                strokeWidth={major ? 2.5 : 1.2}
                strokeLinecap="round"
              />
            );
          })}
          {/* numerals 12 / 3 / 6 / 9 */}
          {[12, 3, 6, 9].map((n) => {
            const a = (n * 30 - 90) * (Math.PI / 180);
            const x = 100 + 62 * Math.cos(a);
            const y = 100 + 62 * Math.sin(a);
            return (
              <text
                key={n}
                x={x}
                y={y}
                textAnchor="middle"
                dominantBaseline="central"
                fill="#475569"
                fontSize={15 * scale < 10 ? 10 : 14}
                fontWeight={600}
                fontFamily="inherit"
              >
                {n}
              </text>
            );
          })}
          {/* hands */}
          <Hand angle={angles.hour} length={46} width={5.5} color="#334155" />
          <Hand angle={angles.minute} length={66} width={4} color="#475569" />
          <Hand angle={angles.second} length={76} width={1.8} color="#f97316" rounded={false} />
          {/* center hub — inner shadow + subtle dot */}
          <circle cx={100} cy={100} r={6.5} fill="#334155" />
          <circle cx={100} cy={100} r={2.6} fill="#f8fafc" />
        </svg>
      </div>
      {label && (
        <div className="text-center leading-tight">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</p>
          {sublabel && <p className="text-[11px] text-slate-400 mt-0.5">{sublabel}</p>}
        </div>
      )}
    </div>
  );
}

/** Polar helper kept exported for any future dial annotations. */
export function polarPoint(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad), twoPi: TWO_PI };
}
