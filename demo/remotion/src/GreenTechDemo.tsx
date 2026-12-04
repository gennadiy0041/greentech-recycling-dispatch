// Ролик «Машина 2 задерживается»: задача → действие в настоящей записи → крупный план результата → финал.
// Все тайминги, приближения и цифры титров — из src/timeline.json (его собирает demo/edit/build-edit.mjs
// из записи Playwright и чисел, считанных прямо из интерфейса).
import { Video } from '@remotion/media';
import { AbsoluteFill, Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { C, F } from './theme';
import timeline from './timeline.json';

type Key = { frame: number; s: number; cx: number; cy: number };

const EASE = Easing.bezier(0.45, 0, 0.2, 1);
const OUT = Easing.bezier(0.16, 1, 0.3, 1);
const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** Камера по ключевым кадрам: масштаб s и точка (cx, cy) исходного кадра 1920×1080 в центре окна vw×vh. */
const Camera: React.FC<{ keys: Key[]; vw: number; vh: number; children: React.ReactNode }> = ({ keys, vw, vh, children }) => {
  const frame = useCurrentFrame();
  const frames = keys.map((k) => k.frame);
  const at = (pick: (k: Key) => number) => interpolate(frame, frames, keys.map(pick), { ...CLAMP, easing: EASE });
  const s = at((k) => k.s);
  const cx = at((k) => k.cx);
  const cy = at((k) => k.cy);
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: 1920,
        height: 1080,
        transformOrigin: '0 0',
        translate: `${vw / 2 - cx * s}px ${vh / 2 - cy * s}px`,
        scale: String(s),
      }}
    >
      {children}
    </div>
  );
};

/** Знак диспетчерской — тот же SVG, что в шапке приложения (index.html). */
const BrandMark: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <path d="M5 7.2h22" stroke={C.paper} strokeWidth="2.2" strokeLinecap="round" />
    <path d="M13 3.6h6" stroke={C.paper} strokeWidth="2.2" strokeLinecap="round" />
    <rect x="7.4" y="10" width="17.2" height="19" rx="2.6" fill="none" stroke={C.paper} strokeWidth="2.2" />
    <rect x="10.2" y="14.2" width="11.6" height="12" rx="1" fill={C.urgent} />
    <path d="M9.6 13.1h12.8" stroke={C.urgent} strokeWidth="1.4" strokeDasharray="2 1.6" />
  </svg>
);

const Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const t = timeline.intro;
  return (
    // Без затемнений: уже в первом кадре видны знак, надзаголовок и фраза задачи (проверка «нет пустого экрана»).
    <AbsoluteFill style={{ background: C.ink, color: C.paper, justifyContent: 'center', padding: '0 150px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
        <BrandMark size={68} />
        <div style={{ fontFamily: F.display, fontSize: 32, letterSpacing: '0.12em', textTransform: 'uppercase', color: C.ink4 }}>
          {t.eyebrow}
        </div>
      </div>
      <div
        style={{
          width: 128,
          height: 10,
          background: C.urgent,
          margin: '48px 0 40px',
          transformOrigin: '0 50%',
          scale: `${interpolate(frame, [0, 18], [0.25, 1], { ...CLAMP, easing: OUT })} 1`,
        }}
      />
      <div
        style={{
          fontFamily: F.display,
          fontWeight: 600,
          fontSize: 100,
          lineHeight: 1.04,
          maxWidth: 1560,
          opacity: interpolate(frame, [0, 12], [0.4, 1], CLAMP),
          translate: `0px ${interpolate(frame, [0, 22], [36, 0], { ...CLAMP, easing: OUT })}px`,
        }}
      >
        {t.title}
      </div>
      <div style={{ fontFamily: F.text, fontSize: 36, color: '#c9cbc3', marginTop: 44, opacity: interpolate(frame, [26, 40], [0, 1], CLAMP) }}>
        {t.sub}
      </div>
    </AbsoluteFill>
  );
};

const Action: React.FC = () => {
  const a = timeline.action;
  return (
    <AbsoluteFill style={{ background: C.ink }}>
      <Camera keys={a.camera} vw={1920} vh={1080}>
        <Video src={staticFile('take.mp4')} trimBefore={a.trimBefore} muted style={{ width: 1920, height: 1080 }} />
      </Camera>
    </AbsoluteFill>
  );
};

const Closeup: React.FC = () => {
  const frame = useCurrentFrame();
  const c = timeline.closeup;
  const tones: Record<string, string> = { urgent: C.urgent, ink: C.ink, m2: C.m2 };
  const appear = (at: number) => ({
    opacity: interpolate(frame, [at, at + 10], [0, 1], CLAMP),
    translate: `${interpolate(frame, [at, at + 16], [40, 0], { ...CLAMP, easing: OUT })}px 0px`,
  });
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <div
        style={{
          position: 'absolute',
          scale: String(interpolate(frame, [0, 14], [0.96, 1], { ...CLAMP, easing: OUT })),
          left: c.box.x,
          top: c.box.y,
          width: c.box.w,
          height: c.box.h,
          overflow: 'hidden',
          borderRadius: 18,
          background: C.card,
          border: `1px solid ${C.line}`,
          boxShadow: '0 34px 90px rgba(19, 21, 19, 0.22)',
        }}
      >
        <Camera keys={c.camera} vw={c.box.w} vh={c.box.h}>
          <Img src={staticFile(c.still)} style={{ width: 1920, height: 1080 }} />
        </Camera>
      </div>
      <div style={{ position: 'absolute', left: 1310, top: 118, width: 540 }}>
        <div style={{ fontFamily: F.display, fontSize: 30, letterSpacing: '0.14em', textTransform: 'uppercase', color: C.urgentInk, ...appear(4) }}>
          {c.eyebrow}
        </div>
        {c.stats.map((s) => (
          <div key={s.label} style={{ marginTop: 44, ...appear(s.at) }}>
            <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 104, lineHeight: 1, color: tones[s.tone] ?? C.ink }}>{s.big}</div>
            <div style={{ fontFamily: F.text, fontSize: 32, color: C.ink2, marginTop: 10 }}>{s.label}</div>
          </div>
        ))}
        <div
          style={{
            marginTop: 46,
            paddingLeft: 20,
            borderLeft: `6px solid ${C.ok}`,
            fontFamily: F.text,
            fontSize: 27,
            lineHeight: 1.35,
            color: C.ink2,
            ...appear(c.note.at),
          }}
        >
          {c.note.text}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const Outro: React.FC = () => {
  const frame = useCurrentFrame();
  const o = timeline.outro;
  // Первая строка видна с первого кадра финала (прямая склейка без затемнения), остальные — следом.
  const show = (at: number) => ({
    opacity: interpolate(frame, [at, at + 12], [at === 0 ? 0.5 : 0, 1], CLAMP),
    translate: `0px ${interpolate(frame, [at, at + 18], [24, 0], { ...CLAMP, easing: OUT })}px`,
  });
  return (
    <AbsoluteFill style={{ background: C.ink, color: C.paper, justifyContent: 'center', padding: '0 150px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 28, ...show(0) }}>
        <BrandMark size={92} />
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 74, lineHeight: 1.02 }}>{o.title}</div>
      </div>
      <div style={{ fontFamily: F.text, fontSize: 40, color: '#c9cbc3', marginTop: 40, maxWidth: 1500, ...show(8) }}>{o.sub}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 22, marginTop: 56, ...show(18) }}>
        <div style={{ width: 12, height: 56, background: C.urgent }} />
        <div style={{ fontFamily: F.display, fontSize: 48, color: C.paper }}>{o.vector}</div>
      </div>
      <div style={{ fontFamily: F.mono, fontSize: 32, color: C.ink4, marginTop: 52, ...show(26) }}>{o.url}</div>
    </AbsoluteFill>
  );
};

/** Титры в кадре (RU) — сверху, чтобы не спорить с английскими субтитрами SRT внизу. */
const Titles: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <>
      {timeline.titles.map((t) => {
        if (frame < t.from - 1 || frame > t.to + 1) return null;
        const opacity = interpolate(frame, [t.from, t.from + 7, t.to - 7, t.to], [0, 1, 1, 0], CLAMP);
        return (
          <div
            key={t.text}
            style={{
              position: 'absolute',
              top: 40,
              left: 0,
              right: 0,
              display: 'flex',
              justifyContent: 'center',
              opacity,
              translate: `0px ${interpolate(frame, [t.from, t.from + 10], [-16, 0], { ...CLAMP, easing: OUT })}px`,
            }}
          >
            <div
              style={{
                background: 'rgba(19, 21, 19, 0.93)',
                color: C.paper,
                fontFamily: F.text,
                fontWeight: 600,
                fontSize: 44,
                lineHeight: 1.25,
                padding: '20px 38px',
                borderRadius: 14,
                borderLeft: `8px solid ${C.urgent}`,
                boxShadow: '0 18px 50px rgba(0, 0, 0, 0.35)',
                maxWidth: 1640,
              }}
            >
              {t.text}
            </div>
          </div>
        );
      })}
    </>
  );
};

export const GreenTechDemo: React.FC = () => {
  const t = timeline;
  return (
    <AbsoluteFill style={{ background: C.ink }}>
      <Sequence name="Задача" from={t.intro.from} durationInFrames={t.intro.duration}>
        <Intro />
      </Sequence>
      <Sequence name="Действие (запись Playwright)" from={t.action.from} durationInFrames={t.action.duration}>
        <Action />
      </Sequence>
      <Sequence name="Крупный план результата" from={t.closeup.from} durationInFrames={t.closeup.duration}>
        <Closeup />
      </Sequence>
      <Sequence name="Финал" from={t.outro.from} durationInFrames={t.outro.duration}>
        <Outro />
      </Sequence>
      <Titles />
    </AbsoluteFill>
  );
};
