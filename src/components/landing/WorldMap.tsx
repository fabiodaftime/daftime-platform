// Carte du monde "soft" en contours (géométrie Natural Earth 110m projetée en
// équirectangulaire) + les implantations Daftime placées au lat/long exact.
//
// Sans prop : les 3 implantations historiques (Paris, Lisbonne, Dubaï) reliées
// entre elles — rendu de la landing publique.
// Avec `cities` : seules ces villes sont affichées, chacune reliée à Hong Kong
// (le hub) — rendu des landings Hong Kong (« depuis X vers Hong Kong »).
import { LAND_PATHS } from './landPaths';

// Projection équirectangulaire : viewBox 360 (lon) x 180 (lat), origine en haut-gauche.
function project(lat: number, lon: number) {
  return { x: lon + 180, y: (90 - lat) * 1.2 };
}

const ALL_CITIES = [
  { name: 'Paris', lat: 48.85, lon: 2.35, anchor: 'middle', dx: 0, dy: -5 },
  { name: 'Lisbonne', lat: 38.72, lon: -9.13, anchor: 'end', dx: -4, dy: 2.6 },
  { name: 'Dubaï', lat: 25.2, lon: 55.27, anchor: 'start', dx: 4.5, dy: 2.6 },
  { name: 'Hong Kong', lat: 22.32, lon: 114.17, anchor: 'start', dx: 4.5, dy: 2.6 },
].map((c) => ({ ...c, ...project(c.lat, c.lon) }));

type City = (typeof ALL_CITIES)[number];
const HUB = 'Hong Kong';
const DEFAULT_CITIES = ['Paris', 'Lisbonne', 'Dubaï'];

const arcUp = (a: City, b: City) => `M${a.x},${a.y} Q${(a.x + b.x) / 2},${Math.min(a.y, b.y) - 12} ${b.x},${b.y}`;
const arcDown = (a: City, b: City) => `M${a.x},${a.y} Q${(a.x + b.x) / 2},${Math.max(a.y, b.y) + 12} ${b.x},${b.y}`;

export function WorldMap({ cities }: { cities?: string[] } = {}) {
  const wanted = cities ?? DEFAULT_CITIES;
  const shown = ALL_CITIES.filter((c) => wanted.includes(c.name));
  const hub = cities ? shown.find((c) => c.name === HUB) : undefined;

  // Sans hub : le triangle historique. Avec hub : chaque ville vers Hong Kong.
  const arcs = hub
    ? shown.filter((c) => c !== hub).map((c) => arcUp(c, hub))
    : shown.length === 3
      ? [arcUp(shown[0], shown[1]), arcUp(shown[0], shown[2]), arcDown(shown[1], shown[2])]
      : [];

  // Cadrage : monde entier par défaut ; recadré sur les villes affichées quand
  // elles sont imposées (Dubaï ↔ Hong Kong n'a pas besoin des Amériques).
  const viewBox = (() => {
    if (!cities || shown.length === 0) return '0 6 360 172';
    const xs = shown.map((c) => c.x);
    const ys = shown.map((c) => c.y);
    const padX = 34;
    const padY = 28;
    let x0 = Math.max(0, Math.min(...xs) - padX);
    let x1 = Math.min(360, Math.max(...xs) + padX);
    let y0 = Math.max(6, Math.min(...ys) - padY);
    let y1 = Math.min(178, Math.max(...ys) + padY);
    // Ratio ≥ 2:1 pour rester une bande de carte, pas un carré.
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 2 * h) {
      const extra = (2 * h - w) / 2;
      x0 = Math.max(0, x0 - extra);
      x1 = Math.min(360, x1 + extra);
    } else if (w > 2.6 * h) {
      const extra = (w / 2.6 - h) / 2;
      y0 = Math.max(6, y0 - extra);
      y1 = Math.min(178, y1 + extra);
    }
    return `${x0} ${y0} ${x1 - x0} ${y1 - y0}`;
  })();

  return (
    <svg
      viewBox={viewBox}
      className="w-full h-auto"
      role="img"
      aria-label={`Implantations Daftime : ${shown.map((c) => c.name).join(', ')}`}
    >
      {/* Continents en contours soft */}
      <g
        className="fill-primary stroke-primary"
        style={{ fillOpacity: 0.05, strokeOpacity: 0.4 }}
        strokeWidth={0.5}
        strokeLinejoin="round"
      >
        {LAND_PATHS.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>

      {/* Arcs de liaison */}
      {arcs.map((d, i) => (
        <path key={i} d={d} className="stroke-sable" fill="none" strokeWidth={0.6} strokeDasharray="2 2" opacity={0.8} />
      ))}

      {/* Villes */}
      {shown.map((c, i) => (
        <g key={c.name} className="cursor-pointer">
          <title>{`Daftime — ${c.name}`}</title>
          {/* ping radar animé (touche vivante), décalé par ville */}
          <circle cx={c.x} cy={c.y} r={1.7} className="fill-sable">
            <animate attributeName="r" values="1.7;9" dur="2.4s" begin={`${i * 0.8}s`} repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.5;0" dur="2.4s" begin={`${i * 0.8}s`} repeatCount="indefinite" />
          </circle>
          {/* Les villes en sable : l'accent chaud de la charte, en écho aux lumières de la ville. */}
          <circle cx={c.x} cy={c.y} r={3.4} className="fill-sable" opacity={0.25} />
          <circle cx={c.x} cy={c.y} r={1.7} className="fill-sable" />
          <circle cx={c.x} cy={c.y} r={0.7} className="fill-background" />
          <text
            x={c.x + c.dx}
            y={c.y + c.dy}
            textAnchor={c.anchor as 'start' | 'middle' | 'end'}
            className="fill-foreground font-mono uppercase"
            fontSize={4.4}
            letterSpacing={0.2}
          >
            {c.name}
          </text>
        </g>
      ))}
    </svg>
  );
}
