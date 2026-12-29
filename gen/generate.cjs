#!/usr/bin/env node
// Leira PixelFX -> website previews generator. Only Leira Studio's own effects (the ones with the app's L badge).
// Renders existing effects through the app's own tile player in Node. Never creates effects.
// Usage: node gen/generate.cjs --html leira-web-X.Y.Z.html --effects effects.json --out DIR
//          [--features features.json] [--only ids.txt] [--jobs N] [--max-fail 5]
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const { fork } = require('child_process');

const GEN_VERSION = 3; // bump to invalidate the cache when the look/encoding changes
const CFG = {
  maxSide: 256, thumbSide: 128, fps: 15, minFps: 8, maxFrames: 48, thumbFrames: 32,
  maxLoop: 6, maxOnce: 7.5, budget: 150000, thumbBudget: 50000, restMs: 400,
  ground: 12, margin: 3, minSide: 48, edge: 40,
};
const SITE_LOCALES = ['pl', 'en', 'de', 'fr', 'es', 'zh', 'ja', 'ko'];
const DENY = new Set(['original/constellation-bind', 'original/dandelion-puff', 'original/dust-devil', 'original/frost-flowers',
  'original/ink-bloom', 'original/lichtenberg-scar', 'original/magnetic-filings', 'original/quench-steam', 'original/shadow-detach', 'original/stained-glass-rose']);
const PRESETS = { knight: 'rycerz', archer: 'łucznik', mage: 'mag', priest: 'kapłan' };

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const HTML = path.resolve(arg('html')), OUT = path.resolve(arg('out'));
const sha = (...b) => { const h = crypto.createHash('sha256'); for (const x of b) h.update(x); return h.digest('hex'); };
const slugOf = id => (id.startsWith('cc0/') ? id.slice(4) : id).replace(/\//g, '-');
const catOf = c => c.replace(/^(fx:leira-|fx:|sh:)/, '');
const readJson = (f, d) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d;
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(o)); fs.renameSync(f + '.tmp', f); };

let seed = 1;
Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

function casterFor(it, cat, castMap) {
  if (castMap[it.id]) return castMap[it.id];
  const id = it.id, s = id.split('/')[1];
  const w = ((it.mod.act && it.mod.act.poses) || []).map(q => q[1] && q[1].weapon).find(Boolean);
  if (/^(bow|archer)/.test(s) || w === 'bow') return 'archer';
  if (/^(sword|knight)/.test(s) || ['sword', 'greatsword', 'hammer', 'spear', 'dagger', 'scythe'].includes(w)) return 'knight';
  if (/^mage/.test(s)) return 'mage';
  if (/^holy\//.test(id) || cat === 'buffs' || /heal|holy|regen|bless|revive/.test(s)) return 'priest';
  if (cat === 'melee' || cat === 'movement') return 'knight';
  return 'mage';
}

function stats(buf, W, H, th) {
  let n = 0, white = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) if (buf[i + 3] > th) {
    n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (buf[i] > 235 && buf[i + 1] > 235 && buf[i + 2] > 235 && buf[i + 3] > 160) white++;
  }
  return { n, white, b: x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1] };
}
const union = (a, b) => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
// Copy a box; parts outside the source stay transparent.
function crop(buf, W, H, [x0, y0, x1, y1]) {
  const w = x1 - x0, h = y1 - y0, o = Buffer.alloc(w * h * 4);
  const sx0 = Math.max(0, x0), sx1 = Math.min(W, x1);
  for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) buf.copy(o, ((y - y0) * w + sx0 - x0) * 4, (y * W + sx0) * 4, (y * W + sx1) * 4);
  return o;
}

async function startApp() {
  const { boot } = require('./host.cjs');
  const E = await boot(HTML, { manual: true });
  const A = E.api();
  Object.assign(A, E.ev('({isPx,LzPV,LzLicFor,LzAD,LzNEWV,LzIsNew})'));
  return { E, A };
}

