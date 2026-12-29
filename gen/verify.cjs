#!/usr/bin/env node
// Compares generator frames with the app's Library tiles in an unmodified bundle, minus backdrop and ground, cropped to the same rectangle.
//   node gen/generate.cjs --html A --effects E --out O --dump dump.json
//   node gen/verify.cjs --html A --dump dump.json --manifest manifests/X.json [--shard 0/4] [--report r.json]
'use strict';
const fs = require('fs'), crypto = require('crypto');
const { boot } = require('./host.cjs');
const { stageSize, rect } = require('./tile.cjs');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);
let seed = 1;
Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

(async () => {
  const dump = JSON.parse(fs.readFileSync(arg('dump'), 'utf8'));
  const man = new Map(JSON.parse(fs.readFileSync(arg('manifest'), 'utf8')).effects.map(e => [e.id, e]));
  const [si, sn] = arg('shard', '0/1').split('/').map(Number);
  const E = await boot(arg('html'), { manual: true, plain: true, capture: true });
  const A = E.api(); Object.assign(A, E.ev('({LPXPreview,LzPV})'));
  const core = A.C2;
  A.qe.cat = 'all'; A.qe.q = ''; A.oh();
  const grid = E.d.getElementById('grid'), root = grid.closest('.libmain');
  const VIEW = 4000;
  root.getBoundingClientRect = () => rect(3000, VIEW);
  grid.getBoundingClientRect = () => rect(3000, VIEW);
  Object.defineProperty(root, 'clientHeight', { value: VIEW, configurable: true });
  let active = null;
  for (const t of A.qe.tiles) {
    const [w, h] = stageSize(t);
    const r = () => t === active ? rect(w, h, 0, 10) : rect(w, h, 0, 1e7);
    t.fig.getBoundingClientRect = r; t.stage.getBoundingClientRect = r;
  }
  const io = E.ios.find(o => o.els.has(A.qe.tiles[0].fig));
  const see = (t, on) => io.cb([{ target: t.fig, isIntersecting: on, intersectionRatio: on ? 1 : 0 }], io);
  const bad = []; let checked = 0, frames = 0;
  const ids = [...man.keys()].filter((_, i) => i % sn === si);
  const tiles = new Map(A.qe.tiles.map(t => [t.it.id, t]));
  for (const id of ids) {
    const t = tiles.get(id), d = dump[id], e = man.get(id), why = [];
    checked++;
    active = t; see(t, true); A.LPXPreview.invalidate();
    seed = 7; E.now += 20; A.LPXPreview.frame(E.now, 0);
    const p = t.player;
    if (!p || !d || d.error) { bad.push({ id, why: ['missing'] }); if (p) see(t, false); continue; }
    const fps = t.it.meta.fps, step = 1 / fps;
    if (p.W !== d.W || p.H !== d.H || p.x !== d.x || p.y !== d.y) why.push('layout');
    if (e.ground !== false || e.background !== 'none') why.push('ground');
    if (e.character !== d.character || e.dummy !== d.dummy) why.push('manifest');
    const [cx0, cy0, cx1, cy1] = d.crop, cw = cx1 - cx0, ch = cy1 - cy0;
    if (Math.abs(e.w / e.h - cw / ch) > 0.03) why.push('aspect');
    // advance with the player's own tick
    let now = 0;
    for (const [want, out] of d.marks) {
      while (now < want) { seed = 1000 + now; p.acc = 0; p.tick(step + 1e-9); now++; }
      seed = 500000 + now;
      p.render(); // ordinary tile frame, with its backdrop
      const bare = new Uint8ClampedArray(p.W * p.H * 4);
      core.composite(p.frame, bare, null, p.opts.light ?? 1); // same frame without backdrop
      frames++;
      const cut = Buffer.alloc(cw * ch * 4);
      let outside = 0;
      for (let y = 0; y < p.H; y++) for (let x = 0; x < p.W; x++) {
        const i = (y * p.W + x) * 4;
        if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) cut.set(bare.subarray(i, i + 4), ((y - cy0) * cw + x - cx0) * 4);
        else if (bare[i + 3] > 23) outside++;
      }
      if (sha(cut) !== out) { why.push('pixels@' + want); break; }
      if (outside) { why.push('clipped@' + want); break; }
    }
    // independent presence check on a fresh instance
    seed = 7; p.restart();
    let body = false, dummy = false;
    const m = t.it.meta, sp = t.it.mod.act && !m.loop ? core.actSpan(t.it.mod) : { from: 0, to: m.duration };
    const n = 12, dt = Math.min(sp.to - sp.from, 8) / n;
    const has = keys => {
      p.render(); const a = p.frame.color.slice();
      p.lzPv = true; for (const k of keys) A.LzPV[k] = false; p.render(); for (const k of keys) A.LzPV[k] = true; p.lzPv = false;
      const off = p.frame.color.slice(); p.render();
      let c = 0; for (let i = 0; i < a.length; i++) if (a[i] !== off[i] && a[i] === p.frame.color[i] && (a[i] >>> 24) > 200) c++;
      return c >= 20;
    };
    for (let i = 0; i < n; i++) { body = body || has(['body', 'weapon']); dummy = dummy || has(['dummy']); p.inst.update(dt); }
    if (body !== !!e.character) why.push('character');
    if (dummy !== e.dummy) why.push('dummy');
    if (why.length) bad.push({ id, why });
    see(t, false); active = null; A.LPXPreview.invalidate(); E.now += 20; A.LPXPreview.frame(E.now, 0);
  }
  const res = { checked, frames, mismatches: bad.length, bad };
  if (arg('report')) fs.writeFileSync(arg('report'), JSON.stringify(res));
  console.log(JSON.stringify({ checked, frames, mismatches: bad.length, bad: bad.slice(0, 10) }));
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
