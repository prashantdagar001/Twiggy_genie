import type { ReactNode } from 'react';

/** Genie as a small steaming bowl. */
export function Mascot({ size = 56 }: { size?: number }) {
  return (
    <svg className="mascot" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path className="steam" d="M24 16c-4-4 3-6 0-11M34 15c-4-4 3-7 0-12M43 17c-3-3 3-5 1-9" fill="none" stroke="#d9743a" strokeWidth="2.4" strokeLinecap="round" />
      <ellipse cx="32" cy="27" rx="25" ry="7" fill="#f6c667" />
      <path d="M18 26c3-5 9-4 12-1 4-5 12-4 15 1" fill="none" stroke="#fff1cf" strokeWidth="3" strokeLinecap="round" />
      <path d="M7 27c0 18 10 28 25 28s25-10 25-28c-6 5-15 7-25 7S13 32 7 27z" fill="#c4502a" />
      <rect x="22" y="54" width="20" height="5" rx="2.5" fill="#97381b" />
      <circle cx="23" cy="42" r="2.4" fill="#3b1509" /><circle cx="41" cy="42" r="2.4" fill="#3b1509" />
      <path d="M28 44c2 4 6 4 8 0" fill="none" stroke="#3b1509" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="18" cy="46" r="2.6" fill="#ef9a72" /><circle cx="46" cy="46" r="2.6" fill="#ef9a72" />
    </svg>
  );
}

type Kind = 'dosa' | 'idli' | 'vada' | 'rice' | 'noodles' | 'roll' | 'flatbread' | 'bun' | 'puri' | 'chaat' | 'salad' | 'thali' | 'fry' | 'balls' | 'brownie' | 'chikki' | 'custard' | 'curry';
const KINDS: [RegExp, Kind][] = [
  [/dosa/, 'dosa'], [/idli/, 'idli'], [/medu vada/, 'vada'], [/noodle/, 'noodles'], [/kathi/, 'roll'], [/paratha|bhature/, 'flatbread'],
  [/pav|dabeli/, 'bun'], [/pani puri/, 'puri'], [/chaat|bhel/, 'chaat'], [/salad|chicken bowl/, 'salad'], [/thali/, 'thali'], [/fish fry/, 'fry'],
  [/gulab|rasmalai/, 'balls'], [/brownie/, 'brownie'], [/chikki/, 'chikki'], [/custard/, 'custard'], [/biryani|rice|khichdi|upma/, 'rice'],
];
const GRAIN: [RegExp, string][] = [[/lemon/, '#f3cf3f'], [/schezwan/, '#d9633a'], [/jeera|upma/, '#f6ecd2'], [/khichdi/, '#e5bd55'], [/biryani/, '#eaa93c'], [/./, '#efcf8d']];
const GRAVY: [RegExp, string][] = [[/dal/, '#8a4524'], [/butter|prawn/, '#e8823a'], [/manchurian|kung pao|rogan/, '#94351d'], [/./, '#cf5f2b']];
const pick = <T,>(name: string, table: [RegExp, T][]) => table.find(([re]) => re.test(name))![1];
const scatter = (n: number, draw: (x: number, y: number, i: number) => ReactNode, w = 44, h = 15) =>
  Array.from({ length: n }, (_, i) => {
    const angle = i * 2.4; // golden-angle spread: even, without looking like a grid
    const r = Math.sqrt((i + 0.5) / n);
    return draw(80 + Math.cos(angle) * r * w, 57 + Math.sin(angle) * r * h, i);
  });

