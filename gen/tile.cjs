// Builds a Library tile player with the app's own code (LPXPreview build) at default settings.
'use strict';
// Default Library grid: --u 190px, gap 12px, row = 190*0.95+28, minus the ~26px caption.
const stageSize = tile => { const span = +(/span (\d+)/.exec(tile.fig.style.gridColumn) || [0, 1])[1]; return [190 * span + 12 * (span - 1), 182]; };
const rect = (w, h, x = 0, y = 0) => ({ width: w, height: h, left: x, top: y, right: x + w, bottom: y + h, x, y });
function openLibrary(E, A) {
  A.qe.cat = 'all'; A.qe.q = ''; A.oh();
  return new Map(A.qe.tiles.map(t => [t.it.id, t]));
}
function buildTile(L, tile) {
  const [w, h] = stageSize(tile);
  tile.stage.getBoundingClientRect = () => rect(w, h);
  L.__build(tile, tile.it);
  const p = tile.player;
  if (!p || p.err || !p.inst) throw (p && p.err) || new Error('tile player not built');
  return p;
}
module.exports = { stageSize, rect, openLibrary, buildTile };
