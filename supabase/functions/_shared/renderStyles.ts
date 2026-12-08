// FEUILLES DE STYLE DU RAPPORT : feuille de base (toutes ambiances), feuille « rapport » (défaut), grille des tuiles.
// Code déplacé tel quel depuis dashboardRender.ts.

import type { resolveTheme } from "./dashboardTheme.ts";
import type { RenderKit } from "./renderContext.ts";
import { safeColor } from "./renderKit.ts";

// Tuiles du rapport : rangées équilibrées selon la largeur disponible (6 tuiles → 6 de front, puis 3 + 3, puis
// 2 + 2 + 2 ; jamais 5 + 1). Sans requêtes de conteneur, la grille automatique d'origine reste en place.
export function kpiGridCss(tile = 180): string {
  let css = "";
  for (let n = 4; n <= 12; n++) {
    const cols = [...new Set(Array.from({ length: n }, (_, k) => Math.ceil(n / (k + 1))))].filter((c) => c >= 2);
    cols.forEach((c, i) => {
      const max = i === 0 ? "" : ` and (max-width:${cols[i - 1] * tile - 0.02}px)`;
      css += `@container (min-width:${c * tile}px)${max}{.report .kpis.k${n}{grid-template-columns:repeat(${c},minmax(0,1fr))}}\n`;
    });
  }
  return css;
}