const Leaf = ({ x, y, r = 0, s = 1 }: { x: number; y: number; r?: number; s?: number }) =>
  <path transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`} d="M0 0c5-7 13-7 18-1-6 6-13 6-18 1z" fill="#4f9142" />;
const Cup = ({ x, y, fill }: { x: number; y: number; fill: string }) => (
  <g><ellipse cx={x} cy={y + 3} rx="16" ry="9" fill="#8d8f96" /><ellipse cx={x} cy={y} rx="16" ry="9" fill="#d9dbe0" /><ellipse cx={x} cy={y} rx="12.5" ry="6.5" fill={fill} /></g>
);
const Bowl = ({ children, fill }: { children?: ReactNode; fill: string }) => (
  <g>
    <path d="M22 56c0 30 26 44 58 44s58-14 58-44z" fill="#7a3a22" /><path d="M30 74c8 18 28 26 50 26" fill="none" stroke="#a65433" strokeWidth="4" strokeLinecap="round" />
    <ellipse cx="80" cy="56" rx="58" ry="22" fill="#a65433" /><ellipse cx="80" cy="57" rx="51" ry="18" fill={fill} />{children}
  </g>
);
const Plate = ({ children }: { children: ReactNode }) => (
  <g><ellipse cx="80" cy="72" rx="68" ry="32" fill="#cdb691" /><ellipse cx="80" cy="68" rx="68" ry="32" fill="#fff6e4" /><ellipse cx="80" cy="68" rx="54" ry="23" fill="#f3e3c4" />{children}</g>
);

function food(kind: Kind, name: string): ReactNode {
  switch (kind) {
    case 'dosa': return <>
      <path d="M10 66C30 40 112 26 152 44c-10 34-94 58-138 44z" fill="#4f8a3f" /><path d="M16 78C50 62 100 48 150 45" stroke="#7fb266" strokeWidth="2" fill="none" />
      <path d="M22 72 128 28c12-4 18 12 8 18L36 92c-14 5-24-13-14-20z" fill="#dc9434" /><path d="M24 74 130 31c4 1 6 5 5 9L32 84c-6 1-10-5-8-10z" fill="#f2bb58" />
      <path d="M48 70l8-3M70 62l10-4M96 51l9-4M116 42l6-2M58 76l7-3M86 65l8-3" stroke="#c9782a" strokeWidth="3" strokeLinecap="round" /><Cup x={100} y={82} fill="#d8622c" /><Cup x={134} y={72} fill="#f4f1e2" /></>;
    case 'idli': return <Plate>{[[52, 66], [84, 58], [74, 78]].map(([x, y]) => <g key={x}><ellipse cx={x} cy={y! + 3} rx="22" ry="11" fill="#dccfb2" /><ellipse cx={x} cy={y} rx="22" ry="11" fill="#fffdf6" /></g>)}<Cup x={122} y={68} fill="#cf5f2b" /></Plate>;
    case 'vada': return <Plate>{[[50, 66], [84, 58], [76, 79]].map(([x, y]) => <g key={x}><ellipse cx={x} cy={y! + 3} rx="22" ry="12" fill="#8d4a1c" /><ellipse cx={x} cy={y} rx="22" ry="12" fill="#cb7b32" /><ellipse cx={x} cy={y} rx="7" ry="3.5" fill="#6d3512" /></g>)}<Cup x={122} y={68} fill="#f4f1e2" /></Plate>;
    case 'rice': {
      const topping = /egg/.test(name) ? '#fffdf6' : /paneer/.test(name) ? '#fff1d0' : /mutton|chicken/.test(name) ? '#8b421f' : '#e07b39';
      return <Bowl fill="#8d4a1c"><path d="M31 57c6-34 92-34 98 0-14 22-84 22-98 0z" fill={pick(name, GRAIN)} />
        {scatter(34, (x, y, i) => <path key={i} d={`M${x} ${y - 9}l6 ${i % 2 ? 2 : -2}`} stroke={i % 3 ? '#fff4d2' : '#c97f22'} strokeWidth="2.2" strokeLinecap="round" />, 42, 16)}
        {[[60, 48], [82, 40], [102, 52]].map(([x, y]) => <rect key={x} x={x! - 7} y={y! - 5} width="15" height="10" rx="4" fill={topping} />)}<Leaf x={68} y={38} r={-20} s={0.8} /><Leaf x={90} y={56} r={14} s={0.7} /></Bowl>;
    }
    case 'noodles': return <Bowl fill="#8b3c17">{Array.from({ length: 11 }, (_, i) => <path key={i} d={`M${34 + i * 4} ${60 - (i % 3) * 5}c12-26 30 18 46-6s18 12 ${24 - i} ${4 + (i % 2) * 4}`} fill="none" stroke={i % 2 ? '#eab04f' : '#d98c33'} strokeWidth="3.6" strokeLinecap="round" />)}
      {[[56, 46, '#c9331f'], [94, 42, '#4f9142'], [78, 58, '#c9331f'], [108, 56, '#4f9142']].map(([x, y, c]) => <path key={x} d={`M${x} ${y}l13-4`} stroke={String(c)} strokeWidth="4.5" strokeLinecap="round" />)}</Bowl>;
    case 'roll': return <Plate>{[0, 1].map((i) => <g key={i} transform={`translate(${28 + i * 46} ${52 - i * 8}) rotate(-14)`}><rect width="58" height="30" rx="15" fill="#e2a954" /><path d="M12 6l12 3M22 20l14 3M36 7l9 3" stroke="#b9742c" strokeWidth="3" strokeLinecap="round" /><ellipse cx="50" cy="15" rx="9" ry="14" fill="#f6dca3" /><circle cx="49" cy="10" r="4" fill="#c9502a" /><circle cx="52" cy="18" r="4" fill="#4f9142" /><circle cx="47" cy="22" r="3" fill="#a33a63" /></g>)}</Plate>;
    case 'flatbread': return <Plate>{[0, 1, 2].map((i) => <g key={i}><ellipse cx={66 + i * 3} cy={74 - i * 7} rx="42" ry="17" fill={i === 2 ? '#eab968' : '#c98a3a'} /></g>)}{scatter(8, (x, y, i) => <ellipse key={i} cx={x - 9} cy={y + 3} rx="4" ry="2" fill="#b36c26" />, 34, 10)}<Cup x={124} y={74} fill="#9c4a22" /></Plate>;
    case 'bun': return <Plate>{[50, 90].map((x) => <g key={x}><rect x={x - 21} y="62" width="42" height="16" rx="7" fill="#d9964a" /><path d={`M${x - 20} 62h40l-3 6h-34z`} fill="#4f9142" /><path d={`M${x - 22} 60c0-26 44-26 44 0z`} fill="#cf7f34" /><path d={`M${x - 12} 48c5-6 14-6 18-3`} stroke="#eeb472" strokeWidth="4" strokeLinecap="round" fill="none" /></g>)}<Cup x={126} y={72} fill="#c9442a" /></Plate>;
    case 'puri': return <Plate>{[[44, 68], [72, 54], [70, 80], [98, 66]].map(([x, y]) => <g key={`${x}-${y}`}><circle cx={x} cy={y} r="14" fill="#dc9a3e" /><circle cx={x! - 3} cy={y! - 4} r="8" fill="#efbd68" /><ellipse cx={x} cy={y! - 3} rx="6" ry="4" fill="#5d7f2e" /></g>)}<Cup x={128} y={74} fill="#6f9a3a" /></Plate>;
    case 'chaat': return <Bowl fill="#c98a3a">{scatter(30, (x, y, i) => <circle key={i} cx={x} cy={y - 5} r={i % 3 ? 4.6 : 3.4} fill={['#e9bd62', '#7a9b3c', '#c9442a', '#f6e7bf', '#9c3f63'][i % 5]} />)}<Leaf x={70} y={42} r={-12} /></Bowl>;
    case 'salad': return <Bowl fill="#5f8f3e">{scatter(14, (x, y, i) => <Leaf key={i} x={x - 8} y={y - 4} r={i * 47} s={1.1} />)}{[[58, 50], [84, 44], [104, 56], [76, 62]].map(([x, y], i) => <rect key={x} x={x! - 7} y={y! - 6} width="15" height="12" rx="3" fill={/paneer/.test(name) ? '#f2b45c' : /chicken/.test(name) ? '#c07a3c' : i % 2 ? '#e9d3a0' : '#c9442a'} />)}<circle cx="94" cy="60" r="5" fill="#d8432b" /><circle cx="62" cy="62" r="5" fill="#d8432b" /></Bowl>;
    case 'thali': return <g><ellipse cx="80" cy="72" rx="72" ry="36" fill="#8d8f96" /><ellipse cx="80" cy="68" rx="72" ry="36" fill="#d9dbe0" /><ellipse cx="80" cy="68" rx="62" ry="29" fill="#c3c6cd" /><ellipse cx="80" cy="74" rx="24" ry="12" fill="#fffdf6" /><Cup x={44} y={62} fill="#cf5f2b" /><Cup x={66} y={48} fill="#e5bd55" /><Cup x={96} y={48} fill="#4f8a3f" /><Cup x={118} y={62} fill="#f4f1e2" /></g>;
    case 'fry': return <Plate>{[0, 1].map((i) => <g key={i} transform={`translate(${i * 14} ${i * 17 - 6})`}><path d="M34 62c16-20 48-20 62 0l16-10v20l-16-10c-14 18-46 18-62 0z" fill={i ? '#d47b2f' : '#b75f22'} /><path d="M56 56v12M68 53v17M80 54v15" stroke="#8d4216" strokeWidth="3" strokeLinecap="round" /></g>)}<circle cx="128" cy="56" r="9" fill="#f3cf3f" /><circle cx="128" cy="56" r="6" fill="#fbe88f" /></Plate>;
    case 'balls': {
      const milky = /rasmalai/.test(name);
      return <Bowl fill={milky ? '#fdf0c8' : '#d9923a'}>{[[56, 54], [84, 47], [104, 59], [76, 64]].map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="12" fill={milky ? '#f7d982' : '#8d3f17'} /><circle cx={x! - 4} cy={y! - 5} r="3.5" fill={milky ? '#fff6d8' : '#c8743a'} /></g>)}<Leaf x={78} y={40} s={0.6} /></Bowl>;
    }
    case 'brownie': return <Plate><path d="M44 58l36-16 38 14-36 18z" fill="#6b3519" /><path d="M44 58v18l38 16V74z" fill="#4a210d" /><path d="M118 56v18L82 92V74z" fill="#5a2a12" /><path d="M64 54c10-7 26-6 32 1" stroke="#a7623a" strokeWidth="4" strokeLinecap="round" fill="none" /></Plate>;
    case 'chikki': return <Plate>{[0, 1, 2].map((i) => <g key={i} transform={`translate(${36 + i * 24} ${74 - i * 11})`}><path d="M0 0l30-12 22 10-30 13z" fill="#d18a35" />{[12, 22, 32, 40].map((x) => <ellipse key={x} cx={x} cy={x % 4 ? -3 : 1} rx="4" ry="2.4" fill="#f4d79b" />)}</g>)}</Plate>;
    case 'custard': return <Bowl fill="#f8d768">{scatter(12, (x, y, i) => <circle key={i} cx={x} cy={y - 3} r="5" fill={['#c9331f', '#7fae3c', '#f39b37', '#7b3a78'][i % 4]} />)}</Bowl>;
    case 'curry': {
      const chunk = /paneer/.test(name) ? '#fff0cf' : /prawn/.test(name) ? '#f6a27c' : /crab/.test(name) ? '#c9331f' : /dal/.test(name) ? '#6b3318' : /chicken|mutton|rogan/.test(name) ? '#8b4a24' : '#7c4a1f';
      return <Bowl fill={pick(name, GRAVY)}><path d="M42 58c14 10 58 12 76-2" stroke="#fff" strokeOpacity=".28" strokeWidth="4" strokeLinecap="round" fill="none" />
        {[[54, 52], [76, 46], [98, 50], [66, 63], [90, 63], [112, 58]].map(([x, y], i) => /prawn/.test(name)
          ? <path key={i} d={`M${x! - 7} ${y}c0-11 15-11 14 1`} stroke={chunk} strokeWidth="6" strokeLinecap="round" fill="none" />
          : <rect key={i} x={x! - 8} y={y! - 6} width="16" height="12" rx={/paneer/.test(name) ? 2 : 6} fill={chunk} transform={`rotate(${i * 23 - 30} ${x} ${y})`} />)}
        <Leaf x={78} y={54} r={-10} s={0.8} /><Leaf x={60} y={44} r={24} s={0.6} /></Bowl>;
    }
  }
}

const TILE: Partial<Record<Kind, string>> = { dosa: '#f4dca8', noodles: '#f0cdb1', salad: '#dce8c4', chaat: '#e5e4bc', custard: '#f3d3c9', balls: '#ecd2dc', brownie: '#eed6c4', curry: '#d7e4c6', roll: '#e4dcef', puri: '#d6e6dc' };

/** A drawing chosen by the dish's name. The dataset has no photos, and a stock photo could show the wrong dish. */
export function DishArt({ name }: { name: string }) {
  const lower = name.toLowerCase();
  const kind = KINDS.find(([re]) => re.test(lower))?.[1] ?? 'curry';
  return <svg className="dish-art" viewBox="0 0 160 112" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="160" height="112" fill={TILE[kind] ?? '#f2dfba'} /><circle cx="132" cy="14" r="42" fill="#fff" opacity=".22" />{food(kind, lower)}</svg>;
}

const Sprig = ({ className }: { className: string }) => (
  <svg className={className} viewBox="0 0 120 220" aria-hidden="true">
    <path d="M58 220C62 150 50 90 72 12" stroke="var(--leaf-dark)" strokeWidth="3" fill="none" />
    {[30, 62, 94, 126, 158].map((y, i) => <g key={y} fill={i % 2 ? 'var(--leaf)' : 'var(--leaf-dark)'}><path d={`M${64 - i} ${y + 14}c10-26 32-28 46-26-4 20-22 32-46 26z`} /><path d={`M${60 - i} ${y + 26}c-10-24-32-26-46-22 4 20 22 30 46 22z`} /></g>)}
  </svg>
);

/** Day: a sprig and a bowl. Night: a moon over a domed skyline. */
export const SideScene = () => (
  <div className="side-scene" aria-hidden="true">
    <div className="day-only"><Sprig className="sprig" /><svg viewBox="0 0 160 110"><Bowl fill="#f3c98a"><path d="M46 56c18-12 50 12 68-2" stroke="#fff6e0" strokeWidth="5" strokeLinecap="round" fill="none" /><Leaf x={66} y={50} s={1.2} /><Leaf x={88} y={62} r={-20} /></Bowl></svg></div>
    <svg className="night-only" viewBox="0 0 180 230">
      <circle cx="122" cy="46" r="22" fill="#ffd36b" /><path d="M8 74c10-14 26-10 30-2 12-6 24 2 24 8H8z" fill="#4b3a75" /><path d="M112 98c8-10 22-8 26 0 10-4 20 2 20 8h-46z" fill="#4b3a75" />
      <g fill="#6b4a93"><path d="M58 178v-28c-8-22 12-34 28-50 16 16 36 28 28 50v28z" /><path d="M85 82h3v22h-3z" /><path d="M24 178v-46c-2-9 5-13 9-20 4 7 11 11 9 20v46zM130 178v-46c-2-9 5-13 9-20 4 7 11 11 9 20v46z" /></g>
      <path d="M78 178v-22c0-12 16-12 16 0v22z" fill="#2a1d49" /><path d="M0 176c40-10 130-10 180 2v52H0z" fill="#3a2a60" /><path d="M0 200c60-16 120 4 180-6v36H0z" fill="#2a1d49" />
    </svg>
  </div>
);

export const Hills = () => (
  <svg className="hills" viewBox="0 0 300 170" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <path d="M0 110C60 40 120 40 170 90c40-34 90-34 130-6v86H0z" fill="var(--hill-far)" /><path d="M0 140c70-36 130-20 180 2 50-22 90-20 120-8v36H0z" fill="var(--hill-mid)" /><path d="M0 158c80-20 200-14 300-4v16H0z" fill="var(--hill-near)" />
    <g fill="var(--hill-near)"><path d="M226 134c-10-20-4-40 0-52 4 12 10 32 0 52z" /><path d="M246 142c-8-16-3-30 0-40 3 10 8 24 0 40z" /></g>
  </svg>
);

/** The large bowl beside the headline. */
export const HeroBowl = () => <svg className="hero-bowl" viewBox="0 0 160 112" aria-hidden="true">{food('curry', 'paneer butter masala')}</svg>;