// ---------------------------------------------------------------- coordinator
async function coordinate() {
  const effDoc = readJson(arg('effects'));
  const eff = new Map(effDoc.effects.map(e => [e.slug, e]));
  const featDoc = arg('features') ? readJson(arg('features')) : {};
  const hidden = new Set(featDoc.hiddenEffects || []);
  const only = arg('only') ? fs.readFileSync(arg('only'), 'utf8').split(/\s+/).filter(Boolean) : null;
  fs.mkdirSync(OUT, { recursive: true });
  const cacheFile = path.join(OUT, 'cache.json');
  const cache = readJson(cacheFile, {});

  const { E, A } = await startApp();
  const version = A.oit;
  const catLabels = {};
  const U = A.up();
  const folders = (U.leira || U.code).map(c => catOf(c.id));
  for (const c of U.leira || U.code) catLabels[catOf(c.id)] = c.name;
  // Folder names in every site language, straight from the app's translations.
  const folderNames = {};
  const lv = require('./host.cjs').langVar();
  if (lv) {
    const prev = E.ev(lv);
    try {
      for (const l of SITE_LOCALES) {
        E.ev(lv + '=' + JSON.stringify(l));
        for (const c of A.up().leira) (folderNames[catOf(c.id)] ??= {})[l] = c.name;
      }
    } catch (err) { console.log('folder translations unavailable:', err.message); }
    finally { E.ev(lv + '=' + JSON.stringify(prev)); }
  }

  // The L badge and the credit come from the app itself: the mark on its library tile and its licence text.
  A.qe.cat = 'all'; A.qe.q = ''; A.oh();
  const badge = new Map(A.qe.tiles.map(t => [t.it.id, !!t.stage.querySelector('img.leira-mark')]));
  const all = A.CK();
  const byId = new Map(all.map(i => [i.id, i]));
  const list = only ? only.map(id => { if (!byId.has(id)) throw new Error('unknown id ' + id); return byId.get(id); }) : all;
  const skipped = [], meta = new Map();
  let excluded = 0;
  for (const it of list) {
    const id = it.id, slug = slugOf(id);
    if (DENY.has(id) || hidden.has(id)) { skipped.push({ id, why: 'hidden' }); continue; }
    if (!badge.has(id)) throw new Error('no library tile for ' + id);
    const leira = badge.get(id);
    const lic = A.LzLicFor(it);
    const text = lic ? lic.credit.slice(lic.credit.indexOf(it.name) + String(it.name).length) : '';
    const credit = /^: CC0 1\.0/.test(text) ? 'cc0' : /^: licencja MIT/.test(text) ? 'mit' : /^: © 2026 Leira Studio/.test(text) ? 'leira' : null;
    if (leira !== (credit === 'leira')) throw new Error('L badge and licence disagree in the app for ' + id);
    // Third-party effects (pixelfx.io, pack70, CC0, anything else) are never rendered or published here.
    if (!leira || it.kind !== 'fx' || A.isPx(id) || id.startsWith('pack70')) { excluded++; continue; }
    // A new Leira effect is included even if effects.json does not list it yet.
    const e = eff.get(slug) || { name: it.name };
    meta.set(id, { id, slug, e, cat: catOf(A.oE(it)), source: 'leira', leira: true, credit: 'leira', author: 'Leira Studio', authorUrl: 'https://leira.studio', license: '© 2026 Leira Studio',
      addedIn: A.LzAD[id] || e.addedIn || null, isNew: !!A.LzIsNew(it) });
  }
  const hostErrors = E.errs.slice(0, 5);

  const jobs = Math.max(1, Math.min(+arg('jobs', Math.min(4, os.availableParallelism())), meta.size));
  const queue = [...meta.values()].map(m => ({ id: m.id, slug: m.slug, cat: m.cat, source: m.source }));
  const results = new Map();
  const t0 = Date.now();
  await Promise.all(Array.from({ length: jobs }, () => new Promise((res, rej) => {
    const w = fork(__filename, ['--worker', '1', '--html', HTML, '--out', OUT], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    let cur = null, timer;
    const next = () => {
      clearTimeout(timer);
      cur = queue.shift();
      if (!cur) { w.send({ done: true }); return; }
      timer = setTimeout(() => w.kill('SIGKILL'), 300000);
      w.send({ job: cur, cached: cache[cur.id] || null });
    };
    w.on('message', m => {
      if (m.ready) return next();
      results.set(m.id, m);
      if (m.c) cache[m.id] = m.c;
      if (m.error) console.log('FAIL', m.id, m.error);
      else if (m.skip) console.log('SKIP', m.id, m.skip);
      else if (results.size % 50 === 0 || only) console.log(results.size + '/' + meta.size, Math.round((Date.now() - t0) / 1000) + 's', m.id, m.c.w + 'x' + m.c.h, m.c.frames + 'f', m.c.fps + 'fps', Math.round(m.c.bytes / 1024) + 'KB', m.c.encoding);
      if (results.size % 100 === 0) writeJson(cacheFile, cache);
      next();
    });
    w.on('exit', code => {
      clearTimeout(timer);
      if (cur) { results.set(cur.id, { id: cur.id, error: 'worker died (' + code + ')' }); console.log('FAIL', cur.id, 'worker died'); }
      if (queue.length) rej(new Error('worker exited early')); else res();
    });
  })));

  const entries = [];
  let rendered = 0, reused = 0, failed = 0;
  for (const m of meta.values()) {
    const r = results.get(m.id), e = m.e;
    if (r.error) { failed++; skipped.push({ id: m.id, why: 'render error: ' + r.error }); continue; }
    if (r.skip) { skipped.push({ id: m.id, why: r.skip }); continue; }
    r.reused ? reused++ : rendered++;
    const c = r.c, R = c.info;
    const names = e.names ? Object.fromEntries(SITE_LOCALES.filter(l => e.names[l]).map(l => [l, e.names[l]])) : undefined;
    const playback = R.loop ? 'loop' : 'oneshot';
    entries.push({ id: m.id, slug: m.slug, name: e.name, names, category: m.cat, legacyCategory: e.legacyCategory || undefined, element: e.element || undefined,
      tags: [m.cat, playback, R.caster !== 'none' ? R.caster : null, e.element || null].filter(Boolean),
      source: m.source, leira: m.leira, credit: m.credit, author: m.author, authorUrl: m.authorUrl, license: m.license,
      playback, caster: R.caster, character: R.character, dummy: R.dummy, ground: R.ground,
      addedIn: m.addedIn, isNew: m.isNew,
      w: c.w, h: c.h, frames: c.frames, fps: c.fps, durationMs: c.durationMs, encoding: c.encoding,
      src: c.src, thumb: c.thumb, poster: c.poster, bytes: c.bytes, thumbBytes: c.thumbBytes, posterBytes: c.posterBytes,
      bbox: c.bbox, lead: c.lead });
  }
  const keep = Object.keys(cache).filter(k => only || meta.has(k)).sort();
  writeJson(cacheFile, Object.fromEntries(keep.map(k => [k, cache[k]])));
  const counts = { total: entries.length, leira: 0, pixelfx: 0, cc0: 0, byCategory: {}, withCharacter: 0, new: 0 };
  for (const x of entries) {
    counts[x.source]++; if (x.isNew) counts.new++; if (x.ground) counts.withCharacter++;
    const r = (counts.byCategory[x.source] ??= {}); r[x.category] = (r[x.category] || 0) + 1;
  }
  const doc = { schema: 1, scope: 'leira-only', version, generated: new Date().toISOString(), generator: GEN_VERSION,
    hiddenHash: sha(JSON.stringify([...hidden].sort())).slice(0, 12), counts,
    newIn: A.LzNEWV || null,
    categories: Object.fromEntries([...new Set(entries.map(x => x.category))].map(k => [k, catLabels[k] || k])),
    // The app's Leira folders in sidebar order.
    folders: [...new Set([...folders, ...entries.map(x => x.category)])].filter(k => counts.byCategory.leira && counts.byCategory.leira[k]).map(k => ({
      key: k, count: counts.byCategory.leira[k], newCount: entries.filter(x => x.category === k && x.isNew).length,
      names: { en: catLabels[k] || k, ...(folderNames[k] || {}) } })),
    skipped, effects: entries };
  const summary = { version, total: entries.length, encoded: rendered, reused, failed, excluded, skipped: skipped.length, seconds: Math.round((Date.now() - t0) / 1000), hostErrors };
  console.log(JSON.stringify(summary));
  if (failed > +arg('max-fail', 5)) { console.error('too many failures; manifest not written'); process.exit(2); }
  writeJson(path.join(OUT, 'manifests', version + '.json'), doc);
  process.exit(0);
}

// ---------------------------------------------------------------- worker
async function worker() {
  const sharp = require('sharp');
  sharp.concurrency(1); sharp.cache(false);
  const castMap = require('./cast-map.json');
  const { A } = await startApp();
  const core = A.C2;
  core.setTargetLook('leira');
  core.setWeaponLook({ bow: 'classic', sword: 'classic' });
  if (core.targetLookName() !== 'leira') throw new Error('Leira mannequin not active');
  const skins = {};
  for (const [k, name] of Object.entries(PRESETS)) {
    const s = A.mit.find(p => p[0] === name && p[1].build === k);
    if (!s) throw new Error('missing Leira character ' + name);
    skins[k] = s[1];
  }
  skins.leira = A.wit.find(s => s[0] === 'Leira')[1];
  let curSkin = null;
  const useSkin = k => { if (curSkin === k) return; if (!skins[k]) throw new Error('unknown skin ' + k); core.setSkin(skins[k]); curSkin = k; };
  const byId = new Map(A.CK().map(i => [i.id, i]));

  function makePlayer(it) {
    seed = 7;
    const cv = document.createElement('canvas'); cv.lpxTile = true;
    let sw, sh;
    if (it.mod.act) { const b = core.actBounds(it.mod); b.y1 = Math.min(b.y1, 22); sw = b.x1 - b.x0; sh = b.y1 - b.y0; }
    else [sw, sh] = it.meta.size; // includes the app's LZ_BOX / LZ3_BOX framing
    const base = it.params || {};
    const params = it.id === 'lz3-ogien/flame-wave' ? { ...base, opts: { ...(base.opts || {}), pfCamera: 'top' } } : it.params;
    const p = A.QK(it, cv, sw / sh, 1.08, params);
    if (p.err) throw p.err;
    p.setBg('none');
    return p;
  }
  function extend(p, rows) {
    if (rows <= 0) return;
    p.H += rows; p.canvas.height = p.H; p.frame = core.createFrame(p.W, p.H); p.img = p.ctx.createImageData(p.W, p.H);
  }
  const snap = p => { p.render(); return Buffer.from(p.img.data); };
  function differs(p, keys) {
    p.lzPv = true; p.render(); const a0 = p.frame.color.slice(); p.render(); const a = p.frame.color.slice();
    for (const k of keys) A.LzPV[k] = false;
    p.render(); const off = p.frame.color.slice(); for (const k of keys) A.LzPV[k] = true;
    p.render(); const back = p.frame.color; p.lzPv = false;
    let low = -1, n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== off[i] && a[i] === a0[i] && a[i] === back[i] && (a[i] >>> 24) > 200) { n++; low = Math.max(low, (i / p.W) | 0); }
    return n >= 60 ? low : null;
  }
  // How well the Leira mannequin reads in the final frame: its own purple pixels, minus washed-out or covered ones.
  function dummyLook(p, img) {
    p.render(); const a = p.frame.color.slice();
    p.lzPv = true; A.LzPV.dummy = false; p.render(); A.LzPV.dummy = true; p.lzPv = false;
    let n = 0, own = 0, pale = 0;
    for (let i = 0; i < a.length; i++) {
      const v = a[i]; if (v === p.frame.color[i] || (v >>> 24) <= 200) continue;
      n++; const o = i * 4, r = img[o], g = img[o + 1], b = img[o + 2];
      if (Math.min(r, g, b) > 150) pale++;
      else if (r > g + 25 && b > g + 25) own++;
    }
    return { n, own, pale };
  }
  const rateFor = (srcFps, span) => Math.min(srcFps, CFG.fps, Math.max(CFG.minFps, CFG.maxFrames / span));

  function renderFx(it, cat) {
    const m = it.meta, act = it.mod.act;
    let body = !!(act || m.actor || m.pfBody), dummy = !!(act && (act.target || (act.targets && act.targets.length)));
    let caster = 'none', groundY = null;
    const dur = m.duration || 1, fps = m.fps || 30, loop = !!m.loop;
    useSkin('leira');
    if (!act && !m.actor) {
      // embedded character/dummy (PixelForge, NeoFX): find it with the app's own visibility toggles
      const p = makePlayer(it); const n = 10; let low = -1;
      for (let i = 0; i < n; i++) {
        const b = differs(p, ['body', 'weapon']), d = differs(p, ['dummy']);
        if (b !== null) { body = true; low = Math.max(low, b); }
        if (d !== null) { dummy = true; low = Math.max(low, d); }
        p.inst.update(dur / n);
      }
      if (body || dummy) groundY = (m.pfBody || Math.abs(low - p.y) <= 6 || low < 0) ? p.y : low + 1;
    }
    if (body && !m.pfBody) { caster = casterFor(it, cat, castMap); useSkin(caster); }
    const p = makePlayer(it);
    const hasChar = body || dummy;
    if (hasChar) { if (groundY === null) groundY = p.y; extend(p, groundY + CFG.ground - p.H); }
    let span = dur;
    if (act && !loop) { const poses = act.poses || []; const last = poses.length ? poses[poses.length - 1][0] : 0, first = poses.length ? poses[0][0] : 0; span = Math.max(dur, last) - Math.min(0, first); }
    span = Math.min(span, loop ? CFG.maxLoop : CFG.maxOnce);
    // Very short effects keep more of their native frames.
    const rate = span < 0.8 ? Math.min(fps, 30) : rateFor(fps, span);
    const ticks = Math.max(1, Math.round(span * fps));
    const count = Math.max(Math.min(ticks, 2), rate <= CFG.minFps && fps > CFG.minFps ? Math.ceil(span * rate - 0.01) : Math.round(span * rate));
    const frames = [], flash = [];
    let t = 0;
    for (let i = 0; i < count; i++) {
      const want = Math.round(i * ticks / count);
      if (i && want === t) continue;
      for (; t < want; t++) p.inst.update(1 / fps);
      const f = snap(p); frames.push(f); flash.push(dummy ? dummyLook(p, f) : null);
    }
    let ground = null;
    if (hasChar) ground = { y: groundY, buf: core.backdrop('ground', p.W, p.H, groundY) };
    return { W: p.W, H: p.H, frames, flash, ms: 1000 * span / frames.length, loop, caster, dummy, ground, character: m.pfBody ? it.id.split('/')[0] : (body ? caster : null) };
  }

  async function renderSheet(it) {
    const { data, info } = await sharp(Buffer.from(it.url.split(',')[1], 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const L = it.layout, cols = L.columns || Math.floor(info.width / L.frameW), rows = L.rows || Math.floor(info.height / L.frameH);
    const n = Math.min(L.count || cols * rows, cols * rows), fps = it.fps || 12;
    const count = Math.min(n, Math.max(CFG.maxFrames, Math.ceil(n / fps * CFG.minFps)));
    const frames = [];
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i * n / count);
      const x = (L.offsetX || 0) + (r % cols) * (L.frameW + (L.gapX || 0)), y = (L.offsetY || 0) + Math.floor(r / cols) * (L.frameH + (L.gapY || 0));
      frames.push(crop(data, info.width, info.height, [x, y, x + L.frameW, y + L.frameH]));
    }
    return { W: L.frameW, H: L.frameH, frames, ms: 1000 * n / fps / count, loop: it.loop !== false, caster: 'none', dummy: false, ground: null, character: null, sheet: true };
  }

  const raw = (f, w, h) => sharp(f, { raw: { width: w, height: h, channels: 4 } });
  async function resize(frames, w, h, side) {
    const s = Math.min(1, side / Math.max(w, h));
    if (s === 1) return { frames, w, h };
    const tw = Math.max(1, Math.round(w * s)), th = Math.max(1, Math.round(h * s));
    const out = [];
    for (const f of frames) out.push(await raw(f, w, h).resize(tw, th, { kernel: 'mitchell', fit: 'fill' }).raw().toBuffer());
    return { frames: out, w: tw, h: th };
  }
  const anim = (frames, w, h, durs, o) => sharp(Buffer.concat(frames), { raw: { width: w, height: h * frames.length, channels: 4, pageHeight: h } })
    .webp({ loop: 0, delay: durs, effort: 3, ...o }).toBuffer();

  // Budget ladder: quality first, then frame rate down to CFG.minFps, then resolution. Never below minFps.
  async function encode(R, side, cap, budget) {
    const span = R.frames.length * R.ms / 1000, src = 1000 / R.ms;
    const floor = Math.min(src, CFG.minFps);
    const top = Math.min(src, Math.max(floor, cap / span));
    const mid = Math.min(top, Math.max(floor, 11));
    const low = Math.min(top, Math.max(floor, 9));
    const big = Math.min(side, Math.max(R.w, R.h));
    const L = (q, a) => ({ quality: q, alphaQuality: a });
    const ladder = [
      [top, big, { lossless: true, quality: 60, effort: 2 }],
      [top, big, { quality: 80, alphaQuality: 80, mixed: true }],
      [top, big, L(65, 70)],
      [mid, big, L(60, 60)],
      [low, big, L(55, 55)],
      [floor, big, L(50, 50)],
      [floor, Math.round(big * 0.85), L(50, 50)],
      [floor, Math.round(big * 0.72), L(45, 45)],
      [floor, Math.round(big * 0.62), L(40, 40)],
    ];
    const sizes = new Map();
    let res, prev = '';
    for (let li = 0; li < ladder.length; li++) {
      const [rate, px, o] = ladder[li];
      const sig = [rate, px, o.quality, o.lossless].join();
      if (sig === prev) continue; prev = sig;
      if (!sizes.has(px)) sizes.set(px, await resize(R.frames, R.w, R.h, px));
      const r = sizes.get(px);
      const n = Math.max(Math.min(2, r.frames.length), Math.min(r.frames.length, rate <= floor ? Math.ceil(span * rate - 0.01) : Math.round(span * rate)));
      const fr = Array.from({ length: n }, (_, i) => r.frames[Math.floor(i * r.frames.length / n)]);
      const d = Math.max(20, Math.round(span * 1000 / n)), durs = fr.map(() => d);
      if (!R.loop) durs[durs.length - 1] += CFG.restMs;
      const data = await anim(fr, r.w, r.h, durs, o);
      res = { data, w: r.w, h: r.h, frames: n, fps: +(1000 / d).toFixed(2), encoding: o.lossless ? 'lossless' : 'lossy-q' + o.quality, raw: fr };
      if (data.length <= budget) break;
      // jump ahead when far over budget
      const over = data.length / budget;
      if (li === 0 && over > 4) li = 1;
      else if (li >= 1 && li < 5 && over > 2.2) li = 4;
      else if (li >= 1 && li < 4 && over > 1.5) li++;
    }
    return res;
  }

  async function one(job, cached) {
    const it = byId.get(job.id);
    const R = it.kind !== 'fx' ? await renderSheet(it) : renderFx(it, job.cat);
    const st = R.frames.map(f => stats(f, R.W, R.H, 12));
    const peak = Math.max(...st.map(s => s.n));
    if (peak < 5) return { skip: 'empty render' };
    let a = 0, b = R.frames.length;
    if (!R.loop) { a = st.findIndex(s => s.n > 3); b = st.findLastIndex(s => s.n > 3) + 1; }
    let full = null; for (let i = a; i < b; i++) full = union(full, st[i].b);

    // Framing: the visible body of the effect, not the faintest outer glow.
    let box = full;
    if (!R.sheet && !it.id.startsWith('transitions/')) {
      let core2 = null, cn = 0;
      for (let i = a; i < b; i++) { const s = stats(R.frames[i], R.W, R.H, CFG.edge); core2 = union(core2, s.b); cn = Math.max(cn, s.n); }
      if (core2 && cn >= 30) {
        const pad = Math.max(4, Math.round(Math.max(core2[2] - core2[0], core2[3] - core2[1]) * 0.06));
        box = [Math.max(full[0], core2[0] - pad), Math.max(full[1], core2[1] - pad), Math.min(full[2], core2[2] + pad), Math.min(full[3], core2[3] + pad)];
      }
    }
    const cut = [box[0] > full[0], box[1] > full[1], box[2] < full[2], box[3] < full[3]];
    const M = R.sheet ? 1 : CFG.margin;
    box = [Math.max(0, box[0] - M), Math.max(0, box[1] - M), Math.min(R.W, box[2] + M), Math.min(R.H, box[3] + M)];
    if (R.ground) {
      box[0] = Math.max(0, box[0] - 6); box[2] = Math.min(R.W, box[2] + 6);
      box[3] = Math.min(R.H, Math.max(box[3], R.ground.y + CFG.ground));
      cut[3] = false;
      const g = R.ground.buf;
      for (let i = a; i < b; i++) {
        const f = R.frames[i];
        for (let c = R.ground.y * R.W; c < R.W * R.H; c++) {
          const o = c * 4, al = f[o + 3] / 255, v = g[c];
          f[o] = f[o] * al + (v & 255) * (1 - al); f[o + 1] = f[o + 1] * al + ((v >>> 8) & 255) * (1 - al);
          f[o + 2] = f[o + 2] * al + ((v >>> 16) & 255) * (1 - al); f[o + 3] = 255;
        }
      }
    }
    const cw = box[2] - box[0], ch = box[3] - box[1];
    const frames = R.frames.slice(a, b).map(f => crop(f, R.W, R.H, box));
    if (cut.some(Boolean)) {
      const F = 6;
      for (const f of frames) for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const d = Math.min(cut[0] ? x : 99, cut[1] ? y : 99, cut[2] ? cw - 1 - x : 99, cut[3] ? ch - 1 - y : 99);
        if (d < F) { const o = (y * cw + x) * 4 + 3; if (f[o] <= CFG.edge + 20) f[o] = f[o] * (d + 1) / (F + 1); }
      }
    }
    // The site stretches every preview to fill its card, so tiny sprites get transparent room around them.
    let w = cw, h = ch, out = frames;
    const long = Math.max(cw, ch);
    if (long < CFG.minSide) {
      w = Math.max(cw, CFG.minSide); h = Math.max(ch, Math.round(CFG.minSide * 0.75));
      if (ch > cw) { h = CFG.minSide; w = Math.max(cw, Math.round(CFG.minSide * 0.75)); }
      const dx = (w - cw) >> 1, dy = (h - ch) >> 1;
      out = frames.map(f => crop(f, cw, ch, [-dx, -dy, w - dx, h - dy]));
    }
    const seq = { w, h, ms: R.ms, loop: R.loop, frames: out };

    // Poster: a frame rich in solid detail (not just glow), with the mannequin readable and no white flash.
    const look = [];
    for (let i = a; i < b; i++) {
      const f = R.frames[i]; let solid = 0, detail = 0, pale = 0;
      for (let y = 1; y < R.H; y++) {
        if (R.ground && y >= R.ground.y) break;
        for (let x = 1, o = (y * R.W + 1) * 4; x < R.W; x++, o += 4) {
          if (f[o + 3] < 150) continue;
          solid++;
          if (Math.min(f[o], f[o + 1], f[o + 2]) > 215) pale++;
          const d = Math.abs(f[o] - f[o - 4]) + Math.abs(f[o + 1] - f[o - 3]) + Math.abs(f[o + 2] - f[o - 2]) + Math.abs(f[o + 3] - f[o - 1]);
          if (d > 90) detail++;
        }
      }
      look[i] = { solid, detail, pale: solid ? pale / solid : 0 };
    }
    let maxSolid = 0, maxDetail = 0, maxOwn = 0, maxN = 0; const pales = [];
    for (let i = a; i < b; i++) {
      maxSolid = Math.max(maxSolid, look[i].solid); maxDetail = Math.max(maxDetail, look[i].detail); pales.push(look[i].pale);
      const q = R.flash && R.flash[i]; if (q) { maxOwn = Math.max(maxOwn, q.own); maxN = Math.max(maxN, q.n); }
    }
    const med = pales.sort((x, y) => x - y)[pales.length >> 1];
    const score = i => {
      const l = look[i];
      let s = maxSolid < 12 ? st[i].n / peak : 0.45 * l.solid / maxSolid + 0.55 * l.detail / Math.max(1, maxDetail);
      if (l.pale > med + 0.25) s *= 0.4;
      const q = R.flash && R.flash[i];
      if (q && maxN) {
        if (maxOwn > 20) s *= 0.35 + 0.65 * (q.own / maxOwn);
        if (q.n && q.pale / q.n > 0.3) s *= 0.3;
      }
      return s;
    };
    let best = a; for (let i = a; i < b; i++) if (score(i) > score(best)) best = i;
    let lead = 0;
    if (!R.loop) { while (a + lead < b && st[a + lead].n < peak * 0.03) lead++; }
    lead = lead ? Math.round(lead * R.ms) : null;

    const info = { loop: R.loop, caster: R.caster, character: R.character, dummy: R.dummy, ground: !!R.ground };
    // Cache key = hash of the rendered pixels + settings, so edits in shared engine code are caught too.
    const key = sha(JSON.stringify([GEN_VERSION, CFG, w, h, R.ms, R.loop, best - a, job.source]), ...seq.frames).slice(0, 16);
    if (cached && cached.key === key && [cached.src, cached.thumb, cached.poster].every(f => fs.existsSync(path.join(OUT, f))))
      return { c: { ...cached, info, lead }, reused: true };
    const big = await encode(seq, CFG.maxSide, CFG.maxFrames, CFG.budget);
    const small = await encode(seq, CFG.thumbSide, CFG.thumbFrames, CFG.thumbBudget);
    const pr = await resize([seq.frames[best - a]], w, h, Math.max(big.w, big.h));
    const poster = await raw(pr.frames[0], pr.w, pr.h).webp(big.encoding === 'lossless' ? { lossless: true } : { quality: 85, effort: 4 }).toBuffer();
    const put = (suffix, data) => { const rel = 'fx/' + job.source + '/' + job.slug + '.' + sha(data).slice(0, 10) + suffix + '.webp';
      fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true }); fs.writeFileSync(path.join(OUT, rel), data); return rel; };
    let bb = null; for (const f of big.raw) bb = union(bb, stats(f, big.w, big.h, 23).b);
    bb = bb || [0, 0, big.w, big.h];
    const q = v => Math.floor(v * 10000) / 10000;
    const src = put('', big.data);
    const same = small.data.equals(big.data);
    return { c: { key, src, thumb: same ? src : put('-128', small.data), poster: put('-poster', poster),
      w: big.w, h: big.h, frames: big.frames, fps: big.fps, encoding: big.encoding, durationMs: Math.round(seq.frames.length * R.ms),
      bytes: big.data.length, thumbBytes: same ? 0 : small.data.length, posterBytes: poster.length,
      bbox: [q(bb[0] / big.w), q(bb[1] / big.h), q((bb[2] - bb[0]) / big.w), q((bb[3] - bb[1]) / big.h)], lead, info } };
  }

  process.on('message', async m => {
    if (m.done) process.exit(0);
    let r;
    try { r = await one(m.job, m.cached); } catch (err) { r = { error: String(err && err.message || err).slice(0, 200) }; }
    finally { A.LzPV.body = A.LzPV.weapon = A.LzPV.dummy = true; }
    process.send({ id: m.job.id, ...r });
  });
  process.send({ ready: true });
}
(arg('worker') ? worker() : coordinate()).catch(e => { process.stderr.write(String(e.stack || e) + '\n'); process.exit(1); });