// FEUILLE DE STYLE « RAPPORT » (défaut) : éditoriale, claire, filets fins, chiffres dans la police des titres.
// Appliquée APRÈS l'ancienne feuille (elle prime) ; tout passe par les tokens du thème → réutilisable pour
// chaque client (la marque change polices, encre et accent, jamais la lisibilité).
function reportCss(th: ReturnType<typeof resolveTheme>, headFont: string): string {
  const A = safeColor(th.accent, "#C2410C"), AI = safeColor(th.accentInk, "#9A3412");
  const G = safeColor(th.good, "#1E7B4F"), W = safeColor(th.warn, "#B7791F"), B = safeColor(th.bad, "#B42318");
  return "\nbody.report{background:var(--bg);font-size:15px}\n.report .dash{max-width:none}\n.rhead{background:var(--card);margin:0 calc(-1*clamp(16px,4vw,30px)) 0;padding:clamp(18px,3vw,26px) clamp(16px,4vw,30px) 16px;border-bottom:1px solid var(--ink)}\n.rhead-row{display:flex;align-items:center;gap:18px}\n.rhead-logo{height:42px;max-width:150px;object-fit:contain;border-radius:3px}\n.rhead-id{flex:1;min-width:0}\n.report .eyebrow{font-size:10.5px;letter-spacing:.2em;text-transform:uppercase;color:var(--mut);opacity:1;margin-bottom:4px;font-weight:600}\n.rhead h1{margin:0;font-family:HEADFONT;font-weight:400;font-size:clamp(30px,3.2vw,46px);line-height:.95;letter-spacing:.02em;text-transform:uppercase}\n.rhead-right{text-align:right;flex:0 0 auto}\n.rhead-period{font-family:HEADFONT;font-size:clamp(18px,1.6vw,24px);letter-spacing:.05em;text-transform:uppercase;line-height:1}\n.report .cur-switch{background:var(--bg);border:1px solid var(--bd);margin-top:8px}\n.report .cur-switch button{color:var(--mut);opacity:1}\n.report .cur-switch button.on{background:var(--ink);color:#fff}\n.report .tabs{gap:0;flex-wrap:nowrap;overflow-x:auto;border-bottom:1px solid var(--bd);margin:0 0 26px;scrollbar-width:none}\n.report .tab{border:0;border-radius:0;background:transparent;padding:15px 16px 12px;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--mut);border-bottom:2px solid transparent;white-space:nowrap;font-weight:600}\n.report .tab:hover{color:var(--ink);border-color:transparent;border-bottom-color:var(--bd)}\n.report .tab.on{background:transparent;color:var(--ink);border-bottom-color:ACCENT;box-shadow:none}\n.report .page-h{border-bottom:0;margin:0 0 16px;padding:0}\n.report .page-h h2{font-family:HEADFONT;font-weight:400;font-size:clamp(26px,2.4vw,34px);letter-spacing:.03em;text-transform:uppercase;line-height:1}\n.report .grid{gap:16px}\n@media(max-width:900px){.report .cell.r2,.report .cell.r3{flex-basis:100%}}\n@media(min-width:1151px) and (max-width:1699px){.report .cell.r3{flex-basis:42%}}\n.report .card{border-radius:var(--r);box-shadow:none;border:1px solid var(--bd);padding:18px 20px 14px}\n.report .card-t{font-size:11.5px;text-transform:uppercase;letter-spacing:.13em;color:var(--mut);font-weight:600;margin-bottom:12px}\n.report .echart{height:clamp(230px,24vw,270px)}\n.report .kpis{grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:0;border:1px solid var(--bd);border-radius:var(--r);background:var(--card);overflow:hidden}\n.rkpi{padding:16px 18px 8px;border-right:1px solid var(--bd);border-bottom:1px solid var(--bd);margin:0 -1px -1px 0;display:flex;flex-direction:column;min-height:138px;position:relative;min-width:0}\n.rkpi-l{font-size:10.5px;letter-spacing:.13em;text-transform:uppercase;color:var(--mut);font-weight:600;line-height:1.35;min-height:28px}\n.rkpi-v{font-family:HEADFONT;font-size:clamp(28px,2.3vw,38px);line-height:1;letter-spacing:.01em;margin-top:6px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.rkpi-v.l{font-size:clamp(22px,1.8vw,29px)}\n.rkpi-v.xl{font-size:clamp(18px,1.5vw,24px)}\n.rkpi-f{display:flex;align-items:center;gap:6px;margin-top:8px}\n.rkpi-vs{font-size:11px;color:var(--mut)}\n.rkpi-b{font-size:11px;margin-top:5px;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-weight:600}\n.report .rkpi .rk-spark{height:26px;width:100%;margin-top:auto}\n.report .kpi-drill:hover{transform:none;background:var(--bg);box-shadow:none}\n.report .kpi-drill::after{top:12px;right:12px}\n.report .chg{border-radius:3px;font-size:11px;padding:1px 6px}\n.report .chg.up{color:GOODC;background:#1E7B4F14}.report .chg.down{color:BADC;background:#B4231812}\n.report .b-good{color:GOODC}.report .b-warn{color:WARNC}.report .b-bad{color:BADC}\n.report .pts{border:1px solid var(--bd);border-left:3px solid ACCENT;background:var(--card);padding:18px 22px 16px}\n.report .pts .card-t{color:var(--ink)}\n.report .pts-l{gap:11px}\n.report .pt{font-size:16px;line-height:1.45}\n.report .pt::before{background:var(--ink);border-radius:2px;width:24px;height:24px;font-family:HEADFONT;font-weight:400;font-size:16px}\n.report .pt.warn::before{background:WARNC}.report .pt.good::before{background:GOODC}\n.report .callout{border:1px solid var(--bd);border-left:3px solid var(--ink);border-radius:var(--r);font-size:14.5px;line-height:1.55;padding:14px 18px}\n.report .callout.warn{border-left-color:WARNC}.report .callout.good{border-left-color:GOODC}\n.report .co-ic{display:none}\n.report .co-t{font-size:11.5px;text-transform:uppercase;letter-spacing:.13em;color:var(--mut);font-weight:600;margin-bottom:5px}\n.report .tbl{font-size:14px}.report .tbl th{letter-spacing:.1em}\n.report .tbl tr.tot td{border-top:1px solid var(--ink)}\n.report .rk-track{height:6px;border-radius:0}.report .rk-bar{border-radius:0}\n.kpis-t{font-size:11.5px;text-transform:uppercase;letter-spacing:.13em;color:var(--mut);font-weight:600;margin:6px 0 8px}\n.report .foot{letter-spacing:.16em}\n.report a{color:ACCENTINK}\n@media(max-width:640px){.rhead-row{flex-wrap:wrap}.rhead-right{text-align:left}.report .page-h h2{font-size:24px}}\n"
    .replace(/HEADFONT/g, headFont).replace(/ACCENTINK/g, AI).replace(/ACCENT/g, A)
    .replace(/GOODC/g, G).replace(/WARNC/g, W).replace(/BADC/g, B);
}

