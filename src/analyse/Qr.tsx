// QR code de la version imprimée : il ouvre l'analyse en ligne du restaurant. Dessiné en SVG (net à l'impression),
// à la couleur du texte courant, avec la marge blanche que demandent les lecteurs (4 modules).
import qrcode from 'qrcode-generator';

export function Qr({ value, className = '', label }: { value: string; className?: string; label?: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let path = '';
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (qr.isDark(r, c)) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const size = n + quiet * 2;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className={className} role="img" aria-label={label ?? 'QR code vers ton analyse en ligne'} shapeRendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="currentColor" />
    </svg>
  );
}
