#!/usr/bin/env node
// Finds Leira PixelFX releases that have no preview manifest yet and generates them.
//   node gen/update.cjs --check          prints "work=1" or "work=0"
//   node gen/update.cjs [--version X.Y.Z] [--force] [--jobs N]
// Read-only towards Leira-Studio/leira-pixelfx.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const APP = 'Leira-Studio/leira-pixelfx';
const ROOT = path.resolve(__dirname, '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const flag = k => process.argv.includes('--' + k);
const LICENSES = ['LICENSE.md', 'LICENSE-pixelfx.txt', 'NOTICE', 'NOTICE-Hi-Bit-Touring-Sedan.txt'];
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
const verOf = tag => (/^beta-(\d+\.\d+\.\d+)$/.exec(tag || '') || [])[1];
const hiddenHash = f => crypto.createHash('sha256').update(JSON.stringify([...(f.hiddenEffects || [])].sort())).digest('hex').slice(0, 12);

async function get(url, api) {
  const headers = { 'user-agent': 'leira-pixelfx-previews' };
  if (api && process.env.GITHUB_TOKEN) headers.authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if (i >= 2 || r.status === 404) throw new Error(url + ' -> HTTP ' + r.status);
    await new Promise(s => setTimeout(s, 3000 * (i + 1)));
  }
}
const getJson = async (u, api) => JSON.parse((await get(u, api)).toString('utf8'));
const asset = (v, f) => 'https://github.com/' + APP + '/releases/download/beta-' + v + '/' + f;
const manifests = () => fs.existsSync(path.join(ROOT, 'manifests')) ? fs.readdirSync(path.join(ROOT, 'manifests')).filter(f => /^\d+\.\d+\.\d+\.json$/.test(f)).map(f => f.slice(0, -5)).sort(cmp) : [];
const mfile = v => path.join(ROOT, 'manifests', v + '.json');

async function main() {
  const features = await getJson('https://raw.githubusercontent.com/' + APP + '/features/features.json');
  if (!Array.isArray(features.hiddenEffects)) throw new Error('features.json has no hiddenEffects list');
  const latest = verOf((await getJson('https://api.github.com/repos/' + APP + '/releases/latest', true)).tag_name);
  const rels = await getJson('https://api.github.com/repos/' + APP + '/releases?per_page=30', true);
  const ready = rels.filter(r => !r.draft && verOf(r.tag_name) && ['latest.json', 'effects.json'].every(n => r.assets.some(a => a.name === n))).map(r => verOf(r.tag_name)).sort(cmp);
  const newest = ready[ready.length - 1];
  const have = new Set(manifests());
  const todo = new Set();
  if (arg('version')) { if (!/^\d+\.\d+\.\d+$/.test(arg('version'))) throw new Error('bad --version'); todo.add(arg('version')); }
  else for (const v of [latest, newest]) {
    if (!v) continue;
    if (flag('force') || !have.has(v)) todo.add(v);
    else if (JSON.parse(fs.readFileSync(mfile(v), 'utf8')).hiddenHash !== hiddenHash(features)) todo.add(v);
  }
  if (flag('check')) { console.log('work=' + (todo.size ? 1 : 0)); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-'));
  const ff = path.join(tmp, 'features.json'); fs.writeFileSync(ff, JSON.stringify(features));
  for (const v of [...todo].sort(cmp)) {
    const lj = await getJson(asset(v, 'latest.json'));
    const html = await get(asset(v, 'leira-web-' + v + '.html'));
    if (crypto.createHash('sha256').update(html).digest('hex') !== lj.web.sha256) throw new Error('sha256 mismatch for ' + v);
    const hf = path.join(tmp, 'app.html'), ef = path.join(tmp, 'effects.json');
    fs.writeFileSync(hf, html); fs.writeFileSync(ef, await get(asset(v, 'effects.json')));
    const r = spawnSync(process.execPath, [path.join(__dirname, 'generate.cjs'), '--html', hf, '--effects', ef, '--features', ff, '--out', ROOT, '--jobs', arg('jobs', '4')], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('generator failed for ' + v);
    fs.mkdirSync(path.join(ROOT, 'licenses'), { recursive: true });
    for (const f of LICENSES) fs.writeFileSync(path.join(ROOT, 'licenses', f), await get(asset(v, f)));
  }
  index();
}
// manifests/index.json lets the website find the newest manifest at or below the public version.
function index() {
  const versions = manifests().map(v => { const b = fs.readFileSync(mfile(v)); const d = JSON.parse(b);
    return { version: v, file: 'manifests/' + v + '.json', hash: crypto.createHash('sha256').update(b).digest('hex').slice(0, 12), total: d.counts.total, generated: d.generated }; });
  fs.writeFileSync(path.join(ROOT, 'manifests', 'index.json'), JSON.stringify({ schema: 1, versions }, null, 1) + '\n');
}
if (flag('index')) index();
else main().catch(e => { console.error(e.message || e); process.exit(1); });
