/**
 * FlatSheetLayout.jsx
 * Paper layout for single-sheet offset work (flyers, brochures, posters,
 * cards…): the parent sheet drawn to scale with every copy that fits on it,
 * so staff can see how many pieces come out of one parent sheet.
 *
 * `area` is what the pieces are fitted on (the parent sheet, or the plate
 * area when a smaller plate is used); `p` is the calcFlatPaper result.
 * Sizes are in inches (offset quoter base unit); `unit` is the display unit.
 */
import { fmtDims, fmtLength, convertLength } from "../../lib/units.js";

export function FlatSheetLayout({ area, p, unit = "in", sheetName = "", maxWidth = 420 }) {
  if (!area || !p || !p.across || !p.down) return null;

  const pad   = 28;
  const scale = (maxWidth - pad * 2) / Math.max(area.w, area.h * 0.75);
  const W = area.w * scale, H = area.h * scale;
  const svgW = W + pad * 2, svgH = H + pad * 2;

  const margin = (p.sheetMargin || 0) * scale;
  const gutter = (p.pairGutter || 0) * scale;
  const cellW  = p.cellW * scale, cellH = p.cellH * scale;
  const gridW  = p.across * cellW + (p.across - 1) * gutter;
  const gridH  = p.down * cellH + (p.down - 1) * gutter;
  const x0 = pad + (W - gridW) / 2;
  const y0 = pad + (H - gridH) / 2;

  const cells = [];
  let n = 0;
  for (let r = 0; r < p.down; r++) {
    for (let c = 0; c < p.across; c++) {
      n += 1;
      const x = x0 + c * (cellW + gutter);
      const y = y0 + r * (cellH + gutter);
      cells.push(
        <g key={n}>
          <rect x={x} y={y} width={cellW} height={cellH} fill="#FDEAEA" stroke="#C0392B" strokeWidth="1" rx="1.5" />
          {cellW > 18 && cellH > 14 && (
            <text x={x + cellW / 2} y={y + cellH / 2} textAnchor="middle" dominantBaseline="central"
              fontSize={Math.min(13, cellH / 2.5, cellW / 2.5)} fill="#C0392B" fontWeight="600">{n}</text>
          )}
        </g>
      );
    }
  }

  const perSide = p.platesPerSheetSide > 1;
  const len = (inches) => fmtLength(convertLength(inches, "in", unit), unit);
  return (
    <figure className="mt-4 rounded-lg border border-[var(--t-border)] bg-[var(--t-bg)] p-3">
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-xs font-semibold text-[var(--t-text1)]">
          Paper layout{sheetName ? `: ${sheetName}` : ""}
        </span>
        <span className="text-xs text-[var(--t-text2)]">
          <b className="text-[var(--t-text1)]">{p.across} across × {p.down} down = {p.pagesPerSide ?? p.across * p.down} per {perSide ? "plate area" : "sheet"}</b>
          {perSide && <> · × {p.platesPerSheetSide} plate areas = <b className="text-[var(--t-text1)]">{p.up} per sheet</b></>}
          {p.rotated ? " · pieces turned 90°" : ""}
        </span>
      </figcaption>
      <svg width="100%" viewBox={`0 0 ${svgW} ${svgH}`} style={{ maxWidth: svgW, display: "block", margin: "0 auto" }}
        role="img" aria-label={`${p.across} by ${p.down} layout, ${p.up} pieces per parent sheet`}>
        {/* Sheet */}
        <rect x={pad} y={pad} width={W} height={H} fill="#fff" stroke="#2471A3" strokeWidth="1.5" rx="2" />
        {/* Non-print margin */}
        {margin > 1 && (
          <rect x={pad + margin} y={pad + margin} width={W - 2 * margin} height={H - 2 * margin}
            fill="none" stroke="#2471A3" strokeWidth="0.75" strokeDasharray="4 3" opacity="0.5" />
        )}
        {cells}
        {/* Dimensions */}
        <text x={pad + W / 2} y={pad - 9} textAnchor="middle" fontSize="11" fill="#2471A3">{len(area.w)}</text>
        <text x={pad - 9} y={pad + H / 2} textAnchor="middle" fontSize="11" fill="#2471A3"
          transform={`rotate(-90 ${pad - 9} ${pad + H / 2})`}>{len(area.h)}</text>
      </svg>
      <p className="mt-2 text-[11px] text-[var(--t-muted)]">
        Piece {fmtDims(p.rotated ? p.cellH : p.cellW, p.rotated ? p.cellW : p.cellH, "in", unit)}
        {" · "}sheet {fmtDims(area.w, area.h, "in", unit)}
        {p.totalSheets ? <> · {p.totalSheets.toLocaleString()} sheets · {p.reamsNeeded} ream{p.reamsNeeded === 1 ? "" : "s"}</> : null}
        {margin > 1 ? " · dashed line = non-print margin" : ""}
      </p>
    </figure>
  );
}