// Feuille de la page : fond et bandeau selon l'ambiance, puis tous les blocs ; la feuille « rapport » passe après.
export function pageCss(k: RenderKit): string {
  const { th, primary, accent, col, font, headFont } = k;
  const bgCss = th.background === "gradient"
    ? `radial-gradient(1100px 420px at 100% -8%, ${accent}14, transparent), linear-gradient(180deg, ${primary}0d, transparent 28%), ${th.bg}`
    : th.background === "mesh"
    ? `radial-gradient(720px 520px at 6% -12%, ${col(0)}26, transparent), radial-gradient(680px 520px at 102% 4%, ${col(1)}20, transparent), radial-gradient(820px 600px at 50% 124%, ${col(2)}1c, transparent), ${th.bg}`
    : th.background === "glass"
    ? `radial-gradient(700px 480px at 0% 0%, ${col(0)}33, transparent), radial-gradient(700px 480px at 100% 10%, ${col(3)}2b, transparent), ${th.bg}`
    : th.bg;
  const headerCss = th.header === "gradient" ? `background:linear-gradient(135deg, ${primary}, color-mix(in srgb, ${primary} 70%, #000));color:#fff`
    : th.header === "dark" ? `background:#14172b;color:#fff`
    : th.header === "minimal" ? `background:transparent;color:var(--ink);border-bottom:2px solid ${accent};border-radius:0`
    : th.header === "band" ? `background:${th.surface};color:var(--ink);border-top:4px solid ${accent};border-bottom:1px solid var(--bd);border-radius:0`
    : `background:${primary};color:#fff`;
  const heroDecor = (th.header === "gradient" || th.header === "solid" || th.header === "dark");
  return `:root{--p:${primary};--a:${accent};--bg:${th.bg};--card:${th.surface};--bd:${th.border};--mut:${th.muted};--ink:${th.ink};--r:${th.radius}px}
*{box-sizing:border-box}body{margin:0;font-family:${font};font-size:clamp(13.5px,.35vw+12.7px,15px);line-height:1.55;background:${bgCss};color:var(--ink);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.dash{max-width:1500px;margin:0 auto;padding:0 clamp(16px,4vw,30px) 56px}
header.hero{${headerCss};border-top:4px solid var(--a);border-radius:0 0 24px 24px;padding:clamp(20px,3.4vw,30px) clamp(18px,4vw,34px) clamp(18px,3vw,28px);margin:0 calc(-1*clamp(16px,4vw,30px)) 26px;position:relative;overflow:hidden}
${heroDecor ? `header.hero::after{content:'';position:absolute;right:-50px;top:-50px;width:230px;height:230px;border-radius:50%;background:var(--a);opacity:.14}` : ""}
.hero-row{display:flex;align-items:center;gap:18px;position:relative;z-index:1}
.hero-id{flex:1;min-width:0}
.eyebrow{font-size:11px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;opacity:.62;margin-bottom:7px}
header.hero h1{margin:0;font-size:clamp(21px,1.5vw+1rem,28px);font-weight:700;letter-spacing:-.02em;line-height:1.08}
.hero-right{text-align:right;flex:0 0 auto}
.hero-period{font-size:clamp(14px,.6vw+.7rem,17px);font-weight:600;text-transform:capitalize}
.hero-cur{font-size:11px;letter-spacing:.16em;text-transform:uppercase;opacity:.55;margin-top:3px}
.cur-switch{display:inline-flex;gap:2px;margin-top:6px;background:rgba(255,255,255,.14);border-radius:999px;padding:3px;vertical-align:middle}
.cur-switch button{border:0;background:transparent;color:inherit;opacity:.6;font:inherit;font-size:11px;font-weight:700;letter-spacing:.04em;padding:4px 11px;border-radius:999px;cursor:pointer;transition:all .15s}
.cur-switch button.on{background:#fff;color:#141a45;opacity:1}
.cur-switch .fra{align-self:center;background:#fff;margin:0 4px 0 3px}
.tabs{display:flex;gap:7px;flex-wrap:wrap;margin:0 0 22px}
.tab{border:1px solid var(--bd);background:var(--card);padding:8px 16px;font:inherit;font-size:13px;font-weight:600;color:var(--mut);cursor:pointer;border-radius:999px;transition:all .15s}
.tab:hover{color:var(--ink);border-color:var(--mut)} .tab.on{color:#fff;background:var(--p);border-color:var(--p);box-shadow:0 4px 13px ${primary}40}
.page{display:none}.page.on{display:block;animation:fade .35s ease}
@keyframes fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.page-h{display:flex;align-items:baseline;justify-content:space-between;gap:14px;margin:2px 0 18px;padding-bottom:13px;border-bottom:1px solid var(--bd)}
.page-h h2{margin:0;font-size:clamp(17px,1vw+.7rem,20px);font-weight:700;letter-spacing:-.01em}
.page-meta{font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.1em;white-space:nowrap}
.grid{display:flex;flex-wrap:wrap;gap:18px;align-items:stretch}
.cell{flex:1 1 100%;min-width:0;display:flex;flex-direction:column;container-type:inline-size}
.cell>.card{flex:1 1 auto}
.cell>.chartcard{display:flex;flex-direction:column}.cell>.chartcard>.echart{flex:1 1 auto;min-height:0}
@media(min-width:761px){.cell.r2,.cell.r3{flex-basis:42%}}
@media(min-width:1151px){.cell.r3{flex-basis:28%}}
.cell-row{flex:1 1 100%;display:flex;gap:inherit;min-width:0;align-items:stretch}
.cell-row>.cell>.kpis{flex:1 1 auto}
@media(max-width:600px){.cell-row{flex-wrap:wrap}.cell-row>.cell.fx{flex:1 1 100%!important}.cell-row>.cell-sp{display:none}}
.foot{margin-top:30px;padding-top:18px;border-top:1px solid var(--bd);font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.12em;text-align:center}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,168px),1fr));gap:14px}
.kpi{background:var(--card);border:1px solid var(--bd);border-radius:var(--r);padding:17px 19px;position:relative;overflow:hidden;transition:transform .15s,box-shadow .15s;display:flex;gap:14px;align-items:center}
.kpi:hover{transform:translateY(-3px);box-shadow:0 14px 32px rgba(20,26,60,.12)}
.kpi-bar{position:absolute;left:0;top:0;bottom:0;width:4px}
.kpi-ic{flex:0 0 auto;width:46px;height:46px;border-radius:14px;display:flex;align-items:center;justify-content:center}
.kpi-main{flex:1;min-width:0}.k-plain,.k-icon{padding-left:18px}.k-accent .kpi-main,.k-grad .kpi-main{padding-left:7px}
.kpi-l{font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.08em;font-weight:600}
.fra{display:inline-block;font-size:9.5px;line-height:1.5;text-transform:none;letter-spacing:0;font-weight:600;color:#b45309;border:1px solid #d9770680;border-radius:999px;padding:0 6px;margin-left:5px;white-space:nowrap;vertical-align:middle;cursor:help}
.rel{font-size:12px;line-height:1.55;color:var(--mut);border-top:1px dashed var(--bd);padding:10px 2px 0}
.rel-t{font-weight:700;color:#b45309;margin-bottom:2px}
.kpi-v{font-size:clamp(21px,1.3vw+1rem,28px);font-weight:700;margin-top:5px;letter-spacing:-.025em;font-variant-numeric:tabular-nums;line-height:1.05}
.kpi-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:7px;min-height:20px}
.chg{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap}
.chg.up{color:#0a7d3f;background:#e7f7ee}.chg.down{color:#b41a3a;background:#fdeaf0}.chg.flat{color:var(--mut);background:${th.dark ? "#262b40" : "#f1f2f7"}}
.spark{height:32px;width:84px;flex:0 0 auto}
.kpi-bench{font-size:11px;font-weight:600;margin-top:7px;display:flex;align-items:center;gap:5px;line-height:1.3}
.kpi-bench::before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor;flex:0 0 auto}
.b-good{color:#0a7d3f}.b-warn{color:#b9770a}.b-bad{color:#b41a3a}
.sc-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:18px}
.sc-stat{border:1px solid var(--bd);border-radius:13px;padding:15px 12px;text-align:center}
.sc-stat.b-good{background:${th.dark ? "#13301f" : "#eafaf0"};border-color:${th.dark ? "#1d4a30" : "#cdeedb"}}
.sc-stat.b-warn{background:${th.dark ? "#332611" : "#fef6e7"};border-color:${th.dark ? "#54421c" : "#f1e2bf"}}
.sc-stat.b-bad{background:${th.dark ? "#3a1c1c" : "#fdecec"};border-color:${th.dark ? "#5a2a2a" : "#f3cccc"}}
.sc-n{font-size:30px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums}
.sc-sl{font-size:11px;text-transform:uppercase;letter-spacing:.07em;margin-top:6px;font-weight:600;opacity:.9}
.sc-cols{display:grid;grid-template-columns:1fr 1fr;gap:14px 26px}
.sc-h{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);font-weight:700;margin-bottom:8px}
.sc-chip{display:flex;gap:9px;align-items:flex-start;padding:7px 0;border-bottom:1px solid var(--bd)}.sc-chip:last-child{border-bottom:0}
.sc-dot{width:8px;height:8px;border-radius:50%;background:currentColor;margin-top:6px;flex:0 0 auto}
.sc-cl{font-size:13px;color:var(--ink)}.sc-cn{font-size:11.5px;color:var(--mut)}.sc-empty{color:var(--mut);font-size:13px}
@media(max-width:760px){.sc-cols{grid-template-columns:1fr}}
.glassbg .card,.glassbg .kpi{background:rgba(255,255,255,.62);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-color:rgba(255,255,255,.5)}
.card{background:var(--card);border:1px solid var(--bd);border-radius:var(--r);padding:20px 22px;box-shadow:0 1px 2px rgba(20,26,60,.04),0 10px 26px rgba(20,26,60,.035)}
.card-t{font-weight:700;font-size:15px;margin-bottom:16px;letter-spacing:-.01em;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.card-sub{font-weight:500;color:var(--mut);font-size:12px}
.echart{height:clamp(230px,26vw,285px);width:100%}.echart-map{height:clamp(320px,40vw,440px)}.echart-gauge{height:240px}.echart-cal{height:180px}.echart-gg{height:130px}
@supports (height:1cqw){.cell>.chartcard>.echart:not([class*="echart-"]){height:clamp(260px,42cqw,440px)}}
.sh-bar{display:flex;height:24px;border-radius:8px;overflow:hidden;background:var(--bd)}.sh-seg{height:100%;transition:width .3s}
.sh-leg{display:flex;flex-wrap:wrap;gap:10px 16px;margin-top:13px;font-size:12.5px;color:var(--mut)}
.sh-li{display:flex;align-items:center;gap:6px}.sh-li b{color:var(--ink);font-weight:600}.sh-dot{width:9px;height:9px;border-radius:3px;flex:0 0 auto}
.blt{display:flex;flex-direction:column;gap:14px}.blt-row{display:flex;flex-direction:column;gap:6px}
.blt-h{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;color:var(--ink)}
.blt-vv{font-variant-numeric:tabular-nums;font-weight:600}.blt-pct{font-size:11px;color:var(--mut);font-weight:600;margin-left:4px}.blt-pct.ok{color:#0a7d3f}
.blt-track{position:relative;height:10px;background:var(--bd);border-radius:999px;overflow:visible}
.blt-fill{height:100%;border-radius:999px}.blt-tgt{position:absolute;top:-3px;left:100%;transform:translateX(-50%);width:3px;height:16px;background:var(--ink);border-radius:2px;opacity:.55}
.tg{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.tg-c{border:1px solid var(--bd);border-radius:13px;padding:12px 13px;background:var(--card)}
.tg-l{font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em;font-weight:600}
.tg-v{font-size:19px;font-weight:700;margin-top:3px;font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.tg-f{margin-top:5px}.tg-s{height:34px;width:100%;margin-top:4px}
.gg{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;text-align:center}
.gg-c{padding:4px}.gg-l{font-size:12px;color:var(--mut);font-weight:600;margin-top:-6px}
.tbl{width:100%;border-collapse:collapse;font-size:14px}
.tbl th{text-align:left;font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--mut);font-weight:600;padding:0 4px 9px;border-bottom:1.5px solid var(--bd)}.tbl th.num{text-align:right}
.tbl td{padding:9px 4px;border-bottom:1px solid var(--bd)}.tbl td.num{text-align:right;font-variant-numeric:tabular-nums}.tbl td.pct{color:var(--mut);font-size:13px}
.tbl tbody tr:last-child td{border-bottom:0}.tbl tr.tot td{font-weight:700;color:var(--ink);border-top:2px solid var(--bd)}
.pnl-w{overflow-x:auto}.pnl{width:100%;border-collapse:collapse;font-size:14.5px;min-width:520px}
.pnl th{text-align:left;font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--mut);font-weight:600;padding:0 6px 9px;border-bottom:1.5px solid var(--bd)}.pnl th.num{text-align:right}
.pnl td{padding:8px 6px;border-bottom:1px solid var(--bd)}.pnl td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.pnl td.pct,.pnl td.prev{color:var(--mut);font-size:13px}
.pnl tr.chg-l td:first-child{padding-left:16px}.pnl tr.det td{color:var(--mut);font-size:13px;padding-top:4px;padding-bottom:4px}.pnl tr.det td:first-child{padding-left:30px}
.pnl tr.tot td{font-weight:700;color:var(--ink);border-top:1.5px solid var(--ink)}.pnl tr.tot td.pct{color:var(--ink);font-size:14.5px}
.pnl tr.tot.fin td{font-size:16px;border-top:2px solid var(--ink);border-bottom:0;padding-top:11px}.pnl tr.tot.fin td.pct{font-size:16px}
.pnl-n{margin-top:10px;font-size:12.5px;color:var(--mut);line-height:1.45}
.fc-sub{color:var(--mut);font-weight:500}
.pnl.fcplan{min-width:1080px;font-size:13px}.pnl.fcplan td{padding:7px 6px}.pnl.fcplan th span{display:block;font-size:9px;letter-spacing:.05em;opacity:.75;margin-top:1px}
.pnl.fcplan td:first-child,.pnl.fcplan th:first-child{position:sticky;left:0;background:var(--card);white-space:nowrap;padding-right:14px;z-index:1}
.pnl.fcplan td.real,.pnl.fcplan th.real{background:color-mix(in srgb,var(--ink) 5%,transparent)}.pnl.fcplan td.sum{font-weight:700;border-left:1.5px solid var(--bd)}.pnl.fcplan tr.tot.fin td{font-size:14px}
.rank{display:flex;flex-direction:column;gap:9px}
.rk-row{display:grid;grid-template-columns:minmax(70px,34%) 1fr auto;align-items:center;gap:10px;font-size:13px}
.rk-l{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink)}
.rk-track{height:8px;background:var(--bd);border-radius:999px;overflow:hidden}.rk-bar{height:100%;border-radius:999px}
.rk-v{font-variant-numeric:tabular-nums;font-weight:500;white-space:nowrap}.rk-s{color:var(--mut);font-weight:400;font-size:12px;margin-left:3px}
.funnel{display:flex;flex-direction:column;gap:8px}.fn-row{display:flex;align-items:center;gap:12px}
.fn-conv{font-size:12px;color:var(--mut);min-width:66px;font-weight:600}
.fn-bar{color:#fff;border-radius:10px;padding:11px 15px;display:flex;justify-content:space-between;align-items:center;gap:10px;min-width:150px;box-shadow:0 2px 8px rgba(20,26,60,.12)}
.fn-l{font-size:13px;opacity:.95}.fn-v{font-weight:700;font-variant-numeric:tabular-nums}
.callout{display:flex;gap:11px;align-items:flex-start;border:1px solid var(--bd);border-left:3px solid var(--p);background:var(--card);border-radius:12px;padding:13px 15px;font-size:14px;line-height:1.5}
.callout.warn{border-left-color:#d97706}.callout.good{border-left-color:#16a34a}
.co-ic{flex:0 0 auto;width:20px;height:20px;border-radius:50%;background:var(--p);color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700}
.callout.warn .co-ic{background:#d97706}.callout.good .co-ic{background:#16a34a}.co-t{font-weight:700;margin-bottom:3px}
.pts-l{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:9px;counter-reset:pt}
.pt{display:flex;gap:10px;align-items:flex-start;font-size:15px;line-height:1.45;counter-increment:pt}
.pt::before{content:counter(pt);flex:0 0 auto;width:22px;height:22px;border-radius:50%;background:var(--p);color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700}
.pt.warn::before{background:#d97706}.pt.good::before{background:#16a34a}.pt-d{display:none}
@media(max-width:760px){.echart-map{height:300px}}
.kpi-drill{cursor:pointer}.kpi-drill:hover{transform:translateY(-3px);box-shadow:0 14px 32px rgba(20,26,60,.14)}
.kpi-drill::after{content:'›';position:absolute;top:6px;right:11px;font-size:17px;line-height:1;color:var(--mut);opacity:.45}
.drawer{position:fixed;inset:0;z-index:60;visibility:hidden;opacity:0;transition:opacity .2s,visibility .2s}
.drawer.open{visibility:visible;opacity:1}
.drawer-bg{position:absolute;inset:0;background:rgba(10,13,30,.42)}
.drawer-panel{position:absolute;top:0;right:0;height:100%;width:min(440px,92vw);background:var(--card);color:var(--ink);box-shadow:-20px 0 60px rgba(20,26,60,.28);overflow:auto;transform:translateX(100%);transition:transform .25s cubic-bezier(.4,0,.2,1);padding:20px clamp(16px,3vw,24px) 40px}
.drawer.open .drawer-panel{transform:none}
.drawer-x{position:absolute;top:14px;right:15px;border:0;background:var(--bd);color:var(--ink);width:30px;height:30px;border-radius:50%;font-size:18px;line-height:1;cursor:pointer}
.drawer-eyebrow{font-size:10.5px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--mut)}
.drawer-h h3{margin:4px 0 18px;font-size:19px;font-weight:700;letter-spacing:-.01em}
.drawer-sec{margin-bottom:20px}.drawer-st{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--mut);margin-bottom:10px}
${th.report ? reportCss(th, headFont) + kpiGridCss() : ""}`;
}
