{
const $ = id => document.getElementById(id);
const vid = $('vid'), cv = $('cv'), ctx = cv.getContext('2d');
const YD2FT = 3, YDS2MPH = 3600 / 1760;
let SRC = null, img = null, live = null; const bmpCache = new Map();
let S = fresh(), cur = 0, total = 0, mode = 'cal', z = 1, ox = 0, oy = 0, vw = 0, vh = 0, hist = [], tracking = false, pend = null, playing = false;

function fresh() { return { fps: 30, speed: 1, kType: 'FG', los: '+9', hash: '26.667', depth: 7, shield: 5, dir: 0, foot: 'R', kicker: '', snapper: '', holder: '', skel: {}, frames: {}, evs: {}, cuts: [], marks: {}, steps: [], video: '' }; }
// camera angles: the recording is split where the picture cuts to another camera
const seg = f => { let n = 0; for (const c of S.cuts || []) if (f >= c) n++; return n; };
const segRange = g => { const c = [0, ...(S.cuts || []), total]; return [c[g], c[g + 1] - 1]; };
function segName(g) { const [a, b] = segRange(g); for (let f = a; f <= b; f++) if (manual(f)) { const cam = camAt(f); if (cam) return `Angle ${g + 1} · ${alongLine(cam) ? 'End zone' : 'Sideline'}`; } return `Angle ${g + 1}`; }
const evIn = (k, g) => S.evs[g] ? S.evs[g][k] : undefined;
const snapS = () => JSON.stringify(S), push = () => { hist.push(snapS()); if (hist.length > 60) hist.shift(); };
const toast = t => { const e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 3200); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- field helpers ----------
// a point on the ground maps straight through the calibration; anything above the ground needs the camera model
const gnd = (cam, px, py, z = 0) => { if (!cam) return null; if (!z && cam.H) { const Hi = cam.Hi || KM.inv(cam.H); if (Hi) { const q = KM.ap(Hi, px, py); return [q[0], q[1], 0]; } } return KM.onGround(cam, px, py, z); };
function yardX(v) { v = String(v).trim().toUpperCase(); if (v === 'G' || v === '+0' || v === '0') return 100; if (v === 'END') return 110; if (v === 'OG' || v === '-0') return 0; const n = parseFloat(v); if (isNaN(n)) return null; return n < 0 ? -n : n === 50 ? 50 : 100 - n; }
const losX = () => yardX(S.los) ?? 65;
const hashY = () => +S.hash;
function spotPt() { return S.kType === 'KO' ? [losX(), hashY()] : [losX() - (+S.depth || 0), hashY()]; }
function kickDir() {
  if (S.kType === 'FG') {
    const sp = spotPt(); let ty = 26.667; const pc = postCross(); if (pc && !pc.mismatch) ty = 26.667 + pc.off / YD2FT;
    const d = [110 - sp[0], ty - sp[1]], l = Math.hypot(d[0], d[1]); return [d[0] / l, d[1] / l];
  }
  const a = (+S.dir || 0) * Math.PI / 180; return [Math.cos(a), Math.sin(a)];
}
const fmtYd = x => { x = Math.round(x); return x === 50 ? '50' : x < 50 ? '−' + x : x > 100 ? 'END' : '+' + (100 - x); };
const latName = y => y < 3 ? 'L sideline' : y < 14 ? 'L numbers' : y < 23.5 ? 'L hash' : y < 30 ? 'middle' : y < 39 ? 'R hash' : y < 50.5 ? 'R numbers' : 'R sideline';

// ---------- cameras ----------
const camCache = {};
function frameCal(f) { const fr = S.frames[f]; return fr && fr.cal && fr.cal.length >= 4 ? fr.cal : null; }
const manual = f => { const fr = S.frames[f]; return fr && fr.cal && fr.cal.length >= 4 && !fr.cal[0].auto; };
function camFromH(H, key, ref) { if (!camCache[key]) { const cam = H && KM.camera(H, vw, vh, null, ref); if (cam) { cam.H = H; cam.Hi = KM.inv(H); } camCache[key] = cam || false; } return camCache[key] || null; }
const refOf = cal => cal && cal.length ? [cal.reduce((s, p) => s + p.X, 0) / cal.length, cal.reduce((s, p) => s + p.Y, 0) / cal.length] : null;
function hOf(cal) { return KM.homog(cal.map(p => [p.X, p.Y]), cal.map(p => [p.px, p.py])); }
function camAt(f) {
  const key = c => c.map(p => [p.px.toFixed(2), p.py.toFixed(2), p.X, p.Y].join()).join('|');
  if (manual(f)) { const cal = frameCal(f), cam = camFromH(hOf(cal), 'm' + f + key(cal), refOf(cal)); if (!cam) return null; cam.err = cal.reduce((e, p) => { const q = KM.ap(cam.H, p.X, p.Y); return e + Math.hypot(q[0] - p.px, q[1] - p.py); }, 0) / cal.length; return { ...cam, kind: 'cal', src: f }; }
  const fr = S.frames[f];
  if (fr && fr.cal && fr.cal.length >= 4 && fr.cal[0].fc) { const cam = camFromH(hOf(fr.cal), 'a' + f + key(fr.cal), refOf(fr.cal)); if (cam) return { ...cam, kind: 'follow', age: fr.age || 0, src: f }; }
  // between two calibrated frames (camera panned in between): blend their homographies
  const sg = seg(f); let a = null, b = null; for (let k = f - 1; k >= Math.max(0, f - 60) && seg(k) === sg; k--) if (manual(k)) { a = k; break; } for (let k = f + 1; k <= f + 60 && seg(k) === sg; k++) if (manual(k)) { b = k; break; }
  if (a !== null && b !== null) { const Ha = hOf(frameCal(a)), Hb = hOf(frameCal(b)); if (Ha && Hb) { const w = (f - a) / (b - a), H = Ha.map((v, i) => v * (1 - w) + Hb[i] * w), cam = camFromH(H, 'i' + f + key(frameCal(a)) + key(frameCal(b)), refOf(frameCal(a))); if (cam) return { ...cam, kind: 'blend', src: a, src2: b }; } }
  if (fr && fr.cal && fr.cal.length >= 4) { const cam = camFromH(hOf(fr.cal), 'a' + f + key(fr.cal), refOf(fr.cal)); if (cam) return { ...cam, kind: 'follow', age: fr.age || 0, src: f }; }
  // camera assumed still: reuse the nearest calibrated frame (before or after) within 2 seconds, unless tracking saw the camera move in between
  for (let d = 1; d <= 60; d++) for (const k of [f - d, f + d]) {
    if (k < 0 || seg(k) !== sg || !manual(k)) continue;
    let moved = false; for (let j = Math.min(k, f); j <= Math.max(k, f); j++) if (S.frames[j] && S.frames[j].noCal) { moved = true; break; } if (moved) continue;
    const cal = frameCal(k), cam = camFromH(hOf(cal), 'r' + k + key(cal), refOf(cal)); if (cam) return { ...cam, kind: 'still', src: k, gap: d };
  }
  return null;
}
// is this view looking along the kick line (end zone view)? then heights are not measurable
function alongLine(cam) { const d = kickDir(), sp = spotPt(); const c = [cam.C[0] - sp[0], cam.C[1] - sp[1]]; const l = Math.hypot(c[0], c[1]) || 1; return Math.abs((c[0] * d[1] - c[1] * d[0]) / l) < Math.sin(20 * Math.PI / 180); }

// ---------- video ----------
$('vfile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; stopPreview(); vid.src = URL.createObjectURL(f); S.video = f.name; vid.onloadedmetadata = async () => { { const keep = { kType: S.kType, los: S.los, hash: S.hash, depth: S.depth, shield: S.shield, dir: S.dir, speed: S.speed, fps: S.fps, foot: S.foot, kicker: S.kicker, snapper: S.snapper, holder: S.holder }; S = Object.assign(fresh(), keep, { video: f.name }); trimHist = []; doubt = null; for (const k in camCache) delete camCache[k]; bindAll(); } SRC = { kind: 'file' }; img = vid; vw = vid.videoWidth; vh = vid.videoHeight; total = Math.max(1, Math.floor(vid.duration * S.fps)); cv.hidden = false; $('empty').hidden = true; z = 1; ox = oy = 0; cur = 0; S.cuts = []; await scanCuts(); await seek(0); render(); toast('Loaded ' + f.name + ' — ' + total + ' frames' + (S.cuts.length ? `, ${S.cuts.length + 1} camera angles` : '')); }; };
const OFF = () => (SRC && SRC.off) || 0;
async function liveBmp(f) { if (bmpCache.has(f)) return bmpCache.get(f); const b = await createImageBitmap(SRC.frames[f + OFF()].blob); bmpCache.set(f, b); if (bmpCache.size > 12) { const k = bmpCache.keys().next().value; if (k !== f) { bmpCache.get(k).close(); bmpCache.delete(k); } } return b; }
// seconds since the first frame (screen capture uses real capture times, so dropped frames don't skew timing)
// timing counts film frames: a screen recording's clock wobbles when playback stutters, but each new picture is the next film frame
function tm(f) { if (f == null) return null; if (SRC && SRC.kind === 'live' && S.timeBy === 'clock') { const o = OFF(), a = SRC.frames[o], b = SRC.frames[o + Math.max(0, Math.min(total - 1, f))]; return (b.t - a.t) / 1000 * (+S.speed || 1); } return f / S.fps; }
async function seek(f) {
  f = Math.max(0, Math.min(total - 1, f)); cur = f;
  if (SRC && SRC.kind === 'live') { img = await liveBmp(f); return; }
  const t = (f + OFF() + 0.5) / S.fps;
  return new Promise(res => { if (Math.abs(vid.currentTime - t) < 1e-4 && vid.readyState >= 2) return res(); const done = () => { vid.removeEventListener('seeked', done); res(); }; vid.addEventListener('seeked', done); vid.currentTime = t; setTimeout(done, 1500); });
}
const step = async n => { if (!SRC || (live && live.view === 'preview')) return; await seek(cur + n); render(); };
$('b1').onclick = () => step(-1); $('b5').onclick = () => step(-5); $('f1').onclick = () => step(1); $('f5').onclick = () => step(5);
$('play').onclick = async () => { if (playing) { playing = false; return; } playing = true; $('play').textContent = 'Pause'; while (playing && cur < total - 1) { await seek(cur + 1); render(); await new Promise(r => setTimeout(r, 1000 / S.fps)); } playing = false; $('play').textContent = 'Play'; };
$('timeBy').onchange = () => { S.timeBy = $('timeBy').value; render(); };
$('fps').onchange = () => { S.fps = +$('fps').value || 30; if (vw && SRC && SRC.kind === 'file') { SRC.off = 0; total = Math.max(1, Math.floor(vid.duration * S.fps)); } render(); };


// ---------- camera-angle cuts ----------
const sm = document.createElement('canvas'), smx = sm.getContext('2d', { willReadFrequently: true }); sm.width = 64; sm.height = 36;
function smallGray(srcImg, c) { if (c) smx.drawImage(srcImg, c.x, c.y, c.w, c.h, 0, 0, 64, 36); else smx.drawImage(srcImg, 0, 0, 64, 36); const d = smx.getImageData(0, 0, 64, 36).data, g = new Float32Array(64 * 36); for (let i = 0; i < g.length; i++) g[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]; return g; }
function similar(a, b) { let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= b.length; let n = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; } return n / (Math.sqrt(da * db) || 1); }
const CUT = 0.45, STEADY = 0.6; // below CUT two neighbouring frames look unrelated; a real camera switch is steady on both sides
function isCut(sgs, i) { const sim = (a, b) => (a >= 0 && b < sgs.length) ? similar(sgs[a], sgs[b]) : 1; return sim(i - 1, i) < CUT && sim(i, i + 1) >= STEADY && sim(i - 2, i - 1) >= STEADY; }
function findCuts(sgs) { const c = []; for (let i = 1; i < sgs.length; i++) if (isCut(sgs, i) && (!c.length || i - c[c.length - 1] > 5)) c.push(i); return c; }
async function scanCuts() {
  // coarse pass every 8th frame, then frame by frame only where the picture changed a lot
  const step = 8, keep = cur, cuts = []; let prev = null, prevF = 0;
  const grab = async f => { await seek(f); return smallGray(img || vid); };
  for (let f = 0; f < total; f += step) {
    const g = await grab(f);
    if (prev && similar(prev, g) < CUT) { const a = Math.max(0, prevF - 2), b = Math.min(total - 1, f + 1), sgs = []; for (let k = a; k <= b; k++) sgs.push(await grab(k)); for (let i = 1; i < sgs.length; i++) if (isCut(sgs, i)) { cuts.push(a + i); break; } }
    prev = g; prevF = f;
    if (f % 80 === 0) { $('fno').textContent = `Finding camera angles… ${Math.round(f / total * 100)}%`; await new Promise(r => setTimeout(r, 0)); }
  }
  S.cuts = cuts; await seek(keep);
}
// ---------- trim ----------
let trimHist = [];
function applyTrim(a, b) {
  // keep frames a..b: shift every stored frame number so the clip starts at 0
  const mapF = f => (f == null || f < a || f > b) ? null : f - a;
  trimHist.push({ off: OFF(), total, S: JSON.stringify(S) });
  const nf = {}; for (const [f, v] of Object.entries(S.frames)) { const g = mapF(+f); if (g != null) nf[g] = v; } S.frames = nf;
  for (const g of Object.keys(S.evs)) { const e = S.evs[g]; for (const k of Object.keys(e)) { const v = mapF(e[k]); if (v == null) delete e[k]; else e[k] = v; } }
  const oldCuts = S.cuts || [], segMap = {}; // angles keep their own timing after the trim
  const keptCuts = oldCuts.filter(c => c > a && c <= b);
  const firstSeg = oldCuts.filter(c => c <= a).length;
  const evs2 = {}; for (const [g, e] of Object.entries(S.evs)) { const ng = +g - firstSeg; if (ng >= 0 && ng <= keptCuts.length && Object.keys(e).length) evs2[ng] = e; } S.evs = evs2;
  S.cuts = keptCuts.map(c => c - a);
  for (const k of Object.keys(S.marks)) { const v = mapF(S.marks[k].f); if (v == null) delete S.marks[k]; else S.marks[k].f = v; }
  S.steps = S.steps.filter(m => mapF(m.f) != null).map(m => ({ ...m, f: m.f - a }));
  SRC.off = OFF() + a; total = b - a + 1; S.trimA = S.trimB = null;
  bmpCache.forEach(x => x.close()); bmpCache.clear(); for (const k in camCache) delete camCache[k];
}
// trim one camera angle without touching the others: drop frames, then renumber everything after them
function removeFrames(ranges) { if (!SRC || SRC.kind !== 'live') return false; const n0 = total, del = new Uint8Array(n0); ranges.forEach(([a, b]) => { for (let f = Math.max(0, a); f <= Math.min(n0 - 1, b); f++) del[f] = 1; });
  const map = new Int32Array(n0); let k = 0; for (let f = 0; f < n0; f++) map[f] = del[f] ? -1 : k++; if (k === n0) return false;
  const mapF = f => (f == null || f < 0 || f >= n0 || map[f] < 0) ? null : map[f], nextKept = f => { for (let g = f; g < n0; g++) if (map[g] >= 0) return map[g]; return k; };
  trimHist.push({ off: OFF(), total, S: JSON.stringify(S), frames: SRC.frames.slice() });
  const o = OFF(); SRC.frames = SRC.frames.slice(0, o).concat(SRC.frames.slice(o, o + n0).filter((_, i) => !del[i]), SRC.frames.slice(o + n0));
  const nf = {}; for (const [f, v] of Object.entries(S.frames)) { const g = mapF(+f); if (g != null) nf[g] = v; } S.frames = nf;
  for (const g of Object.keys(S.evs)) { const e = S.evs[g]; for (const key of Object.keys(e)) { const v = mapF(e[key]); if (v == null) delete e[key]; else e[key] = v; } }
  S.cuts = [...new Set((S.cuts || []).map(nextKept))].filter(c => c > 0 && c < k);
  for (const key of Object.keys(S.marks)) { const v = mapF(S.marks[key].f); if (v == null) delete S.marks[key]; else S.marks[key].f = v; }
  S.steps = S.steps.filter(m => mapF(m.f) != null).map(m => ({ ...m, f: mapF(m.f) }));
  if (S.skel) { const ns = {}; for (const [f, v] of Object.entries(S.skel)) { const g = mapF(+f); if (g != null) ns[g] = v; } S.skel = ns; }
  total = k; S.trimA = S.trimB = null; bmpCache.forEach(x => x.close()); bmpCache.clear(); for (const kk in camCache) delete camCache[kk]; doubt = null; sugg = null; autoP = null; return true; }
$('trimA').onclick = () => { if (!SRC) return; S.trimA = cur; if (S.trimB != null && S.trimB < cur) S.trimB = null; render(); toast('Start set at frame ' + cur + ' — now go to the last frame you want and press End here'); };
$('trimB').onclick = () => { if (!SRC) return; S.trimB = cur; if (S.trimA != null && S.trimA > cur) S.trimA = null; render(); toast('End set at frame ' + cur); };
$('trimGo').onclick = async () => {
  if (!SRC) return; const a = S.trimA ?? (S.trimB != null ? segRange(seg(S.trimB))[0] : 0), b = S.trimB ?? (S.trimA != null ? segRange(seg(S.trimA))[1] : total - 1); if (b - a < 2) { toast('Set a start and an end first'); return; }
  if ((S.cuts || []).length && seg(a) === seg(b) && SRC.kind === 'live') { const g = seg(a), [sa, sb] = segRange(g), lostA = Object.values(S.marks).filter(m => seg(m.f) === g && (m.f < a || m.f > b)).length;
    removeFrames([[sa, a - 1], [b + 1, sb]]); cur = Math.max(0, Math.min(total - 1, a - (a - sa))); await seek(cur); render(); toast(`Trimmed ${segName(g)} only to ${b - a + 1} frames — the other angle${(S.cuts || []).length > 1 ? 's are' : ' is'} untouched${lostA ? ` (${lostA} click${lostA > 1 ? 's' : ''} outside it removed)` : ''}. Undo trim brings it back.`); return; }
  const lost = Object.values(S.marks).filter(m => m.f < a || m.f > b).length + S.steps.filter(m => m.f < a || m.f > b).length;
  applyTrim(a, b); cur = Math.max(0, Math.min(total - 1, cur - a)); await seek(cur); render();
  toast(`Trimmed to ${total} frames (${tm(total - 1).toFixed(1)} s)${lost ? ` — ${lost} click${lost > 1 ? 's' : ''} outside the trim were removed` : ''}. Undo trim brings it back.`);
};
$('trimUndo').onclick = async () => { const h = trimHist.pop(); if (!h) { toast('Nothing to undo'); return; } if (h.frames) SRC.frames = h.frames; SRC.off = h.off; total = h.total; S = JSON.parse(h.S); bmpCache.forEach(x => x.close()); bmpCache.clear(); for (const k in camCache) delete camCache[k]; bindAll(); await seek(Math.min(cur, total - 1)); render(); toast('Trim undone'); };

// ---------- follow the camera through an angle ----------
function idH() { return [1, 0, 0, 0, 1, 0, 0, 0, 1]; }
async function followCam(start, quiet, tasksIn) {
  const back = cur; let f0 = tasksIn ? tasksIn[0].start : start ?? cur;
  if (!manual(f0)) { const [a, b] = segRange(seg(cur)); let best = null; for (let k = a; k <= b; k++) if (manual(k) && (best === null || Math.abs(k - cur) < Math.abs(best - cur))) best = k; if (best === null) { toast('Calibrate a frame in this angle first (4+ points), then press Follow camera'); return; } f0 = best; }
  const [A, B] = segRange(seg(f0)); push(); tracking = true; $('follow').hidden = true; $('stopT').hidden = false;
  // clear old automatic calibrations in this angle (not when continuing after a pause)
  if (!tasksIn) for (let f = A; f <= B; f++) { const fr = S.frames[f]; if (!fr) continue; if (fr.cal && fr.cal[0] && fr.cal[0].auto) delete fr.cal; delete fr.noCal; delete fr.age; delete fr.numT; }
  let done = 0, locks = 0, numLocks = 0, numRec = 0, stopWhy = ''; const clash = [], tasks = tasksIn || [{ start: f0, dir: 1 }, { start: f0, dir: -1 }];
  taskLoop: for (let ti = 0; ti < tasks.length; ti++) { const dir = tasks[ti].dir, s0 = tasks[ti].start; if (!manual(s0)) continue;
    // measure each frame against a fixed reference frame (the anchor), so a still camera adds no drift at all;
    // move the anchor forward only once the camera has really moved
    await seek(s0); let lastLock = s0, gA = gray(), smA = smallGray(img || vid), calA = frameCal(s0).map(p => ({ ...p })), base = s0, cal = calA, guess = [0, 0], age = 0, prevG = gA, prevCal = calA; const nums = numsStart(s0, gA); let numT = null, Hprev = idH(), Vel = null; const nrm = P => P.map(v => v / P[8]);
    for (let f = s0 + dir; f >= A && f <= B && tracking && (tasks[ti].until == null || (dir > 0 ? f <= tasks[ti].until : f >= tasks[ti].until)); f += dir) {
      await seek(f); const g = gray(), sm = smallGray(img || vid);
      const Hp = Vel ? nrm(KM.mul(Vel, Hprev)) : null;
      let mv = smA && similar(smA, sm) > 0.997 ? { H: idH(), tx: 0, ty: 0 } : (Hp && camMotion(gA, g, { H: Hp })) || camMotion(gA, g, guess);
      if (!mv && prevG !== gA) { const m2 = camMotion(prevG, g, [0, 0]); if (m2) { gA = prevG; calA = prevCal; smA = null; mv = m2; Hprev = idH(); } }
      if (!mv && nums.length) { const C = numsRecover(nums, g, prevCal); if (C) { cal = calA = prevCal.map(p => { const q = KM.ap(C, p.px, p.py); return { ...p, px: q[0], py: q[1] }; }); gA = g; smA = sm; guess = [0, 0]; mv = { H: idH(), tx: 0, ty: 0 }; numRec++; Hprev = idH(); Vel = null; } }
      if (!manual(f)) { const fd = fieldDoubt(mv); if (fd) { const fr = S.frames[f] = S.frames[f] || {}; if (fr.cal && fr.cal[0] && fr.cal[0].auto) delete fr.cal; doubt = { kind: 'field', f, why: fd, resume: 'follow', tasks: [{ start: f, dir }, ...tasks.slice(ti + 1)] }; break taskLoop; } }
      if (!mv) { (S.frames[f] = S.frames[f] || {}).noCal = true; stopWhy = `lost the field at frame ${f} (picture changed too much) — calibrate a frame there and follow again`; break; }
      const corner = Math.max(...[[0, 0], [vw, 0], [0, vh], [vw, vh]].map(([x, y]) => { const q = KM.ap(mv.H, x, y); return Math.hypot(q[0] - x, q[1] - y); }));
      if (corner < 0.8) mv = { H: idH(), tx: 0, ty: 0 }; // players moving, camera still
      try { Vel = nrm(KM.mul(mv.H, KM.inv(Hprev))); } catch (e) { Vel = null; } Hprev = mv.H;
      cal = calA.map(p => { const q = KM.ap(mv.H, p.px, p.py); return { ...p, px: q[0], py: q[1] }; }); guess = [mv.tx, mv.ty];
      numT = null; if (nums.length && !manual(f)) { const Hc = hOf(cal); const nr = Hc && numsStep(nums, g, cal, Hc); if (nr) { numT = nr.seen; if (nr.C) { const sh = Math.max(...cal.map(p => { const q = KM.ap(nr.C, p.px, p.py); return Math.hypot(q[0] - p.px, q[1] - p.py); })); if (sh < 25) { cal = cal.map(p => { const q = KM.ap(nr.C, p.px, p.py); return { ...p, px: q[0], py: q[1] }; }); numLocks++; if (sh > 0.7) { gA = g; smA = sm; calA = cal; guess = [0, 0]; Hprev = idH(); } } } } }
      if (corner >= 0.8) age++;
      if (Math.hypot(mv.tx, mv.ty) > 18 || corner > 12) { gA = g; smA = sm; calA = cal; guess = [0, 0]; Hprev = idH(); }
      prevG = g; prevCal = cal;
      if (manual(f)) {
        // reached another calibrated frame: spread the drift back over the followed frames so the two line up exactly
        const Hf = hOf(cal), Hm = hOf(frameCal(f));
        if (Hf && Hm) { const mid = KM.ap(KM.inv(Hf), vw / 2, vh / 2), q1 = KM.ap(KM.inv(Hm), vw / 2, vh / 2), yd = Math.hypot(mid[0] - q1[0], mid[1] - q1[1]); if (yd > 2.5 + 0.02 * Math.abs(f - base)) clash.push(`frames ${base} and ${f} disagree by about ${yd.toFixed(0)} yds — check the yard-line labels on one of them`); }
        if (Hf && Hm) { const C = KM.mul(Hm, KM.inv(Hf)), n = C[8], Cn = C.map(v => v / n), I = idH(), span = Math.abs(f - base);
          for (let k = base + dir; k !== f; k += dir) { const fr = S.frames[k]; if (!fr || !fr.cal || !fr.cal[0].auto) continue; const w = Math.abs(k - base) / span, Cw = I.map((v, i) => v * (1 - w) + Cn[i] * w); fr.cal = fr.cal.map(p => { const q = KM.ap(Cw, p.px, p.py); return { ...p, px: q[0], py: q[1] }; }); } }
        base = f; cal = calA = frameCal(f).map(p => ({ ...p })); gA = prevG = g; smA = sm; prevCal = cal; guess = [0, 0]; age = 0; Hprev = idH(); continue;
      }
      const fr = S.frames[f] = S.frames[f] || {}; fr.cal = cal.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y, auto: true, fc: true })); fr.age = age; if (numT) fr.numT = numT; else delete fr.numT; done++;
      if (Math.abs(f - lastLock) >= 10) { lastLock = f; let lk = lockToLines(fr.cal); if (lk && numT && numT.length >= 2) { const Hk = hOf(lk), d = Hk ? numT.reduce((e, b) => { const q = KM.ap(Hk, b.X, numY(b.side)); return e + Math.hypot(q[0] - b.cx, q[1] - b.cy); }, 0) / numT.length : 99; if (d > 3) lk = null; } if (lk) { fr.cal = lk.map(p => ({ ...p, auto: true, fc: true, lock: true })); fr.age = 0; locks++; cal = calA = fr.cal.map(p => ({ ...p })); gA = prevG = g; smA = sm; prevCal = cal; guess = [0, 0]; age = 0; Hprev = idH(); } }
      if (done % 5 === 0) { $('fno').textContent = `Following the camera… frame ${f}`; draw(); await new Promise(r => setTimeout(r, 0)); }
    }
    if (!tracking) { stopWhy = 'stopped'; break; }
  }
  tracking = false; $('follow').hidden = false; $('stopT').hidden = true; for (const k in camCache) delete camCache[k];
  if (doubt) { S.clash = clash; await seek(doubt.f); setDoubt(doubt); return; }
  await seek(back); render();
  S.clash = clash; toast(clash.length ? `Calibrations don't match: ${clash[0]}.` : `Camera followed across ${done} frames${numLocks ? `, held by the yard numbers on ${numLocks}` : ''}${numRec ? ` (re-found the field from the numbers ${numRec}×)` : ''}${locks ? `, snapped to the painted lines on ${locks}` : ''}${stopWhy ? ' — ' + stopWhy : ''}. Step through and check the blue grid stays on the lines.`);
}
$('follow').onclick = () => followCam();
$('autoBtn').onclick = () => autoCal();

function cutUI() { const g = seg(cur), n = (S.cuts || []).length + 1; $('angInfo').textContent = vw ? `${S.gf ? `Play ${S.gf.i + 1} of ${S.gf.n} · ` : ''}${segName(g)} of ${n}` : ''; $('gfNav').style.display = S.gf ? 'flex' : 'none'; $('cutHere').disabled = !vw || cur === 0 || (S.cuts || []).includes(cur); $('joinPrev').disabled = !vw || g === 0; }
$('cutHere').onclick = () => { if (!vw || cur === 0) return; push(); S.cuts = [...new Set([...(S.cuts || []), cur])].sort((a, b) => a - b); render(); toast('New camera angle starts at frame ' + cur); };
$('joinPrev').onclick = () => { const g = seg(cur); if (!g) return; push(); const c = S.cuts[g - 1]; S.cuts = S.cuts.filter(x => x !== c); render(); toast('Joined with the previous angle'); };

// ---------- watch the screen ----------
const lv = $('lvid'), enc = document.createElement('canvas'), ectx = enc.getContext('2d'), thumb = document.createElement('canvas'), tctx = thumb.getContext('2d', { willReadFrequently: true });
thumb.width = 320; thumb.height = 180;
function stopPreview() { if (live) { live.view = 'off'; } $('liveBar').hidden = !live; }
$('watch').onclick = async () => {
  if (live && live.stream && live.stream.active) { showPreview(); return; }
  const boxed = (() => { try { return window.top !== window.self; } catch { return true; } })(), polBlocked = document.featurePolicy && !document.featurePolicy.allowsFeature('display-capture');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || polBlocked) { toast(boxed || polBlocked ? "Screen capture is blocked in this preview. Download the file and open it straight in Chrome or Edge (double-click it in Downloads) — Watch screen works there." : 'This browser can\'t capture the screen — open the file in Chrome or Edge.'); return; }
  let stream; try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60 } }, audio: false }); } catch (err) { toast(err && err.name === 'NotAllowedError' && (boxed || /policy|permission/i.test(err.message || '')) && boxed ? "Screen capture is blocked in this preview. Download the file and open it straight in Chrome or Edge (double-click it in Downloads) — Watch screen works there." : err && err.name === 'NotAllowedError' ? 'Screen sharing was cancelled — press Watch screen and pick the DVSport window or screen, then Share' : 'Screen sharing failed: ' + (err && err.message || err)); return; }
  lv.srcObject = stream; await lv.play().catch(() => {});
  live = { stream, crop: null, recording: false, frames: [], pending: 0, view: 'preview', last: null };
  stream.getVideoTracks()[0].addEventListener('ended', () => { if (live) { live.recording = false; live.stream = null; } $('recState').textContent = 'Not watching'; toast('Screen sharing ended'); });
  await new Promise(r => { if (lv.videoWidth) r(); else lv.onloadedmetadata = r; });
  showPreview(); frameLoop();
};
function showPreview() { if (!live) return; live.view = 'preview'; $('liveBar').hidden = false; cv.hidden = false; $('empty').hidden = true; z = 1; ox = oy = 0; previewDraw(); recUI(); }
function recUI() { $('rec').hidden = live.recording; $('recStop').hidden = !live.recording; $('recState').textContent = live.recording ? `● Recording — ${live.frames.length} frames, ${((live.played || 0) / 1000).toFixed(1)} s of film` : live.view === 'preview' ? 'Watching — drag a box around the DVSport video, then Record and play the kick' : 'Reviewing the last kick'; $('backLive').hidden = live.view === 'preview'; }
// recording does its heavy work (repeat check, JPEG) off the page's main thread, so no captured frame is dropped while it's busy
const CAPW = `let last = null, ec = null, ex = null; const tc = new OffscreenCanvas(320, 180), tx = tc.getContext('2d', { willReadFrequently: true }), sc = new OffscreenCanvas(64, 36), sx = sc.getContext('2d', { willReadFrequently: true });
onmessage = async e => { const m = e.data; if (m.type === 'reset') { last = null; return; } const vf = m.frame;
  try { const W = vf.displayWidth, H = vf.displayHeight, c = m.crop || { x: 0, y: 0, w: W, h: H };
    tx.drawImage(vf, c.x, c.y, c.w, c.h, 0, 0, 320, 180); const d = tx.getImageData(0, 0, 320, 180).data;
    if (last) { let ch = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - last[i]) + Math.abs(d[i + 1] - last[i + 1]) + Math.abs(d[i + 2] - last[i + 2]) > 24 && ++ch >= 2) break; if (ch < 2) { vf.close(); postMessage({ type: 'dup', t: m.t }); return; } }
    last = d.slice(); sx.drawImage(vf, c.x, c.y, c.w, c.h, 0, 0, 64, 36); const sd = sx.getImageData(0, 0, 64, 36).data, g = new Float32Array(64 * 36); for (let i = 0; i < g.length; i++) g[i] = 0.3 * sd[i * 4] + 0.59 * sd[i * 4 + 1] + 0.11 * sd[i * 4 + 2];
    if (!ec || ec.width !== c.w || ec.height !== c.h) { ec = new OffscreenCanvas(c.w, c.h); ex = ec.getContext('2d'); } ex.drawImage(vf, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h); vf.close();
    postMessage({ type: 'frame', id: m.id, t: m.t, sg: g }, [g.buffer]); const blob = await ec.convertToBlob({ type: 'image/jpeg', quality: 0.9 }); postMessage({ type: 'blob', id: m.id, blob });
  } catch (err) { try { vf.close(); } catch {} postMessage({ type: 'err', id: m.id, msg: String(err) }); } };`;
let capWorker = null;
function capWorkerGet() { if (capWorker !== null) return capWorker; try { if (!window.OffscreenCanvas || !window.VideoFrame) throw 0; capWorker = new Worker(URL.createObjectURL(new Blob([CAPW], { type: 'text/javascript' })));
    const slots = new Map(); capWorker.onmessage = e => { const m = e.data; if (!live) return;
      if (m.type === 'dup') { live.pending--; live.inFlight--; const lf = live.frames[live.frames.length - 1]; if (lf) lf.tEnd = m.t; return; }
      if (m.type === 'frame') { live.inFlight--; const slot = { t: m.t, blob: null, sg: m.sg }; slots.set(m.id, slot); live.frames.push(slot); live.lastSmall = m.sg; if (live.frames.length % 10 === 0) recUI();
        const fl = live.frames; if (fl.length > 1) { const gap = m.t - fl[fl.length - 2].t; live.played = (live.played || 0) + Math.min(gap, 500); } if (live.recording && ((live.played || 0) > 90000 || fl.length >= 2700)) { stopRec(); toast('Recording stopped at the limit (90 s of film) — that is plenty for one play with every angle'); } return; }
      if (m.type === 'blob') { const sl = slots.get(m.id); if (sl) sl.blob = m.blob; slots.delete(m.id); live.pending--; return; }
      if (m.type === 'err') { live.pending--; live.inFlight--; console.warn('capture', m.msg); } };
  } catch { capWorker = false; } window.kftCap = () => ({ worker: !!capWorker, dropped: live && live.dropped }); return capWorker; }
function frameLoop() {
  if (!live || !live.stream) return;
  // preview redraw
  let pvN = 0; const pv = () => { if (!live || !live.stream) return; if (live.view === 'preview' && (!live.recording || ++pvN % 6 === 0)) previewDraw(); requestAnimationFrame(pv); }; requestAnimationFrame(pv); // light preview while recording
  const track = live.stream.getVideoTracks()[0];
  if (window.MediaStreamTrackProcessor) { // every captured frame, with its own timestamp (Chrome / Edge)
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader(); live.reader = reader;
    const W = capWorkerGet(); let id = 0;
    (async () => { for (;;) { let r; try { r = await reader.read(); } catch { break; } if (r.done) break; const vf = r.value;
      if (live && live.recording && W) { if (live.inFlight > 24) { live.dropped = (live.dropped || 0) + 1; vf.close(); continue; } live.pending++; live.inFlight++; W.postMessage({ frame: vf, t: vf.timestamp / 1000, id: ++id, crop: live.crop || null }, [vf]); continue; }
      try { if (live && live.recording) grab(vf, vf.timestamp / 1000); } catch (err) { console.error("grab", err); } finally { vf.close(); } } })();
  } else { // fallback: sample the picture 60 times a second
    const poll = () => { if (!live || !live.stream) return; if (live.recording) grab(lv, performance.now()); setTimeout(poll, 16); }; poll();
  }
}
function grab(srcImg, t) {
  const W0 = srcImg.displayWidth || srcImg.videoWidth, H0 = srcImg.displayHeight || srcImg.videoHeight;
  const c = live.crop || { x: 0, y: 0, w: W0, h: H0 };
  // skip repeats (screen capture runs faster than the film, and paused film repeats)
  tctx.drawImage(srcImg, c.x, c.y, c.w, c.h, 0, 0, 320, 180); const d = tctx.getImageData(0, 0, 320, 180).data;
  if (live.last) { let changed = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - live.last[i]) + Math.abs(d[i + 1] - live.last[i + 1]) + Math.abs(d[i + 2] - live.last[i + 2]) > 24 && ++changed >= 2) break; if (changed < 2) { const lf = live.frames[live.frames.length - 1]; if (lf) lf.tEnd = t; return; } }
  live.last = d.slice(); const sg2 = smallGray(srcImg, c); live.lastSmall = sg2;
  enc.width = c.w; enc.height = c.h; ectx.drawImage(srcImg, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
  const slot = { t, blob: null, sg: sg2 }; live.frames.push(slot); live.pending++;
  enc.toBlob(b => { slot.blob = b; live.pending--; }, 'image/jpeg', 0.92);
  if (live.frames.length % 10 === 0) recUI();
  // limit by film actually played (pauses and time spent switching windows don't count), and by memory
  const fl = live.frames; if (fl.length > 1) { const gap = t - fl[fl.length - 2].t; live.played = (live.played || 0) + Math.min(gap, 500); }
  if ((live.played || 0) > 90000 || fl.length >= 2700) { stopRec(); toast('Recording stopped at the limit (90 s of film) — that is plenty for one play with every angle'); }
}
$('rec').onclick = () => { if (!live || !live.stream) { toast('Click Watch screen first'); return; } live.frames = []; live.last = null; live.lastSmall = null; live.played = 0; live.pending = 0; live.inFlight = 0; live.dropped = 0; if (capWorker) capWorker.postMessage({ type: 'reset' }); live.recording = true; recUI(); toast('Recording — switch to DVSport and play the kick, then come back and press Stop'); };
$('recStop').onclick = () => stopRec();
async function stopRec() {
  if (!live || !live.recording) return; live.recording = false;
  while (live.pending > 0) await new Promise(r => setTimeout(r, 30));
  // a frame that sat still (film paused before you pressed play) counts from the end of its pause, not when Record was pressed
  live.frames.forEach(f => { if (f.tEnd && f.tEnd - f.t > 100) f.t = f.tEnd - 1000 / 30; });
  const fr = live.frames.filter(f => f.blob); if (fr.length < 3) { toast('Nothing was recorded — the picture did not change'); recUI(); return; } const dropped = live.dropped || 0;
  await loadClip(fr, 'Screen capture ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  if (dropped) setTimeout(() => toast(`${dropped} captured frames were skipped because the computer fell behind — for every frame, play DVSport at 0.5× or 0.25× (set the speed box to match) and share just the DVSport window`), 2500);
}
async function loadClip(frames, name) {
  bmpCache.forEach(b => b.close()); bmpCache.clear();
  SRC = { kind: 'live', frames }; const b0 = await createImageBitmap(frames[0].blob); vw = b0.width; vh = b0.height; b0.close();
  total = frames.length; push(); const keep = { kType: S.kType, los: S.los, hash: S.hash, depth: S.depth, shield: S.shield, dir: S.dir, speed: S.speed, fps: S.fps, foot: S.foot, kicker: S.kicker, snapper: S.snapper, holder: S.holder };
  S = Object.assign(fresh(), keep, { video: name, cuts: frames[0] && frames[0].sg ? findCuts(frames.map(f => f.sg)) : [] }); for (const k in camCache) delete camCache[k];
  { // measure the film's frame rate from the recording; trustworthy only when playback was smooth
    const g = []; for (let i = 1; i < frames.length; i++) { const d = frames[i].t - frames[i - 1].t; if (d > 0 && d < 500) g.push(d); }
    g.sort((x, y) => x - y); const med = g[g.length >> 1] || 33.3, stutter = g.filter(d => d > med * 1.7).length / Math.max(1, g.length);
    const est = 1000 / med / (+S.speed || 1), rates = [23.976, 25, 29.97, 30, 50, 59.94, 60], near = rates.find(r => Math.abs(r - est) / r < 0.04);
    S.capInfo = { est: +est.toFixed(1), stutter: +(stutter * 100).toFixed(0) };
    if (near && stutter < 0.12) { S.fps = near; $('fps').value = near; S.fpsSure = true; S.timeBy = 'frames'; } else { S.fpsSure = false; S.timeBy = 'clock'; } $('timeBy').value = S.timeBy; $('timeBy').disabled = false;
  }
  if (live) live.view = 'review'; cv.hidden = false; $('empty').hidden = true; z = 1; ox = oy = 0; mode = 'cal';
  await seek(0); if (live) recUI(); render(); toast(S.fpsSure ? `Recorded ${frames.length} frames — film runs at ${S.fps} fps${S.cuts.length ? `, ${S.cuts.length + 1} camera angles` : ''}. Step to the contact frame and calibrate.` : `Recorded ${frames.length} frames${S.cuts.length ? `, ${S.cuts.length + 1} camera angles` : ''}. Playback stuttered, so check Film fps (top bar) — or record again with DVSport at 0.25× for exact timing.`);
}
$('backLive').onclick = () => { if (!live || !live.stream) { $('watch').click(); return; } showPreview(); };
$('unwatch').onclick = () => { if (live && live.stream) live.stream.getTracks().forEach(t => t.stop()); if (live) { live.stream = null; live.recording = false; } $('liveBar').hidden = true; if (SRC) render(); else { cv.hidden = true; $('empty').hidden = false; } };
$('speed').onchange = () => { S.speed = +$('speed').value || 1; render(); };
// preview: the live screen with the crop box; drag to set the crop
function previewDraw() {
  if (!live || live.view !== 'preview' || !lv.videoWidth) return;
  const [W, H] = fitSize(lv.videoWidth, lv.videoHeight), dpr = window.devicePixelRatio || 1, k = W / lv.videoWidth;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.drawImage(lv, 0, 0, W, H);
  const c = live.dragBox || live.crop;
  if (c) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, W, c.y * k); ctx.fillRect(0, (c.y + c.h) * k, W, H); ctx.fillRect(0, c.y * k, c.x * k, c.h * k); ctx.fillRect((c.x + c.w) * k, c.y * k, W, c.h * k); ctx.strokeStyle = '#ffe600'; ctx.lineWidth = 2; ctx.strokeRect(c.x * k, c.y * k, c.w * k, c.h * k); }
  if (live.recording) { ctx.fillStyle = '#c8102e'; ctx.beginPath(); ctx.arc(18, 18, 7, 0, 7); ctx.fill(); tag(`REC ${live.frames.length}`, 30, 23, '#fff'); }
}
cv.addEventListener('pointerdown', e => { if (!live || live.view !== 'preview') return; const r = cv.getBoundingClientRect(), k = lv.videoWidth / r.width; live.drag0 = [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; cv.setPointerCapture(e.pointerId); }, true);
cv.addEventListener('pointermove', e => { if (!live || live.view !== 'preview' || !live.drag0) return; const r = cv.getBoundingClientRect(), k = lv.videoWidth / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k, [x0, y0] = live.drag0; live.dragBox = { x: Math.max(0, Math.round(Math.min(x, x0))), y: Math.max(0, Math.round(Math.min(y, y0))), w: Math.round(Math.abs(x - x0)), h: Math.round(Math.abs(y - y0)) }; previewDraw(); }, true);
cv.addEventListener('pointerup', () => { if (!live || live.view !== 'preview' || !live.drag0) return; live.drag0 = null; const b = live.dragBox; live.dragBox = null; if (b && b.w > 80 && b.h > 60) { b.w -= b.w % 2; b.h -= b.h % 2; live.crop = b; toast('Recording only the boxed area'); } previewDraw(); }, true);

// ---------- view transform ----------
const base = () => cv.clientWidth / vw;
function fitSize(iw, ih) { const st = $('stage'), sw = st.clientWidth, sh = st.clientHeight || sw * ih / iw; const k = Math.min(sw / iw, sh / ih); return [Math.max(50, Math.floor(iw * k)), Math.max(30, Math.floor(ih * k))]; }
const toImg = (sx, sy) => [sx / (base() * z) + ox, sy / (base() * z) + oy];
const toScr = (ix, iy) => [(ix - ox) * base() * z, (iy - oy) * base() * z];
function clampView() { const vwv = vw / z, vhv = vh / z; ox = Math.max(0, Math.min(vw - vwv, ox)); oy = Math.max(0, Math.min(vh - vhv, oy)); }
function zoomAt(k, sx, sy) { const [ix, iy] = toImg(sx, sy); z = Math.max(1, Math.min(12, z * k)); ox = ix - sx / (base() * z); oy = iy - sy / (base() * z); clampView(); draw(); }
$('zi').onclick = () => zoomAt(1.5, cv.clientWidth / 2, cv.clientHeight / 2); $('zo').onclick = () => zoomAt(1 / 1.5, cv.clientWidth / 2, cv.clientHeight / 2); $('zfit').onclick = () => { z = 1; ox = oy = 0; draw(); };
cv.addEventListener('wheel', e => { if (live && live.view === 'preview') return; e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
let drag = null;
// ---------- yard numbers: box one, say what it is, and the camera follow tracks it (and picks up the next ones from the field map) ----------
// college/high school: number tops 9 yds from the sideline, 6 ft tall -> centre 8 yds in
const NUM_IN = 8, numY = side => side === 'C' ? 80 / 3 : side === 'L' ? NUM_IN : 160 / 3 - NUM_IN, NUM_XS = [10, 20, 30, 40, 50, 60, 70, 80, 90];
let numMode = false, numDrag = null, numBox = null;
function numBoxImg(H, X, side) { // where a number sits on screen: the 2-digit block is about 4 yds wide, 2 yds tall
  const Y = numY(side), hx = side === 'C' ? 4 : 2, hy = side === 'C' ? 4 : 1, c = KM.ap(H, X, Y), q = [[X - hx, Y - hy], [X + hx, Y - hy], [X - hx, Y + hy], [X + hx, Y + hy]].map(([a, b]) => KM.ap(H, a, b));
  if (![c, ...q].every(p => isFinite(p[0]) && isFinite(p[1]))) return null; const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  return { cx: c[0], cy: c[1], w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; }
const numR = b => Math.max(6, Math.min(110, Math.round(Math.max(b.w, b.h) / 2) + 2));
function simFit(src, dst) { // shift (1 point), shift+zoom+turn (2-3 points), or full perspective (4+)
  const n = src.length; if (!n) return null; if (n >= 4) return KM.homog(src, dst);
  const ms = src.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]), md = dst.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]);
  let a = 1, b = 0; if (n >= 2) { let sxx = 0, sab = 0, sba = 0; for (let i = 0; i < n; i++) { const x = src[i][0] - ms[0], y = src[i][1] - ms[1], u = dst[i][0] - md[0], v = dst[i][1] - md[1]; sxx += x * x + y * y; sab += x * u + y * v; sba += x * v - y * u; } if (sxx > 1) { a = sab / sxx; b = sba / sxx; } }
  return [a, -b, md[0] - a * ms[0] + b * ms[1], b, a, md[1] - b * ms[0] - a * ms[1], 0, 0, 1]; }
// follow helper: numbers being tracked through one camera angle. Each number keeps the picture it was first seen in (with that frame's camera);
// every frame that picture is re-drawn the way the current camera should see it, so a match measures the real error — nothing creeps
function numRef(g, H, X, side) { const b = numBoxImg(H, X, side); if (!b) return null; const hw = Math.round(Math.max(b.w, b.h) * 0.9) + 8, x0 = Math.max(0, Math.round(b.cx - hw)), y0 = Math.max(0, Math.round(b.cy - hw)), x1 = Math.min(vw - 1, Math.round(b.cx + hw)), y1 = Math.min(vh - 1, Math.round(b.cy + hw));
  const w = x1 - x0 + 1, h = y1 - y0 + 1, d = new Float32Array(w * h); for (let y = 0; y < h; y++) d.set(g.subarray((y0 + y) * vw + x0, (y0 + y) * vw + x0 + w), y * w); return { H: H.slice(), x0, y0, w, h, d, bh: b.h, clip: x0 !== Math.round(b.cx - hw) || y0 !== Math.round(b.cy - hw) || x1 !== Math.round(b.cx + hw) || y1 !== Math.round(b.cy + hw) }; }
function numT(n, Hc, cx, cy, rr) { let M; try { M = KM.mul(n.ref.H, KM.inv(Hc)); } catch (e) { return null; } const st = Math.ceil(rr / 36), r = Math.round(rr / st), R = n.ref, N = 2 * r + 1, p = new Float32Array(N * N); let m = 0, k = 0, outN = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++, k++) { const q = KM.ap(M, cx + i * st, cy + j * st); let x = q[0] - R.x0, y = q[1] - R.y0; if (!(x >= 0 && y >= 0 && x < R.w - 1 && y < R.h - 1)) { if (!isFinite(x) || !isFinite(y) || ++outN > N * N * 0.2) return null; x = Math.max(0, Math.min(R.w - 1.001, x)); y = Math.max(0, Math.min(R.h - 1.001, y)); }
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, o = yi * R.w + xi; const v = R.d[o] * (1 - fx) * (1 - fy) + R.d[o + 1] * fx * (1 - fy) + R.d[o + R.w] * (1 - fx) * fy + R.d[o + R.w + 1] * fx * fy; p[k] = v; m += v; }
  m /= p.length; let s2 = 0; for (k = 0; k < p.length; k++) { p[k] -= m; s2 += p[k] * p[k]; } return { p, r, st, s: Math.sqrt(s2) || 1 }; }
function numsStart(f, g) { const fr = S.frames[f] || {}, list = [], H = frameCal(f) && hOf(frameCal(f)); if (!H) return list;
  (fr.nums || []).forEach(b => { if (!(fr.cal || []).some(p => p.num && Math.abs(p.X - b.X) < 0.05 && Math.abs(p.Y - numY(b.side)) < 0.05)) return; const ref = numRef(g, H, b.X, b.side); if (ref) list.push({ X: b.X, side: b.side, ref, user: true }); });
  return list; }
function numsStep(nums, g, cal, H) { // H = this frame's camera from the frame-to-frame motion; returns the correction it implies
  const src = [], dst = [], seen = [];
  for (const n of nums) { const b = numBoxImg(H, n.X, n.side); if (!b) continue; const r = numR(b); if (b.cx - r < 2 || b.cy - r < 2 || b.cx + r > vw - 3 || b.cy + r > vh - 3) { n.out = true; continue; } n.out = false;
    const T = numT(n, H, b.cx, b.cy, r); if (!T || T.s / (2 * T.r + 1) < 4) { n.out = true; continue; }
    const m = matchS(g, T, b.cx, b.cy, Math.max(6, Math.round(r * 0.3)), 0.003); if (m.score < 0.7) { n.miss = (n.miss || 0) + 1; continue; } n.miss = 0;
    src.push([b.cx, b.cy]); dst.push([m.x, m.y]); seen.push({ n, m, b }); }
  // older pictures count more: each pick-up carries whatever error the camera had when it was taken
  let C = null, fitErr = 99; if (src.length) { const ws = [], wd = []; seen.forEach((q, i) => { const k = q.n.user ? 4 : Math.min(3, 1 + (q.n.gen === undefined ? 0 : Math.max(0, 2 - q.n.gen))); for (let t = 0; t < k; t++) { ws.push(src[i]); wd.push(dst[i]); } }); C = simFit(src.length >= 4 ? ws : src, src.length >= 4 ? wd : dst); if (C) { const err = src.map((p, i) => { const q = KM.ap(C, p[0], p[1]); return Math.hypot(q[0] - dst[i][0], q[1] - dst[i][1]); }); fitErr = Math.max(...err); if (fitErr > 4) C = null; } }
  // the field map: numbers that come into view get picked up from where the (corrected) camera says they are; one hidden too long by players is picked up again
  const Hn = C ? KM.mul(C, H) : (src.length ? null : H);
  const gen = seen.length ? Math.min(...seen.map(q => q.n.user ? 0 : (q.n.gen ?? 1))) + 1 : 9;
  if (Hn && ((src.length >= 3 && fitErr < 1.5) || (src.length >= 2 && fitErr < 1) || !nums.some(n => n.user))) for (const X of NUM_XS) for (const side of ['L', 'R']) { const old = nums.find(n => n.X === X && n.side === side); if (old && !(((old.miss || 0) >= 12 || old.ref.clip || (old.out && !old.user)) && src.length >= 2)) continue;
    const b = numBoxImg(Hn, X, side); if (!b || b.h < 10 || b.w < 14) continue; const r = numR(b); if (b.cx - r < 8 || b.cy - r < 8 || b.cx + r > vw - 9 || b.cy + r > vh - 9) continue;
    const ref = numRef(g, Hn, X, side); if (!ref) continue; const T = numT({ ref }, Hn, b.cx, b.cy, r); if (!T || T.s / (2 * T.r + 1) < 6) continue; // no painted number there
    if (old) { old.ref = ref; old.miss = 0; old.gen = gen; } else nums.push({ X, side, ref, gen }); }
  return { C, n: src.length, seen: seen.map(s => ({ X: s.n.X, side: s.n.side, cx: s.m.x, cy: s.m.y, w: s.b.w, h: s.b.h })) }; }
function numsRecover(nums, g, prevCal) { // the frame-to-frame match failed: look for the numbers in a wider area
  const H = hOf(prevCal); if (!H) return null; const src = [], dst = [];
  for (const n of nums) { const b = numBoxImg(H, n.X, n.side); if (!b) continue; const r = numR(b); if (b.cx - r < 2 || b.cy - r < 2 || b.cx + r > vw - 3 || b.cy + r > vh - 3) continue;
    const T = numT(n, H, b.cx, b.cy, r); if (!T) continue; const m = matchS(g, T, b.cx, b.cy, 40, 0.002); if (m.score >= 0.75) { src.push([b.cx, b.cy]); dst.push([m.x, m.y]); } }
  if (src.length < 2) return null; return simFit(src, dst); }
$('numBtn').onclick = () => { if (!vw) return; if (mode !== 'cal') setMode('cal'); numMode = !numMode; $('numBtn').classList.toggle('on', numMode); toast(numMode ? 'Drag a box around a yard number (both digits) or the midfield logo. Then say which it is.' : 'Number boxing off'); };
cv.addEventListener('pointerdown', e => { if (!numMode || mode !== 'cal' || e.button !== 0 || e.shiftKey || !vw) return; e.stopImmediatePropagation(); const r = cv.getBoundingClientRect(); numDrag = toImg(e.clientX - r.left, e.clientY - r.top); numBox = null; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', e => { if (!numDrag) return; e.stopImmediatePropagation(); const r = cv.getBoundingClientRect(), [x, y] = toImg(e.clientX - r.left, e.clientY - r.top); numBox = { x: Math.min(numDrag[0], x), y: Math.min(numDrag[1], y), w: Math.abs(x - numDrag[0]), h: Math.abs(y - numDrag[1]) }; draw(); });
cv.addEventListener('pointerup', e => { if (!numDrag) return; e.stopImmediatePropagation(); numDrag = null; justDragged = true; setTimeout(() => justDragged = false, 60);
  if (!numBox || numBox.w < 8 || numBox.h < 5) { numBox = null; draw(); return; } const p = $('numPop'); p.hidden = false; p.style.left = Math.min(innerWidth - 270, e.clientX + 10) + 'px'; p.style.top = Math.min(innerHeight - 170, e.clientY + 10) + 'px'; $('npY').focus(); $('npY').select(); }, true);
$('npX').onclick = () => { $('numPop').hidden = true; numBox = null; draw(); };
function numDir(fr, extra) { // +1 when yard numbers grow to the right on screen
  const pts = (fr.cal || []).filter(p => !p.auto).map(p => ({ X: p.X, Y: p.Y, px: p.px, near: p.near })).concat(extra ? [extra] : []);
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) { const a = pts[i], b = pts[j]; if (Math.abs(a.X - b.X) < 1) continue; const sameRow = a.near != null && b.near != null ? a.near === b.near : Math.abs(a.Y - b.Y) < 0.5; if (!sameRow) continue; return Math.sign((b.px - a.px) / (b.X - a.X)) || 1; }
  return 1; }
function numSideOf(near, dir) { return near ? (dir > 0 ? 'R' : 'L') : (dir > 0 ? 'L' : 'R'); } // camera on the near sideline: facing the way the numbers grow, the near side is the kicker's right
function resolveNumSides(fr) { const dir = numDir(fr); (fr.nums || []).forEach(b => { if (b.near == null || b.side === 'C') return; const side = numSideOf(b.near, dir); if (side === b.side) return; const oldY = numY(b.side); (fr.cal || []).forEach(p => { if (p.num && Math.abs(p.X - b.X) < 0.05 && Math.abs(p.Y - oldY) < 0.05) p.Y = numY(side); }); b.side = side; }); }
$('npAdd').onclick = () => { const logo = $('npS').value === 'logo', X0 = logo ? 50 : yardX($('npY').value), near = $('npS').value === 'near', fr0 = S.frames[cur] || {}, bx = numBox, dir = bx && X0 != null ? numDir({ cal: (fr0.cal || []).map(p => ({ ...p, near: p.num ? (fr0.nums || []).some(b => b.X === p.X && numY(b.side) === p.Y && b.near) : undefined })) }, { X: X0, px: bx.x + bx.w / 2, near }) : 1, X = X0, side = logo ? 'C' : numSideOf(near, dir); if (X == null || X < 5 || X > 95) { toast('Type the number like DVSport: −30, +20 or 50'); return; } const b = numBox; if (!b) return;
  push(); const fr = S.frames[cur] = S.frames[cur] || {}, Y = numY(side), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  fr.nums = (fr.nums || []).filter(q => !(q.X === X && q.side === side)); fr.nums.push({ X, side, near, cx, cy, w: b.w, h: b.h });
  fr.cal = (fr.cal || []).filter(q => !(q.auto) && !(Math.abs(q.X - X) < 0.05 && Math.abs(q.Y - Y) < 0.05)); fr.cal.push({ px: cx, py: cy, X, Y, num: true }); delete fr.noCal; resolveNumSides(fr);
  for (const k in camCache) delete camCache[k]; $('numPop').hidden = true; numBox = null; const n = fr.cal.length;
  const what = logo ? 'Midfield logo' : `Number ${$('npY').value}`; toast(n >= 4 ? `${what} added — ${n} points, this frame is calibrated. Press Follow and the numbers carry it through the pan.` : `${what} added (${n} of 4 points). Box another number or click a hash.`); render(); };
$('npS').onchange = () => { $('npY').disabled = $('npS').value === 'logo'; };
$('npY').onkeydown = e => { if (e.key === 'Enter') $('npAdd').click(); if (e.key === 'Escape') $('npX').click(); };
function drawNums() { const fr = S.frames[cur] || {}; ctx.save(); ctx.lineWidth = 2;
  const box = (b, col, lab) => { const [x0, y0] = toScr(b.cx - b.w / 2, b.cy - b.h / 2), [x1, y1] = toScr(b.cx + b.w / 2, b.cy + b.h / 2); ctx.strokeStyle = col; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); if (lab) { ctx.fillStyle = col; ctx.font = '600 12px system-ui'; ctx.fillText(lab, x0, y0 - 3); } };
  (fr.nums || []).forEach(b => box(b, '#ffe600', b.side === 'C' ? 'logo (50, middle)' : fmtYd(b.X) + ' ' + (b.near ? 'near' : 'far'))); (fr.numT || []).forEach(b => box(b, 'rgba(255,230,0,.55)', fmtYd(b.X)));
  if (numBox) { const [x0, y0] = toScr(numBox.x, numBox.y), [x1, y1] = toScr(numBox.x + numBox.w, numBox.y + numBox.h); ctx.setLineDash([5, 3]); ctx.strokeStyle = '#ffe600'; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); }
  ctx.restore(); }
cv.addEventListener('pointerdown', e => { if (live && live.view === 'preview') return; if (e.button === 1 || e.button === 2 || e.shiftKey) { drag = { x: e.clientX, y: e.clientY, ox, oy, moved: false }; cv.setPointerCapture(e.pointerId); e.preventDefault(); } });
cv.addEventListener('pointermove', e => { if (!drag) return; const k = base() * z; ox = drag.ox - (e.clientX - drag.x) / k; oy = drag.oy - (e.clientY - drag.y) / k; drag.moved = true; clampView(); draw(); });
cv.addEventListener('pointerup', () => { setTimeout(() => drag = null, 0); });
cv.addEventListener('contextmenu', e => e.preventDefault());
// ---------- drag points to fix them: calibration (auto or from the followed camera), ball, marks, joints ----------
let pdrag = null, justDragged = false;
function ghostCal() { const fr = S.frames[cur]; if (!vw || (fr && fr.cal && fr.cal.length)) return [];
  for (const k of [cur - 1, cur + 1, cur - 2, cur + 2]) { const q = S.frames[k]; if (q && seg(k) === seg(cur) && q.cal && q.cal.length >= 4) return q.cal.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y })); }
  const cam = camAt(cur); if (!cam) return []; const [a, b] = segRange(seg(cur)); let best = null;
  for (let k = a; k <= b; k++) if (manual(k) && (best === null || Math.abs(k - cur) < Math.abs(best - cur))) best = k; if (best === null) return [];
  return frameCal(best).map(p => { const q = cam.R ? KM.project(cam, [p.X, p.Y, 0]) : KM.ap(cam.H, p.X, p.Y); return { px: q[0], py: q[1], X: p.X, Y: p.Y }; }).filter(q => isFinite(q.px) && q.px > -vw * 0.1 && q.px < vw * 1.1 && q.py > -vh * 0.1 && q.py < vh * 1.1); }
// a frame's calibration changed from old (automatic) to new: spread the correction over the followed frames around it, out to the next calibrated frame each way
function spreadFix(f, oldPts, newPts) {
  const Ho = oldPts && oldPts.length >= 4 && hOf(oldPts), Hn = newPts && newPts.length >= 4 && hOf(newPts); if (!Ho || !Hn) return 0;
  const C = KM.mul(Hn, KM.inv(Ho)), Cn = C.map(v => v / C[8]), I = idH(), [a, b] = segRange(seg(f)); let pv = null, nx = null, n = 0;
  for (let k = f - 1; k >= a; k--) if (manual(k)) { pv = k; break; } for (let k = f + 1; k <= b; k++) if (manual(k)) { nx = k; break; }
  for (let k = pv == null ? a : pv + 1; k <= (nx == null ? b : nx - 1); k++) { if (k === f) continue; const fr = S.frames[k]; if (!fr || !fr.cal || !fr.cal[0] || !fr.cal[0].auto) continue;
    const w = k < f ? (pv == null ? 1 : (k - pv) / (f - pv)) : (nx == null ? 1 : (nx - k) / (nx - f)), Cw = I.map((v, i) => v * (1 - w) + Cn[i] * w);
    fr.cal = fr.cal.map(q => { const r = KM.ap(Cw, q.px, q.py); return { ...q, px: r[0], py: r[1] }; }); n++; }
  for (const k in camCache) delete camCache[k]; return n; }
function dragTargets() { const fr = S.frames[cur] || {}, t = [];
  if (mode === 'cal') { if (fr.cal && fr.cal.length) fr.cal.forEach((p, i) => t.push({ kind: 'cal', i, x: p.px, y: p.py })); else ghostCal().forEach((p, i) => t.push({ kind: 'ghost', i, x: p.px, y: p.py })); }
  if (mode === 'ball' && fr.ball) t.push({ kind: 'ball', o: fr.ball, x: fr.ball.px, y: fr.ball.py });
  if (mode === 'mark') { Object.values(S.marks).forEach(m => { if (m.f === cur) t.push({ kind: 'mark', o: m, x: m.px, y: m.py }); }); S.steps.forEach(m => { if (m.f === cur) t.push({ kind: 'mark', o: m, x: m.px, y: m.py }); }); const sk = (S.skel || {})[cur]; if (sk) JOINTS().forEach(([k]) => { if (sk[k]) t.push({ kind: 'joint', a: sk[k], x: sk[k][0], y: sk[k][1] }); }); }
  return t; }
cv.addEventListener('pointerdown', e => { if ((live && live.view === 'preview') || e.button !== 0 || e.shiftKey || !vw) return; const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top; let best = null, bd = 12;
  dragTargets().forEach(t => { const [x, y] = toScr(t.x, t.y), d = Math.hypot(x - sx, y - sy); if (d < bd) { bd = d; best = t; } }); if (!best) return;
  pdrag = { t: best, sx, sy, moved: false }; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', e => { if (!pdrag) return; const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top; if (!pdrag.moved && Math.hypot(sx - pdrag.sx, sy - pdrag.sy) < 3) return;
  const [px, py] = toImg(sx, sy), t = pdrag.t, fr = S.frames[cur] = S.frames[cur] || {};
  if (!pdrag.moved) { pdrag.moved = true; push();
    if (t.kind === 'ghost') { pdrag.old = ghostCal(); fr.cal = pdrag.old.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y, inh: true })); delete fr.noCal; }
    if (t.kind === 'cal' && fr.cal[0] && fr.cal[0].auto) { pdrag.old = fr.cal.map(p => ({ ...p })); fr.cal = fr.cal.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y, inh: true })); delete fr.age; }
    else if (t.kind === 'cal' && fr.cal.length >= 4) pdrag.old = fr.cal.map(p => ({ ...p })); }
  if (t.kind === 'ghost' || t.kind === 'cal') { fr.cal[t.i].px = px; fr.cal[t.i].py = py; delete fr.cal[t.i].inh; for (const k in camCache) delete camCache[k]; }
  else if (t.kind === 'joint') { t.a[0] = px; t.a[1] = py; } else { t.o.px = px; t.o.py = py; if (t.kind === 'ball') { delete t.o.auto; delete t.o.q; } }
  draw(); });
cv.addEventListener('pointerup', () => { if (!pdrag) return; const d = pdrag; pdrag = null; if (!d.moved) return; justDragged = true; setTimeout(() => justDragged = false, 50);
  if (d.old) { const wasAuto = d.old[0] && (d.old[0].auto || d.t.kind === 'ghost'), n = spreadFix(cur, d.old, S.frames[cur].cal); toast(wasAuto ? `Frame ${cur} is now a calibration keyframe (kept all ${S.frames[cur].cal.length} points)${n ? ` — adjusted ${n} followed frames around it to match` : ''}. Drag any other point that is off.` : `Moved the point${n ? ` — adjusted ${n} followed frames to match` : ''}.`); }
  render(); });
let hover = null; cv.addEventListener('pointermove', e => { const r = cv.getBoundingClientRect(); hover = [e.clientX - r.left, e.clientY - r.top]; }); cv.addEventListener('pointerleave', () => hover = null);
// remove the point under the mouse on this frame (ball, calibration point, mark or step); without a mouse position, the ball
function delPoint() {
  if (!SRC) return; const fr = S.frames[cur] || {}, c = [];
  if (fr.ball) c.push({ x: fr.ball.px, y: fr.ball.py, name: fr.ball.auto ? 'tracked ball' : 'ball', go: () => delete fr.ball });
  (fr.cal || []).forEach((p, i) => { if (!p.auto) c.push({ x: p.px, y: p.py, name: 'calibration point', go: () => { fr.cal.splice(i, 1); if (!fr.cal.length) delete fr.cal; } }); });
  Object.entries(S.marks).forEach(([k, m]) => { if (m.f === cur) c.push({ x: m.px, y: m.py, name: MARKS[k] ? MARKS[k].short : k, go: () => { delete S.marks[k]; fillMarks(); } }); });
  S.steps.forEach((m, i) => { if (m.f === cur) c.push({ x: m.px, y: m.py, name: 'step ' + (i + 1), go: () => { S.steps.splice(i, 1); fillMarks(); } }); });
  { const sk = (S.skel || {})[cur]; if (sk) JOINTS().forEach(([k, l]) => { if (sk[k]) c.push({ x: sk[k][0], y: sk[k][1], name: l.toLowerCase(), go: () => { delete sk[k]; if (sk._skip) sk._skip = sk._skip.filter(j => j !== k); if (!JOINTS().some(([j]) => sk[j])) delete S.skel[cur]; } }); }); }
  if (!c.length) { toast('Nothing marked on this frame'); return; }
  let pick = null;
  if (hover) { let bd = 30; c.forEach(o => { const [x, y] = toScr(o.x, o.y), d = Math.hypot(x - hover[0], y - hover[1]); if (d < bd) { bd = d; pick = o; } }); }
  if (!pick) pick = c.find(o => o.name.includes('ball'));
  if (!pick) { toast('Point the mouse at the point you want to remove, then press Delete'); return; }
  push(); pick.go(); if (!Object.keys(fr).length) delete S.frames[cur]; render(); toast('Removed ' + pick.name + ' on this frame');
}
// clear automatic points from this frame to the end of this camera angle
function clearAuto() {
  if (!SRC) return; const [, b] = segRange(seg(cur)), cam = mode === 'cal'; let n = 0; push();
  for (let f = cur; f <= b; f++) { const fr = S.frames[f]; if (!fr) continue;
    if (cam) { if (fr.cal && fr.cal[0] && fr.cal[0].auto) { delete fr.cal; delete fr.age; n++; } }
    else if (fr.ball && fr.ball.auto) { delete fr.ball; n++; }
    if (!Object.keys(fr).length) delete S.frames[f]; }
  if (!n) { hist.pop(); toast(cam ? 'No automatic camera follow from here on' : 'No tracked ball points from here on'); return; }
  render(); toast(`Cleared ${n} ${cam ? 'auto-followed camera frame' : 'tracked ball point'}${n > 1 ? 's' : ''} from frame ${cur} to the end of this angle. Ctrl+Z to undo.`);
}


// ---------- drawing ----------
function draw() {
  if (live && live.view === 'preview') { previewDraw(); return; }
  if (!vw || !SRC) return;
  const dpr = window.devicePixelRatio || 1, [W, H] = fitSize(vw, vh);
  cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = z < 3;
  ctx.drawImage(img || vid, ox, oy, vw / z, vh / z, 0, 0, W, H);
  const cam = camAt(cur), fr = S.frames[cur] || {};
  if (cam) { // projected field grid
    ctx.strokeStyle = cam.kind === 'cal' || cam.kind === 'blend' ? 'rgba(0,229,255,.7)' : 'rgba(255,200,0,.6)'; ctx.lineWidth = 1;
    const L = (a, b) => { const P = KM.ap(cam.H, a[0], a[1]), q = KM.ap(cam.H, b[0], b[1]); const s1 = toScr(P[0], P[1]), s2 = toScr(q[0], q[1]); ctx.beginPath(); ctx.moveTo(s1[0], s1[1]); ctx.lineTo(s2[0], s2[1]); ctx.stroke(); };
    const xs = (frameCal(cam.src) || [{ X: losX() }]).map(p => p.X), lo = Math.max(0, Math.floor((Math.min(...xs) - 10) / 5) * 5), hi = Math.min(110, Math.max(...xs) + 10);
    for (let x = lo; x <= hi; x += 5) L([x, 0], [x, 53.333]);
    L([lo, 20], [hi, 20]); L([lo, 33.333], [hi, 33.333]);
    // kick line on the ground
    const sp = spotPt(), d = kickDir(); ctx.strokeStyle = 'rgba(255,60,90,.8)'; ctx.setLineDash([6, 4]); L(sp, [sp[0] + d[0] * 60, sp[1] + d[1] * 60]); ctx.setLineDash([]);
  }
  (fr.cal || []).forEach(p => { const [x, y] = toScr(p.px, p.py); dot(x, y, 5, p.auto || p.inh ? '#7fe3ff' : '#00e5ff'); if (!p.auto || mode === 'cal') tag(fmtYd(p.X) + ' · ' + latName(p.Y) + (p.auto ? ' (auto — drag to fix)' : p.inh ? ' (from camera — drag to fix)' : ''), x + 8, y - 8, p.auto || p.inh ? '#7fe3ff' : '#00e5ff'); });
  drawAuto();
  drawNums();
  if (sugg && sugg.f === cur) { ctx.save(); ctx.strokeStyle = '#ff9f1a'; ctx.lineWidth = 2.5; sugg.pts.forEach((q, i) => { const [x, y] = toScr(q.x, q.y); ctx.beginPath(); ctx.arc(x, y, 10, 0, 7); ctx.stroke(); tag(q.X != null ? fmtYd(q.X) + ' · ' + latName(q.Y) : sugg.kind === 'field' ? 'mark? click to label' : i ? 'or this?' : (sugg.kind === 'snap' ? 'snap ball? Enter' : 'ball? Enter'), x + 12, y - 10, '#ff9f1a'); }); ctx.restore(); }
  if (doubt && doubt.f === cur) { ctx.save(); ctx.strokeStyle = '#ff9f1a'; ctx.lineWidth = 3; ctx.strokeRect(2, 2, cv.clientWidth - 4, cv.clientHeight - 4); if (doubt.kind === 'ball' && doubt.cand && !(fr.ball && !fr.ball.auto)) { const [x, y] = toScr(doubt.cand[0], doubt.cand[1]); ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(x, y, 13, 0, 7); ctx.stroke(); ctx.setLineDash([]); tag('ball?  Enter = yes', x + 16, y - 10, '#ff9f1a'); } ctx.restore(); }
  if (mode === 'cal' && !(fr.cal && fr.cal.length)) ghostCal().forEach(p => { const [x, y] = toScr(p.px, p.py); ctx.strokeStyle = '#7fe3ff'; ctx.lineWidth = 2; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke(); ctx.setLineDash([]); tag(fmtYd(p.X) + ' · ' + latName(p.Y) + ' (drag to fix)', x + 9, y - 9, '#7fe3ff'); });
  // ball trail: same-camera neighbours
  for (let k = cur - 6; k <= cur + 6; k++) { const b = S.frames[k] && S.frames[k].ball; if (!b || k === cur) continue; const [x, y] = toScr(b.px, b.py); dot(x, y, 2.5, 'rgba(255,80,80,.6)'); }
  if (fr.ball) { const [x, y] = toScr(fr.ball.px, fr.ball.py); ctx.strokeStyle = '#ff2d55'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.stroke(); dot(x, y, 2, '#ff2d55'); }
  // measure marks on this frame
  Object.entries(S.marks).forEach(([k, m]) => { if (m.f !== cur) return; const [x, y] = toScr(m.px, m.py); dot(x, y, 5, '#ffe600'); tag(MARKS[k] ? MARKS[k].short : k, x + 8, y + 14, '#ffe600'); });
  S.steps.forEach((m, i) => { if (m.f !== cur) return; const [x, y] = toScr(m.px, m.py); dot(x, y, 5, '#a3ff00'); tag('Step ' + (i + 1), x + 8, y + 14, '#a3ff00'); });
  { const sk = (S.skel || {})[cur]; if (sk) { const P = k => sk[k] && toScr(sk[k][0], sk[k][1]), hm = hipMid(sk), H = hm && toScr(hm[0], hm[1]); ctx.lineWidth = 3;
    const ln = (a, b, col) => { if (!a || !b) return; ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); };
    BONES.forEach(([a, b]) => ln(P(a), P(b), a[0] === 'k' || b[0] === 'k' ? '#ff9f1a' : a[0] === 'p' || b[0] === 'p' ? '#3ad1ff' : '#ffffff')); ln(P('neck'), H, '#ffffff');
    JOINTS().forEach(([k]) => { const q = P(k); if (q) dot(q[0], q[1], 3.5, '#fff'); }); } }
  const lt = S.marks.leanTop, lb = S.marks.leanBot; if (lt && lb && lt.f === cur && lb.f === cur) { const a = toScr(lt.px, lt.py), b = toScr(lb.px, lb.py); ctx.strokeStyle = '#ffe600'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
  if (crossInfo && crossInfo.frames.some(x => x.f === cur)) tag(`Ball reaches the posts on this frame (${crossInfo.est ? 'projected' : 'timed'} from the side angle) — mark both uprights and the ball here`, 8, 38, '#ffe600');
  if (cam) { const lab = cam.kind === 'cal' ? `Calibrated · fit ${cam.err.toFixed(1)} px` : cam.kind === 'blend' ? `Camera blended between frames ${cam.src} and ${cam.src2}` : cam.kind === 'follow' ? `Camera followed automatically (${cam.age} frames)` + (cam.age > 8 ? ' — calibrate a frame here for accuracy' : '') : `Using the calibration from frame ${cam.src} (camera assumed still)`; tag(lab, 8, 18, cam.kind === 'cal' || cam.kind === 'blend' ? '#00e5ff' : cam.age > 8 ? '#ff8a8a' : '#ffd24d'); }
  else if (!cam) tag('Not calibrated', 8, 18, '#ff8a8a');
}
function dot(x, y, r, c) { ctx.fillStyle = c; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke(); }
function tag(t, x, y, c) { ctx.font = '600 11px Segoe UI,sans-serif'; const w = ctx.measureText(t).width + 8; ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.fillRect(x, y - 12, w, 16); ctx.fillStyle = c; ctx.fillText(t, x + 4, y); }

// ---------- measure marks ----------
const MARKS = {
  snapBall: { label: 'Ball at the snap — on the frame it first moves (sets Snap)', short: 'Snap', ground: true, kinds: ['FG', 'P'] },
  handT: { label: "Holder's / punter's target hand, before the snap", short: 'Hand', kinds: ['FG', 'P'] },
  bodyT: { label: "Holder's / punter's body — middle of the chest, before the snap", short: 'Body', kinds: ['FG', 'P'] },
  snapArr: { label: "Ball reaches the holder's / punter's hands (sets that time)", short: 'Catch', kinds: ['FG', 'P'] },
  spotMark: { label: 'The spot, before the snap (where the holder marked it)', short: 'Spot', ground: true, kinds: ['FG'] },
  hold: { label: 'Ball put down (bottom tip, on the ground)', short: 'Hold', ground: true, kinds: ['FG'] },
  tee: { label: 'Ball on the tee', short: 'Tee', ground: true, kinds: ['KO'] },
  leanTop: { label: 'Ball lean: top tip', short: 'Top', kinds: ['FG', 'KO'] },
  leanBot: { label: 'Ball lean: bottom tip', short: 'Bottom', kinds: ['FG', 'KO'] },
  plant: { label: 'Plant foot (toe, at contact)', short: 'Plant', ground: true, kinds: ['FG', 'KO', 'P'] },
  strike: { label: 'Ball as the foot hits it (sets Foot contact, starts ball tracking)', short: 'Contact', kinds: ['FG', 'KO', 'P'] },
  landB: { label: 'Ball lands / is caught (sets that time)', short: 'Lands', ground: true, kinds: ['KO', 'P'] },
  step: { label: "Kicker's steps (click each foot as it lands, in order)", short: 'Step', ground: true, kinds: ['FG', 'KO', 'P'] },
  postL: { label: 'Left upright, where it meets the crossbar', short: 'L post', kinds: ['FG'] },
  postR: { label: 'Right upright, where it meets the crossbar', short: 'R post', kinds: ['FG'] },
  postBall: { label: 'Ball as it reaches the uprights (sets Ball through)', short: 'Ball @ posts', kinds: ['FG'] },
  skel: { label: 'Kicker body — joints (click in order, N skips one)', short: 'Joints', kinds: ['FG', 'KO', 'P'] },
};
const JOINTS = () => { const K = S.foot === 'L' ? 'left' : 'right', P = S.foot === 'L' ? 'right' : 'left'; return [
  ['head', 'Head (center of the helmet)'], ['neck', 'Base of the neck'],
  ['pHip', `Plant-leg hip (${P})`], ['pKnee', `Plant knee (${P})`], ['pAnk', `Plant ankle (${P})`], ['pToe', `Plant toe (${P})`],
  ['kHip', `Kicking-leg hip (${K})`], ['kKnee', `Kicking knee (${K})`], ['kAnk', `Kicking ankle (${K})`], ['kToe', `Kicking toe (${K})`],
  ['kSh', `Kicking-side shoulder (${K})`], ['kEl', `Kicking-side elbow (${K})`], ['kWr', `Kicking-side wrist (${K})`],
  ['pSh', `Plant-side shoulder (${P})`], ['pEl', `Plant-side elbow (${P})`], ['pWr', `Plant-side wrist (${P})`]]; };
const BONES = [['head', 'neck'], ['neck', 'kSh'], ['neck', 'pSh'], ['kSh', 'kEl'], ['kEl', 'kWr'], ['pSh', 'pEl'], ['pEl', 'pWr'], ['kHip', 'pHip'], ['kHip', 'kKnee'], ['kKnee', 'kAnk'], ['kAnk', 'kToe'], ['pHip', 'pKnee'], ['pKnee', 'pAnk'], ['pAnk', 'pToe']];
const nextJoint = f => { const sk = (S.skel || {})[f] || {}; return JOINTS().find(([k]) => !sk[k] && !(sk._skip || []).includes(k)); };
const hipMid = sk => sk.kHip && sk.pHip ? [(sk.kHip[0] + sk.pHip[0]) / 2, (sk.kHip[1] + sk.pHip[1]) / 2] : sk.kHip || sk.pHip;
function skelAngles(f) {
  const sk = (S.skel || {})[f]; if (!sk) return null; const g = k => sk[k], hm = hipMid(sk);
  const ang = (a, b, c) => { if (!a || !b || !c) return null; const u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]], d = Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]); if (!d) return null; return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / d))) * 180 / Math.PI; };
  const cam = camAt(f); let up = [0, -1], fwd = 1, view = 'screen';
  if (cam && cam.R) { const ft = g('pAnk') || g('kAnk') || hm; const G = ft && gnd(cam, ft[0], ft[1], 0); if (G) { const a = KM.project(cam, [G[0], G[1], 0]), b = KM.project(cam, [G[0], G[1], 0.6]), L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > 1) up = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; const d = kickDir(), c = KM.project(cam, [G[0] + d[0], G[1] + d[1], 0]), v = [c[0] - a[0], c[1] - a[1]]; fwd = (v[0] * -up[1] + v[1] * up[0]) >= 0 ? 1 : -1; view = alongLine(cam) ? 'front' : 'side'; } }
  const tilt = (p, q) => { if (!p || !q) return null; const v = [q[0] - p[0], q[1] - p[1]], L = Math.hypot(v[0], v[1]); if (!L) return null; return Math.atan2((v[0] * -up[1] + v[1] * up[0]) / L, (v[0] * up[0] + v[1] * up[1]) / L) * 180 / Math.PI; };
  // side view: + = leaning toward the target; front view: + = leaning to the kicker's right
  const sgn = view === 'side' ? fwd : view === 'front' ? (facingKicker(f) ? -1 : 1) : 1;
  const tr = tilt(hm, g('neck')), hd = tilt(g('neck'), g('head'));
  return { up, fwd, hm, view, kneeK: ang(g('kHip'), g('kKnee'), g('kAnk')), kneeP: ang(g('pHip'), g('pKnee'), g('pAnk')), hipK: ang(g('neck'), g('kHip') || hm, g('kKnee')), hipP: ang(g('neck'), g('pHip') || hm, g('pKnee')),
    ankleK: ang(g('kKnee'), g('kAnk'), g('kToe')), ankleP: ang(g('pKnee'), g('pAnk'), g('pToe')), elbowK: ang(g('kSh'), g('kEl'), g('kWr')), elbowP: ang(g('pSh'), g('pEl'), g('pWr')),
    shK: ang(hm, g('kSh'), g('kEl')), shP: ang(hm, g('pSh'), g('pEl')), trunk: tr == null ? null : tr * sgn, head: hd == null ? null : hd * sgn, headRel: hd == null || tr == null ? null : (hd - tr) * sgn };
}
// snap: where the ball arrives vs the holder's hand target and body, all in the cross-field plane over the spot
function snapX0() { const sm = S.marks.spotMark, c = sm && camAt(sm.f), smp = c && gnd(c, sm.px, sm.py, 0); return S.kType === 'FG' && smp ? smp[0] : spotPt()[0]; }
function crossPt(m, X0) { const c = m && camAt(m.f); if (!c) return null; const P = KM.onPlane(c, m.px, m.py, [X0, hashY()], [0, 1]); if (!P) return null; const r = KM.ray(c, m.px, m.py); return { P, weak: Math.abs(r[0]) < 0.25 }; }
function snapAcc() {
  const ca = S.marks.snapArr; if (!ca) return null; const X0 = snapX0(), cB = camAt(ca.f); if (!cB) return null; let B, latOK = true;
  // end zone: the catch sits in the cross-field plane over the spot; sideline: in the upright plane along the snap line (height is good, left/right isn't)
  if (alongLine(cB)) B = crossPt(ca, X0); else { const m = S.marks.snapBall, c0 = m && camAt(m.f), A = c0 && gnd(c0, m.px, m.py, 0.1), hm = S.marks.hold, ch = hm && camAt(hm.f), H = ch && gnd(ch, hm.px, hm.py, 0), A0 = A || [losX(), hashY()], tg = H || spotPt(), dv = [tg[0] - A0[0], tg[1] - A0[1]], dl = Math.hypot(dv[0], dv[1]) || 1, P = KM.onPlane(cB, ca.px, ca.py, A0, [dv[0] / dl, dv[1] / dl]); B = P && { P, weak: false }; latOK = false; }
  if (!B) return null;
  const off = T => T && { lr: latOK ? (B.P[1] - T.P[1]) * 36 : null, ud: (B.P[2] - T.P[2]) * 36, weak: B.weak || T.weak };
  return { B, hand: off(crossPt(S.marks.handT, X0)), body: off(crossPt(S.marks.bodyT, X0)), handP: (crossPt(S.marks.handT, X0) || {}).P, bodyP: (crossPt(S.marks.bodyT, X0) || {}).P };
}
function snapFlight() {
  if (S.kType === 'KO') return null; const m = S.marks.snapBall, c0 = m && camAt(m.f), A = c0 && gnd(c0, m.px, m.py, 0.1); if (!A) return null;
  const sa = snapAcc(); let B = sa ? sa.B.P : null; if (!B) return null;
  const dd = [B[0] - A[0], B[1] - A[1]], L = Math.hypot(dd[0], dd[1]) || 1; let best = null;
  for (let g = 0; g <= (S.cuts || []).length; g++) { const s0 = evIn('snap', g), s1 = evIn('catch', g); if (s0 == null || s1 == null || s1 <= s0) continue; const pts = [];
    for (let f = s0 + 1; f < s1; f++) { const b = S.frames[f] && S.frames[f].ball, c = camAt(f); if (!b || !c) continue; const u = (tm(f) - tm(s0)) / (tm(s1) - tm(s0));
      const P = alongLine(c) ? KM.onPlane(c, b.px, b.py, [A[0] + dd[0] * u, hashY()], [0, 1]) : KM.onPlane(c, b.px, b.py, [A[0], A[1]], [dd[0] / L, dd[1] / L]);
      if (!P || P[2] < -0.2 || P[2] > 4) continue; const al = ((P[0] - A[0]) * dd[0] + (P[1] - A[1]) * dd[1]) / (L * L); if (Math.abs(al - u) > 0.35) continue; pts.push({ u, t: tm(f) - tm(s0), P, f }); }
    if (!best || pts.length > best.length) best = pts; }
  return { A, B, pts: best || [] };
}
function fillMarks() { const s = $('markSel'), keep = s.value; s.innerHTML = Object.entries(MARKS).filter(([, m]) => m.kinds.includes(S.kType)).map(([k, m]) => `<option value="${k}">${esc(m.label)}${k === 'step' ? ` (${S.steps.length})` : k === 'skel' ? ` (${Object.keys(S.skel || {}).length} frames)` : S.marks[k] ? ' ✓' : ''}</option>`).join(''); if ([...s.options].some(o => o.value === keep)) s.value = keep; }

// ---------- clicks ----------
cv.addEventListener('click', e => {
  if (live && live.view === 'preview') return;
  if (!vw || (drag && drag.moved) || justDragged) return; const r = cv.getBoundingClientRect(); let [px, py] = toImg(e.clientX - r.left, e.clientY - r.top);
  let sp = null; if (sugg && sugg.f === cur) { let bd = 14; sugg.pts.forEach(q => { const [x, y] = toScr(q.x, q.y), d = Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top)); if (d < bd) { bd = d; sp = q; } }); }
  if (sp && sugg.kind !== 'field') { sugg.pts = [sp, ...sugg.pts.filter(q => q !== sp)]; acceptSugg(); return; }
  if (sp) { px = sp.x; py = sp.y; if (sp.X != null) { $('pY').value = fmtYd(sp.X).replace('−', '-'); $('pL').value = String(sp.Y); } }
  if (mode === 'cal') { pend = { px, py }; const p = $('pop'); p.hidden = false; p.style.left = Math.min(e.clientX + 12, innerWidth - 265) + 'px'; p.style.top = Math.min(e.clientY + 12, innerHeight - 170) + 'px'; $('pY').focus(); $('pY').select(); return; }
  push();
  if (mode === 'ball') { (S.frames[cur] = S.frames[cur] || {}).ball = { px, py }; if (!doubt) learn('ball', px, py); if (QK.on && QK.adv && seg(cur) === 0) { const n = qkBallCount(); if (n >= QK.n) { QK.adv = false; render(); qkDraw(); toast(`Ball done (${n} clicks) — next: ${S.kType === 'FG' ? 'the posts' : 'where it lands'}`); return; } seek(Math.min(segRange(0)[1], cur + qkStep())).then(() => { render(); toast(`Click the ball (${n} of ${QK.n})`); }); return; } render(); return; }
  if ($('markSel').value === 'skel') { const nj = nextJoint(cur); if (!nj) { hist.pop(); toast('All joints are marked on this frame — Delete removes the one under the mouse'); return; } S.skel = S.skel || {}; (S.skel[cur] = S.skel[cur] || {})[nj[0]] = [px, py]; render(); return; }
  const k = $('markSel').value; if (k === 'snapBall') learn('snap', px, py); if (k === 'strike') { (S.frames[cur] = S.frames[cur] || {}).ball = { px, py }; learn('ball', px, py); } if (k === 'step') S.steps.push({ f: cur, px, py }); else S.marks[k] = { f: cur, px, py };
  // advance to the next unset mark
  if (k !== 'step') { const opts = [...$('markSel').options].map(o => o.value); const chain = { postL: 'postR', postR: 'postBall', leanTop: 'leanBot', snapBall: 'snapArr' }; const nx = chain[k] && opts.includes(chain[k]) ? chain[k] : opts.find(o => o !== 'step' && !S.marks[o] && opts.indexOf(o) > opts.indexOf(k)); fillMarks(); if (nx) $('markSel').value = nx; else fillMarks(); } else fillMarks();
  render();
});
$('pAdd').onclick = () => { const X = yardX($('pY').value); if (X === null) { $('pY').focus(); return; }
  if (autoP && autoP.oneRow && autoP.f === cur && pend) { const extra = { px: pend.px, py: pend.py, X, Y: +$('pL').value }; $('pop').hidden = true; pend = null; const b = autoBest(autoP.det, extra); if (!b.list.length) { toast('That spot doesn\'t fit with the yard lines and hash row found — check its label, or calibrate this frame by hand'); return; } autoP = { f: cur, det: autoP.det, list: b.list, i: 0, fromCam: true, extra }; render(); toast(`Fit with your point (${b.list[0].err.toFixed(1)} px). Check the orange grid — Enter = use it · , . = shift 5 yds · Esc`); return; } push(); const fr = S.frames[cur] = S.frames[cur] || {}, Y = +$('pL').value; let old = null;
  if (fr.cal && fr.cal.length >= 4 && fr.cal[0].auto) { old = fr.cal.map(p => ({ ...p })); fr.cal = fr.cal.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y, inh: true })); delete fr.age; }
  else if (fr.cal && fr.cal.length >= 4) old = fr.cal.map(p => ({ ...p }));
  else if (!fr.cal || !fr.cal.length) { const gh = ghostCal(); if (gh.length >= 4) { old = gh; fr.cal = gh.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y, inh: true })); } }
  if (!old) fr.cal = (fr.cal || []).filter(p => !p.auto);
  fr.cal = fr.cal.filter(p => !(Math.abs(p.X - X) < 0.05 && Math.abs(p.Y - Y) < 0.05)); fr.cal.push({ px: pend.px, py: pend.py, X, Y }); delete fr.noCal; learn('field', pend.px, pend.py, { X, Y }); const own = fr.cal.filter(p => !p.inh); if (own.length >= 4) fr.cal = own;
  $('pop').hidden = true; pend = null; if (old && fr.cal.length >= 4) { const n = spreadFix(cur, old, fr.cal), inh = fr.cal.filter(p => p.inh).length; if (inh) toast(`Added the point; ${inh} more come from the followed camera until you click or drag 4 of your own${n ? ` — adjusted ${n} followed frames to match` : ''}.`); } render(); };
$('pX').onclick = () => { $('pop').hidden = true; pend = null; };
$('pY').addEventListener('keydown', e => { if (e.key === 'Enter') $('pAdd').click(); });
const setMode = m => {
  const was = mode; mode = m; $('pop').hidden = true; render();
};
$('mCal').onclick = () => setMode('cal'); $('mBall').onclick = () => setMode('ball'); $('mMark').onclick = () => setMode('mark');
$('delP').onclick = delPoint; $('clrAuto').onclick = clearAuto;
$('todo').addEventListener('click', async e => { const b = e.target.closest('[data-goto]'); if (!b) return; await seek(+b.dataset.goto); setMode('mark'); const s = $('markSel'); if ([...s.options].some(o => o.value === 'postL')) s.value = 'postL'; render(); });
$('clrF').onclick = () => { if (!S.frames[cur]) return; push(); delete S.frames[cur]; render(); };
// wipe every click on this clip (or just this camera angle) but keep the video and the kick settings
function clearAll(angleOnly) { if (!vw) return; push(); const [a, b] = angleOnly && (S.cuts || []).length ? segRange(seg(cur)) : [0, total - 1], inR = f => f >= a && f <= b;
  for (const k of Object.keys(S.frames)) if (inR(+k)) delete S.frames[k]; for (const k of Object.keys(S.skel || {})) if (inR(+k)) delete S.skel[k];
  for (const k of Object.keys(S.marks)) if (inR(S.marks[k].f)) delete S.marks[k]; S.steps = S.steps.filter(m => !inR(m.f));
  if (angleOnly && (S.cuts || []).length) delete S.evs[seg(cur)]; else S.evs = {}; delete S.clash;
  doubt = null; sugg = null; autoP = null; for (const k in camCache) delete camCache[k]; render(); autosaveSoon && autosaveSoon();
  toast(`Cleared every point${angleOnly && (S.cuts || []).length ? ' in this camera angle' : ''} — calibration, ball, measure clicks and timing. Undo brings them back.`); }
$('clrAll').onclick = () => { if (!vw) return; const multi = (S.cuts || []).length > 0; const p = $('clrPop'); p.hidden = false; $('clrAng').hidden = !multi; const r = $('clrAll').getBoundingClientRect(); p.style.left = Math.min(innerWidth - 280, r.left) + 'px'; p.style.top = (r.bottom + 6) + 'px'; };
$('clrAllGo').onclick = () => { $('clrPop').hidden = true; clearAll(false); }; $('clrAng').onclick = () => { $('clrPop').hidden = true; clearAll(true); }; $('clrNo').onclick = () => $('clrPop').hidden = true;
$('undo').onclick = () => { const h = hist.pop(); if (!h) return; const v = S.video; S = JSON.parse(h); S.video = v; render(); };
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const key = e.key.toLowerCase(), plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  const setEv = k => { if (!SRC) return; const b = document.querySelector(`[data-set="${k}"]`); if (b) b.click(); else toast('No ' + k + ' time for this kick type'); };
  if (plain && e.key === ' ') { e.preventDefault(); $('play').click(); return; }
  if (plain && ['1', '2', '3'].includes(key)) { setMode(['cal', 'ball', 'mark'][+key - 1]); return; }
  if (plain && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); delPoint(); return; }
  if (doubt && doubt.f === cur && e.key === 'Enter') { e.preventDefault(); resolveDoubt(); return; }
  if (autoP && autoP.f === cur) { if (e.key === 'Enter') { e.preventDefault(); autoAccept(); return; } if (plain && (e.key === ',' || e.key === '.')) { autoShift(e.key === '.' ? 1 : -1); return; } if (plain && key === 'r') { autoReverse(); return; } }
  if (plain && key === 'a') { autoCal(); return; }
  if (sugg && sugg.f === cur && e.key === 'Enter') { e.preventDefault(); acceptSugg(); return; }
  if (plain && key === 'g') { suggest(); return; }
  if (doubt && doubt.f === cur && doubt.kind === 'ball' && plain && key === 'v') { const pb = prevBall(cur + 1); seek(cur + 1).then(() => { const c = pb ? findBall(cur, pb) : null; setDoubt({ kind: 'ball', f: cur, cand: c, why: 'skipped a frame you couldn\'t see — check this one' }); }); return; }
  if (plain && key === 'x') { clearAuto(); return; }
  if (plain && key === 'n' && mode === 'mark' && $('markSel').value === 'skel') { const nj = nextJoint(cur); if (nj) { push(); S.skel = S.skel || {}; const sk = S.skel[cur] = S.skel[cur] || {}; (sk._skip = sk._skip || []).push(nj[0]); render(); } return; }
  if (plain && key === 't') { if (!$('track').hidden) $('track').click(); return; }
  if (plain && key === 'n') { if (mode === 'cal') $('numBtn').click(); return; }
  if (plain && key === 'f') { if (!$('follow').hidden) $('follow').click(); return; }
  if (plain && e.key === '[') { $('trimA').click(); return; } if (plain && e.key === ']') { $('trimB').click(); return; }
  if (plain && key === 's') { setEv('snap'); return; } if (plain && key === 'h') { setEv('catch'); return; } if (plain && key === 'k') { setEv('contact'); return; } if (plain && key === 'l') { setEv('land'); return; }
  if (e.key === 'ArrowRight') { e.preventDefault(); step(e.shiftKey ? 5 : 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(e.shiftKey ? -5 : -1); }
  else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); $('undo').click(); } else if (e.key === 'Escape') { if (doubt || sugg || autoP) { doubt = null; sugg = null; autoP = null; render(); } $('pop').hidden = true; tracking = false; }
});

// ---------- tracking ----------
const off = document.createElement('canvas'), octx = off.getContext('2d', { willReadFrequently: true });
function gray() { off.width = vw; off.height = vh; octx.drawImage(img || vid, 0, 0); const d = octx.getImageData(0, 0, vw, vh).data, g = new Float32Array(vw * vh); for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]; return g; }
function patch(g, x, y, r) { x = Math.round(x); y = Math.round(y); const n = 2 * r + 1, p = new Float32Array(n * n); let m = 0; for (let j = -r, k = 0; j <= r; j++) for (let i = -r; i <= r; i++, k++) { const xx = Math.min(vw - 1, Math.max(0, x + i)), yy = Math.min(vh - 1, Math.max(0, y + j)); p[k] = g[yy * vw + xx]; m += p[k]; } m /= p.length; let s = 0; for (let k = 0; k < p.length; k++) { p[k] -= m; s += p[k] * p[k]; } return { p, r, s: Math.sqrt(s) || 1 }; }
function clampG(g, cx, cy, R, dark) {
  const xs = [], x0 = Math.max(0, Math.round(cx - R)), x1 = Math.min(vw - 1, Math.round(cx + R)), y0 = Math.max(0, Math.round(cy - R)), y1 = Math.min(vh - 1, Math.round(cy + R));
  for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) xs.push(g[y * vw + x]);
  xs.sort((a, b) => a - b); const med = xs[xs.length >> 1] || 0, out = new Float32Array(g.length);
  if (dark) { const hi = med + 6; for (let i = 0; i < g.length; i++) out[i] = g[i] > hi ? hi : g[i]; } else { const lo = med - 6; for (let i = 0; i < g.length; i++) out[i] = g[i] < lo ? lo : g[i]; }
  return out;
}
function blobT(r, sig) { const n = 2 * r + 1, p = new Float32Array(n * n); let m = 0; for (let j = -r, k = 0; j <= r; j++) for (let i = -r; i <= r; i++, k++) { p[k] = -Math.exp(-(i * i + j * j) / (2 * sig * sig)); m += p[k]; } m /= p.length; let s = 0; for (let k = 0; k < p.length; k++) { p[k] -= m; s += p[k] * p[k]; } return { p, r, s: Math.sqrt(s) }; }
// best match for one or more templates near (cx,cy); prefers spots close to the prediction
function nccAt(g, T, x, y) {
  if (T.st > 1) return nccAtS(g, T, x, y);
  const r = T.r, n = 2 * r + 1; if (x - r < 0 || y - r < 0 || x + r >= vw || y + r >= vh) return -1;
  let m = 0; for (let j = -r; j <= r; j++) { const o = (y + j) * vw + x - r; for (let i = 0; i < n; i++) m += g[o + i]; } m /= n * n;
  let den = 0, num = 0; for (let j = -r, k = 0; j <= r; j++) { const o = (y + j) * vw + x - r; for (let i = 0; i < n; i++, k++) { const v = g[o + i] - m; den += v * v; num += v * T.p[k]; } }
  return num / ((Math.sqrt(den) || 1) * T.s);
}
// best match for one or more templates near (cx,cy); prefers spots close to the prediction; sub-pixel refined
// a big template (a yard number up close) is sampled every st pixels so it covers the whole number without costing more
function nccAtS(g, T, x, y) { const r = T.r, st = T.st, n = 2 * r + 1, e = r * st; if (x - e < 0 || y - e < 0 || x + e >= vw || y + e >= vh) return -1;
  let m = 0; for (let j = -r; j <= r; j++) { const o = (y + j * st) * vw + x; for (let i = -r; i <= r; i++) m += g[o + i * st]; } m /= n * n;
  let den = 0, num = 0, k = 0; for (let j = -r; j <= r; j++) { const o = (y + j * st) * vw + x; for (let i = -r; i <= r; i++, k++) { const v = g[o + i * st] - m; den += v * v; num += v * T.p[k]; } }
  return num / ((Math.sqrt(den) || 1) * T.s); }
function matchS(g, T, cx, cy, R, lam = 0.003) { const st = T.st || 1; if (st === 1) return match(g, T, cx, cy, R, lam);
  let best = { x: Math.round(cx), y: Math.round(cy), score: -1, val: -1e9 }; const x0 = Math.round(cx), y0 = Math.round(cy);
  const tryAt = (x, y) => { const sc = nccAtS(g, T, x, y), val = sc - lam * Math.hypot(x - cx, y - cy); if (val > best.val) best = { x, y, score: sc, val }; };
  for (let y = y0 - R; y <= y0 + R; y += st) for (let x = x0 - R; x <= x0 + R; x += st) tryAt(x, y);
  const bx = best.x, by = best.y; for (let y = by - st + 1; y <= by + st - 1; y++) for (let x = bx - st + 1; x <= bx + st - 1; x++) tryAt(x, y);
  return best; }
function match(g, Ts, cx, cy, R, lam = 0.004) {
  if (!Array.isArray(Ts)) Ts = [Ts];
  let best = { x: cx, y: cy, score: -1, val: -1e9, t: 0 };
  for (let y = Math.round(cy) - R; y <= Math.round(cy) + R; y++) for (let x = Math.round(cx) - R; x <= Math.round(cx) + R; x++) {
    let sc = -1, ti = 0; for (let t = 0; t < Ts.length; t++) { const v = nccAt(g, Ts[t], x, y); if (v > sc) { sc = v; ti = t; } }
    const val = sc - lam * Math.hypot(x - cx, y - cy);
    if (val > best.val) best = { x, y, score: sc, val, t: ti };
  }
  if (best.score > 0) { const T = Ts[best.t], c = best.score, sub = (a, b) => { const d = a + b - 2 * c; return d < 0 ? Math.max(-0.5, Math.min(0.5, (a - b) / (2 * d))) : 0; };
    best.x += sub(nccAt(g, T, best.x - 1, best.y), nccAt(g, T, best.x + 1, best.y)); best.y += sub(nccAt(g, T, best.x | 0, best.y - 1), nccAt(g, T, best.x | 0, best.y + 1)); }
  return best;
}
// camera motion between two frames: block matching on a grid of large patches, robust similarity fit (zoom + shift)
// where to measure camera motion: spots with detail in two directions (hash marks, numbers, where lines cross) — plain turf and the middle of a long line can't show which way the picture slid
function goodSpots(g, r) { const cand = [], nx = 18, ny = 10, w = 16;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const cx = Math.round(vw * (i + 0.5) / nx), cy = Math.round(vh * (j + 0.5) / ny); if (cx - r - 2 < 0 || cy - r - 2 < 0 || cx + r + 2 >= vw || cy + r + 2 >= vh) continue;
    let a = 0, b = 0, c = 0; for (let y = cy - w; y <= cy + w; y += 2) for (let x = cx - w; x <= cx + w; x += 2) { const k = y * vw + x, gx = g[k + 1] - g[k - 1], gy = g[k + vw] - g[k - vw]; a += gx * gx; b += gx * gy; c += gy * gy; }
    const n = (w + 1) * (w + 1), mn = ((a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b)) / n; cand.push([cx, cy, mn]); }
  cand.sort((p, q) => q[2] - p[2]); return cand.filter(c => c[2] > 3).slice(0, 36).map(c => [c[0], c[1]]); }
function camMotion(g0, g1, guess) { return camMotionFull(g0, g1, guess); }
function camMotionFull(g0, g1, guess) {
  // guess: a predicted motion (from the last frames) or just a shift
  const Hg = guess && guess.H, r = 22, R = Hg ? 10 : Math.round(Math.hypot(guess[0], guess[1]) * 0.5) + 14, obs = [];
  for (const [x, y] of goodSpots(g0, r)) {
    const T = patch(g0, x, y, r); if (T.s / (2 * r + 1) < 2.5) continue; // too plain to lock onto
    const pg = Hg ? KM.ap(Hg, x, y) : [x + guess[0], y + guess[1]], m = match(g1, T, pg[0], pg[1], R, 0.002); if (m.score > 0.6) obs.push({ x, y, dx: m.x - x, dy: m.y - y });
  }
  // little detail on screen (plain turf): fall back to the shared shift of whatever patches did lock on
  const shiftOnly = list => { if (list.length < 2) return null; const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1]; const dx = med(list.map(o => o.dx)), dy = med(list.map(o => o.dy)); if (list.filter(o => Math.hypot(o.dx - dx, o.dy - dy) < 2).length < 2) return null; return { H: [1, 0, dx, 0, 1, dy, 0, 0, 1], tx: dx, ty: dy, rough: true, n: list.filter(o => Math.hypot(o.dx - dx, o.dy - dy) < 2).length }; };
  if (obs.length < 5) return shiftOnly(obs);
  // full homography between the frames (a panning camera turns, so the picture shifts with perspective), dropping blocks on moving players
  let use = obs, H = null;
  for (let it = 0; it < 4; it++) {
    H = KM.homog(use.map(o => [o.x, o.y]), use.map(o => [o.x + o.dx, o.y + o.dy])); if (!H) return null;
    const res = use.map(o => { const q = KM.ap(H, o.x, o.y); return Math.hypot(q[0] - o.x - o.dx, q[1] - o.y - o.dy); });
    const keep = use.filter((o, i) => res[i] < 2); if (keep.length === use.length) break; if (keep.length < 5) return shiftOnly(use); use = keep;
  }
  const c = KM.ap(H, vw / 2, vh / 2); return { H, tx: c[0] - vw / 2, ty: c[1] - vh / 2, n: use.length };
}
// ---------- pause when unsure, and a memory that learns from your fixes ----------
let doubt = null; // { kind: 'ball' | 'field', f, cand, why, tasks }
const cornerMove = mv => Math.max(...[[0, 0], [vw, 0], [0, vh], [vw, vh]].map(([x, y]) => { const q = KM.ap(mv.H, x, y); return Math.hypot(q[0] - x, q[1] - y); }));
function fieldDoubt(mv) { if (!mv) return 'the field lines could not be followed here'; const c = cornerMove(mv); if (c < 0.8) return null; if (mv.rough && (mv.n || 0) < 3) return `the camera moved and only ${mv.n || 'a couple of'} patches of the field could be matched`; if (!mv.rough && (mv.n || 99) < 6) return `only ${mv.n} patches of the field matched`; if (Math.hypot(mv.tx, mv.ty) > 70) return 'the picture jumped'; return null; }
const LEARN = 'kftLearn';
function learnGet() { try { return JSON.parse(localStorage.getItem(LEARN) || '{}'); } catch { return {}; } }
function learnPut(L) { try { localStorage.setItem(LEARN, JSON.stringify(L)); } catch {} }
const encP = p => { let n = 0; for (const v of p) n += v * v; n = Math.sqrt(n) || 1; return Array.from(p, v => Math.round(v / n * 1000)); };
function learn(kind, x, y, extra) { if (!vw) return; const r = kind === 'field' ? 8 : 5, g = gray(), T = patch(g, x, y, r); const L = learnGet(); (L[kind] = L[kind] || []).push({ p: encP(T.p), r, ...(extra || {}), t: Date.now() }); if (L[kind].length > 300) L[kind] = L[kind].slice(-300); learnPut(L); }
const decP = q => { const p = new Float32Array(q.p.length); for (let i = 0; i < p.length; i++) p[i] = q.p[i] / 1000; return { p, s: 1, r: q.r }; };
function learnedT(kind, n = 8, near) { const L = (learnGet()[kind] || []).slice(-80); if (!L.length) return []; let T = L.map(decP); if (near) T.sort((a, b) => { let sa = 0, sb = 0; for (let i = 0; i < near.p.length && i < a.p.length; i++) { sa += a.p[i] * near.p[i]; sb += b.p[i] * near.p[i]; } return sb - sa; }); return T.slice(-n).reverse().slice(0, n); }
const learnedCount = kind => (learnGet()[kind] || []).length;
// look for something we've learned (ball, snap ball, field marks) in a window, best few spots
function findLearned(kind, cx, cy, R, k = 3) { const Ts = learnedT(kind, 10); if (!Ts.length) return []; const g = gray(), out = []; const step = R > 60 ? 2 : 1;
  for (let y = Math.round(cy - R); y <= cy + R; y += step) for (let x = Math.round(cx - R); x <= cx + R; x += step) { let sc = -1; for (const T of Ts) { const v = nccAt(g, T, x, y); if (v > sc) sc = v; } if (sc > 0.55) out.push({ x, y, sc }); }
  out.sort((a, b) => b.sc - a.sc); const pick = []; for (const o of out) { if (pick.every(q => Math.hypot(q.x - o.x, q.y - o.y) > 10)) pick.push(o); if (pick.length >= k) break; } return pick; }
function setDoubt(d) { doubt = d; if (d) { setMode(d.kind === 'field' ? 'cal' : 'ball'); render(); toast(`Paused at frame ${d.f}: ${d.why}. ${d.kind === 'ball' ? (d.cand ? 'Enter if the orange ring is the ball, or click the ball — then Enter to keep going. V = can\'t see it.' : 'Click the ball, then Enter to keep going. V = can\'t see it.') : 'Drag the light-blue points onto their lines (or press Enter if they already sit right) to keep going.'}`); } }
async function resolveDoubt(accept) {
  const d = doubt; if (!d || d.f !== cur) return; const fr = S.frames[cur] = S.frames[cur] || {};
  if (d.kind === 'ball') { if (!fr.ball || fr.ball.auto) { if (!d.cand) { toast('Click the ball first (or V if you can\'t see it)'); return; } push(); fr.ball = { px: d.cand[0], py: d.cand[1] }; } learn('ball', fr.ball.px, fr.ball.py); doubt = null; render(); if (d.resume === 'follow') { followCam(null, false, d.tasks); return; } $('track').onclick(); return; }
  if (!manual(cur)) { const gh = ghostCal(); if (gh.length < 4) { toast('Calibrate this frame (4 points) first'); return; } push(); fr.cal = gh.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y, inh: true })); delete fr.noCal; }
  frameCal(cur).forEach(p => { if (!p.inh) learn('field', p.px, p.py, { X: p.X, Y: p.Y }); });
  doubt = null; for (const k in camCache) delete camCache[k]; render();
  if (d.resume === 'follow') followCam(null, false, d.tasks); else if (fr.ball) $('track').onclick(); else { const b = prevBall(cur); if (b) { const c = findBall(cur, b); setDoubt({ kind: 'ball', f: cur, cand: c, why: 'field fixed — confirm the ball on this frame' }); } else render(); }
}
function prevBall(f) { const g = seg(f); const ks = []; for (let k = f - 1; k >= Math.max(0, f - 8) && seg(k) === g; k--) if (S.frames[k] && S.frames[k].ball) ks.push(k); if (!ks.length) return null; const a = S.frames[ks[0]].ball, b = ks[1] != null ? S.frames[ks[1]].ball : null, n = f - ks[0]; const v = b ? [(a.px - b.px) / (ks[0] - ks[1]), (a.py - b.py) / (ks[0] - ks[1])] : [0, 0]; return { px: a.px + v[0] * n, py: a.py + v[1] * n, v }; }
function findBall(f, pred) { const g = gray(), R = Math.max(18, Math.hypot(pred.v[0], pred.v[1]) + 14); const Ts = [blobT(5, 1.6), ...learnedT('ball', 6)]; const neg = blobT(5, 1.6); neg.p.forEach((v, i) => neg.p[i] = -v); Ts.push(neg); const m = match(g, Ts, pred.px, pred.py, Math.round(R)); return m.score > 0.45 ? [m.x, m.y] : [pred.px, pred.py]; }
// suggestions from what's been learned (G): field marks in Calibrate, the ball in Ball, the snap ball in Measure — Enter confirms
let sugg = null; // { f, kind, pts: [{x, y, X, Y, sc}] }
function coarseFind(Ts, step = 4, k = 6, minSc = 0.62) { const g = gray(), out = []; const r = Ts[0].r;
  for (let y = r + 2; y < vh - r - 2; y += step) for (let x = r + 2; x < vw - r - 2; x += step) { let sc = -1; for (const T of Ts) { const v = nccAt(g, T, x, y); if (v > sc) sc = v; } if (sc > minSc - 0.08) out.push({ x, y, sc }); }
  out.sort((a, b) => b.sc - a.sc); const pick = []; for (const o of out) { if (pick.every(q => Math.hypot(q.x - o.x, q.y - o.y) > 14)) { const m = match(g, Ts, o.x, o.y, step); if (m.score >= minSc) pick.push({ x: m.x, y: m.y, sc: m.score }); } if (pick.length >= k) break; } return pick; }
async function suggest() {
  if (!vw) return; const fr = S.frames[cur] || {};
  if (mode === 'cal') { const Ts = learnedT('field', 12); if (!Ts.length) { toast('Nothing learned yet — calibrate a few frames and it learns what the hash marks and numbers look like'); return; }
    const cam = camAt(cur), gh = ghostCal(), H = cam && cam.H ? cam.H : gh.length >= 4 ? hOf(gh) : null, g = gray(), pts = [];
    if (H) { for (let X = 0; X <= 110; X += 5) for (const Y of [0, 20, 33.333, 53.333]) { if ((Y === 20 || Y === 33.333) && (X < 5 || X > 95)) continue; if ((Y === 0 || Y === 53.333) && X > 100) continue; const q = KM.ap(H, X, Y); if (!(q[0] > 14 && q[1] > 14 && q[0] < vw - 14 && q[1] < vh - 14)) continue; const m = match(g, Ts, q[0], q[1], 14); if (m.score > 0.7) pts.push({ x: m.x, y: m.y, X, Y, sc: m.score }); } }
    else coarseFind(Ts.slice(0, 5), 4, 8).forEach(o => pts.push({ ...o, X: null, Y: null }));
    sugg = { f: cur, kind: 'field', pts }; render(); toast(pts.length ? (H ? `Found ${pts.length} marks it recognizes, labeled from the current camera — Enter to use them as this frame's calibration, or drag/Delete any that are wrong after` : `Found ${pts.length} spots that look like marks it has learned — click one to label it (the click snaps to it)`) : 'Didn\'t find any marks it recognizes on this frame'); return; }
  if (mode === 'ball') { const Ts = learnedT('ball', 10); const pb = prevBall(cur); let pts = [];
    if (pb) { const c = findBall(cur, pb); pts = [{ x: c[0], y: c[1], sc: 1 }]; } else if (Ts.length) pts = coarseFind(Ts, 3, 3, 0.7); else { toast('Nothing learned yet — click the ball on a few frames and it learns what it looks like'); return; }
    sugg = { f: cur, kind: 'ball', pts }; render(); toast(pts.length ? 'Enter = the first orange ring is the ball (or click the right one)' : 'Didn\'t find a ball it recognizes'); return; }
  if (mode === 'mark' && $('markSel').value === 'snapBall') { const Ts = learnedT('snap', 10); if (!Ts.length) { toast('Nothing learned yet — mark the snap ball on a few kicks and it learns it'); return; }
    const cam = camAt(cur); let pts = []; if (cam && cam.H) { const q = KM.ap(cam.H, losX(), hashY()); pts = findLearned('snap', q[0], q[1], 60, 3); } else pts = coarseFind(Ts, 3, 3, 0.7);
    sugg = { f: cur, kind: 'snap', pts }; render(); toast(pts.length ? 'Enter = the first orange ring is the ball before the snap (or click the right one)' : 'Didn\'t find it'); return; }
  toast('G suggests field marks (Calibrate), the ball (Ball) or the snap ball (Measure → Ball on the ground before the snap)');
}
function acceptSugg() { const sg = sugg; if (!sg || sg.f !== cur || !sg.pts.length) return false; const fr = S.frames[cur] = S.frames[cur] || {}; push();
  if (sg.kind === 'field') { const lab = sg.pts.filter(p => p.X != null); if (lab.length < 4) { hist.pop(); toast('Need 4 labeled marks — click the rings to label them'); return true; } const old = fr.cal && fr.cal.length >= 4 ? fr.cal.map(p => ({ ...p })) : ghostCal(); fr.cal = lab.map(p => ({ px: p.x, py: p.y, X: p.X, Y: p.Y })); delete fr.noCal; lab.forEach(p => learn('field', p.x, p.y, { X: p.X, Y: p.Y })); if (old && old.length >= 4) spreadFix(cur, old, fr.cal); toast(`Calibrated frame ${cur} from ${lab.length} recognized marks — check the grid`); }
  if (sg.kind === 'ball') { fr.ball = { px: sg.pts[0].x, py: sg.pts[0].y }; learn('ball', fr.ball.px, fr.ball.py); }
  if (sg.kind === 'snap') { S.marks.snapBall = { f: cur, px: sg.pts[0].x, py: sg.pts[0].y }; learn('snap', sg.pts[0].x, sg.pts[0].y); fillMarks(); }
  sugg = null; for (const k in camCache) delete camCache[k]; render(); return true; }

// ---------- auto-calibrate: find the yard lines and hash marks, label them, you confirm ----------
let autoP = null; // { f, rows, lines, X0, s, pts, H, err }
function fieldScan() {
  const sc = Math.min(1, 640 / vw), w = Math.round(vw * sc), h = Math.round(vh * sc), c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(img || vid, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, N = w * h, lum = new Float32Array(N), green = new Uint8Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) { const r = d[j], g = d[j + 1], b = d[j + 2]; lum[i] = 0.299 * r + 0.587 * g + 0.114 * b; green[i] = g > r + 8 && g > b + 4 ? 1 : 0; }
  // grass nearby (box filter of the green mask)
  const R = 5, ii = new Int32Array((w + 1) * (h + 1)); for (let y = 0; y < h; y++) { let s = 0; for (let xx = 0; xx < w; xx++) { s += green[y * w + xx]; ii[(y + 1) * (w + 1) + xx + 1] = ii[y * (w + 1) + xx + 1] + s; } }
  const box = (x0, y0, x1, y1) => { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w, x1); y1 = Math.min(h, y1); return ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0]; };
  // paint: bright, not coloured, brighter than the grass right around it
  const gl = []; for (let i = 0; i < N; i += 7) if (green[i]) gl.push(lum[i]); gl.sort((a, b) => a - b); const gmed = gl.length ? gl[gl.length >> 1] : 90;
  const white = new Uint8Array(N); let nW = 0;
  for (let y = 1; y < h - 1; y++) for (let xx = 1; xx < w - 1; xx++) { const i = y * w + xx, j = i * 4, r = d[j], g = d[j + 1], b = d[j + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (lum[i] > gmed + 45 && mx - mn < 70 && box(xx - R, y - R, xx + R + 1, y + R + 1) > (2 * R + 1) ** 2 * 0.35) { white[i] = 1; nW++; } }
  return { w, h, sc, lum, white, green, nW };
}
function houghLines(F) {
  const { w, h, white } = F, NT = 360, diag = Math.ceil(Math.hypot(w, h)), NR = 2 * diag + 1, acc = new Int32Array(NT * NR), cs = [], sn = [];
  for (let t = 0; t < NT; t++) { const a = t * Math.PI / NT; cs.push(Math.cos(a)); sn.push(Math.sin(a)); }
  const step = F.nW > 60000 ? 2 : 1; let k = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (white[y * w + x] && (k++ % step === 0)) for (let t = 0; t < NT; t++) acc[t * NR + Math.round(x * cs[t] + y * sn[t]) + diag]++;
  const peaks = []; const minV = Math.max(25, Math.min(w, h) * 0.12 / step);
  for (let t = 0; t < NT; t++) for (let r = 1; r < NR - 1; r++) { const v = acc[t * NR + r]; if (v < minV) continue; let isMax = true;
    for (let dt = -4; dt <= 4 && isMax; dt++) for (let dr = -4; dr <= 4; dr++) { if (!dt && !dr) continue; const tt = (t + dt + NT) % NT, rr = dt + t < 0 || dt + t >= NT ? NR - 1 - (r + dr) : r + dr; if (rr < 0 || rr >= NR) continue; if (acc[tt * NR + rr] > v) { isMax = false; break; } } if (isMax) peaks.push({ t, r: r - diag, v }); }
  peaks.sort((a, b) => b.v - a.v);
  const out = []; for (const p of peaks) { if (out.length >= 40) break; const a = p.t * Math.PI / NT, L = { c: Math.cos(a), s: Math.sin(a), r: p.r, v: p.v, a };
    // support: how much of the line is painted, along its longest stretch
    let run = 0, best = 0, tot = 0, gap = 0; const n = Math.max(w, h); for (let u = -n; u <= n; u += 1) { const px = L.c * L.r - L.s * u, py = L.s * L.r + L.c * u, xi = Math.round(px), yi = Math.round(py); if (xi < 1 || yi < 1 || xi >= w - 1 || yi >= h - 1) continue;
      const on = white[yi * w + xi] || white[yi * w + xi + 1] || white[yi * w + xi - 1] || white[(yi + 1) * w + xi] || white[(yi - 1) * w + xi]; if (on) { run += 1 + gap; gap = 0; tot++; } else if (++gap > 6) { run = 0; gap = 0; } if (run > best) best = run; }
    L.len = best; L.tot = tot; if (best > Math.min(w, h) * 0.18 && !out.some(q => Math.abs(q.c * L.c + q.s * L.s) > 0.9994 && Math.abs(q.r - L.r * Math.sign(q.c * L.c + q.s * L.s)) < 5)) out.push(L); }
  return out;
}
const hl = L => [L.c, L.s, -L.r];
const lineX = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function vpFamily(lines) { // largest set of lines through one vanishing point (or parallel)
  let best = [], n = lines.length; const passes = (L, v) => { const mx = L.c * L.r, my = L.s * L.r, dir = [-L.s, L.c]; let tx, ty; if (Math.abs(v[2]) < 1e-9 * (Math.abs(v[0]) + Math.abs(v[1]))) { tx = v[0]; ty = v[1]; } else { tx = v[0] / v[2] - mx; ty = v[1] / v[2] - my; } const tl = Math.hypot(tx, ty) || 1; return Math.abs((dir[0] * ty - dir[1] * tx) / tl) < 0.03; };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const v = lineX(hl(lines[i]), hl(lines[j])); const inl = lines.filter(L => passes(L, v)); if (inl.reduce((a, L) => a + L.len, 0) > best.reduce((a, L) => a + L.len, 0) && inl.length >= best.length) best = inl; }
  return best; }
function hashRows(F, yl) { // rows of short painted dashes, running across the yard lines
  const { w, h, white } = F, lab = new Int32Array(w * h), comps = []; let id = 0; const stack = [];
  for (let s0 = 0; s0 < w * h; s0++) { if (!white[s0] || lab[s0]) continue; id++; let n = 0, sx = 0, sy = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1; stack.push(s0); lab[s0] = id;
    while (stack.length) { const p = stack.pop(), x = p % w, y = (p / w) | 0; n++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (n > 400) continue;
      for (const q of [p - 1, p + 1, p - w, p + w]) if (q >= 0 && q < w * h && white[q] && !lab[q]) { lab[q] = id; stack.push(q); } }
    const ext = Math.max(x1 - x0, y1 - y0) + 1; if (n >= 3 && n <= 120 && ext <= 30) comps.push({ x: sx / n, y: sy / n, n }); }
  // drop dashes sitting on a yard line
  const dl = (L, p) => Math.abs(L.c * p.x + L.s * p.y - L.r); const cand = comps.filter(p => yl.every(L => dl(L, p) > 3));
  const rows = []; let pool = cand.slice();
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let k = 0; k < 3 && pool.length >= 5; k++) { let best = null;
    for (let it = 0; it < 600; it++) { const a = pool[(rnd() * pool.length) | 0], b = pool[(rnd() * pool.length) | 0]; if (a === b) continue; const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy); if (L < 20) continue; const c = -dy / L, s = dx / L, r = c * a.x + s * a.y;
      // must cross the yard lines, not run along them
      if (yl.length && yl.some(Y => Math.abs(Y.c * c + Y.s * s) > 0.95)) continue; const inl = pool.filter(p => Math.abs(c * p.x + s * p.y - r) < 2.2); if (!best || inl.length > best.inl.length) best = { c, s, r, inl }; }
    if (!best || best.inl.length < 5) break; // refit
    const n = best.inl.length, mx = best.inl.reduce((a, p) => a + p.x, 0) / n, my = best.inl.reduce((a, p) => a + p.y, 0) / n; let sxx = 0, sxy = 0, syy = 0; best.inl.forEach(p => { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); syy += (p.y - my) ** 2; }); const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), dx = Math.cos(ang), dy = Math.sin(ang);
    const row = { c: -dy, s: dx, r: -dy * mx + dx * my, dashes: best.inl }; rows.push(row); pool = pool.filter(p => !best.inl.includes(p)); }
  return rows;
}
// homography from point matches plus yard-line matches (image line ↔ field line X = const); least squares, normalized
function homogPL(pts, lines) {
  const all = pts.map(p => [p.px, p.py]); lines.forEach(l => all.push(...l.seg)); const mx = all.reduce((a, p) => a + p[0], 0) / all.length, my = all.reduce((a, p) => a + p[1], 0) / all.length, sd = Math.sqrt(all.reduce((a, p) => a + (p[0] - mx) ** 2 + (p[1] - my) ** 2, 0) / all.length) / Math.SQRT2 || 1;
  const fX = [...pts.map(p => p.X), ...lines.map(l => l.X)], fY = pts.map(p => p.Y), fmx = fX.reduce((a, v) => a + v, 0) / fX.length, fmy = fY.length ? fY.reduce((a, v) => a + v, 0) / fY.length : 26.667, fsd = 15;
  const A = [], bb = []; const row = (r, v) => { A.push(r); bb.push(v); };
  pts.forEach(p => { const X = (p.X - fmx) / fsd, Y = (p.Y - fmy) / fsd, u = (p.px - mx) / sd, v = (p.py - my) / sd;
    row([X, Y, 1, 0, 0, 0, -u * X, -u * Y], u); row([0, 0, 0, X, Y, 1, -v * X, -v * Y], v); });
  lines.forEach(l => { // image line through two points (normalized), field line X = l.X
    const p1 = [(l.seg[0][0] - mx) / sd, (l.seg[0][1] - my) / sd], p2 = [(l.seg[1][0] - mx) / sd, (l.seg[1][1] - my) / sd]; let a = p1[1] - p2[1], b = p2[0] - p1[0], c = p1[0] * p2[1] - p2[0] * p1[1]; const n = Math.hypot(a, b) || 1; a /= n; b /= n; c /= n; const X = (l.X - fmx) / fsd, w = 2;
    // Y coefficient: a h2 + b h5 + c h8 = 0 ; constant: a(h1 X + h3) + b(h4 X + h6) + c(h7 X + 1) = 0
    row([0, a * w, 0, 0, b * w, 0, 0, c * w], 0); row([a * X * w, 0, a * w, b * X * w, 0, b * w, c * X * w, 0], -c * w); });
  // normal equations
  const n = 8, M = Array.from({ length: n }, () => new Float64Array(n + 1)); A.forEach((r, k) => { for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) M[i][j] += r[i] * r[j]; M[i][n] += r[i] * bb[k]; } });
  for (let i = 0; i < n; i++) { let pv = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[pv][i])) pv = k; [M[i], M[pv]] = [M[pv], M[i]]; if (Math.abs(M[i][i]) < 1e-12) return null; for (let k = 0; k < n; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; } }
  const h = Array.from({ length: n }, (_, i) => M[i][n] / M[i][i]); const Hn = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  // undo normalization: H = Ti^-1 * Hn * Tf
  const Ti = [1 / sd, 0, -mx / sd, 0, 1 / sd, -my / sd, 0, 0, 1], Tf = [1 / fsd, 0, -fmx / fsd, 0, 1 / fsd, -fmy / fsd, 0, 0, 1];
  const H = KM.mul(KM.mul(KM.inv(Ti), Hn), Tf); return H.map(v => v / H[8]); }
const orientOK = (H, X, Y) => { const a = KM.ap(H, X, Y), bx = KM.ap(H, X + 0.5, Y), by = KM.ap(H, X, Y + 0.5); return (bx[0] - a[0]) * (by[1] - a[1]) - (bx[1] - a[1]) * (by[0] - a[0]) > 0; };
function rowLattice(row, yl, F, ref) { // index every 1-yard mark along a hash row; yard lines must land on every 5th
  let dirR = [row.s, -row.c]; if (ref && dirR[0] * ref[0] + dirR[1] * ref[1] < 0) dirR = [-dirR[0], -dirR[1]]; const along = p => p[0] * dirR[0] + p[1] * dirR[1];
  const inter = L => { const p = lineX(hl(L), hl(row)); if (Math.abs(p[2]) < 1e-9) return null; const q = [p[0] / p[2], p[1] / p[2]]; return q[0] > -2 && q[1] > -2 && q[0] < F.w + 2 && q[1] < F.h + 2 ? q : null; };
  let marks = row.dashes.map(q => ({ t: along([q.x, q.y]), p: [q.x, q.y], dash: true }));
  yl.forEach(L => { const q = inter(L); if (q) marks.push({ t: along(q), p: q, L, w: L.len }); });
  marks.sort((a, b) => a.t - b.t); if (marks.length < 5) return null;
  // local spacing from the dashes
  const dsh = marks.filter(m => m.dash); const gaps = []; for (let i = 1; i < dsh.length; i++) gaps.push(dsh[i].t - dsh[i - 1].t); if (gaps.length < 3) return null;
  const sorted = gaps.slice().sort((a, b) => a - b); let sp0 = sorted[Math.floor(sorted.length * 0.3)];
  const spAt = t => { const near = dsh.map((m, i) => i ? { t: (m.t + dsh[i - 1].t) / 2, g: m.t - dsh[i - 1].t } : null).filter(x => x && x.g > sp0 * 0.6 && x.g < sp0 * 1.6).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t)).slice(0, 4).map(x => x.g).sort((a, b) => a - b); return near.length ? near[near.length >> 1] : sp0; };
  // merge marks closer than half a yard (a yard line drawn over its hash, duplicate lines)
  const merged = []; for (const m of marks) { const last = merged[merged.length - 1]; if (last && m.t - last.t < 0.45 * spAt(m.t)) { if (m.L && (!last.L || m.w > last.w)) { last.L = m.L; last.w = m.w; last.p = m.p; last.t = m.t; } continue; } merged.push({ ...m }); }
  let idx = 0, bad = 0; merged[0].i = 0; for (let k = 1; k < merged.length; k++) { const g = (merged[k].t - merged[k - 1].t) / spAt((merged[k].t + merged[k - 1].t) / 2), n = Math.max(1, Math.round(g)); if (Math.abs(g - n) > 0.3) bad++; idx += n; merged[k].i = idx; }
  if (bad > merged.length * 0.35) return null;
  const withL = merged.filter(m => m.L); if (!withL.length) return null; const cnt = [0, 0, 0, 0, 0]; withL.forEach(m => cnt[((m.i % 5) + 5) % 5] += m.w); const res = cnt.indexOf(Math.max(...cnt));
  let goal = null; const inImg = t => { const k = t - along([0, 0]); const p0 = [row.c * row.r, row.s * row.r], q = [p0[0] + dirR[0] * (t - along(p0)), p0[1] + dirR[1] * (t - along(p0))]; return q[0] > 4 && q[1] > 4 && q[0] < F.w - 4 && q[1] < F.h - 4; };
  const lines5 = merged.filter(m => m.L && ((m.i - res) % 5 + 5) % 5 === 0);
  for (const [m, dir] of [[lines5[0], -1], [lines5[lines5.length - 1], 1]]) { if (!m) continue; const sp = spAt(m.t), beyond = merged.filter(q => q.dash && (q.t - m.t) * dir > 0.4 * sp && (q.t - m.t) * dir < 3.5 * sp).length, inside = merged.filter(q => q.dash && (m.t - q.t) * dir > 0.4 * sp && (m.t - q.t) * dir < 4.5 * sp).length;
    if (!beyond && inside >= 3 && inImg(m.t + dir * 2.5 * sp)) goal = { m, dir }; }
  return { marks: merged, res, along, n: merged.length, bad, goal };
}
function autoDetect() {
  if (!vw) return null; const F = fieldScan(); if (F.nW < 200) return { why: 'no field paint found on this frame' };
  const all = houghLines(F); if (all.length < 2) return { why: 'not enough field lines in view' }; const yl = vpFamily(all); if (yl.length < 2) return { why: 'could not find the yard lines' };
  const rows0 = hashRows(F, yl);
  // a real yard line is painted most of the way across: check the stretch between the hash rows (or across the picture)
  const ylOK = yl.filter(L => { const ps = rows0.slice(0, 2).map(R => { const p = lineX(hl(L), hl(R)); return Math.abs(p[2]) < 1e-9 ? null : [p[0] / p[2], p[1] / p[2]]; }).filter(Boolean); let a, b; const n = Math.hypot(F.w, F.h);
    if (ps.length >= 2) { a = ps[0]; b = ps[1]; } else { a = [L.c * L.r - L.s * n, L.s * L.r + L.c * n]; b = [L.c * L.r + L.s * n, L.s * L.r - L.c * n]; }
    let on = 0, tot = 0; for (let k = 0; k <= 300; k++) { const x = Math.round(a[0] + (b[0] - a[0]) * k / 300), y = Math.round(a[1] + (b[1] - a[1]) * k / 300); if (x < 1 || y < 1 || x >= F.w - 1 || y >= F.h - 1) continue; tot++; const i = y * F.w + x; if (F.white[i] || F.white[i - 1] || F.white[i + 1] || F.white[i - F.w] || F.white[i + F.w]) on++; }
    return tot > 20 && on / tot > 0.35; });
  const rowsAll = hashRows(F, ylOK); yl.length = 0; ylOK.forEach(L => yl.push(L)); const ref0 = rowsAll.length ? [rowsAll[0].s, -rowsAll[0].c] : null; const latt = rowsAll.map(R => ({ R, Lt: rowLattice(R, yl, F, ref0) })).filter(x => x.Lt && x.Lt.marks.filter(m => m.dash).length >= 5).sort((a, b) => b.Lt.n - a.Lt.n).slice(0, 2);
  if (!latt.length) return { why: 'found yard lines but no row of hash marks — calibrate this one by hand' };
  // yard lines = lattice marks on the 5-yard residue; points = every mark on both rows, with yards counted from one shared yard line
  const base = latt[0]; const refLine = base.Lt.marks.find(m => m.L && ((m.i - base.Lt.res) % 5 + 5) % 5 === 0); if (!refLine) return { why: 'no yard line lines up with the hash marks' };
  const rows = latt.map(x => { let off = null; if (x === base) off = 0; else { // the same yard line crosses both rows
      // the same yard lines cross both rows: vote on the offset (one stray line can't decide it)
      const votes = {}; for (const m of x.Lt.marks) if (m.L && ((m.i - x.Lt.res) % 5 + 5) % 5 === 0) { const bm = base.Lt.marks.find(b => b.L && Math.abs(b.L.c * m.L.c + b.L.s * m.L.s) > 0.9995 && Math.abs(b.L.r - m.L.r * Math.sign(b.L.c * m.L.c + b.L.s * m.L.s)) < 4); if (bm) { const o = bm.i - m.i; votes[o] = (votes[o] || 0) + 1; } }
      const vk = Object.entries(votes).sort((p, q) => q[1] - p[1]); if (vk.length && (vk.length === 1 || vk[0][1] > vk[1][1])) off = +vk[0][0];
      if (off == null) { const ln = refLine.L, p = lineX(hl(ln), hl(x.R)); if (Math.abs(p[2]) > 1e-9) { const t = x.Lt.along([p[0] / p[2], p[1] / p[2]]); const nm = x.Lt.marks.reduce((a, m) => Math.abs(m.t - t) < Math.abs(a.t - t) ? m : a, x.Lt.marks[0]); off = refLine.i - nm.i; } } }
    if (off != null && x.Lt.goal) x.goalYd = x.Lt.goal.m.i + off - refLine.i, x.goalDir = x.Lt.goal.dir;
    return off == null ? null : { R: x.R, goalYd: x.goalYd, goalDir: x.goalDir, marks: x.Lt.marks.filter(m => m.dash || ((m.i - x.Lt.res) % 5 + 5) % 5 === 0).map(m => { const ok = !!m.L && ((m.i - x.Lt.res) % 5 + 5) % 5 === 0; return { p: m.p, yd: m.i + off - refLine.i, line: ok, L: ok ? m.L : null }; }) }; }).filter(Boolean);
  // which row is nearer the top/left in the picture (for deciding hash Y)
  const nrm = [rows[0].R.c, rows[0].R.s]; rows.forEach(r => r.d = r.R.r * (r.R.c * nrm[0] + r.R.s * nrm[1])); rows.sort((a, b) => a.d - b.d);
  // each yard line once, with two points across the picture (full-size pixels)
  const ylines = new Map(); rows.forEach(r => r.marks.forEach(m => { if (m.line && !ylines.has(m.yd)) { const L = m.L, n = Math.hypot(F.w, F.h), sc = F.sc; const a = [L.c * L.r - L.s * n, L.s * L.r + L.c * n], b = [L.c * L.r + L.s * n, L.s * L.r - L.c * n];
    const clip = []; for (let k = 0; k <= 200; k++) { const q = [a[0] + (b[0] - a[0]) * k / 200, a[1] + (b[1] - a[1]) * k / 200]; if (q[0] >= 0 && q[1] >= 0 && q[0] <= F.w && q[1] <= F.h) clip.push(q); } if (clip.length >= 2) ylines.set(m.yd, [clip[0].map(v => v / sc), clip[clip.length - 1].map(v => v / sc)]); } }));
  const gr = rows.find(r => r.goalYd != null); return { F, rows, ylines, oneRow: rows.length < 2, nLines: ylines.size, goal: gr ? { yd: gr.goalYd, dir: gr.goalDir } : null };
}
function autoLabel(det, X0, s, swap) { const pts = [], sc = det.F.sc;
  det.rows.forEach((r, i) => { const Y = det.rows.length === 1 ? (swap ? 33.333 : 20) : (i === 0) !== !!swap ? 20 : 33.333; r.marks.forEach(m => { const X = X0 + s * m.yd; if (X < 0 || X > 110) return; if ((Y === 20 || Y === 33.333) && (m.line ? X > 100 : X < 1 || X > 99)) return; pts.push({ px: m.p[0] / sc, py: m.p[1] / sc, X, Y, line: m.line }); }); });
  const lines = []; det.ylines.forEach((seg, yd) => { const X = X0 + s * yd; if (X >= 0 && X <= 110) lines.push({ X, seg }); }); pts.lines = lines; return pts; }
function autoBest(det, extra, HpIn) {
  // try every labeling; the camera model decides which hash is which; the anchor decides where the numbers start
  const cam0 = HpIn ? null : camAt(cur), gh = HpIn ? [] : ghostCal(), Hp = HpIn || (cam0 && cam0.H ? cam0.H : gh.length >= 4 ? hOf(gh) : null); const out = [];
  const fr = S.frames[cur] || {}, sb = S.marks.snapBall, ref = fr.ball ? [fr.ball.px, fr.ball.py] : sb && seg(sb.f) === seg(cur) ? [sb.px, sb.py] : [vw / 2, vh / 2];
  for (const s of [1, -1]) for (const swap of [false, true]) for (let X0 = -60; X0 <= 170; X0 += 5) {
    const pts = autoLabel(det, X0, s, swap); if (extra) { pts.push({ ...extra, line: true }); } if (pts.length < 4 || new Set(pts.map(p => p.X)).size < 3 || pts.lines.length < 2) continue;
    const H = homogPL(pts, pts.lines); if (!H || !orientOK(H, pts[0].X, pts[0].Y)) continue; const err = pts.reduce((e, p) => { const q = KM.ap(H, p.X, p.Y); return e + Math.hypot(q[0] - p.px, q[1] - p.py); }, 0) / pts.length; if (!(err < 6)) continue; if (!KM.camera(H, vw, vh, null, [pts[0].X, pts[0].Y])) continue;
    let score = -err; if (extra) { const q = KM.ap(H, extra.X, extra.Y); score = -Math.hypot(q[0] - extra.px, q[1] - extra.py) * 3 - err;
      // your spot sits between two yard lines in the picture: its yard number has to sit between theirs
      const sd = pts.lines.map(l => { const [p1, p2] = l.seg, a = p1[1] - p2[1], b = p2[0] - p1[0], n = Math.hypot(a, b) || 1; return { X: l.X, d: (a * (extra.px - p1[0]) + b * (extra.py - p1[1])) / n }; }).sort((u, v) => u.X - v.X);
      let lo = -Infinity, hi = Infinity; for (let k = 1; k < sd.length; k++) if (Math.sign(sd[k - 1].d) !== Math.sign(sd[k].d)) { lo = sd[k - 1].X; hi = sd[k].X; }
      if (lo === -Infinity) { const near = sd.reduce((m, o) => Math.abs(o.d) < Math.abs(m.d) ? o : m, sd[0]); lo = near.X - 5; hi = near.X + 5; }
      if (extra.X < lo - 0.5 || extra.X > hi + 0.5) score -= 1000; } else if (Hp) { let e = 0; pts.forEach(p => { const q = KM.ap(Hp, p.X, p.Y); e += Math.hypot(q[0] - p.px, q[1] - p.py); }); score = -e / pts.length; }
    else if (det.goal) { const gX = X0 + s * det.goal.yd, gx = S.kType === 'FG' ? 100 : (losX() > 50 ? 100 : 0); // the field side (with hash marks) must be the side away from the end zone
      const fieldSideX = X0 + s * (det.goal.yd - det.goal.dir * 5); score = -Math.abs(gX - gx) * 10 - ((gx === 100 ? fieldSideX < gX : fieldSideX > gX) ? 0 : 500) - err * 0.1; }
    else { const Hi = KM.inv(H), g = KM.ap(Hi, ref[0], ref[1]); score = -Math.abs(g[0] - losX()) - (S.kType === 'KO' ? 0 : Math.abs(g[0] - losX()) * 0) - err * 0.1; }
    out.push({ X0, s, swap, pts, H, err, score }); }
  out.sort((a, b) => b.score - a.score); return { list: out, fromCam: !!Hp };
}
// snap a followed frame onto the painted lines: the follow says which line is which, the paint says exactly where
function lockToLines(cal) { if (!cal || cal.length < 4) return null; const Hp = hOf(cal); if (!Hp) return null; let det; try { det = autoDetect(); } catch { return null; } if (!det || det.why || det.oneRow) return null;
  const b = autoBest(det, null, Hp), c = b.list[0]; if (!c || !(c.err < 4)) return null; const own = c.pts.filter(p => p.line); if (own.length < 4 || new Set(own.map(p => p.Y)).size < 2) return null;
  const d = own.map(p => { const q = KM.ap(Hp, p.X, p.Y); return Math.hypot(q[0] - p.px, q[1] - p.py); }).sort((a, b) => a - b); if (d[d.length >> 1] > 30) return null;
  return own.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y })); }
function autoCal() {
  if (!vw) return; const det = autoDetect(); if (!det || det.why) { toast('Auto-calibrate: ' + (det ? det.why : 'no frame')); return; }
  if (det.oneRow) { autoP = { f: cur, det, oneRow: true, list: [], i: 0 }; setMode('cal'); render(); toast(`Found ${det.nLines} yard lines but only one row of hash marks. Click one spot you know on the far side — the other hash, a sideline or a painted number — and say what it is; the tool finishes the rest.`); return; }
  const b = autoBest(det); b.fromCam = b.fromCam; if (!b.list.length) { toast('Auto-calibrate found field lines but couldn\'t make them fit — calibrate this frame by hand'); return; }
  autoP = { f: cur, det, list: b.list, i: 0, fromCam: b.fromCam }; setMode('cal'); render();
  toast(`Found ${det.nLines} yard lines and ${det.rows.length} hash row${det.rows.length > 1 ? 's' : ''}. ${b.fromCam ? 'Labeled from the camera so far.' : det.goal ? 'Numbered from the goal line.' : 'Numbers are a guess from the LOS — check them.'} Enter = use it · , and . = shift 5 yds · R = reverse · Esc`);
}
function autoShift(dir) { const a = autoP; if (!a) return; const c = a.list[a.i]; const alt = a.list.find(o => o.s === c.s && o.X0 === c.X0 + dir * 5 * c.s) || null;
  if (!alt) { const pts = autoLabel(a.det, c.X0 + dir * 5 * c.s, c.s, c.swap); if (pts.length >= 4 && pts.lines.length >= 2) { const H = homogPL(pts, pts.lines); if (!H) { toast('That doesn\'t fit'); return; } a.list.push({ ...c, X0: c.X0 + dir * 5 * c.s, pts, H }); a.i = a.list.length - 1; } else { toast('That would run off the field'); return; } } else a.i = a.list.indexOf(alt); render(); }
function autoReverse() { const a = autoP; if (!a) return; const c = a.list[a.i]; const alt = a.list.filter(o => o.s === -c.s); if (!alt.length) { toast('The other direction doesn\'t fit this camera'); return; } const g = KM.inv(c.H), mid = KM.ap(g, vw / 2, vh / 2); alt.sort((p, q) => Math.abs(KM.ap(KM.inv(p.H), vw / 2, vh / 2)[0] - mid[0]) - Math.abs(KM.ap(KM.inv(q.H), vw / 2, vh / 2)[0] - mid[0])); a.i = a.list.indexOf(alt[0]); render(); }
function autoAccept() { const a = autoP; if (!a || a.f !== cur) return false; const c = a.list[a.i], fr = S.frames[cur] = S.frames[cur] || {}; push(); const old = fr.cal && fr.cal.length >= 4 ? fr.cal.map(p => ({ ...p })) : ghostCal();
  { const own = c.pts.filter(p => p.line).map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y })); const Ys = new Set(own.map(p => p.Y)); if (Ys.size < 2) { // one hash row in view: add where the yard lines meet the other hash, from the fitted grid
    const Y2 = Ys.has(20) ? 33.333 : 20; c.pts.lines.forEach(l => { const q = KM.ap(c.H, l.X, Y2); if (q[0] > 0 && q[1] > 0 && q[0] < vw && q[1] < vh) own.push({ px: q[0], py: q[1], X: l.X, Y: Y2, inh: true }); }); }
    fr.cal = own.length >= 4 && new Set(own.map(p => p.X)).size >= 2 && new Set(own.map(p => p.Y)).size >= 2 ? own : c.pts.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y })); } delete fr.noCal; delete fr.age; fr.cal.forEach(p => learn('field', p.px, p.py, { X: p.X, Y: p.Y })); if (old && old.length >= 4) spreadFix(cur, old, fr.cal);
  autoP = null; for (const k in camCache) delete camCache[k]; render(); toast(`Calibrated frame ${cur} from ${fr.cal.length} yard-line points (fit to ${c.pts.length} marks) — drag any that are off`); return true; }
function drawAuto() { const a = autoP; if (!a || a.f !== cur) return; if (a.oneRow) { ctx.save(); ctx.fillStyle = '#ff9f1a'; const sc = a.det.F.sc; a.det.rows.forEach(r => r.marks.forEach(m => { const [x, y] = toScr(m.p[0] / sc, m.p[1] / sc); ctx.beginPath(); ctx.arc(x, y, m.line ? 5 : 2.5, 0, 7); ctx.fill(); })); ctx.restore(); return; } const c = a.list[a.i]; ctx.save();
  // the 5-yard grid this labeling implies
  ctx.strokeStyle = 'rgba(255,159,26,.85)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
  for (let X = 0; X <= 110; X += 5) { ctx.beginPath(); let st = false; for (let Y = 0; Y <= 53.34; Y += 2.67) { const q = KM.ap(c.H, X, Y), [x, y] = toScr(q[0], q[1]); if (!isFinite(x)) continue; if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); } ctx.stroke(); }
  for (const Y of [0, 20, 33.333, 53.333]) { ctx.beginPath(); let st = false; for (let X = 0; X <= 110; X += 2) { const q = KM.ap(c.H, X, Y), [x, y] = toScr(q[0], q[1]); if (!isFinite(x)) continue; if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); } ctx.stroke(); }
  ctx.setLineDash([]); const seen = new Set(); c.pts.forEach(p => { const [x, y] = toScr(p.px, p.py); ctx.fillStyle = '#ff9f1a'; ctx.beginPath(); ctx.arc(x, y, p.line ? 5 : 2.5, 0, 7); ctx.fill(); if (p.line && !seen.has(p.X)) { seen.add(p.X); tag(fmtYd(p.X), x + 7, y - 9, '#ff9f1a'); } });
  ctx.restore(); }

// every local best match in the search window, not just the single best (so two look-alikes can be told apart)
function ballPeaks(g, Ts, cx, cy, R) { cx = Math.round(cx); cy = Math.round(cy); const W = [], r = Math.round(R); for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { let sc = -1; for (const T of Ts) { const v = nccAt(g, T, cx + x, cy + y); if (v > sc) sc = v; } W.push(sc); }
  const n = 2 * r + 1, out = []; for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) { const v = W[y * n + x]; if (v < 0.5) continue; let mx = true; for (let dy = -1; dy <= 1 && mx; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && W[(y + dy) * n + x + dx] > v) { mx = false; break; } if (mx) out.push({ x: cx - r + x, y: cy - r + y, score: v }); }
  out.sort((a, b) => b.score - a.score); return out.slice(0, 5).map(o => { const m = match(g, Ts, o.x, o.y, 1); return m.score >= o.score ? m : o; }); }
// where the ball should be next: a smooth curve through its last few spots (it's in flight), else straight on
function ballPred(hist, f) { const h = hist.filter(q => f - q.f <= 8).slice(-6); if (h.length < 4) return null; const fit = key => { let S0 = 0, S1 = 0, S2 = 0, S3 = 0, S4 = 0, T0 = 0, T1 = 0, T2 = 0; h.forEach(q => { const k = q.f - f, v = q[key]; S0++; S1 += k; S2 += k * k; S3 += k ** 3; S4 += k ** 4; T0 += v; T1 += v * k; T2 += v * k * k; });
    const M = [[S0, S1, S2, T0], [S1, S2, S3, T1], [S2, S3, S4, T2]]; for (let i = 0; i < 3; i++) { let p = i; for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k; [M[i], M[p]] = [M[p], M[i]]; if (Math.abs(M[i][i]) < 1e-9) return null; for (let k = 0; k < 3; k++) if (k !== i) { const fc = M[k][i] / M[i][i]; for (let j = i; j < 4; j++) M[k][j] -= fc * M[i][j]; } } return M[0][3] / M[0][0]; };
  const x = fit('x'), y = fit('y'); return x == null || y == null ? null : [x, y]; }

// ---------- game film: split a long DVSport export into plays, pair wide with tight, open one play at a time ----------
const GF = { wide: null, tight: null, off: 0, pat: 'sep', busy: false, saved: {} };
const gfCanvas = document.createElement('canvas'), gfx = gfCanvas.getContext('2d', { willReadFrequently: true });
function gfSeek(v, t) { return new Promise(res => { const tt = Math.max(0, Math.min(v.duration - 0.001, t)); if (Math.abs(v.currentTime - tt) < 1e-4 && v.readyState >= 2) return res(); const done = () => { v.removeEventListener('seeked', done); res(); }; v.addEventListener('seeked', done); v.currentTime = tt; setTimeout(done, 2000); }); }
const gfSmall = v => smallGray(v);
// Reading a long export by jumping around is very slow (each jump decodes from the last keyframe, which can be seconds away),
// so the film is played through once, fast, and every picture that goes by is checked for a clip change
const gfDark = g => { let m = 0, s = 0; for (const x of g) { m += x; s += x * x; } m /= g.length; return m < 18 || Math.sqrt(Math.max(0, s / g.length - m * m)) < 6; };
const gfHard = (a, b) => gfDark(a) !== gfDark(b) || (!gfDark(b) && similar(a, b) < CUT);
function gfPlayThrough(v, t0, t1, rate, onFrame, onProg) { return new Promise((res, rej) => {
  if (!('requestVideoFrameCallback' in v)) { rej(new Error('this browser cannot read video frame by frame — use Chrome or Edge')); return; }
  let done = false, last = -1, stall = null; const fin = () => { if (done) return; done = true; clearInterval(stall); v.pause(); res(); };
  const cb = (now, meta) => { if (done) return; const t = meta.mediaTime; if (t >= t0 - 1e-3 && t > last) { last = t; onFrame(t, meta); } if (onProg) onProg(t); if (t >= t1) { fin(); return; } v.requestVideoFrameCallback(cb); };
  v.onended = fin; let lastT = -1, same = 0; stall = setInterval(() => { if (v.currentTime === lastT) { if (++same > 20) fin(); } else { same = 0; lastT = v.currentTime; } }, 500);
  const go = () => { v.playbackRate = rate; v.requestVideoFrameCallback(cb); v.play().catch(rej); };
  if (Math.abs(v.currentTime - t0) < 0.02) go(); else { v.addEventListener('seeked', go, { once: true }); v.currentTime = Math.max(0, t0); } }); }
// a small colour picture of each frame: wide and tight shots are both green field, so a grey thumbnail can't tell them apart
const gfC = document.createElement('canvas'), gfCx = gfC.getContext('2d', { willReadFrequently: true }); gfC.width = 32; gfC.height = 18;
// and where the painted lines run: a sideline shot and an end-zone shot have their lines going different ways, even when the colours match
function gfEdge(g) { const W = 64, H = 36, cw = 16, ch = 12, o = new Float32Array(4 * 3 * 8); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const gx = g[y * W + x + 1] - g[y * W + x - 1], gy = g[(y + 1) * W + x] - g[(y - 1) * W + x], m = Math.hypot(gx, gy); if (m < 4) continue; let a = Math.atan2(gy, gx); if (a < 0) a += Math.PI; const b = Math.min(7, Math.floor(a / Math.PI * 8)); o[((Math.floor(y / ch) * 4) + Math.floor(x / cw)) * 8 + b] += m; } return o; }
function gfSim(p, q) { const c = similar(p.c, q.c); let d = 0, a = 0, b = 0; for (let i = 0; i < p.e.length; i++) { d += p.e[i] * q.e[i]; a += p.e[i] * p.e[i]; b += q.e[i] * q.e[i]; } const e = a && b ? d / Math.sqrt(a * b) : 1; return Math.min(c, e * 2 - 1); }
const gfGreen = c => { let n = 0; for (let i = 0; i < c.length; i += 3) if (c[i + 1] > c[i] + 6 && c[i + 1] > c[i + 2] + 6) n++; return n / (c.length / 3); };
function gfCol(src) { gfCx.drawImage(src, 0, 0, 32, 18); const d = gfCx.getImageData(0, 0, 32, 18).data, o = new Float32Array(32 * 18 * 3); for (let i = 0, j = 0; i < d.length; i += 4) { o[j++] = d[i]; o[j++] = d[i + 1]; o[j++] = d[i + 2]; } return o; }
// find clip changes in a run of pictures: hard cuts (a sudden jump compared with the pictures on either side) and dissolves (half-second fades:
// the pictures before and after are each steady, but look nothing alike across the fade)
function gfFindCuts(P, spacing, want) { const n = P.length, sim = (i, j) => (i < 0 || j >= n || i >= n || j < 0) ? 1 : gfSim(P[i], P[j]), cand = [];
  // every possible change gets a strength: how much more the picture jumped here than just before and after it
  for (let k = 1; k < n; k++) { if (gfDark(P[k - 1].g) !== gfDark(P[k].g)) { cand.push({ k, kind: 'hard', s: 0, st: 2 }); continue; } if (gfDark(P[k].g)) continue;
    const s0 = sim(k - 1, k); if (s0 >= 0.85) continue; const around = Math.min(sim(k - 2, k - 1), sim(k, k + 1)), st = around - s0 + Math.abs(P[k].gr - P[k - 1].gr); if (st > 0.15) cand.push({ k, kind: 'hard', s: s0, st }); }
  const w = Math.max(2, Math.round(0.35 / Math.max(0.02, spacing)));
  const hardN = cand.length; for (let k = w; k + w < n; k++) { if (cand.some((c, ci) => ci < hardN && c.st >= 0.4 && Math.abs(c.k - k) <= 2 * w)) continue; const D = sim(k - w, k + w), steady = Math.min(sim(k - 2 * w, k - w), sim(k + w, k + 2 * w)); if (D > 0.45 || steady < 0.6) continue;
    let best = k, bd = 1; for (let j = k - w + 1; j <= k + w; j++) { const d = Math.abs(sim(k - w, j) - sim(j, k + w)); if (d < bd) { bd = d; best = j; } }
    const st = steady - D, last = cand[cand.length - 1]; if (last && last.kind === 'fade' && best - last.k <= 2 * w) { if (st > last.st) cand[cand.length - 1] = { k: best, kind: 'fade', s: D, st }; continue; } cand.push({ k: best, kind: 'fade', s: D, st }); }
  cand.sort((p, q) => p.k - q.k); for (let i = cand.length - 1; i > 0; i--) if (cand[i].k - cand[i - 1].k <= w && cand[i].kind !== cand[i - 1].kind) cand.splice(cand[i].st > cand[i - 1].st ? i - 1 : i, 1);
  // real clip changes are the strong ones: with a play count, keep that many changes; otherwise split strong from weak where the gap is clearest
  let keep; const sts = cand.map(c => c.st).sort((p, q) => q - p);
  if (want && want < cand.length) { const th = sts[want - 1]; keep = cand.filter(c => c.st >= th); }
  else keep = cand.filter(c => c.st >= (c.kind === 'fade' ? 0.15 : 0.4));

  return keep; }
async function gfSplit(v, label) {
  const g00 = smallGray(v), c00 = gfCol(v), smp = [{ t: 0, g: g00, c: c00, e: gfEdge(g00), gr: gfGreen(c00) }], strip = []; let rate = 8; const t0 = performance.now(), thumb = t => { const c = document.createElement('canvas'); c.width = 128; c.height = Math.round(128 * v.videoHeight / v.videoWidth); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); strip.push({ t, img: c.toDataURL('image/jpeg', 0.6) }); };
  thumb(0);
  await gfPlayThrough(v, 0, v.duration, rate, t => { const g1 = smallGray(v), c1 = gfCol(v); smp.push({ t, g: g1, c: c1, e: gfEdge(g1), gr: gfGreen(c1) }); if (t - strip[strip.length - 1].t >= 1) thumb(t);
      // too few pictures getting through (a big file the computer can't decode that fast): slow down so no clip change slips between two looks
      const n = smp.length; if (n > 40 && n % 20 === 0 && v.playbackRate > 2) { const sp = (smp[n - 1].t - smp[n - 21].t) / 20; if (sp > 0.3) v.playbackRate = Math.max(2, v.playbackRate / 2); } },
    t => { const el = (performance.now() - t0) / 1000, fr = t / v.duration; $('gfStatus').textContent = `${label}: reading the film… ${Math.round(fr * 100)}%${fr > 0.03 ? ` — about ${Math.max(1, Math.round(el / fr * (1 - fr) / 60))} min left` : ''}`; });
  const ds = []; for (let i = 1; i < smp.length; i++) ds.push(smp[i].t - smp[i - 1].t); const spacing = ds.sort((p, q) => p - q)[ds.length >> 1] || 0.2;
  const want = +($('gfN').value || 0), per = GF.pat === 'SWT' ? 3 : GF.pat === 'W' ? 1 : 2, cuts = gfFindCuts(smp, spacing, want ? want * per - 1 : 0), clips = [], sim = (i, j) => gfSim(smp[i], smp[j]);
  const B = [{ k: 0, kind: 'hard', s: 0 }, ...cuts, { k: smp.length, kind: 'hard', s: 0 }];
  for (let i = 0; i < B.length - 1; i++) { const c0 = B[i], c1 = B[i + 1], i0 = c0.k, i1 = c1.k - 1; if (i1 < i0) continue; const mid = (i0 + i1 + 1) >> 1; if (gfDark(smp[mid].g)) continue;
    const ta = smp[i0].t, tb = c1.k < smp.length ? (c1.kind === 'fade' ? smp[c1.k].t - 0.02 : smp[i1].t) : smp[i1].t, lo = c0.kind === 'fade' || i0 === 0 ? ta : smp[i0 - 1].t, hi = c1.k >= smp.length ? v.duration : c1.kind === 'fade' ? tb : smp[c1.k].t;
    let st = 0, m = 0; for (let k = i0 + 1; k <= i1; k++) { st += sim(k - 1, k); m++; }
    const th = strip.filter(q => q.t <= ta + 1.2).pop() || strip[0];
    const grs = smp.slice(i0, i1 + 1).map(q => q.gr).sort((p, q) => p - q);
    clips.push({ ta, tb, lo, hi, thumb: th.img, sg: smp[mid].c, ft: smp[mid], gr: grs[grs.length >> 1], cutSim: c0.s, cutKind: c0.kind, still: m >= 2 && st / m > 0.97, short: tb - ta < 0.8 }); }
  GF.report = { file: label, spacing, n: smp.length, samples: smp.map(q => [+q.t.toFixed(3), +q.gr.toFixed(3), Array.from(q.c.filter((_, i) => { const px = (i / 3) | 0, x = px % 32, y = (px / 32) | 0; return x % 4 === 1 && y % 4 === 1; }), v => Math.round(v))]), strip: strip.filter((_, i) => i % 3 === 0) };
  return { clips, strip, spacing, n: smp.length }; }
const gfMerge = list => list.length === 1 ? list[0] : { ta: list[0].ta, tb: list[list.length - 1].tb, lo: list[0].lo, hi: list[list.length - 1].hi, thumb: list[0].thumb, sg: list[0].sg, cutSim: list[0].cutSim, still: false, role: list[0].role };
// a role for every clip: S = scoreboard, W = wide, T = tight, X = skip. You can change any of them in the clip list.
function gfAutoRoles(F) { const C = F.clips; if (!C.length) return; const pat = GF.pat;
  if (pat === 'W') { C.forEach(c => { if (!c.manual) c.role = c.short ? 'X' : 'W'; }); return; }
  if (pat === 'WT') { let k = 0; C.forEach(c => { if (c.manual) { if (c.role === 'W') k = 1; else if (c.role === 'T') k = 0; return; } if (c.short) { c.role = 'X'; return; } c.role = k % 2 ? 'T' : 'W'; k++; }); return; }
  // scoreboard first: the shots of the scoreboard all look alike, so anything that looks like the first clip starts a play
  // the scoreboard is a still picture (letters, clock) and every one looks alike: the first still clip — or one you mark — sets the look
  const stills = C.filter(c => c.still && !c.short), sb = C.find(c => c.manual && c.role === 'S') || stills[0] || C[0], simSB = c => c.ft && sb.ft ? gfSim(c.ft, sb.ft) : similar(c.sg, sb.sg);
  const isSB = c => c === sb || (c.still ? simSB(c) > 0.6 : simSB(c) > 0.85);
  let g = []; const groups = [g]; C.forEach((c, i) => { if (!c.manual && c.short && i) { c.role = C[i - 1].role === 'S' ? 'S' : null; if (c.role === 'S') return; } const r = c.manual ? c.role : (isSB(c) ? 'S' : null); if (r === 'S') { c.role = 'S'; g = []; groups.push(g); return; } g.push(c); });
  for (const g0 of groups) { const x = g0.filter(c => !(c.manual && c.role === 'X')), free = x.filter(c => !c.manual); if (!x.length) continue; if (pat === 'SW') { free.forEach(c => c.role = 'W'); continue; }
    if (x.some(c => c.manual)) { let seenT = false; x.forEach(c => { if (c.manual) { if (c.role === 'T') seenT = true; return; } c.role = seenT ? 'T' : 'W'; }); continue; }
    if (x.length === 1) { x[0].role = 'W'; continue; } let bi = 1; for (let i = 2; i < x.length; i++) if (x[i].cutSim < x[bi].cutSim) bi = i; x.forEach((c, i) => c.role = i < bi ? 'W' : 'T'); } }
async function gfFromSplit(v, list) { const strip = [], clips = []; const snap = t => new Promise(res => { const done = () => { const c = document.createElement('canvas'); c.width = 128; c.height = Math.round(128 * v.videoHeight / v.videoWidth); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.6)); }; v.addEventListener('seeked', done, { once: true }); v.currentTime = Math.min(v.duration - 0.05, t); });
  for (let i = 0; i < list.length; i++) { const q = list[i]; $('gfStatus').textContent = `Using the split file: picture ${i + 1} of ${list.length}…`; const tm = q.ta + Math.min(0.5, (q.tb - q.ta) / 2), img = await snap(tm); strip.push({ t: tm, img });
    clips.push({ ta: q.ta, tb: q.tb, lo: Math.max(0, q.ta - 0.15), hi: q.tb + 0.15, role: q.role, manual: true, thumb: img, cutSim: 0, cutKind: q.kind || 'hard', still: q.role === 'S', short: false, gr: 0, sg: null, ft: null }); }
  return { clips, strip, n: 0, spacing: 0 }; }
async function gfLoad(which, file) {
  if (GF.busy) return; GF.busy = true; try { gfSaveState('busy', 'reading the film — it will be kept in the site when the read finishes');
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = URL.createObjectURL(file);
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('this browser cannot read that video file')); });
    let mp4 = null; try { mp4 = await mp4Open(file); } catch (e) { mp4 = null; MP4WHY = 'reader error: ' + (e.message || e); } GF.readerNote = mp4 ? 'Fast frame reader: on.' : `Fast frame reader OFF — ${MP4WHY || 'unknown reason'}. Frames will be pulled the slow way.`; if (!mp4) toast(GF.readerNote); if (which === 'wide') { GF.removed = new Set(); GF.cache = new Map(); if (GF.pat !== 'sep') GF.tight = null; } const base = file.name.replace(/\.[^.]+$/, ''); let r = null, reused = '';
    if (which === 'wide' && GF.pat !== 'sep') { const sf = GF.splitFile && (GF.splitFile.file || '').replace(/\.[^.]+$/, '').toLowerCase() === base.toLowerCase() ? GF.splitFile : null;
      if (sf) { r = await gfFromSplit(v, sf.clips); reused = 'split file'; GF.pat = sf.pat || GF.pat; $('gfPat').value = GF.pat; }
      else { try { const old = (await filmList()).find(R => R.name === base && R.size === file.size && R.clips && R.clips.length && R.pat === GF.pat); if (old) { r = { clips: old.clips.map(clipBack), strip: old.strip || [], n: 0, spacing: 0 }; reused = 'last time'; GF.off = old.off || 0; } } catch (e) { } } }
    if (!r) r = await gfSplit(v, file.name); GF[which] = { file, v, mp4, fps: null, clips: r.clips, strip: r.strip, name: file.name.replace(/\.[^.]+$/, '') }; GF.saved = {}; if (which === 'wide' && !reused) gfAutoRoles(GF.wide);
    $('gfStatus').textContent = reused ? `${file.name}: used the split from ${reused} — no re-read. ${r.clips.length} clips. ${GF.readerNote || ''}` : `${file.name}: ${r.clips.length} clips found (${r.n} pictures checked, one every ${r.spacing.toFixed(2)} s). ${GF.readerNote || ''}`; gfDraw(); if (GF.pat !== 'sep' || (GF.wide && GF.tight)) { if (mp4) { gfSaveState('busy', 'keeping the plays in the site…'); filmPersistSoon(); } else gfSaveState('no', 'this file\'s format can\'t be read directly, so its plays can\'t be kept in the site — keep the file handy'); } else if (GF.pat === 'sep') gfSaveState('busy', 'load the tight film too — then the plays are kept');
  } catch (e) { $('gfStatus').textContent = 'Could not read that file: ' + (e.message || e); } finally { GF.busy = false; } }
function gfPairs() { // the play list, built from each clip's role (one file), or wide play i with tight play i+offset (two files)
  const W = GF.wide; if (!W) return [];
  if (GF.pat !== 'sep') { const out = []; let cur = null; const flush = () => { if (cur && cur.w.length) out.push({ s: cur.s || null, w: { src: W, p: gfMerge(cur.w) }, t: cur.t.length ? { src: W, p: gfMerge(cur.t) } : null }); cur = null; };
    for (const c of W.clips) { const r = c.role || 'X'; if (r === 'X') continue; if (r === 'S') { flush(); cur = { w: [], t: [], s: c }; continue; }
      if (!cur) cur = { w: [], t: [] }; if (r === 'W') { if (cur.t.length || (cur.w.length && GF.pat !== 'SWT' && GF.pat !== 'SW')) { flush(); cur = { w: [], t: [] }; } cur.w.push(c); } else if (r === 'T') { if (!cur.w.length) continue; cur.t.push(c); } }
    flush(); return out.slice(Math.max(0, GF.off)); }
  const merged = F => { const out = []; for (const q of F.clips) { if (q.short && out.length) out[out.length - 1] = gfMerge([out[out.length - 1], q]); else out.push(q); } return out.filter(q => !q.short); };
  const TP = GF.tight ? merged(GF.tight) : []; return merged(W).map((p, i) => { const tp = TP[i + GF.off]; return { w: { src: W, p }, t: tp ? { src: GF.tight, p: tp } : null }; }).filter(q => !(GF.removed && GF.removed.has(gfKey(q)))); }
function gfDraw() { if (GF.wide && (GF.pat !== 'sep' || GF.tight)) filmPersistSoon();
  gfDraw0(); }
function gfDraw0() { const P = gfPairs(), cur0 = S.gf ? P.findIndex(q => gfKey(q) === S.gf.key) : -1;
  $('gfList').innerHTML = P.length ? P.map((q, i) => `<div class="gfrow${i === cur0 ? ' on' : ''}"><b>${i + 1}</b>${GF.pat !== 'sep' ? (q.s ? `<figure class="sb" data-gfpv="${q.s.ta}|${q.s.tb}|s" title="Click to see it full size"><img src="${q.s.thumb}"><figcaption>scoreboard</figcaption></figure>` : '<figure class="none sb">no scoreboard</figure>') : ''}${[q.w, q.t].map(x => x ? `<figure data-gfpv="${x.p.ta}|${x.p.tb}|${x === q.w ? 'w' : 't'}" title="Click to see it full size and play it"><img src="${x.p.thumb}"><figcaption>${(x.p.tb - x.p.ta).toFixed(1)} s</figcaption></figure>` : '<figure class="none">no tight clip</figure>').join('')}${gfPbpLabel(i, P.length)}<button data-gfopen="${i}" class="primary">Open</button><button data-gfdel="${i}" title="Take this play off the list (their kick, a penalty…). Check the clips brings it back.">Remove</button></div>`).join('') : '<i>Load the wide film to list its plays.</i>';
  $('gfOff').textContent = GF.off >= 0 ? `+${GF.off}` : GF.off; $('gfOffRow').style.display = GF.wide && (GF.tight || GF.pat !== 'sep') ? 'flex' : 'none'; $('gfOffTxt').textContent = GF.pat !== 'sep' ? 'clips skipped at the start — shift if the plays come out out of step (a scoreboard showing as wide, say).' : 'tight clips shifted from the wide ones — shift if a play is missing in one angle.'; $('gfTightL').style.display = GF.pat === 'sep' ? '' : 'none'; $('gfEdit').style.display = GF.wide && GF.pat !== 'sep' ? '' : 'none'; $('gfRep').style.display = GF.report ? '' : 'none'; $('gfList').hidden = !$('gfClips').hidden; gfDrawClips(); gfPbpDraw(P.length); }
const ROLE = { S: 'Scoreboard', W: 'Wide', T: 'Tight', X: 'Skip' }, mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function gfDrawClips() { const F = GF.wide, box = $('gfClips'); if (!F || GF.pat === 'sep' || box.hidden) { if (F && GF.pat !== 'sep') $('gfEdit').textContent = `Check the clips (${F.clips.length})`; return; } $('gfEdit').textContent = 'Back to plays';
  box.innerHTML = F.clips.map((c, i) => `<div class="gfclip r${c.role || 'X'}"><img src="${c.thumb}" data-gfpv="${c.ta}|${c.tb}|${c.role === 'S' ? 's' : 'w'}" title="Click to see it full size" style="cursor:zoom-in"><div><b>${mmss(c.ta)}</b> · ${(c.tb - c.ta).toFixed(1)} s${c.cutKind === 'fade' ? ' · fades in' : ''}</div><select data-gfrole="${i}">${Object.entries(ROLE).map(([k, n]) => `<option value="${k}"${c.role === k ? ' selected' : ''}>${n}</option>`).join('')}</select>${i ? `<button data-gfjoin="${i}" title="This isn't a new clip — join it to the one above">Join ↑</button>` : ''}<button data-gfsplit="${i}" title="A clip change was missed inside this one">Split…</button></div>${GF.splitAt === i ? `<div class="gfstrip">${F.strip.filter(q => q.t > c.ta + 0.3 && q.t < c.tb - 0.3).map(q => `<figure data-gfcut="${q.t}"><img src="${q.img}"><figcaption>${mmss(q.t)}</figcaption></figure>`).join('') || '<i>Too short to split.</i>'}<div style="font-size:12px;color:#555;width:100%">Click the first picture of the new clip.</div></div>` : ''}`).join(''); }

// turning frames into pictures is the slow part, so it happens in background workers, several at once, while the clip plays
const ENC = { pool: null, next: 0, id: 0, wait: new Map(), inflight: 0 };
function encPool() { if (ENC.pool !== null) return ENC.pool; ENC.pool = [];
  try { if (typeof OffscreenCanvas === 'undefined') return ENC.pool; const src = "let c,x;onmessage=async e=>{const{id,b}=e.data;try{if(!c||c.width!==b.width||c.height!==b.height){c=new OffscreenCanvas(b.width,b.height);x=c.getContext('2d');}x.drawImage(b,0,0);b.close();const blob=await c.convertToBlob({type:'image/jpeg',quality:0.9});postMessage({id,blob});}catch(err){postMessage({id,err:String(err)});}}";
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < n; i++) { const w = new Worker(url); w.onmessage = e => { const r = ENC.wait.get(e.data.id); ENC.wait.delete(e.data.id); if (r) e.data.blob ? r.res(e.data.blob) : r.rej(new Error(e.data.err)); }; ENC.pool.push(w); } } catch (e) { ENC.pool = []; }
  if (ENC.pool.length) { ENC.pool.forEach(w => w.onerror = () => { ENC.pool = []; ENC.wait.forEach(r => r.rej(new Error('worker'))); ENC.wait.clear(); }); try { const c = new OffscreenCanvas(8, 8); c.getContext('2d'); const b = c.transferToImageBitmap(), id = ++ENC.id, t = setTimeout(() => { if (ENC.wait.has(id)) { ENC.wait.delete(id); ENC.pool = []; ENC.wait.forEach(r => r.rej(new Error('worker'))); ENC.wait.clear(); } }, 3000); ENC.ready = new Promise(ok => { ENC.wait.set(id, { res: () => { clearTimeout(t); ok(); }, rej: () => { clearTimeout(t); ok(); } }); setTimeout(ok, 3100); }); ENC.pool[0].postMessage({ id, b }, [b]); } catch (e) { ENC.pool = []; } }
  return ENC.pool; }
async function encFrame(bmp) { encPool(); if (ENC.ready) await ENC.ready; const pool = ENC.pool; if (pool.length) { const id = ++ENC.id; return new Promise((res, rej) => { ENC.wait.set(id, { res, rej }); pool[ENC.next++ % pool.length].postMessage({ id, b: bmp }, [bmp]); }); }
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); bmp.close(); return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9)); }
// Reading frames straight out of the MP4 (the way video editors do), using the computer's video decoder: seconds instead of minutes, every frame exact
let MP4WHY = '';
async function mp4Open(file) { MP4WHY = ''; if (typeof VideoDecoder === 'undefined') { MP4WHY = 'this browser has no video decoder for web pages (use Chrome or Edge)'; return null; } if (typeof MP4Box === 'undefined') { MP4WHY = 'the MP4 reader did not load'; return null; }
  let off = 0, moov = null, ftyp = null; const size = file.size;
  while (off < size && !(moov && ftyp)) { const h = new DataView(await file.slice(off, off + 16).arrayBuffer()); let len = h.getUint32(0); const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7)); if (len === 1) len = Number(h.getBigUint64(8)); else if (len === 0) len = size - off; if (len < 8) { MP4WHY = 'the file is not a standard MP4'; return null; } if (type === 'moov') moov = { off, len }; if (type === 'ftyp') ftyp = { off, len }; off += len; }
  if (!moov || !ftyp) { MP4WHY = 'no MP4 index found in the file'; return null; } const mp = MP4Box.createFile(); let info = null; mp.onReady = i => info = i;
  // small files (a kick clip) are read whole; for a film, the header and the index are read back to back, wherever the index sits
  if (size < 64e6) { const ab = await file.arrayBuffer(); ab.fileStart = 0; mp.appendBuffer(ab); } else { const a1 = new Uint8Array(await file.slice(ftyp.off, ftyp.off + ftyp.len).arrayBuffer()), a2 = new Uint8Array(await file.slice(moov.off, moov.off + moov.len).arrayBuffer()), c = new Uint8Array(a1.length + a2.length); c.set(a1, 0); c.set(a2, a1.length); const ab = c.buffer; ab.fileStart = 0; mp.appendBuffer(ab); }
  mp.flush(); if (!info || !info.videoTracks.length) { MP4WHY = 'the MP4 index could not be read'; return null; }
  const vt = info.videoTracks[0], trak = mp.getTrackById(vt.id), e = trak.mdia.minf.stbl.stsd.entries[0], box = e.avcC || e.hvcC || e.vpcC || e.av1C; if (!box) { MP4WHY = 'unusual video format (' + vt.codec + ')'; return null; }
  const ds = new DataStream(undefined, 0, DataStream.BIG_ENDIAN); box.write(ds); const M = { codec: vt.codec, w: vt.video.width, h: vt.video.height, description: new Uint8Array(ds.buffer, 8), samples: trak.samples, ts: vt.timescale };
  try { const sup = await VideoDecoder.isConfigSupported({ codec: M.codec, codedWidth: M.w, codedHeight: M.h, description: M.description }); if (!sup.supported) { MP4WHY = 'this computer cannot decode ' + M.codec + ' at ' + M.w + 'x' + M.h + ' in the browser'; return null; } } catch (err) { MP4WHY = 'decoder check failed: ' + (err.message || err); return null; }
  const du = M.samples.map(q => q.duration).sort((a, b) => a - b); M.dt = du[du.length >> 1] / M.ts; return M; }
async function mp4Frames(M, file, t0, t1, onFrame, onProg) { const S = M.samples, ts = M.ts; let i0 = -1, i1 = -1;
  for (let i = 0; i < S.length; i++) { const c = S[i].cts / ts; if (c >= t0 - 1e-4 && c <= t1 + 1e-4) { if (i0 < 0 || i < i0) i0 = i; if (i > i1) i1 = i; } } if (i0 < 0) return;
  while (i0 > 0 && !S[i0].is_sync) i0--; i1 = Math.min(S.length - 1, i1 + 4); let base = Infinity, end = 0; for (let i = i0; i <= i1; i++) { base = Math.min(base, S[i].offset); end = Math.max(end, S[i].offset + S[i].size); }
  const buf = new Uint8Array(await file.slice(base, end).arrayBuffer()); let err = null;
  const dec = new VideoDecoder({ output: f => { const t = f.timestamp / 1e6; if (t >= t0 - 1e-4 && t <= t1 + 1e-4) onFrame(f, t); else f.close(); }, error: e => err = e });
  dec.configure({ codec: M.codec, codedWidth: M.w, codedHeight: M.h, description: M.description });
  for (let i = i0; i <= i1; i++) { if (err) break; const q = S[i]; dec.decode(new EncodedVideoChunk({ type: q.is_sync ? 'key' : 'delta', timestamp: Math.round(q.cts * 1e6 / ts), duration: Math.round(q.duration * 1e6 / ts), data: buf.subarray(q.offset - base, q.offset - base + q.size) }));
    if (onProg && i % 10 === 0) onProg((i - i0) / Math.max(1, i1 - i0)); while (!err && (dec.decodeQueueSize > 12 || ENC.inflight > 24)) await new Promise(r => setTimeout(r, 3)); }
  if (!err) await dec.flush(); try { dec.close(); } catch (e) {} if (err) throw err; }
async function gfExtractMP4(x, label, base, quiet) { const M = x.src.mp4, raw = [];
  await mp4Frames(M, x.src.file, Math.max(0, x.p.lo - 0.05), x.p.hi + 0.05, (f, t) => { const sg = smallGray(f), r = { t, sg, c: gfCol(f), e: gfEdge(sg) }; ENC.inflight++; r.blob = createImageBitmap(f).then(b => { f.close(); return encFrame(b); }).finally(() => ENC.inflight--); raw.push(r); },
    pr => { if (!quiet) toast(`${label}: pulling frames ${Math.round(pr * 100)}%`); });
  raw.sort((a, b) => a.t - b.t); const rates = [23.976, 25, 29.97, 30, 50, 59.94, 60]; x.src.fps = rates.reduce((p, q) => Math.abs(1 / q - M.dt) < Math.abs(1 / p - M.dt) ? q : p);
  const fs = raw.map((r, i) => i ? gfSim(raw[i - 1], r) : 1), hardF = i => gfDark(raw[i - 1].sg) !== gfDark(raw[i].sg) || fs[i] < 0.5 || (fs[i] < 0.92 && (i < 2 || fs[i - 1] > fs[i] + 0.12) && (i + 1 >= fs.length || fs[i + 1] > fs[i] + 0.12));
  let a = 0, z = raw.length - 1; for (let i = 1; i < raw.length; i++) if (hardF(i) && raw[i].t <= x.p.ta + 1e-3) a = i; for (let i = raw.length - 1; i > a; i--) if (hardF(i) && raw[i].t > x.p.tb + 1e-3) z = i - 1;
  if (!quiet) toast(`${label}: finishing pictures…`); const blobs = await Promise.all(raw.slice(a, z + 1).map(r => r.blob)); raw.forEach((r, i) => { if (i < a || i > z) r.blob.catch(() => {}); });
  return blobs.map((blob, j) => ({ t: (base + j) * 1000 / x.src.fps, blob, sg: raw[a + j].sg, k: base + j, ft: raw[a + j].t })); }
async function gfExtract(x, label, base, v = x.src.v, quiet = false) {
  if (x.src.mp4) { try { return await gfExtractMP4(x, label, base, quiet); } catch (e) { x.src.mp4 = null; if (!quiet) toast(`${label}: the fast reader couldn't decode this file (${e.message || e}) — using the slower way`); } } // play just this clip (from a little before to a little after) and keep every frame
  const raw = []; let rate = 1, frames = null;
  // the film's true frame spacing, measured once per file by playing a moment very slowly (at full speed a busy computer can drop every other frame evenly, which looks like half the frame rate)
  if (!x.src.dt) { const ts = []; await gfPlayThrough(v, Math.max(0, x.p.ta + 0.2), Math.min(v.duration, x.p.ta + 0.6), 0.25, t => ts.push(t)); const d0 = []; for (let i = 1; i < ts.length; i++) d0.push(ts[i] - ts[i - 1]); d0.sort((p, q) => p - q); x.src.dt = d0[Math.floor(d0.length * 0.25)] || 1 / 30; }
  for (let attempt = 0; attempt < 4 && !frames; attempt++) { raw.length = 0;
    await gfPlayThrough(v, Math.max(0, x.p.lo - 0.05), Math.min(v.duration, x.p.hi + 0.05), rate, (t, meta) => { const sg = smallGray(v); const r = { t, sg, c: gfCol(v), e: gfEdge(sg) }; r.blob = createImageBitmap(v).then(encFrame); raw.push(r); },
      t => { if (!quiet) toast(`${label}: pulling frames ${Math.round(Math.max(0, Math.min(1, (t - x.p.lo) / Math.max(0.1, x.p.hi - x.p.lo))) * 100)}%`); });
    const d = []; for (let i = 1; i < raw.length; i++) d.push(raw[i].t - raw[i - 1].t); const med = x.src.dt, gaps = d.filter(q => q > med * 1.5).length;
    if (gaps && attempt < 3) { await Promise.allSettled(raw.map(r => r.blob)); rate /= 2; continue; } // a frame slipped by: go again, slower
    const rates = [23.976, 25, 29.97, 30, 50, 59.94, 60]; x.src.fps = rates.reduce((p, q) => Math.abs(1 / q - med) < Math.abs(1 / p - med) ? q : p);
    // the exact first and last frame of the clip: the hard changes nearest the rough edges found while scanning
    // frame to frame a clip barely changes, so even a cut between two similar-looking field shots stands out against its neighbours
    const fs = raw.map((r, i) => i ? gfSim(raw[i - 1], r) : 1), hardF = i => gfDark(raw[i - 1].sg) !== gfDark(raw[i].sg) || fs[i] < 0.5 || (fs[i] < 0.92 && (i < 2 || fs[i - 1] > fs[i] + 0.12) && (i + 1 >= fs.length || fs[i + 1] > fs[i] + 0.12));
    let a = 0, z = raw.length - 1; for (let i = 1; i < raw.length; i++) if (hardF(i) && raw[i].t <= x.p.ta + 1e-3) a = i;
    for (let i = raw.length - 1; i > a; i--) if (hardF(i) && raw[i].t > x.p.tb + 1e-3) z = i - 1;
    if (!quiet) toast(`${label}: finishing pictures…`);
    const blobs = await Promise.all(raw.slice(a, z + 1).map(r => r.blob)); raw.forEach((r, i) => { if (i < a || i > z) r.blob.catch(() => {}); });
    frames = blobs.map((blob, j) => ({ t: (base + j) * 1000 / x.src.fps, blob, sg: raw[a + j].sg, k: base + j }));
    if (gaps && !quiet) toast(`${label}: ${gaps} frame${gaps > 1 ? 's' : ''} skipped even at slow speed — timing may be off by a frame there`); }
  return frames || []; }
// plays you've opened stay ready for the session, and the next one is prepared in the background while you work
GF.cache = new Map(); GF.pre = Promise.resolve();
function gfPrepVideo(src) { if (!src.vp) { src.vp = document.createElement('video'); src.vp.muted = true; src.vp.preload = 'auto'; src.vp.playsInline = true; src.vp.src = src.v.src; } return src.vp; }
const gfKey = q => q && q.w ? q.w.p.ta.toFixed(2) : '';
// DVSport clips run 15–50 s each; only the kick itself (snap to landing) is pulled, so a play loads in seconds instead of minutes
GF.win = GF.win || {};
const gfNarrow = (x, w) => w ? { ...x, p: { ...x.p, ta: w[0], tb: w[1], lo: w[0], hi: w[1] } } : x;
const gfKickLen = i => { try { const g = CLOUD.games.length ? gfPbpG() : null, k = g && g.kicks[i]; return k && (k.kind === 'FG' || k.kind === 'PAT') ? 4.5 : 8; } catch (e) { return 8; } };
function gfPickWin(x, label, len) { return new Promise(done => { const F = x.src; if (!F.file || x.p.tb - x.p.ta <= len + 2) { done(null); return; }
  const box = $('gfWin'), v = $('gfWinV'); if (!F.pvUrl) F.pvUrl = URL.createObjectURL(F.file); if (v.src !== F.pvUrl) v.src = F.pvUrl;
  $('gfWinT').textContent = label; $('gfWinN').textContent = `Scrub or play to just before the snap, then press Snap is here (S). Only ${len} s from there is pulled. Clip is ${(x.p.tb - x.p.ta).toFixed(0)} s long.`;
  const a = x.p.ta, b = x.p.tb, bar = $('gfWinR'); bar.min = a; bar.max = b; bar.step = 0.05; bar.value = a; const go = () => { v.currentTime = a; }; v.readyState >= 1 ? go() : v.addEventListener('loadedmetadata', go, { once: true });
  const tick = () => { if (v.currentTime > b) { v.pause(); v.currentTime = b; } if (v.currentTime < a - 0.2) v.currentTime = a; bar.value = v.currentTime; $('gfWinC').textContent = (v.currentTime - a).toFixed(1) + ' s'; };
  v.ontimeupdate = tick; bar.oninput = () => { v.pause(); v.currentTime = +bar.value; };
  const end = w => { v.pause(); v.ontimeupdate = null; box.hidden = true; removeEventListener('keydown', key, true); done(w); };
  const snap = () => { const t = v.currentTime; end([Math.max(a, t - 1), Math.min(b, t - 1 + len + 1)]); };
  const key = e => { if (box.hidden) return; if (e.key === 's' || e.key === 'S') { e.preventDefault(); e.stopPropagation(); snap(); } else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); v.paused ? v.play() : v.pause(); } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); v.pause(); v.currentTime += (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 1 / 30); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end('cancel'); } };
  addEventListener('keydown', key, true); $('gfWinSnap').onclick = snap; $('gfWinAll').onclick = () => end(null); $('gfWinX').onclick = () => end('cancel'); $('gfWinPlay').onclick = () => v.paused ? v.play() : v.pause(); box.hidden = false; }); }
function gfFetch(i, bg) { const q0 = gfPairs()[i]; if (!q0 || !q0.w) return null; const key = gfKey(q0); if (GF.cache.has(key)) return GF.cache.get(key);
  const W = GF.win[key]; if (!W && !q0.w.src.stored && q0.w.src.file && (q0.w.p.tb - q0.w.p.ta > gfKickLen(i) + 2 || (q0.t && q0.t.p.tb - q0.t.p.ta > gfKickLen(i) + 2))) { if (bg) return null; }
  const q = { ...q0, w: gfNarrow(q0.w, W && W.w), t: q0.t ? gfNarrow(q0.t, W && W.t) : null };
  const job = async () => { if (q.w.src.stored || !q.w.src.file) { const R = await storedPlay(q); if (!R || !R.w) throw new Error('This play was not kept in the site — pick the film file again to pull it.');
      const xs = (seg, p) => ({ src: { mp4: seg, file: seg.blob, fps: null }, p }); const wx = xs(R.w, R.wp), wf = await gfExtractMP4(wx, `Play ${i + 1} wide`, 0, bg), tf = R.t ? await gfExtractMP4(xs(R.t, R.tp), `Play ${i + 1} tight`, wf.length + 2, bg) : []; return { wf, tf, fps: wx.src.fps }; }
    const vw_ = bg ? gfPrepVideo(q.w.src) : q.w.src.v; if (bg && vw_.readyState < 2) await new Promise(r => { vw_.onloadeddata = r; setTimeout(r, 4000); });
    const wf = await gfExtract(q.w, `Play ${i + 1} wide`, 0, vw_, bg), tv = q.t ? (bg ? gfPrepVideo(q.t.src) : q.t.src.v) : null; if (tv && bg && tv.readyState < 2) await new Promise(r => { tv.onloadeddata = r; setTimeout(r, 4000); });
    const tf = q.t ? await gfExtract(q.t, `Play ${i + 1} tight`, wf.length + 2, tv, bg) : []; return { wf, tf, fps: q.w.src.fps }; };
  const pr = bg ? (GF.pre = GF.pre.then(job, job)) : job(); pr.catch(() => GF.cache.delete(key)); GF.cache.set(key, pr);
  // keep only a few plays in memory: this one, the one before and the next
  const P = gfPairs(), keepK = new Set([i - 1, i, i + 1].map(j => gfKey(P[j]))); for (const k of [...GF.cache.keys()]) if (!keepK.has(k) && GF.cache.size > 3) GF.cache.delete(k);
  return pr; }
async function gfOpen(i) { const P = gfPairs(), q = P[i]; if (!q || GF.busy) return; GF.busy = true; $('mGF').hidden = true;
  try { stopPreview && stopPreview(); if (S.gf && SRC && SRC.frames && S.gf.key) GF.saved[S.gf.key] = { S: JSON.stringify(S), keep: SRC.frames.map(f => f.k) }; if (!q.w) return; const key = gfKey(q), ready = GF.cache.has(key); if (ready) toast(`Play ${i + 1}: opening…`);
    if (!ready && !GF.win[key] && !GF.saved[key] && !q.w.src.stored && q.w.src.file) { const len = gfKickLen(i); const w = await gfPickWin(q.w, `Play ${i + 1} — wide: find the snap`, len); if (w === 'cancel') { $('mGF').hidden = false; return; } const t = q.t ? await gfPickWin(q.t, `Play ${i + 1} — tight: find the snap`, len) : null; if (t === 'cancel') { $('mGF').hidden = false; return; } GF.win[key] = { w, t }; } let got; try { got = await gfFetch(i, false); } catch (e) { toast(e.message || String(e)); return; } if (!got) return; const wf = got.wf, tf = got.tf; q.w.src.fps = got.fps || q.w.src.fps;
    const name = `${GF.wide.name} · play ${i + 1}`; if (!q.w) return; await loadClip(wf.concat(tf), name);
    S.cuts = tf.length ? [wf.length] : []; S.fps = q.w.src.fps; $('fps').value = S.fps; S.fpsSure = true; S.timeBy = 'frames'; $('timeBy').value = 'frames'; S.capInfo = null;
    S.gf = { i, key, n: P.length, wide: GF.wide.name, tight: GF.tight ? GF.tight.name : null };
    const sv = GF.saved[key]; if (sv) { if (sv.keep) { const keep = new Set(sv.keep); SRC.frames = SRC.frames.filter(f => keep.has(f.k)); } total = SRC.frames.length; S = JSON.parse(sv.S); trimHist = []; bmpCache.clear(); for (const k in camCache) delete camCache[k]; await seek(0); }
    bindAll(); render(); if (sv) { toast(`Play ${i + 1} of ${P.length}: back where you left it.`); return; } if (ready) { toast(`Play ${i + 1} of ${P.length}: ready.`); return; }
    toast(`Play ${i + 1} of ${P.length}: ${wf.length} wide frames${tf.length ? ` + ${tf.length} tight` : ''}, every frame at ${S.fps} fps — exact timing. Trim each angle with Start here [ / End here ] inside that angle.`);
  } finally { GF.busy = false; if (S.gf && S.gf.i === i && i + 1 < P.length) setTimeout(() => gfFetch(i + 1, true), 300); } }

// ---------- Claude storage: the library, each kick's clips and the play-by-play live in your Claude account, on every computer ----------
const CLOUD = { db: null, assets: null, dl: null, on: false, games: [] };
CLOUD.ready = (async () => { for (let i = 0; i < 40 && !(self.claude && self.claude.use); i++) await new Promise(r => setTimeout(r, 100)); if (!(self.claude && self.claude.use)) return false;
  try { const [db, as, dl] = await Promise.all([self.claude.use('db'), self.claude.use('assets'), self.claude.use('downloads')]); CLOUD.db = db; CLOUD.assets = as; CLOUD.dl = dl; CLOUD.on = !!(db && as); } catch (e) { CLOUD.on = false; }
  if (CLOUD.on) { document.body.classList.add('incloud'); try { await cloudGames(); } catch (e) {} try { await cloudMigrate(); } catch (e) {} try { qkDraw(); } catch (e) {} }
  return CLOUD.on; })();
const blobUrl = id => '/_blob/' + id;
async function cloudUpload(blob, type) { const b = blob.type ? blob : new Blob([blob], { type }); const r = await CLOUD.assets.upload(b); return r.id; }
async function cloudFetch(id) { const r = await fetch(blobUrl(id)); if (!r.ok) throw new Error('could not load a saved file (' + r.status + ')'); return r.blob(); }
async function cloudGames() { const s = await CLOUD.db.collection('games').get(); CLOUD.games = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.date < b.date ? -1 : 1)); return CLOUD.games; }
const seasonTags = () => { const y = new Date().getFullYear(), ys = [y - 1, y, y + 1]; return ys.flatMap(Y => ['Pre-season', 'In-season', 'Off-season'].map(p => `${Y} ${p}`)); };
// kicks saved on this computer before the move go up once
async function cloudMigrate() { let local = []; try { local = await KLIB.localGet(); } catch (e) { return; } if (!local.length) return; let done = {}; try { done = JSON.parse(localStorage.getItem('kftMoved') || '{}'); } catch (e) {}
  const todo = local.filter(k => !done[k.id]); if (!todo.length) return; toast(`Moving ${todo.length} kick${todo.length > 1 ? 's' : ''} from this computer into your Claude library…`);
  for (const k of todo) { try { await KLIB.libPut([k]); done[k.id] = 1; localStorage.setItem('kftMoved', JSON.stringify(done)); } catch (e) {} } toast(`Moved ${todo.length} kick${todo.length > 1 ? 's' : ''} into your Claude library — they're on every computer now.`); }
// a kick's clip: the compressed pictures copied straight out of the film into a small MP4 (no re-encoding, nothing lost)
function mp4MuxBlob(seg, t0, t1) { const S = seg.samples, ts = seg.ts; let i0 = -1, i1 = -1;
  for (let i = 0; i < S.length; i++) { const c = S[i].cts / ts; if (c >= t0 - 1e-4 && c <= t1 + 1e-4) { if (i0 < 0 || i < i0) i0 = i; if (i > i1) i1 = i; } }
  if (i0 < 0) return null; while (i0 > 0 && !S[i0].is_sync) i0--; i1 = Math.min(S.length - 1, i1 + 3);
  const f = MP4Box.createFile(), desc = seg.description, rec = desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength), dur = S.slice(i0, i1 + 1).reduce((a, q) => a + q.duration, 0);
  const id = f.addTrack({ type: seg.codec.split('.')[0], width: seg.w, height: seg.h, timescale: ts, duration: dur, media_duration: dur, avcDecoderConfigRecord: rec, nb_samples: i1 - i0 + 1 });
  return seg.blob.arrayBuffer().then(ab => { const buf = new Uint8Array(ab), base = S[i0].cts, dl = []; let acc = 0; for (let i = i0; i <= i1; i++) { dl.push(acc); acc += S[i].duration; }
    let shift = 0; for (let i = i0; i <= i1; i++) shift = Math.max(shift, dl[i - i0] - (S[i].cts - base));
    for (let i = i0; i <= i1; i++) { const q = S[i]; f.addSample(id, buf.subarray(q.offset, q.offset + q.size), { duration: q.duration, dts: dl[i - i0], cts: q.cts - base + shift, is_sync: q.is_sync }); }
    const out = f.getBuffer(); return { blob: new Blob([out.buffer || out], { type: 'video/mp4' }), t0: (base - shift) / ts }; }); }
const CLIP_MAX = 30 * 1024 * 1024;
async function playSegs() { if (!(S.gf && S.gf.key && GF.wide)) return null; const q = gfPairs().find(x => gfKey(x) === S.gf.key); if (!q) return null; let R = null; try { R = await storedPlay(q); } catch (e) {}
  if (R && R.w) return { w: R.w, t: R.t };
  if (q.w.src.mp4 && q.w.src.file) return { w: await segOf(q.w.src, q.w.p.lo - 0.05, q.w.p.hi + 0.05), t: q.t && q.t.src.mp4 ? await segOf(q.t.src, q.t.p.lo - 0.05, q.t.p.hi + 0.05) : null }; return null; }
// upload the clips + every click for one library kick; returns a note for the user or null
async function cloudKeepClip(k) { const cut = (S.cuts || [])[0] ?? total, segs = await playSegs().catch(() => null);
  const angle = (a, b) => SRC.frames.slice(a, b).map(f => f.ft).filter(v => v != null);
  const ftW = angle(0, cut), ftT = angle(cut, total), up = { stateId: await cloudUpload(new Blob([JSON.stringify({ S, ftW, ftT, cut, fps: S.fps })], { type: 'application/json' })) };
  let note = null;
  if (segs && ftW.length) { try { const mk = async (seg, ft) => { if (!seg || !ft.length) return null; const m = await mp4MuxBlob(seg, Math.min(...ft) - 0.001, Math.max(...ft) + 0.001); if (!m) return null; if (m.blob.size > CLIP_MAX) throw new Error(`a clip is ${(m.blob.size / 1048576).toFixed(0)} MB, over the 30 MB limit`); return { id: await cloudUpload(m.blob), t0: m.t0 }; };
      const cw = await mk(segs.w, ftW), ct = await mk(segs.t, ftT); if (cw) { up.clipW = cw.id; up.clipW0 = cw.t0; } if (ct) { up.clipT = ct.id; up.clipT0 = ct.t0; } } catch (e) { note = 'Saved the numbers and clicks — the clip wasn\'t kept: ' + (e.message || e) + '.'; } }
  else note = 'Saved the numbers and clicks. The clip is only kept for plays opened through Game film.';
  await CLOUD.db.doc('kicks/' + k.id).update(up); return note; }
async function cloudOpenKick(id) { const snap = await CLOUD.db.doc('kicks/' + id).get(); if (!snap.exists) { toast('That kick is no longer in the library.'); return; } const k = snap.data();
  if (!k.stateId) { toast('This kick was saved without its clicks or clip.'); return; } $('mLib') && ($('mLib').hidden = true); toast('Opening the kick from your library…');
  const st = JSON.parse(await (await cloudFetch(k.stateId)).text()); const frames = [];
  // the clip's clock starts at its first picture; ft are times in the original film
  const pull = async (cid, ft0, base, off) => { if (!cid || !ft0.length) return []; const ft = ft0.map(v => v - (off || 0)), blob = await cloudFetch(cid), M = await mp4Open(blob); if (!M) throw new Error('this browser cannot read the clip'); const want = new Set(ft.map(v => Math.round(v * 1000))), raw = [];
    await mp4Frames(M, blob, Math.min(...ft) - 0.002, Math.max(...ft) + 0.002, (f, t) => { const key = Math.round(t * 1000); if (!want.has(key) && ![-1, 1].some(d => want.has(key + d))) { f.close(); return; } ENC.inflight++; const r = { t }; r.blob = createImageBitmap(f).then(b => { f.close(); return encFrame(b); }).finally(() => ENC.inflight--); raw.push(r); });
    raw.sort((a, b) => a.t - b.t); const blobs = await Promise.all(raw.map(r => r.blob)); return blobs.map((blob, j) => ({ t: (base + j) * 1000 / (st.fps || 30), blob, ft: raw[j].t + (off || 0), k: base + j })); };
  const wf = await pull(k.clipW, st.ftW || [], 0, k.clipW0), tf = await pull(k.clipT, st.ftT || [], wf.length + 2, k.clipT0);
  if (!wf.length) { toast('The clip for this kick could not be read.'); return; }
  await loadClip(wf.concat(tf), k.name); S = st.S; if (tf.length) S.cuts = [wf.length]; S.fpsSure = true; trimHist = []; for (const kk in camCache) delete camCache[kk]; bindAll(); await seek(0); render(); toast(`Opened "${k.name}" from your library.`); }
// ---------- the film lives in the site: after one read, every play's wide and tight are copied out of the film and kept in this browser ----------
const FDB = { db: null, t: null };
const fdb = () => FDB.db || (FDB.db = new Promise((res, rej) => { const r = indexedDB.open('kftFilm', 2); r.onupgradeneeded = () => { const d = r.result; ['films', 'plays', 'clips'].forEach(n => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' }); }); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const ftx = async (store, mode, fn) => { const db = await fdb(); return new Promise((res, rej) => { const tx = db.transaction(store, mode), st = tx.objectStore(store), out = fn(st); tx.oncomplete = () => res(out && out.result !== undefined && out instanceof IDBRequest ? out.result : out instanceof IDBRequest ? out.result : out); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); };
const filmId = F => F.id || (F.id = `${F.name}|${F.file ? F.file.size : ''}${GF.pat === 'sep' && GF.tight ? ` + ${GF.tight.name}|${GF.tight.file ? GF.tight.file.size : ''}` : ''}`);
const clipRec = c => ({ ta: c.ta, tb: c.tb, lo: c.lo, hi: c.hi, role: c.role, manual: !!c.manual, cutKind: c.cutKind, cutSim: c.cutSim, still: c.still, short: c.short, thumb: c.thumb, gr: c.gr, fc: c.ft ? Array.from(c.ft.c) : null, fe: c.ft ? Array.from(c.ft.e) : null });
const clipBack = c => ({ ...c, sg: c.fc ? Float32Array.from(c.fc) : null, ft: c.fc ? { c: Float32Array.from(c.fc), e: Float32Array.from(c.fe) } : null });
// copy the compressed pictures for one clip straight out of the film (no decoding): from the keyframe before it to its end
async function segOf(src, lo, hi) { const M = src.mp4; if (!M) return null; const S = M.samples, ts = M.ts; let i0 = -1, i1 = -1;
  for (let i = 0; i < S.length; i++) { const c = S[i].cts / ts; if (c >= lo - 1e-4 && c <= hi + 1e-4) { if (i0 < 0 || i < i0) i0 = i; if (i > i1) i1 = i; } } if (i0 < 0) return null;
  while (i0 > 0 && !S[i0].is_sync) i0--; i1 = Math.min(S.length - 1, i1 + 4); let base = Infinity, end = 0; for (let i = i0; i <= i1; i++) { base = Math.min(base, S[i].offset); end = Math.max(end, S[i].offset + S[i].size); }
  const ab = await src.file.slice(base, end).arrayBuffer();
  return { codec: M.codec, w: M.w, h: M.h, description: M.description, ts, dt: M.dt, samples: S.slice(i0, i1 + 1).map(q => ({ cts: q.cts, duration: q.duration, is_sync: q.is_sync, offset: q.offset - base, size: q.size })), blob: new Blob([ab]) }; }
function filmRecord(F) { return { id: filmId(F), name: F.name, size: F.file ? F.file.size : F.size, pat: GF.pat, off: GF.off, at: Date.now(), removed: [...(GF.removed || [])], saved: GF.saved,
  clips: F.clips.map(clipRec), tight: GF.pat === 'sep' && GF.tight ? { name: GF.tight.name, clips: GF.tight.clips.map(clipRec) } : null,
  strip: F.strip, nPlays: gfPairs().length }; }
function filmPersistSoon() { clearTimeout(FDB.t); FDB.t = setTimeout(filmPersist, 1200); }
async function filmPersist() { const F = GF.wide; if (!F || (GF.pat === 'sep' && !GF.tight)) return; if (GF.pat === 'sep' && F.id && GF.tight && !F.id.includes(' + ')) F.id = null; try { if (S.gf && S.gf.key && SRC && SRC.frames) GF.saved[S.gf.key] = { S: JSON.stringify(S), keep: SRC.frames.map(f => f.k) }; await ftx('films', 'readwrite', st => st.put(filmRecord(F))); if (F.mp4 && F.file && (GF.pat !== 'sep' || (GF.tight && GF.tight.mp4))) filmSavePlays(); else if (F.file) gfSaveState('no', 'this film\'s format can\'t be read directly, so its plays can\'t be kept — keep the file handy'); } catch (e) { console.warn('film save', e); gfSaveState('no', 'the browser refused to save (' + (e.message || e) + ')'); } }
// copy out every play that isn't stored yet (runs in the background; quick, it's only copying)
function gfSaveState(kind, msg) { const el = $('gfSave'); if (!el) return; el.hidden = false; el.className = 'gfsave ' + kind; el.textContent = (kind === 'ok' ? '✓ Saved: ' : kind === 'no' ? '✕ Not saved: ' : kind === 'part' ? '◐ Partly saved: ' : '… ') + msg; }
async function filmSavePlays() { const F = GF.wide; if (!F || !F.mp4 || !F.file || FDB.saving) return; FDB.saving = true; try { const id = filmId(F), P = gfPairs(), have = new Set(await ftx('plays', 'readonly', st => st.getAllKeys()));
    let n = 0; for (let i = 0; i < P.length; i++) { const q = P[i], key = id + '|' + gfKey(q); if (have.has(key) || !q.w) continue;
      const w = await segOf(q.w.src, q.w.p.lo - 0.05, q.w.p.hi + 0.05), t = q.t ? await segOf(q.t.src, q.t.p.lo - 0.05, q.t.p.hi + 0.05) : null;
      await ftx('plays', 'readwrite', st => st.put({ id: key, film: id, key: gfKey(q), w, t, wp: { ...q.w.p, thumb: undefined, sg: undefined, ft: undefined }, tp: q.t ? { ...q.t.p, thumb: undefined, sg: undefined, ft: undefined } : null })); n++;
      gfSaveState('busy', `keeping the plays in the site… ${i + 1} of ${P.length}`); }
    const kept = (await ftx('plays', 'readonly', st => st.getAllKeys())).filter(k => k.startsWith(id + '|')).length; gfSaveState('ok', `all ${P.length} plays are kept in the site (${kept} stored) — next time open this film from Saved films, no file needed`); gfDrawSaved();
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
  } catch (e) { gfSaveState('no', 'the browser refused to store them (' + (e.message || e) + ') — it may be out of space; Saved films shows how much is used'); } finally { FDB.saving = false; } }
async function filmList() { try { return (await ftx('films', 'readonly', st => st.getAll())) || []; } catch (e) { return []; } }
async function filmOpen(id) { const R = await ftx('films', 'readonly', st => st.get(id)); if (!R) return;
  GF.wide = { id: R.id, name: R.name, size: R.size, file: null, v: null, mp4: null, stored: true, fps: null, strip: R.strip || [], clips: R.clips.map(clipBack) };
  GF.tight = R.tight ? { name: R.tight.name, file: null, v: null, mp4: null, stored: true, clips: R.tight.clips.map(clipBack) } : null; GF.pat = R.pat; $('gfPat').value = R.pat; GF.off = R.off || 0; GF.removed = new Set(R.removed || []); GF.saved = R.saved || {}; GF.cache = new Map(); GF.report = null;
  $('gfStatus').textContent = `${R.name}: opened from the site — no file needed.`; gfDraw(); const have = (await ftx('plays', 'readonly', st => st.getAllKeys())).filter(k => k.startsWith(R.id + '|')).length; gfSaveState(have >= gfPairs().length ? 'ok' : 'part', have >= gfPairs().length ? `all ${have} plays are kept in the site` : `${have} of ${gfPairs().length} plays are kept — pick the film file again to keep the rest`); }
async function filmDelete(id) { const keys = (await ftx('plays', 'readonly', st => st.getAllKeys())).filter(k => k.startsWith(id + '|')); await ftx('plays', 'readwrite', st => { keys.forEach(k => st.delete(k)); }); await ftx('films', 'readwrite', st => st.delete(id)); if (GF.wide && GF.wide.id === id) { GF.wide = null; } gfDrawSaved(); gfDraw(); }
async function gfDrawSaved() { const L = await filmList(), box = $('gfSaved'); if (!L.length) { box.innerHTML = ''; return; }
  let used = ''; try { const e = await navigator.storage.estimate(); used = ` · ${(e.usage / 1e9).toFixed(1)} GB used of ${(e.quota / 1e9).toFixed(0)} GB available`; } catch (e) {}
  box.innerHTML = `<div style="font-size:12px;font-weight:600;color:#555;margin:4px 0">SAVED FILMS${used}</div>` + L.sort((a, b) => b.at - a.at).map(R => `<div class="gfrow"><b style="width:auto;text-align:left;flex:1">${R.name}</b><span style="font-size:12px;color:#555">${R.nPlays || '?'} plays · saved ${new Date(R.at).toLocaleDateString()}</span><button class="primary" data-filmopen="${R.id}">Open</button><button data-filmdel="${R.id}">Delete</button></div>`).join(''); }
$('gfSaved').onclick = e => { const o = e.target.closest('[data-filmopen]'), d = e.target.closest('[data-filmdel]'); if (o) filmOpen(o.dataset.filmopen); if (d) { if (d.dataset.sure) filmDelete(d.dataset.filmdel); else { d.dataset.sure = '1'; d.textContent = 'Sure? Delete film'; setTimeout(() => { delete d.dataset.sure; d.textContent = 'Delete'; }, 4000); } } };
// a stored play, read back out of the site
async function storedPlay(q) { const F = GF.wide; const R = await ftx('plays', 'readonly', st => st.get(filmId(F) + '|' + gfKey(q))); return R; }
$('gfBtn').onclick = () => { $('mGF').hidden = false; gfDraw(); gfDrawSaved(); };
$('gfClose').onclick = () => $('mGF').hidden = true;
$('gfSplitF').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { const j = JSON.parse(await f.text()); const clips = j.kftSplit ? j.clips : (j.clips && j.pattern ? j.clips.map(c => ({ ta: c.ta, tb: c.tb, role: c.role, kind: c.kind })) : null); if (!clips) throw new Error('not a split file or film report'); GF.splitFile = { file: j.file, pat: j.pat || j.pattern || 'SWT', clips }; $('gfStatus').textContent = `Split for "${j.file}" is ready (${clips.length} clips). Now pick that film with Film file… — it won't be re-read.`; } catch (err) { toast('Could not use that file: ' + (err.message || err)); } };
$('gfWide').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) gfLoad('wide', f); };
$('gfTight').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) gfLoad('tight', f); };
$('gfPat').onchange = () => { GF.pat = $('gfPat').value; GF.off = 0; GF.saved = {}; if (GF.wide) { GF.wide.clips.forEach(c => { delete c.manual; }); gfAutoRoles(GF.wide); } gfDraw(); };
$('gfMinus').onclick = () => { if (GF.pat !== 'sep' && GF.off <= 0) return; GF.off--; GF.saved = {}; gfDraw(); }; $('gfPlus').onclick = () => { GF.off++; GF.saved = {}; gfDraw(); };
$('gfRep').onclick = () => { if (!GF.report) return; const F = GF.wide, rep = { ...GF.report, pattern: GF.pat, clips: F ? F.clips.map(c => ({ ta: +c.ta.toFixed(2), tb: +c.tb.toFixed(2), role: c.role, kind: c.cutKind, gr: +(c.gr || 0).toFixed(3), cutSim: +(c.cutSim || 0).toFixed(3) })) : [] };
  dl(`Film report ${(GF.report.file || 'film').replace(/\.[^.]+$/, '')}.json`, new Blob([JSON.stringify(rep)], { type: 'application/json' })); };
$('gfEdit').onclick = () => { $('gfClips').hidden = !$('gfClips').hidden; GF.splitAt = null; gfDraw(); };
$('gfClips').onchange = e => { const sel = e.target.closest('[data-gfrole]'); if (!sel) return; const c = GF.wide.clips[+sel.dataset.gfrole]; c.role = sel.value; c.manual = true; gfAutoRoles(GF.wide); GF.saved = {}; gfDraw(); };
$('gfClips').onclick = e => { const F = GF.wide; if (!F) return; const pv = e.target.closest('[data-gfpv]'); if (pv && !GF.splitAt && GF.splitAt !== 0) { gfPreview(pv.dataset.gfpv); return; } const j = e.target.closest('[data-gfjoin]'), sp = e.target.closest('[data-gfsplit]'), cut = e.target.closest('[data-gfcut]');
  if (j) { const i = +j.dataset.gfjoin, m = gfMerge([F.clips[i - 1], F.clips[i]]); m.role = F.clips[i - 1].role; m.manual = F.clips[i - 1].manual; m.cutKind = F.clips[i - 1].cutKind; m.short = false; F.clips.splice(i - 1, 2, m); gfAutoRoles(F); GF.saved = {}; gfDraw(); return; }
  if (sp) { const i = +sp.dataset.gfsplit; GF.splitAt = GF.splitAt === i ? null : i; gfDraw(); return; }
  if (cut && GF.splitAt != null) { const i = GF.splitAt, c = F.clips[i], t = +cut.dataset.gfcut, th = F.strip.find(q => q.t === t);
    const a = { ...c, tb: t - 1, hi: t, short: false }, b = { ...c, ta: t, lo: t - 1, thumb: th ? th.img : c.thumb, cutSim: 0, cutKind: 'hard', manual: false, short: false }; delete b.role; F.clips.splice(i, 1, a, b); GF.splitAt = null; gfAutoRoles(F); GF.saved = {}; gfDraw(); } };
function gfPreview(spec) { const [ta, tb, kind] = spec.split('|'), a = +ta, b = +tb, F = kind === 't' && GF.pat === 'sep' ? GF.tight : GF.wide; const box = $('gfPv'), v = $('gfPvV'), note = $('gfPvN');
  if (!F || !F.file) { note.textContent = 'This film was opened from saved plays, so the full film is not here. Load the film again in Game film to see clips full size.'; v.hidden = true; box.hidden = false; return; }
  if (!F.pvUrl) F.pvUrl = URL.createObjectURL(F.file); if (v.src !== F.pvUrl) v.src = F.pvUrl; v.hidden = false;
  const still = kind === 's', start = still ? a + Math.min(0.5, (b - a) / 2) : a + 0.05;
  note.textContent = still ? `Scoreboard at ${mmss(a)} in the film — read the quarter and clock, and check it against our kicks.` : `${kind === 't' ? 'Tight' : 'Wide'} clip, ${mmss(a)}–${mmss(b)} in the film. Press play to watch it; it stops at the end of the clip.`;
  v.dataset.end = still ? '' : String(b); v.controls = !still; v.pause(); const go = () => { v.currentTime = start; }; v.readyState >= 1 ? go() : v.addEventListener('loadedmetadata', go, { once: true }); box.hidden = false; }
$('gfPvV').ontimeupdate = () => { const v = $('gfPvV'), e = +v.dataset.end; if (e && v.currentTime >= e) v.pause(); };
$('gfPvClose').onclick = () => { $('gfPvV').pause(); $('gfPv').hidden = true; };
$('gfPv').onclick = e => { if (e.target.id === 'gfPv') $('gfPvClose').click(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('gfPv').hidden) { e.stopPropagation(); $('gfPvClose').click(); } }, true);
const gfPbpG = () => CLOUD.games.find(g => g.id === $('gfPbpGame').value) || null;
const pkTxt = k => `Q${k.q} ${k.clock || ''} · ${({ KO: "Kickoff", P: "Punt", FG: "FG", PAT: "PAT" })[k.kind]} ${k.los || ''} · ${(k.kicker || '').replace(/^#\d+ /, '')} · ${k.result || ''}`;
function gfPbpLabel(i, n) { const g = CLOUD.games.length ? gfPbpG() : null; if (!g) return ''; const k = g.kicks[i]; return k ? `<span class="gfpk${n !== g.kicks.length ? ' off' : ''}" title="Our kick ${i + 1} in the play-by-play — plays and kicks pair in order">${esc(pkTxt(k))}</span>` : '<span class="gfpk off">no kick left in the play-by-play — likely theirs</span>'; }
function gfPbpDraw(n) { const box = $('gfPbp'); if (!CLOUD.games.length || !GF.wide) { box.hidden = true; return; } box.hidden = false; const sel = $('gfPbpGame');
  if (!sel.options.length) { sel.innerHTML = '<option value="">— pick the game —</option>' + CLOUD.games.map(g => `<option value="${esc(g.id)}">${esc(g.date.slice(5).replace('-', '/'))} ${g.ha === 'away' ? '@' : 'vs'} ${esc(g.opp)}</option>`).join(''); const nm = (GF.wide.name || '').toLowerCase(), hit = CLOUD.games.find(g => nm.includes(g.opp.toLowerCase().split(' ')[0])) || CLOUD.games.find(g => g.id === $('qkGameSel').value); if (hit) sel.value = hit.id; }
  const g = gfPbpG(); if (!g) { $('gfPbpSum').textContent = 'Pick the game to line the plays up with our kicks.'; $('gfPbpList').innerHTML = ''; return; }
  const d = n - g.kicks.length; $('gfPbpSum').innerHTML = `${g.kicks.length} of our kicks · ${n} plays in the film. ${d > 0 ? `<b style="color:#b00">Remove ${d} play${d > 1 ? 's' : ''}</b> (theirs) so they line up.` : d < 0 ? `<b style="color:#b00">${-d} of our kicks are missing</b> from the film.` : '<b style="color:#11865b">They line up one to one.</b>'} Check each scoreboard clock against this list.`;
  $('gfPbpList').innerHTML = g.kicks.map((k, i) => `<div class="${PBPQ.used.has(g.id + ':' + k.n) ? 'done' : ''}${i >= n ? ' nop' : ''}"><b>${i < n ? 'Play ' + (i + 1) : '—'}</b> · ${esc(pkTxt(k))}${PBPQ.used.has(g.id + ':' + k.n) ? ' ✓' : ''}</div>`).join(''); }
$('gfPbpGame').onchange = async () => { $('qkGameSel').value = $('gfPbpGame').value; await qkUsedRefresh(); gfDraw0(); };
function gfRemove(i) { const q = gfPairs()[i]; if (!q) return; if (GF.pat !== 'sep') { [q.w, q.t].forEach(x => { if (!x) return; GF.wide.clips.forEach(c => { if (c.ta >= x.p.ta - 1e-3 && c.tb <= x.p.tb + 1e-3) { c.role = 'X'; c.manual = true; } }); }); }
  else { GF.removed = GF.removed || new Set(); GF.removed.add(gfKey(q)); } GF.cache.delete(gfKey(q)); gfDraw(); toast(`Play ${i + 1} removed from the list.`); }
$('gfList').onclick = e => { const pv = e.target.closest('[data-gfpv]'); if (pv) { gfPreview(pv.dataset.gfpv); return; } const del = e.target.closest('[data-gfdel]'); if (del) { gfRemove(+del.dataset.gfdel); return; } const b = e.target.closest('[data-gfopen]'); if (b) gfOpen(+b.dataset.gfopen); };
const gfCurIdx = () => { const P = gfPairs(), k = S.gf && S.gf.key; const j = P.findIndex(q => gfKey(q) === k); return j >= 0 ? j : (S.gf ? S.gf.i : -1); };
$('gfPrev').onclick = () => { if (S.gf && GF.wide) gfOpen(gfCurIdx() - 1); else $('gfBtn').click(); }; $('gfNext').onclick = () => { if (S.gf && GF.wide) gfOpen(gfCurIdx() + 1); else $('gfBtn').click(); };
// ---------- Quick kick: the season numbers in a few minutes a kick — 4 keys, a quick calibration, ~7 ball clicks, the result, save & next ----------
const QK = { on: false, adv: false, n: 7 };
const qkStepSec = () => 0.05, qkStep = () => Math.max(1, Math.round((S.fps || 30) * qkStepSec()));
function qkContact() { return evIn('contact', 0); }
function qkBallCount() { const c = qkContact(); if (c == null) return 0; const [, b] = segRange(0); let n = 0; for (let f = c; f <= b; f++) if (S.frames[f] && S.frames[f].ball && camAt(f)) n++; return n; }
function qkSteps() { const t = S.kType, c = qkContact(), st = [];
  const ev = (k, key, label, help) => st.push({ id: k, label, done: evIn(k, 0) != null || [1, 2, 3].some(g => evIn(k, g) != null), help, go: () => { setMode('mark'); toast(help); } });
  if (t !== 'KO') ev('snap', 'S', 'Snap', 'Step to the frame the ball leaves the snapper\'s hands and press S');
  if (t !== 'KO') ev('catch', 'H', t === 'P' ? 'Catch' : 'Hold', `Step to the frame the ball hits the ${t === 'P' ? 'punter\'s' : 'holder\'s'} hands and press H`);
  st.push({ id: 'contact', label: 'Contact', done: c != null, help: 'Wide angle: step to the frame the foot hits the ball and press K', go: async () => { await seek(Math.min(cur, segRange(0)[1])); setMode('mark'); toast('Wide angle: step to the frame the foot hits the ball and press K'); } });
  st.push({ id: 'cal', label: 'Field', done: c != null && !!camAt(c), help: 'On the contact frame press A (or Auto), check the yard lines, press Enter. If it misses, box 2–4 numbers with N.', go: async () => { if (c == null) return; await seek(c); setMode('cal'); $('autoBtn').click(); } });
  st.push({ id: 'ball', label: `Ball ×${QK.n}`, done: qkBallCount() >= QK.n, help: `Click the ball — the tracker steps ahead ${qkStepSec() * 1000} ms after each click (${QK.n} clicks)`, go: () => qkBallStart() });
  if (t === 'FG') st.push({ id: 'posts', label: 'Posts', done: !!(S.marks.postBall && S.marks.postL && S.marks.postR), help: 'End zone angle: on the frame the ball reaches the posts, click the left upright, the right upright, then the ball', go: async () => { const [a] = segRange(Math.min(1, (S.cuts || []).length)); if (seg(cur) === 0 && (S.cuts || []).length) await seek(a + Math.round((S.fps || 30) * 1.6)); setMode('mark'); $('markSel').value = 'postL'; toast('Click the left upright, the right upright, then the ball where it crosses'); } });
  else st.push({ id: 'land', label: t === 'KO' ? 'Lands' : 'Lands / caught', done: !!S.marks.landB || evIn('land', 0) != null, help: 'Wide angle: on the frame it lands or is caught, click where (or press L)', go: () => { setMode('mark'); if ([...$('markSel').options].some(o => o.value === 'landB')) $('markSel').value = 'landB'; toast('Step to the frame it lands or is caught and click the spot'); } });
  return st; }
async function qkBallStart() { const c = qkContact(); if (c == null) { toast('Set contact first (K)'); return; } if (!camAt(c)) { toast('Calibrate the contact frame first'); return; }
  // follow the camera only for the moment after contact — seconds, and far less to go wrong than following the whole play
  const until = Math.min(segRange(0)[1], c + Math.round((S.fps || 30) * (QK.n * qkStepSec() + 0.2)));
  let need = false; for (let f = c + 1; f <= until; f++) if (!camAt(f) || camAt(f).kind === 'still') { need = true; break; }
  if (need) { toast('Following the camera for the first half-second…'); await followCam(c, true, [{ start: c, dir: 1, until }]); }
  QK.adv = true; setMode('ball'); const f = Object.keys(S.frames).map(Number).filter(f => f > c && S.frames[f].ball && seg(f) === 0).pop(); await seek(Math.min(until, (f ?? c) + qkStep())); render(); toast(`Click the ball (${qkBallCount()} of ${QK.n})`); }
function qkDraw() { const bar = $('qkBar'); bar.hidden = !QK.on; if (!QK.on) return; if (document.activeElement !== $('qkLos')) $('qkLos').value = S.los; { const hs = $('hash'), opts = [...hs.options].map(o => o.value); const v = hs.value; $('qkHash').innerHTML = [...hs.options].map(o => `<option value="${o.value}">${o.text}</option>`).join(''); $('qkHash').value = v; } const st = qkSteps(), next = st.find(s => !s.done), P = GF.wide ? gfPairs() : [], i = S.gf ? gfCurIdx() : -1;
  $('qkSteps').innerHTML = st.map((s, k) => `<button data-qk="${k}" class="${s.done ? 'done' : s === next ? 'next' : ''}">${s.done ? '✓ ' : ''}${s.label}</button>`).join('');
  $('qkHelp').textContent = next ? next.help : 'All set — check the result and press Save & next.'; $('qkPlay').textContent = i >= 0 ? `Play ${i + 1} of ${P.length}` : '';
  $('qkSave').classList.toggle('primary', !next); }
async function qkSave() { if (!SRC) return; const cands = await KLIB.strikeCands().catch(() => []); const kick = $('qkKicker').value.trim(); if (kick) { S.kicker = kick; rememberPlayer('kicker', kick); }
  const k = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: PBPQ.cur && qkGame() ? `${PBPQ.cur.date.slice(5).replace('-', '/')} ${$('qkGame').value} · ${KIND[qkGame().kicks.find(x => x.n === PBPQ.cur.n).kind]} ${S.los} · Q${PBPQ.cur.q} ${PBPQ.cur.clock}` : `${S.gf && GF.wide ? GF.wide.name + ' · play ' + (gfCurIdx() + 1) : S.video || 'Kick'} · ${$('kType').selectedOptions[0].text} · LOS ${S.los}`, kicker: kick, snapper: S.snapper || '', holder: S.holder || '', game: $('qkGame').value.trim(), result: $('qkResult').value, when: new Date().toISOString(), pics: cands.slice(0, 1).map(c => ({ kind: c.kind, src: c.src })), quick: true, ...KLIB.kickData(), seasonTag: $('qkSeason').value, season: ($('qkSeason').value || '').split(' ')[0], phase: ($('qkSeason').value || '').split(' ').slice(1).join(' '), pbp: PBPQ.cur && qkGame() && PBPQ.cur.game === qkGame().id ? PBPQ.cur : null };
  if (!(await KLIB.libPut([k]))) return; loadLibK(); toast('Saving the clip and clicks…'); const note = await KLIB.libKeepClip(k); if (k.pbp) PBPQ.used.add(k.pbp.game + ':' + k.pbp.n); PBPQ.cur = null; QK.saved = (QK.saved || 0) + 1; toast(note ? `Saved (${QK.saved} this session). ${note}` : `Saved with its clip (${QK.saved} this session). Opening the next play…`); $('qkResult').value = ''; qkPlaysFill();
  if (S.gf && GF.wide) { const j = gfCurIdx() + 1; if (j < gfPairs().length) { await gfOpen(j); QK.adv = false; qkNextPlay(); qkDraw(); } else toast('That was the last play in this film.'); } }
// ---------- play-by-play in Quick kick: pick the game, and each clip is matched to our kick from the official play-by-play ----------
const KIND = { KO: 'Kickoff', P: 'Punt', FG: 'FG', PAT: 'PAT' };
const PBPQ = { used: new Set() };
function qkSeasonFill() { const sel = $('qkSeason'), v = sel.value || localStorage.getItem('kftSeason') || `${new Date().getFullYear()} In-season`; const tags = seasonTags(); if (!tags.includes(v)) tags.push(v); sel.innerHTML = tags.map(t => `<option>${esc(t)}</option>`).join(''); sel.value = v; }
function qkGame() { return CLOUD.games.find(g => g.id === $('qkGameSel').value) || null; }
async function qkUsedRefresh() { PBPQ.used = new Set(); try { (await KLIB.libGet()).forEach(k => { if (k.pbp) PBPQ.used.add(k.pbp.game + ':' + k.pbp.n); }); } catch (e) {} }
function qkGamesFill() { const sel = $('qkGameSel'), v = sel.value; sel.innerHTML = '<option value="">— pick the game —</option>' + CLOUD.games.map(g => `<option value="${esc(g.id)}">${esc(g.date.slice(5).replace('-', '/'))} ${g.ha === 'away' ? '@' : 'vs'} ${esc(g.opp)}</option>`).join(''); sel.value = v; $('qkPbp').hidden = !CLOUD.games.length; }
function qkPlaysFill() { const g = qkGame(), sel = $('qkPlaySel'), v = sel.value; if (!g) { sel.innerHTML = '<option value="">—</option>'; return; }
  sel.innerHTML = '<option value="">— which kick —</option>' + g.kicks.map(k => `<option value="${k.n}">${PBPQ.used.has(g.id + ':' + k.n) ? '✓ ' : ''}${k.n}. Q${k.q} ${esc(k.clock || '')} · ${KIND[k.kind]} ${esc(k.los)} · ${esc((k.kicker || '').replace(/^#\d+ /, ''))}${k.dist ? ' · ' + k.dist : ''} · ${esc(k.result)}</option>`).join(''); sel.value = v; }
function qkApplyPlay(n) { const g = qkGame(); if (!g) return; const k = g.kicks.find(x => x.n === +n); if (!k) return; push();
  S.kType = k.kind === 'PAT' ? 'FG' : k.kind; if (k.los) S.los = k.los; const nm = s => (s || '').replace(/^#\d+ /, ''); if (k.kicker) S.kicker = nm(k.kicker); if (k.holder) S.holder = nm(k.holder); if (k.snapper) S.snapper = nm(k.snapper);
  $('qkKicker').value = S.kicker || ''; $('qkGame').value = `${g.ha === 'away' ? '@' : 'vs'} ${g.opp}`; const r = /^Returned/.test(k.result) ? 'Returned' : k.result, rs = $('qkResult'); if (![...rs.options].some(o => o.value === r)) rs.insertAdjacentHTML('beforeend', `<option>${esc(r)}</option>`); rs.value = r;
  if (g.season) { const tag = `${g.season} ${g.phase || 'In-season'}`; qkSeasonFill(); if (![...$('qkSeason').options].some(o => o.value === tag)) $('qkSeason').insertAdjacentHTML('beforeend', `<option>${esc(tag)}</option>`); $('qkSeason').value = tag; localStorage.setItem('kftSeason', tag); }
  PBPQ.cur = { game: g.id, n: k.n, text: k.text, q: k.q, clock: k.clock, dist: k.dist, result: k.result, opp: g.opp, date: g.date }; bindAll(); render(); qkDraw(); }
// the next of our kicks not yet saved — the film's plays come in game order
function qkNextPlay() { const g = qkGame(); if (!g) return; const k = g.kicks.find(x => !PBPQ.used.has(g.id + ':' + x.n)); if (k) { $('qkPlaySel').value = String(k.n); qkApplyPlay(k.n); } }
$('qkSeason').onchange = () => localStorage.setItem('kftSeason', $('qkSeason').value);
$('qkGameSel').onchange = async () => { await qkUsedRefresh(); qkPlaysFill(); qkNextPlay(); const g = qkGame(); if (g && GF.wide) { const n = gfPairs().length; $('qkHelp').textContent = `${g.opp}: ${g.kicks.length} of our kicks in the play-by-play; the film has ${n} plays.${n !== g.kicks.length ? ' Remove their kicks (or fix the clips) in Game film so they line up.' : ' They line up one to one.'}`; } };
$('qkPlaySel').onchange = () => qkApplyPlay($('qkPlaySel').value);
$('qkBtn').onclick = async () => { QK.on = !QK.on; $('qkBtn').classList.toggle('on', QK.on); if (QK.on) { $('qkKicker').value = $('qkKicker').value || S.kicker || ''; qkSeasonFill(); qkGamesFill(); await qkUsedRefresh(); qkPlaysFill(); } qkDraw(); };
$('qkSteps').onclick = e => { const b = e.target.closest('[data-qk]'); if (b) qkSteps()[+b.dataset.qk].go(); };
$('qkLos').oninput = () => { $('los').value = $('qkLos').value; $('los').dispatchEvent(new Event('input', { bubbles: true })); $('los').dispatchEvent(new Event('change', { bubbles: true })); };
$('qkHash').onchange = () => { $('hash').value = $('qkHash').value; $('hash').dispatchEvent(new Event('change', { bubbles: true })); $('hash').dispatchEvent(new Event('input', { bubbles: true })); };
$('qkSave').onclick = () => qkSave(); $('qkSkip').onclick = async () => { if (S.gf && GF.wide) { const j = gfCurIdx() + 1; if (j < gfPairs().length) await gfOpen(j); } };
$('track').onclick = async () => {
  const f0 = cur, b0 = S.frames[f0] && S.frames[f0].ball; if (!b0) { toast('Switch to Ball and click the ball on this frame first'); return; }
  push(); tracking = true; $('track').hidden = true; $('stopT').hidden = false;
  let g = gray(); const pc = patch(g, b0.px, b0.py, 5), dark = pc.p[60] < 0; const g0 = clampG(g, b0.px, b0.py, 40, dark); const b0T = patch(g0, b0.px, b0.py, 5), BLOB = blobT(5, 1.6); if (!dark) BLOB.p.forEach((v, i) => BLOB.p[i] = -v); let bt = patch(g0, b0.px, b0.py, 5), last = [b0.px, b0.py], vel = (() => { for (let k = f0 - 1; k >= Math.max(0, f0 - 4); k--) { const q = S.frames[k] && S.frames[k].ball; if (q && seg(k) === seg(f0)) return [(b0.px - q.px) / (f0 - k), (b0.py - q.py) / (f0 - k)]; } return [0, 0]; })(), why = 'stopped';
  let bhist = (() => { const h = []; for (let k = Math.max(0, f0 - 8); k < f0; k++) { const q = S.frames[k] && S.frames[k].ball; if (q && seg(k) === seg(f0)) h.push({ f: k, x: q.px, y: q.py }); } h.push({ f: f0, x: b0.px, y: b0.py }); return h; })(), stuck = [], first = !(vel[0] || vel[1]), miss = 0, camV = [0, 0], lostWarn = false, gPrev = g, age = 0, gA = g, guess = [0, 0]; let cal = (frameCal(f0) || []).map(p => ({ ...p})), calOn = cal.length >= 4, n = 0; let calA = cal, prevCal = cal;
  if (!calOn && camAt(f0) && frameCal(camAt(f0).src)) { cal = frameCal(camAt(f0).src).map(p => ({ ...p })); calA = cal; calOn = true; }
  while (tracking) {
    if (cur >= total - 1) { why = 'end of the video'; break; }
    if (seg(cur + 1) !== seg(f0)) { why = 'the recording switches to another camera angle here'; break; }
    if (tm(cur) - tm(f0) >= 4) { why = '4 seconds tracked — press Track again to keep going'; break; }
    gPrev = g; await seek(cur + 1); g = gray(); const f = cur, fr = S.frames[f] = S.frames[f] || {}; const calP = calOn ? cal : null;
    // follow the camera: measure how the whole picture moved (large background patches), then move the calibration with it
    if (fr.cal && fr.cal.length >= 4 && (!fr.cal[0].auto || fr.cal[0].fc)) { cal = fr.cal.map(p => ({ ...p })); calOn = true; gA = g; calA = cal; guess = [0, 0]; age = 0; }
    else if (calOn) {
      let mv = camMotion(gA, g, guess);
      if (!mv && gPrev !== gA && prevCal) { const m2 = camMotion(gPrev, g, [0, 0]); if (m2) { gA = gPrev; calA = prevCal; mv = m2; } }
      { const fd = fieldDoubt(mv); if (fd) { doubt = { kind: 'field', f, why: fd }; if (fr.cal && fr.cal[0] && fr.cal[0].auto) delete fr.cal; why = 'paused'; break; } }
      if (mv) { const corner = Math.max(...[[0, 0], [vw, 0], [0, vh], [vw, vh]].map(([x, y]) => { const q = KM.ap(mv.H, x, y); return Math.hypot(q[0] - x, q[1] - y); })); if (corner < 0.8) mv = { H: [1, 0, 0, 0, 1, 0, 0, 0, 1], tx: 0, ty: 0 }; else age++;
        cal = calA.map(p => { const q = KM.ap(mv.H, p.px, p.py); return { ...p, px: q[0], py: q[1] }; }); guess = [mv.tx, mv.ty]; fr.cal = cal.map(p => ({ px: p.px, py: p.py, X: p.X, Y: p.Y, auto: true })); fr.age = age; delete fr.noCal;
        if (age && f % 10 === 0) { const lk = lockToLines(fr.cal); if (lk) { fr.cal = lk.map(p => ({ ...p, auto: true, lock: true })); cal = calA = fr.cal.map(p => ({ ...p })); gA = g; guess = [0, 0]; age = 0; fr.age = 0; mv = { H: idH(), tx: 0, ty: 0 }; } }
        if (Math.hypot(mv.tx, mv.ty) > 18 || corner > 30) { gA = g; calA = cal; guess = [0, 0]; } }
      else { calOn = false; if (fr.cal && fr.cal[0].auto) delete fr.cal; fr.noCal = true; }
    }
    prevCal = cal;
    // ball
    if (fr.ball && !fr.ball.auto) { vel = [fr.ball.px - last[0], fr.ball.py - last[1]]; last = [fr.ball.px, fr.ball.py]; bhist.push({ f, x: last[0], y: last[1] }); bt = patch(clampG(g, last[0], last[1], 40, dark), last[0], last[1], 5); }
    else {
      const k = miss + 1, curve = ballPred(bhist, f), pred = curve || [last[0] + vel[0] * k, last[1] + vel[1] * k], R = (first ? 45 : Math.max(curve ? 10 : 14, Math.round(Math.hypot(vel[0], vel[1]) * (curve ? 0.35 : 0.6)) + (curve ? 8 : 12))) * (1 + miss * 0.5);
      const gc = clampG(g, pred[0], pred[1], R + 6, dark); const pk = ballPeaks(gc, [bt, b0T, BLOB], pred[0], pred[1], R);
      // best = good match AND on the path; a look-alike off the path loses
      pk.forEach(o => o.comb = o.score - (first ? 0.002 : 0.006) * Math.hypot(o.x - pred[0], o.y - pred[1])); pk.sort((a, b) => b.comb - a.comb);
      const m = pk[0] || { x: pred[0], y: pred[1], score: 0 };
      if (!first && pk[1] && pk[1].score > 0.72 && pk[0].comb - pk[1].comb < 0.04 && Math.hypot(pk[1].x - m.x, pk[1].y - m.y) > 5) { delete fr.ball; doubt = { kind: 'ball', f, cand: [m.x, m.y], why: 'two spots here look like the ball' }; why = 'paused'; break; }
      if (m.score < 0.6) { miss++; delete fr.ball; if (miss > 1) { const lf = f - miss + 1; await seek(lf); const pb = prevBall(lf), c = pb ? findLearned('ball', pb.px, pb.py, Math.max(20, Math.hypot(pb.v[0], pb.v[1]) * 2 + 16), 1)[0] : null; doubt = { kind: 'ball', f: lf, cand: c ? [c.x, c.y] : pb ? [pb.px, pb.py] : null, why: `lost the ball (best match ${m.score.toFixed(2)})` }; why = 'paused'; break; } n++; continue; }
      { const jump = first ? 0 : Math.hypot(m.x - pred[0], m.y - pred[1]), sp = Math.hypot(vel[0], vel[1]);
        if (m.score < 0.72 || jump > Math.max(8, sp * 0.5 + 6)) { delete fr.ball; doubt = { kind: 'ball', f, cand: [m.x, m.y], why: m.score < 0.72 ? `not sure this is the ball (match ${m.score.toFixed(2)})` : 'the ball jumped off its path' }; why = 'paused'; break; } }
      first = false;
      // stuck check: after contact a kicked ball never sits still against the field; if it does, the tracker has locked onto a line, logo or player
      { const c = evIn('contact', seg(f)); let still = [last[0], last[1]];
        if (calP && calOn && fr.cal) { const Hm = KM.homog(calP.map(p => [p.px, p.py]), fr.cal.map(p => [p.px, p.py])); if (Hm) still = KM.ap(Hm, last[0], last[1]); }
        if (c != null && f > c && Math.hypot(m.x - still[0], m.y - still[1]) < 1.5) stuck.push(f); else stuck = [];
        if (stuck.length >= 5) { stuck.forEach(k => { const q = S.frames[k]; if (q && q.ball && q.ball.auto) delete q.ball; }); await seek(stuck[0]); doubt = { kind: 'ball', f: stuck[0], cand: null, why: 'the tracker locked onto something that isn\'t moving (a line, logo or player) — those points were removed' }; why = 'paused'; break; } }
      if (S.confirmEach) { delete fr.ball; doubt = { kind: 'ball', f, cand: [m.x, m.y], why: 'check each frame is on' }; why = 'paused'; break; }
      fr.ball = { px: m.x, py: m.y, auto: true, q: +m.score.toFixed(2) }; vel = [(m.x - last[0]) / k, (m.y - last[1]) / k]; last = [m.x, m.y]; miss = 0; bhist.push({ f, x: m.x, y: m.y });
      const nt = patch(gc, m.x, m.y, 5); for (let j = 0; j < bt.p.length; j++) bt.p[j] = bt.p[j] * 0.6 + nt.p[j] * 0.4; bt.s = Math.sqrt(bt.p.reduce((s, v) => s + v * v, 0)) || 1;
      if (m.x < 6 || m.y < 6 || m.x > vw - 6 || m.y > vh - 6) { why = 'ball left the picture'; break; }
    }
    n++; if (n % 2 === 0) render();
    if (!calOn && fr.noCal && !lostWarn) { lostWarn = true; toast('Field points lost at frame ' + f + ' — the ball is still being followed; calibrate a later frame to measure it'); }
  }
  tracking = false; $('track').hidden = false; $('stopT').hidden = true; render();
  { const st = S.frames[f0] && S.frames[f0].ball; if (st && !st.auto) learn('ball', st.px, st.py); }
  if (doubt) { if (cur !== doubt.f) await seek(doubt.f); setDoubt(doubt); return; }
  toast(`Tracked ${n} frames (to frame ${cur}) — ${why}`);
};
$('stopT').onclick = () => { tracking = false; };

// ---------- events ----------
const EVS = { FG: [['snap', 'Snap'], ['catch', 'Ball in holder’s hands'], ['contact', 'Foot contact'], ['land', 'Ball through / lands']], P: [['snap', 'Snap'], ['catch', 'Ball in punter’s hands'], ['contact', 'Foot contact'], ['land', 'Ball lands / caught']], KO: [['contact', 'Foot contact'], ['land', 'Ball lands / caught']] };
function evPanel() {
  const g = seg(cur); $('evh').textContent = (S.cuts || []).length ? `Timing — ${segName(g)}` : 'Timing';
  $('evs').innerHTML = EVS[S.kType].map(([k, l]) => `<div class="ev"><span>${l}${(S.evSrc || {})[g + ':' + k] === 'mark' ? ' <small style="color:#11865b">from your click</small>' : ''}</span><span class="v">${evIn(k, g) ?? '—'}</span><button data-set="${k}">Set here</button><button data-go="${k}" ${evIn(k, g) == null ? 'disabled' : ''}>Go</button></div>`).join('') + ((S.cuts || []).length ? '<p class="note">Times fill in from your Measure clicks, in the angle you clicked them. Each angle keeps its own times — in another angle press <b>K</b> on the contact frame so the angles line up. Set here only to override.</p>' : '<p class="note">Times fill in from your Measure clicks (snap ball, catch, contact, ball at the posts / landing). Set here only to override one.</p>');
}
$('evs').onclick = async e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.set) { push(); const g = seg(cur); (S.evs[g] = S.evs[g] || {})[b.dataset.set] = cur; (S.evSrc = S.evSrc || {})[g + ':' + b.dataset.set] = 'set'; render(); } if (b.dataset.go) { await seek(evIn(b.dataset.go, seg(cur))); render(); } };

// ---------- the launch model: measure the first stretch of flight, fly it forward with drag, check it against where the ball really went ----------
const K_TYPICAL = 0.0082; let LIBK = {}; const KLIB = {}; // the library's functions, reachable from outside its block // learned drag per kicker, from kicks that had an end check
async function loadLibK() { try { const L = await KLIB.libGet(), by = {}; L.forEach(k => { const n = k.num || {}; if (n.kSrc === 'check' && n.kDrag > 0) (by[k.kicker || ''] = by[k.kicker || ''] || []).push(n.kDrag); }); LIBK = {}; for (const [w, a] of Object.entries(by)) { a.sort((x, y) => x - y); LIBK[w] = { k: a[a.length >> 1], n: a.length }; } } catch (e) {} }
setTimeout(loadLibK, 500);
let MODEL = { key: null, r: null };
function modelFlight(pts, add) { const ft = v => (v * 3).toFixed(1) + ' ft';
  if (pts.length < 4) { add('Flight model', 'Launch', null, 'track the ball for the first 10–15 yards after contact on the side angle (4+ frames)', true); return; }
  // the launch window: the first ~15 yards / 0.6 s, where the ball is big and the camera hasn't moved much
  let early = pts.filter(p => p.t <= 0.6 && p.s <= 15); if (early.length < 4) early = pts.slice(0, Math.min(pts.length, 6)); const later = pts.filter(p => !early.includes(p) && !p.weak);
  const sp = spotPt(), d = kickDir(), sP = S.kType === 'FG' ? (110 - sp[0]) / d[0] : null, checks = [], said = [];
  const pc = S.kType === 'FG' ? postCross() : null; if (pc && !pc.mismatch && sP) { checks.push({ s: sP, z: (10 + pc.over) / 3, wz: 0.25, what: 'height at the posts (end view)' }); }
  if (S.kType !== 'FG' && NUM.hang > 0.5) checks.push({ hang: NUM.hang, what: 'hang time' });
  const lm = S.marks.landB, lc = lm && camAt(lm.f), LP = lc && gnd(lc, lm.px, lm.py, 0); if (LP && S.kType !== 'FG') checks.push({ land: (LP[0] - sp[0]) * d[0] + (LP[1] - sp[1]) * d[1], what: 'landing spot' });
  later.filter((_, i) => i % 3 === 0).slice(0, 12).forEach(p => checks.push({ s: p.s, z: p.z, wz: 0.6, what: 'later tracked frames', side: true }));
  const kick = (S.kicker || '').trim(), prior = LIBK[kick] || null, key = JSON.stringify([early.map(p => [p.t, p.s, p.z]), checks.map(c => [c.s, c.z, c.hang, c.land]), prior && prior.k]);
  if (MODEL.key !== key) { let k = prior ? prior.k : K_TYPICAL, src = prior ? 'learned' : 'typical', L = KM.fitLaunch(early, k);
    if (checks.length) { const tu = KM.tuneDrag(early, checks); if (tu) { k = tu.k; L = tu.L; src = 'check'; } }
    MODEL = { key, r: L && { L, k, src, f: L.fly(8) } }; }
  const M = MODEL.r; if (!M) { add('Flight model', 'Launch', null, 'could not fit the first stretch of flight — check the tracked ball points', true); return; }
  const { L, f } = M, v = Math.hypot(L.vs, L.vz), ang = Math.atan2(L.vz, L.vs) * 180 / Math.PI; NUM.kDrag = M.k; NUM.kSrc = M.src; NUM.modelSpeed = v * YDS2MPH; NUM.modelLaunch = ang;
  add('Flight model', 'Launch', `${(v * YDS2MPH).toFixed(1)} mph at ${ang.toFixed(1)}°${NUM.latAngle != null ? `, ${Math.abs(NUM.latAngle).toFixed(1)}° ${NUM.latAngle >= 0 ? 'right' : 'left'}` : ''}`, `from the first ${early.length} frames (${early[early.length - 1].s.toFixed(1)} yds) · fit within ${ft(L.rms)}`, true);
  NUM.predApex = f.apex.z * 3; add('Flight model', 'Apex (predicted)', `${ft(f.apex.z)} at ${f.apex.s.toFixed(1)} yds, ${f.apex.t.toFixed(2)} s`, '', false);
  if (sP) { const z = f.zAtS(sP), t = f.tAtS(sP); if (z != null) { NUM.predCross = z * 3; add('Flight model', 'At the crossbar (predicted)', `${ft(z)} (${(z * 3 - 10 >= 0 ? '+' : '') + (z * 3 - 10).toFixed(1)} ft over) at ${t.toFixed(2)} s`, '', false); } }
  if (f.land) { NUM.predHang = f.land.t; NUM.predLand = f.land.s; add('Flight model', S.kType === 'FG' ? 'Would land (predicted)' : 'Hang and distance (predicted)', `${f.land.t.toFixed(2)} s, ${f.land.s.toFixed(1)} yds from the spot`, '', false); }
  // the checks: predicted vs. what really happened
  const rows = []; for (const c of checks.filter(c => !c.side)) { if (c.s != null) { const z = f.zAtS(c.s); rows.push(`${c.what}: predicted ${z == null ? '—' : ft(z)}, actual ${ft(c.z)}`); } if (c.hang != null && f.land) rows.push(`hang: predicted ${f.land.t.toFixed(2)} s, actual ${c.hang.toFixed(2)} s`); if (c.land != null && f.land) rows.push(`landing: predicted ${f.land.s.toFixed(1)} yds, actual ${c.land.toFixed(1)} yds`); }
  const nSide = checks.filter(c => c.side).length; if (nSide) { const e = checks.filter(c => c.side).map(c => { const z = f.zAtS(c.s); return z == null ? 0 : Math.abs(z - c.z); }); rows.push(`later tracked frames: within ${ft(e.reduce((a, b) => a + b, 0) / e.length)} on average (${nSide})`); }
  add('Flight model', 'Check against the real flight', rows.length ? rows.join(' · ') : null, rows.length ? '' : (S.kType === 'FG' ? 'mark where the ball crosses the posts in the end view (both uprights + the ball) to check the prediction' : 'set Ball lands / caught (or mark the landing spot) to check the prediction'), true);
  add('Flight model', 'Air drag used', `${(M.k * 1000).toFixed(1)} (×10⁻³ per yd)`, M.src === 'check' ? 'tuned on this kick so the flight lands on the check — saved with the kick so this kicker\'s drag is learned' : M.src === 'learned' ? `learned from ${prior.n} of ${kick}'s checked kicks` : 'typical end-over-end football — kicks with an end check will tune it', true); }
// ---------- results ----------
// a camera downfield of the kick, looking back at the kicker, sees left and right reversed
function facingKicker(f) { const c = camAt(f); return c ? c.C[0] > spotPt()[0] : null; }
// when the ball reaches the goal line plane (X = 110): time from the side angle, then the matching frame in the end zone angle
function crossing() {
  if (S.kType !== 'FG') return null; const pts = flight(); if (pts.length < 4) return null;
  const sp = spotPt(), d = kickDir(), sP = (110 - sp[0]) / d[0]; let t = null, est = false;
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; if ((a.s - sP) * (b.s - sP) <= 0 && b.s !== a.s) { t = a.t + (b.t - a.t) * (sP - a.s) / (b.s - a.s); break; } }
  if (t == null) { const fit = KM.fitFlight(pts); if (!fit || fit.vs <= 0) return null; t = fit.tAtS(sP); est = true; if (!(t > 0) || t > 3) return null; }
  const out = { t, est, frames: [] };
  for (let g = 0; g <= (S.cuts || []).length; g++) { const c = evIn('contact', g); if (c == null) continue; const [a, b] = segRange(g); let ez = false; for (let f = a; f <= b; f++) if (manual(f)) { const cam = camAt(f); ez = !!(cam && alongLine(cam)); break; } if (!ez) continue;
    const tc = tm(c) + t; let best = null, bd = 1e9; for (let f = c; f <= b; f++) { const dd = Math.abs(tm(f) - tc); if (dd < bd) { bd = dd; best = f; } }
    if (best != null && bd < 0.1) out.frames.push({ g, f: best }); }
  return out;
}
function postCross() { const L = S.marks.postL, R = S.marks.postR; if (!L || !R) return null; if (L.f !== R.f) return { mismatch: L.f, why: 'posts' };
  let B = S.marks.postBall && S.marks.postBall.f === L.f ? S.marks.postBall : null, auto = false; if (!B && S.frames[L.f] && S.frames[L.f].ball) { const q = S.frames[L.f].ball, w0 = Math.hypot(R.px - L.px, R.py - L.py) || 1, ov = ((q.px - (L.px + R.px) / 2) * (R.py - L.py) / w0 - (q.py - (L.py + R.py) / 2) * (R.px - L.px) / w0) * 18.5 / w0; if (ov > -8) { B = q; auto = true; } }
  if (!B) return S.marks.postBall ? { mismatch: S.marks.postBall.f } : null;
  const w = Math.hypot(R.px - L.px, R.py - L.py); if (w < 3) return null; const ux = (R.px - L.px) / w, uy = (R.py - L.py) / w; const rel = [B.px - (L.px + R.px) / 2, B.py - (L.py + R.py) / 2]; const along = rel[0] * ux + rel[1] * uy; const ftPx = 18.5 / w; const over = rel[0] * uy - rel[1] * ux; return { off: along * ftPx * (facingKicker(B.f || L.f) ? -1 : 1), over: over * ftPx, f: L.f, auto }; }
// straight-line fit of left/right vs distance, ignoring points that don't sit on the line
function latLine(pts) { let Y = pts.filter(p => p.y != null); if (Y.length < 2) return null;
  const fit = A => { const n = A.length, ms = A.reduce((a, p) => a + p.s, 0) / n, my = A.reduce((a, p) => a + p.y, 0) / n, vs = A.reduce((a, p) => a + (p.s - ms) ** 2, 0), k = vs > 1e-6 ? A.reduce((a, p) => a + (p.s - ms) * (p.y - my), 0) / vs : 0; return { k, at: s0 => my + k * (s0 - ms) }; };
  let L = fit(Y); for (let it = 0; it < 2 && Y.length > 4; it++) { const r = Y.map(p => Math.abs(p.y - L.at(p.s))), med = r.slice().sort((a, b) => a - b)[r.length >> 1], keep = Y.filter((p, i) => r[i] <= Math.max(0.25, 3 * med)); if (keep.length === Y.length || keep.length < 2) break; Y = keep; L = fit(Y); }
  return { ...L, n: Y.length, out: pts.filter(p => p.y != null).length - Y.length }; }
// end zone ball at a given time after contact (interpolated between its frames), for pairing with the sideline
function ezBalls() { const out = []; for (let g = 0; g <= (S.cuts || []).length; g++) { const c = evIn('contact', g); if (c == null) continue; const [a, b] = segRange(g); let ez = null;
    for (let f = c; f <= b && ez == null; f++) if (manual(f) || (S.frames[f] && S.frames[f].cal)) { const cam = camAt(f); ez = !!(cam && alongLine(cam)); }
    if (!ez) continue; for (let f = c; f <= b; f++) { const q = S.frames[f] && S.frames[f].ball; if (q) out.push({ t: tm(f) - tm(c), px: q.px, py: q.py, f }); } }
  return out.sort((a, b) => a.t - b.t); }
function ezAt(E, t) { if (!E.length) return null; for (let i = 1; i < E.length; i++) { const a = E[i - 1], b = E[i]; if (a.t <= t && t <= b.t && b.t - a.t <= 0.1 && b.f - a.f <= 4) { const k = (t - a.t) / Math.max(1e-6, b.t - a.t); return { px: a.px + (b.px - a.px) * k, py: a.py + (b.py - a.py) * k, f: k < 0.5 ? a.f : b.f }; } }
  const n = E.reduce((m, e) => Math.abs(e.t - t) < Math.abs(m.t - t) ? e : m, E[0]); return Math.abs(n.t - t) <= 0.035 ? n : null; }
function flight() {
  const sp = spotPt(), d = kickDir(), pr = [-d[1], d[0]], pts = [], E = ezBalls(); flight.bad = 0;
  Object.keys(S.frames).map(Number).sort((a, b) => a - b).forEach(f => {
    const b = S.frames[f].ball; const c = evIn('contact', seg(f)); if (!b || c == null || f < c) return; const cam = camAt(f); if (!cam || alongLine(cam)) return;
    let P = KM.onPlane(cam, b.px, b.py, sp, d); if (!P || P[2] < -0.5) return; const t = tm(f) - tm(c); let y = null;
    // two-camera fix: the end zone view gives left/right, the sideline gives distance and height — solve together
    const e = ezAt(E, t), camE = e && camAt(e.f);
    if (camE && alongLine(camE)) { let Pc = P, lt = null, zE = null; for (let it = 0; it < 3; it++) { const Q = KM.onPlane(camE, e.px, e.py, [Pc[0], Pc[1]], pr); if (!Q) { lt = null; break; } lt = (Q[0] - sp[0]) * pr[0] + (Q[1] - sp[1]) * pr[1]; zE = Q[2]; const P2 = KM.onPlane(cam, b.px, b.py, [sp[0] + pr[0] * lt, sp[1] + pr[1] * lt], d); if (!P2) { lt = null; break; } Pc = P2; }
      if (lt != null && Math.abs(lt) < 15 && Math.abs(zE - Pc[2]) < Math.max(1, 0.15 * Pc[2])) { P = Pc; y = lt; } else flight.bad++; }
    pts.push({ f, t, s: (P[0] - sp[0]) * d[0] + (P[1] - sp[1]) * d[1], y, z: P[2], auto: b.auto, weak: cam.kind === 'still' || (cam.kind === 'follow' && cam.age > 8) });
  });
  // a kicked ball only goes forward: drop a point that sits well downfield of the next ones (usually a tracker point stuck on a player before contact)
  for (let i = pts.length - 2; i >= 0; i--) { const nx = pts.slice(i + 1, i + 4); if (nx.length >= 2 && nx.every(q => pts[i].s - q.s > 1.5)) { flight.dropped = (flight.dropped || []).concat(pts[i].f); pts.splice(i, 1); } }
  return pts;
}
function heightAt(pts, fit, s) {
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; if ((a.s - s) * (b.s - s) <= 0 && b.s !== a.s) { const k = (s - a.s) / (b.s - a.s); return { v: a.z + (b.z - a.z) * k, m: true }; } }
  if (fit && fit.vs > 0) { const t = fit.tAtS(s); if (t > 0) { const v = fit.zAt(t); if (v > 0 && v < 50) return { v, m: false }; } }
  return null;
}
let NUM = {};
// how far out the kick would still clear the crossbar: launch speed and angle, typical end-over-end football drag, no wind
function rangeGood(mph, deg, kpm) { const v0 = mph * 0.44704, th = deg * Math.PI / 180, g = 9.81; let x = 0, zz = 0.25, vx = v0 * Math.cos(th), vz = v0 * Math.sin(th), up = false; const dt = 0.002;
  for (let t = 0; t < 8; t += dt) { const sp = Math.hypot(vx, vz); vx -= kpm * sp * vx * dt; vz -= (g + kpm * sp * vz) * dt; x += vx * dt; zz += vz * dt; if (zz >= 3.048) up = true; if (up && zz < 3.048) return x / 0.9144; if (vx <= 0) break; } return up ? x / 0.9144 : null; }
function goodFrom() { if (S.kType !== 'FG' || NUM.ballSpeed == null || NUM.launch == null || NUM.launch <= 5) return null;
  const kpm = (NUM.kDrag || K_TYPICAL) / 0.9144, spd = NUM.modelSpeed || NUM.ballSpeed, la = NUM.modelLaunch || NUM.launch, unc = NUM.kSrc === 'check' ? 0.1 : NUM.kSrc === 'learned' ? 0.15 : 0.3, mid = rangeGood(spd, la, kpm), lo = rangeGood(spd, la, kpm * (1 + unc)), hi = rangeGood(spd, la, kpm * (1 - unc)); if (mid == null) return null;
  const offP = NUM.upOff != null ? NUM.upOff : NUM.latPosts; let aim = null; if (offP != null) { const hm = S.marks.hold, c = hm && camAt(hm.f), H = c && gnd(c, hm.px, hm.py, 0), d0 = ((110 - (H ? H[0] : spotPt()[0])) * kickDir()[0]); if (d0 > 0 && Math.abs(offP) > 0.3) aim = 8.6 / 3 * d0 / (Math.abs(offP) / 3); }
  return { mid: aim ? Math.min(mid, aim) : mid, lo: aim ? Math.min(lo, aim) : lo, hi: aim ? Math.min(hi, aim) : hi, aim, legs: mid }; }
function results() {
  NUM = {};
  const out = [], add = (sec, label, val, sub, m) => out.push({ sec, label, val, sub, m });
  const nSeg = (S.cuts || []).length + 1, T = (a, b) => { for (let g = 0; g < nSeg; g++) { const x = evIn(a, g), y = evIn(b, g); if (x != null && y != null) return tm(y) - tm(x); } return null; };
  const s = (v, u, dgt = 2) => v == null || isNaN(v) ? null : v.toFixed(dgt) + u;
  // timing
  if (S.kType !== 'KO') { add('Timing', 'Snap time', s(T('snap', 'catch'), ' s'), 'snap → ' + (S.kType === 'P' ? 'punter' : 'holder'), true); add('Timing', S.kType === 'P' ? 'Catch to kick' : 'Hand to foot', s(T('catch', 'contact'), ' s'), '', true); add('Timing', S.kType === 'P' ? 'Get-off time' : 'Operation time', s(T('snap', 'contact'), ' s'), 'snap → foot', true); }
  add('Timing', S.kType === 'FG' ? 'Contact to posts / landing' : 'Hang time', s(T('contact', 'land'), ' s'), '', true);
  // snap speed
  if (S.kType !== 'KO') {
    const a = S.marks.snapBall, b = S.marks.snapArr, t = T('snap', 'catch'); let v = null, sub = 'mark the snap and catch, and set both times';
    if (a && b && t > 0) { const ca = camAt(a.f), cb = camAt(b.f); if (ca && cb) { const A = gnd(ca, a.px, a.py, 0.1); const B = alongLine(cb) ? gnd(cb, b.px, b.py, S.kType === 'P' ? 1 : 0.3) : KM.onPlane(cb, b.px, b.py, [A ? A[0] : losX(), A ? A[1] : hashY()], [1, 0]); if (A && B) { const dist = KM.len(KM.sub(B, A)); v = dist / t * YDS2MPH; NUM.snapSpeed = v; sub = `${(dist * 3).toFixed(1)} ft in ${t.toFixed(2)} s (average)`; } } else sub = 'calibrate the snap and catch frames'; }
    add('Snap', 'Snap speed', s(v, ' mph', 1), sub, true);
    const sa = snapAcc(), lr = x => `${Math.abs(x).toFixed(0)} in ${x >= 0 ? 'right' : 'left'}`, ud = x => `${Math.abs(x).toFixed(0)} in ${x >= 0 ? 'high' : 'low'}`;
    const offTxt = o => o && (o.lr == null ? `${ud(o.ud)} (left/right needs the catch clicked in the end zone angle)` : `${lr(o.lr)}, ${ud(o.ud)} (${Math.hypot(o.lr, o.ud).toFixed(0)} in off)`);
    if (sa && sa.hand) { NUM.handUD = sa.hand.ud; if (sa.hand.lr != null) { NUM.handLR = sa.hand.lr; NUM.handOff = Math.hypot(sa.hand.lr, sa.hand.ud); } }
    if (sa && sa.body) { NUM.bodyUD = sa.body.ud; if (sa.body.lr != null) { NUM.bodyLR = sa.body.lr; NUM.bodyOff = Math.hypot(sa.body.lr, sa.body.ud); } }
    add('Snap', 'Snap vs hand target', offTxt(sa && sa.hand), sa && sa.hand ? 'where the ball arrived vs the hand held over the spot · left/right as the kicker sees it' + (sa.hand.weak ? ' · this camera sees that plane at a steep angle — the end zone angle measures it better' : '') : 'Measure → target hand (before the snap) and Ball reaches the hands', !(sa && sa.hand && sa.hand.weak));
    add('Snap', "Snap vs holder's body", offTxt(sa && sa.body), sa && sa.body ? 'where the ball arrived vs the middle of the chest' : 'Measure → body (chest, before the snap) and Ball reaches the hands', !(sa && sa.body && sa.body.weak));
    const sf = snapFlight(); if (sf && sf.pts.length >= 2) { const pk = Math.max(sf.A[2], sf.B[2], ...sf.pts.map(p => p.P[2])); NUM.snapPeak = pk * 3; add('Snap', 'Snap flight', `peak ${(pk * 3).toFixed(1)} ft, arrives ${(sf.B[2] * 3).toFixed(1)} ft high`, `${sf.pts.length} frames of the snap tracked · see it in 3D`, true); }
    else add('Snap', 'Snap flight', null, 'track or click the ball between Snap and Ball in hands, and mark where it arrives', true);
  }
  // spot / tee
  const hm = S.marks[S.kType === 'KO' ? 'tee' : 'hold'], hp = hm && camAt(hm.f) && gnd(camAt(hm.f), hm.px, hm.py, 0);
  if (S.kType === 'FG') {
    const sm = S.marks.spotMark, smp = sm && camAt(sm.f) && gnd(camAt(sm.f), sm.px, sm.py, 0), sp = spotPt();
    const fmt2 = (dd, dl) => `${Math.abs(dd).toFixed(0)} in ${dd >= 0 ? 'deep' : 'short'}, ${Math.abs(dl).toFixed(0)} in ${dl >= 0 ? 'right' : 'left'}`;
    if (smp) { const dd = (sp[0] - smp[0]) * 36, dl = (smp[1] - sp[1]) * 36; add('Hold', 'Marked spot', `${((losX() - smp[0]) * 1).toFixed(1)} yds behind the line (${fmt2(dd, dl)} of ${S.depth} yds)`, 'where the holder set the spot before the snap', true); }
    let v = null, sub = 'mark the spot before the snap and where the ball is put down';
    if (hp) { const ref = smp || [...sp, 0], dd = (ref[0] - hp[0]) * 36, dl = (hp[1] - ref[1]) * 36; v = fmt2(dd, dl); NUM.spotDeep = dd; NUM.spotRight = dl; sub = smp ? 'ball put down vs. the spot the holder marked' : `ball put down vs. a spot ${S.depth} yds behind the line, on the snap line — mark the actual spot to compare against it`; }
    add('Hold', 'Spot accuracy', v, sub, true);
  }
  const lt = S.marks.leanTop, lb = S.marks.leanBot;
  if (S.kType !== 'P') { let v = null, sub = 'mark the top and bottom tip on one frame'; if (lt && lb) { const [T1, B1] = lt.py <= lb.py ? [lt, lb] : [lb, lt]; const a = Math.atan2(T1.px - B1.px, B1.py - T1.py) * 180 / Math.PI; const fk = facingKicker(lt.f), a2 = fk ? -a : a; NUM.lean = a2; v = `${Math.abs(a2).toFixed(0)}° ${a2 > 0.5 ? 'right' : a2 < -0.5 ? 'left' : ''}`.trim(); sub = fk == null ? 'from vertical, as seen on screen (calibrate that angle to get it from the kicker\'s view)' : 'from vertical, left/right as the kicker sees it'; } add('Hold', 'Ball lean', v, sub, true); }
  // kicker
  const pl = S.marks.plant, pp = pl && camAt(pl.f) && gnd(camAt(pl.f), pl.px, pl.py, 0), ref = hp || (S.kType === 'P' ? null : [...spotPt(), 0]);
  { let v = null, sub = 'mark the plant foot' + (S.kType === 'P' ? '' : ' and the ball'); if (pp && ref) { const d = kickDir(), rel = [pp[0] - ref[0], pp[1] - ref[1]], fw = rel[0] * d[0] + rel[1] * d[1], sd = rel[0] * -d[1] + rel[1] * d[0]; NUM.plantRight = sd * 36; NUM.plantAhead = fw * 36; v = `${Math.abs(sd * 36).toFixed(0)} in ${sd >= 0 ? 'right' : 'left'}, ${Math.abs(fw * 36).toFixed(0)} in ${fw >= 0 ? 'ahead' : 'behind'}`; sub = 'plant toe vs. the ball, along the kick line'; } add('Kicker', 'Plant foot', v, sub, true); }
  const stAll = S.steps.map(m => { const c = camAt(m.f); return c && { f: m.f, g: seg(m.f), P: gnd(c, m.px, m.py, 0) }; }).filter(x => x && x.P);
  const bestG = [...new Set(stAll.map(x => x.g))].sort((a, b) => stAll.filter(x => x.g === b).length - stAll.filter(x => x.g === a).length)[0];
  const st = stAll.filter(x => x.g === bestG).sort((a, b) => a.f - b.f);
  if (st.length >= 2) { const d = kickDir(), a = st[0].P, b = st[st.length - 1].P, v = [b[0] - a[0], b[1] - a[1]]; const ang = Math.acos(Math.max(-1, Math.min(1, (v[0] * d[0] + v[1] * d[1]) / Math.hypot(v[0], v[1])))) * 180 / Math.PI; NUM.approach = ang;
    const lens = st.slice(1).map((x, i) => Math.hypot(x.P[0] - st[i].P[0], x.P[1] - st[i].P[1]) * 3), times = st.slice(1).map((x, i) => tm(x.f) - tm(st[i].f));
    add('Kicker', 'Approach angle', ang.toFixed(0) + '°', 'first step → last step vs. the kick line', true); add('Kicker', 'Steps', `${st.length}: ${lens.map(l => l.toFixed(1) + ' ft').join(', ')}`, `step times ${times.map(t => t.toFixed(2) + ' s').join(', ')}`, true); }
  else add('Kicker', 'Approach', null, 'mark 2+ steps', true);
  // flight
  const pts = flight(), fit = pts.length >= 4 ? KM.fitFlight(pts) : null;
  const early = pts.slice(0, 8), ef = early.length >= 3 ? KM.fitFlight(early) : null;
  if (ef) { const vh = Math.abs(ef.vs), vz = ef.vz; NUM.ballSpeed = Math.hypot(vh, vz) * YDS2MPH; NUM.launch = Math.atan2(vz, vh) * 180 / Math.PI; add('Flight', 'Ball speed off the foot', (Math.hypot(vh, vz) * YDS2MPH).toFixed(0) + ' mph', `first ${early.length} frames after contact`, true); add('Flight', 'Launch angle', (Math.atan2(vz, vh) * 180 / Math.PI).toFixed(0) + '°', '', true); }
  else add('Flight', 'Ball speed off the foot', null, 'track the ball from contact (needs 3+ frames on a side angle)', true);
  const sp = spotPt(), d = kickDir(), sAt = X => (X - sp[0]) / d[0];
  if (S.kType === 'P') { const h = heightAt(pts, fit, sAt(losX() - (+S.shield || 5))); if (h) NUM.overShield = h.v * 3; add('Flight', 'Height over the shield', h && (h.v * 3).toFixed(1) + ' ft', `${S.shield} yds behind the line`, h ? h.m : true); }
  if (S.kType !== 'KO') { const h = heightAt(pts, fit, sAt(losX())); if (h) NUM.overLine = h.v * 3; add('Flight', 'Height over the line', h && (h.v * 3).toFixed(1) + ' ft', '', h ? h.m : true); }
  if (S.kType === 'FG') { const h = heightAt(pts, fit, sAt(110)); if (h) NUM.crossbar = h.v * 3; add('Flight', 'Height at the crossbar', h && `${(h.v * 3).toFixed(1)} ft (${(h.v * 3 - 10 >= 0 ? '+' : '') + (h.v * 3 - 10).toFixed(1)} ft over)`, 'side angle', h ? h.m : true);
    const pc = postCross(), cx = crossInfo, cf = cx && cx.frames[0]; const onX = pc && !pc.mismatch && cf ? Math.abs(pc.f - cf.f) : null;
    const xNote = cf ? `ball reaches the posts at frame ${cf.f} (${cx.est ? 'projected' : 'timed'} from the side angle)` : 'set Foot contact in the end zone angle and track the side angle so the tool can find the frame the ball reaches the posts';
    if (pc && !pc.mismatch) { NUM.upOff = pc.off; NUM.upOver = pc.over; }
    add('Flight', 'Through the uprights', pc && !pc.mismatch ? `${Math.abs(pc.off).toFixed(1)} ft ${pc.off >= 0 ? 'right' : 'left'} of center, ${(pc.over >= 0 ? '+' : '') + pc.over.toFixed(1)} ft over the bar` : null, pc && pc.mismatch != null ? (pc.why === 'posts' ? 'mark both uprights on the same frame' : `mark both uprights on frame ${pc.mismatch}, the same frame as the ball`) + (cf ? ` — best frame is ${cf.f}` : '') : `end zone angle, posts as the ruler (18 ft 6 in apart); left/right as the kicker sees it · ${pc && onX > 2 ? `measured on frame ${pc.f}, but ${xNote} — the ball isn't at the posts yet on frame ${pc.f}, so remeasure there` : xNote}`, !(pc && !pc.mismatch && cx && cx.est)); }
  { const Y = pts.filter(p => p.y != null);
    const LL = latLine(pts); if (LL) { const n = LL.n, k = LL.k, yAt = LL.at;
      const lr = v => `${Math.abs(v * 3).toFixed(1)} ft ${v >= 0 ? 'right' : 'left'}`, sL = losX() - spotPt()[0], sP = S.kType === 'FG' ? (110 - spotPt()[0]) / kickDir()[0] : null;
      NUM.latLOS = yAt(sL) * 3; NUM.latAngle = Math.atan(k) * 180 / Math.PI; if (sP) NUM.latPosts = yAt(sP) * 3;
      add('Flight', 'Line (left / right)', `${lr(yAt(sL))} at the LOS${sP ? `, heading ${lr(yAt(sP))} at the posts` : ''} · ${Math.abs(NUM.latAngle).toFixed(1)}° ${k >= 0 ? 'right' : 'left'} of the kick line`, `from both angles: end zone for left/right, sideline for distance and height · ${n} frames paired${flight.bad + LL.out ? ` · ${flight.bad + LL.out} didn't agree and were left out (check the end zone ball clicks and Foot contact in both angles)` : ''} · left/right as the kicker sees it${sP && Y[Y.length - 1].s < sP - 1 ? ' · posts value projected' : ''}`, true); }
    else add('Flight', 'Line (left / right)', null, 'track or click the ball in the end zone angle after contact, with Foot contact set there too — paired with the sideline it gives left/right', true); }
  NUM.hang = T('contact', 'land'); modelFlight(pts, add);
  if (S.kType === 'FG') { const gf = goodFrom(), dep = +S.depth || 7, ylTxt = D => { const los = Math.round(D - 10 - dep); return los <= 0 ? 'goal line' : los === 50 ? '50' : los > 50 ? `own ${100 - los}` : `opponent's ${los}`; };
    if (gf) NUM.goodFrom = gf.mid;
    add('Flight', 'Good from', gf && `about ${gf.mid.toFixed(0)} yds (${gf.lo.toFixed(0)}–${gf.hi.toFixed(0)}) — LOS at the ${ylTxt(gf.mid)}`, gf ? (gf.aim && gf.aim < gf.legs ? `aim is the limit: it was ${Math.abs(NUM.upOff ?? NUM.latPosts).toFixed(1)} ft ${(NUM.upOff ?? NUM.latPosts) > 0 ? 'right' : 'left'} at the posts, so from ${gf.aim.toFixed(0)}+ yds it misses ${(NUM.upOff ?? NUM.latPosts) > 0 ? 'right' : 'left'} (the leg alone gets it there from ${gf.legs.toFixed(0)})` : 'the crossbar is the limit') + ' · from the launch and the air drag in the flight model (' + (NUM.kSrc === 'check' ? 'tuned on this kick' : NUM.kSrc === 'learned' ? 'learned for this kicker' : 'typical') + '), no wind; kick distance = ball to posts' : 'needs ball speed and launch angle (track the ball from contact on the side angle)', false); }
  { let v = null, sub = 'track more of the flight', m = true; const mx = pts.reduce((a, p) => p.z > (a ? a.z : -1e9) ? p : a, null);
    if (mx && pts.length >= 3 && pts.indexOf(mx) < pts.length - 2 && pts[pts.length - 1].z < mx.z - 0.3) { v = `${(mx.z * 3).toFixed(1)} ft at ${mx.s.toFixed(1)} yds`; sub = 'highest tracked point'; }
    else if (fit && fit.vz > 0 && pts.length >= 5) { const last = pts[pts.length - 1]; if (fit.sApex > last.s * 1.8 + 3) { sub = `ball was still climbing when it left the picture (${(last.z * 3).toFixed(1)} ft at ${last.s.toFixed(1)} yds) — too far to estimate the top`; } else { v = `${(fit.apex * 3).toFixed(1)} ft at ${fit.sApex.toFixed(1)} yds`; sub = `fitted from ${pts.length} frames (fit ±${(fit.rms * 3).toFixed(1)} ft)`; m = false; } }
    if (v) NUM.apex = parseFloat(v); add('Flight', 'Apex', v, sub, m); }
  add('Flight', 'Frames tracked', pts.length ? `${pts.length} (to ${pts[pts.length - 1].s.toFixed(1)} yds, ${(pts[pts.length - 1].z * 3).toFixed(1)} ft)` : null, pts.length ? (pts.some(p => p.weak) ? 'some frames rely on a long automatic camera follow or an assumed-still camera — calibrate a later frame to firm them up' : '') : 'side-angle frames with the ball, after contact', true);
  NUM.snapTime = T('snap', 'catch'); NUM.h2f = T('catch', 'contact'); NUM.opTime = T('snap', 'contact'); NUM.hang = T('contact', 'land');
  // kicker body angles (as seen by the camera that frame came from)
  { const fs = Object.keys(S.skel || {}).map(Number).filter(f => JOINTS().filter(([k]) => S.skel[f][k]).length >= 3).sort((a, b) => a - b);
    const dg = v => v == null ? '—' : v.toFixed(0) + '°', sl = (v, view) => v == null ? '—' : `${Math.abs(v).toFixed(0)}° ${Math.abs(v) < 1 ? '' : view === 'side' ? (v > 0 ? 'forward' : 'back') : view === 'front' ? (v > 0 ? 'right' : 'left') : (v > 0 ? 'right on screen' : 'left on screen')}`.trim();
    if (!fs.length) add('Body', 'Joint angles', null, 'Measure → Kicker body — joints, on the plant and contact frames', true);
    fs.forEach(f => { const A = skelAngles(f), g = seg(f), c = evIn('contact', g), pl = S.marks.plant;
      const when = pl && pl.f === f ? 'at plant' : c == null ? `frame ${f}` : f === c ? 'at contact' : `${Math.abs(f - c)} fr ${f < c ? 'before' : 'after'} contact`;
      const sub = A.view === 'side' ? 'side view — leg and trunk angles as seen side-on' : A.view === 'front' ? 'end zone view — lean and arms side to side; knee and hip angles look smaller than they are from here' : 'calibrate this frame to orient the angles';
      if (f === c) Object.assign(NUM, { kneeK: A.kneeK, hipK: A.hipK, ankleK: A.ankleK, kneeP: A.kneeP, hipP: A.hipP, ankleP: A.ankleP, trunk: A.trunk, headRel: A.headRel, skelView: A.view });
      add('Body', `Kicking leg ${when}`, `knee ${dg(A.kneeK)}, hip ${dg(A.hipK)}, ankle ${dg(A.ankleK)}`, sub + ' · 180° = straight', true);
      add('Body', `Plant leg ${when}`, `knee ${dg(A.kneeP)}, hip ${dg(A.hipP)}, ankle ${dg(A.ankleP)}`, '', true);
      add('Body', `Trunk and head ${when}`, `lean ${sl(A.trunk, A.view)}, head ${A.headRel == null ? '—' : Math.abs(A.headRel).toFixed(0) + '° ' + (A.view === 'side' ? (A.headRel > 0 ? 'down/forward' : 'back') : A.headRel > 0 ? 'right' : 'left')} of the trunk`, 'lean from vertical', true);
      add('Body', `Arms ${when}`, `kick side: elbow ${dg(A.elbowK)}, shoulder ${dg(A.shK)} · plant side: elbow ${dg(A.elbowP)}, shoulder ${dg(A.shP)}`, 'shoulder = angle between trunk and upper arm', true); }); }
  return { out, pts, fit };
}
function chart(pts, fit) {
  const svg = $('chart'), W = svg.clientWidth || 340, H = svg.clientHeight || 220, m = { l: 34, r: 10, t: 12, b: 24 };
  const sp = spotPt(), d = kickDir(), sAt = X => (X - sp[0]) / d[0];
  const lines = [];
  if (S.kType !== 'KO') lines.push([sAt(losX()), 'LOS']); if (S.kType === 'P') lines.push([sAt(losX() - (+S.shield || 5)), 'Shield']); if (S.kType === 'FG') lines.push([sAt(110), 'Posts']);
  let sMax = Math.max(10, ...pts.map(p => p.s), ...lines.map(l => l[0] + 2)); let zMax = Math.max(4, ...pts.map(p => p.z * 3));
  if (fit && fit.vz > 0) { sMax = Math.max(sMax, Math.min(fit.sApex * 1.3, 80)); zMax = Math.max(zMax, Math.min(fit.apex * 3 * 1.1, 200)); }
  if (S.kType === 'FG') zMax = Math.max(zMax, 14); zMax = Math.ceil(zMax / 5) * 5;
  const X = s => m.l + s / sMax * (W - m.l - m.r), Y = h => H - m.b - h / zMax * (H - m.t - m.b);
  let g = `<rect width="${W}" height="${H}" fill="#fff"/>`;
  for (let h = 0; h <= zMax; h += zMax > 40 ? 10 : 5) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(h)}" y2="${Y(h)}" stroke="#eceef1"/><text x="${m.l - 4}" y="${Y(h) + 4}" font-size="10" text-anchor="end" fill="#5a6478">${h}</text>`;
  for (let s = 0; s <= sMax; s += sMax > 40 ? 10 : 5) if (X(s) < W - m.r - 70) g += `<text x="${X(s)}" y="${H - 8}" font-size="10" text-anchor="middle" fill="#5a6478">${s}</text>`;
  g += `<text x="${W - m.r}" y="${H - 8}" font-size="10" text-anchor="end" fill="#5a6478">yds from ${S.kType === 'KO' ? 'tee' : 'spot'}</text><text x="4" y="10" font-size="10" fill="#5a6478">ft</text>`;
  lines.forEach(([s, l]) => { if (s > 0 && s <= sMax) g += `<line x1="${X(s)}" x2="${X(s)}" y1="${m.t}" y2="${H - m.b}" stroke="#c8102e" stroke-dasharray="4 3"/><text x="${X(s) + 3}" y="${m.t + 10}" font-size="10" fill="#c8102e">${l}</text>`; });
  if (S.kType === 'FG') { const s = sAt(110); g += `<line x1="${X(s) - 8}" x2="${X(s) + 8}" y1="${Y(10)}" y2="${Y(10)}" stroke="#d4a300" stroke-width="3"/>`; }
  if (fit && fit.vz > 0) { let p = ''; for (let i = 0; i <= 60; i++) { const t = (fit.tApex * 2.2) * i / 60, s = fit.sAt(t), h = fit.zAt(t) * 3; if (s > sMax || h < 0) break; p += (p ? 'L' : 'M') + X(s).toFixed(1) + ' ' + Y(h).toFixed(1); } g += `<path d="${p}" fill="none" stroke="#2f6fd6" stroke-dasharray="5 4" stroke-width="1.5"/>`; }
  pts.forEach(p => { g += `<circle cx="${X(p.s)}" cy="${Y(p.z * 3)}" r="3" fill="${p.auto ? '#14284b' : '#c8102e'}"/>`; });
  if (!pts.length) g += `<text x="${W / 2}" y="${H / 2}" font-size="12" text-anchor="middle" fill="#5a6478">Side view of the flight shows here once the ball is tracked</text>`;
  svg.innerHTML = g;
}
let lastRes = [];
function fpsCheck() {
  const keep = S.fps, res = {};
  for (const r of [29.97, 59.94]) { S.fps = r; const p = flight(); const fit = p.length >= 8 ? KM.fitFlight(p) : null; res[r] = fit ? fit.rms : null; }
  S.fps = keep; if (res[29.97] == null || res[59.94] == null) return null;
  const best = res[29.97] < res[59.94] ? 29.97 : 59.94, other = best === 29.97 ? 59.94 : 29.97;
  if (res[other] / Math.max(res[best], 0.01) < 2.5 || Math.abs(keep - best) / best < 0.05) return null; return { best };
}
// a frame whose clicks only fit a mirror image of the field: left and right got swapped (usually the numbers' side or the hash)
function mirroredFrames() { const out = []; for (const [k, fr] of Object.entries(S.frames)) { const c = fr.cal; if (!c || c.length < 4 || c.every(p => p.auto) || c.some(p => p.inh)) continue; const own = c.filter(p => !p.auto); if (own.length < 4) continue; let H; try { H = hOf(own); } catch (e) { continue; } if (H && !orientOK(H, own[0].X, own[0].Y)) out.push(+k); } return out.sort((a, b) => a - b); }
function swapSides(f) { const fr = S.frames[f]; if (!fr) return; push(); (fr.cal || []).forEach(p => { if (!p.auto) p.Y = Math.round((160 / 3 - p.Y) * 1000) / 1000; }); (fr.nums || []).forEach(b => { if (b.side !== 'C') b.side = b.side === 'L' ? 'R' : 'L'; }); delete fr.noCal; for (const k in camCache) delete camCache[k]; render(); toast(`Swapped left and right on frame ${f}. Press Follow again so the change carries through.`); }
document.addEventListener('click', e => { const b = e.target.closest('[data-swapf]'), g = e.target.closest('[data-gof]'); if (b) swapSides(+b.dataset.swapf); if (g) seek(+g.dataset.gof).then(render); });
function todoQ() { try { qkDraw(); } catch (e) {} }
function todo() { todoQ();
  const t = [];
  if (SRC && !Object.values(S.evs).some(e => e && e.contact != null)) t.push('<b>Measure → Ball as the foot hits it</b> on the contact frame. It sets Foot contact and starts ball tracking; the snap, catch and landing times fill in from those clicks too.');
  (S.clash || []).forEach(c => t.push(`<b>Calibrations don't match:</b> ${c}. A label one yard line off moves everything 5 yards.`));
  mirroredFrames().forEach(f => t.push(`<b>Left and right are swapped on frame ${f}</b> — the points only fit a mirror image of the field, so that frame can't be used. <button data-swapf="${f}">Swap sides on frame ${f}</button> <button data-gof="${f}">Go there</button>`));
  { // ground clicks on frames where the camera has panned or zoomed since the nearest calibration
    const moved = []; for (const [k, m] of Object.entries(S.marks)) { if (!(MARKS[k] && MARKS[k].ground)) continue; const c = camAt(m.f); if (c && c.kind === 'follow' && c.age > 8) moved.push(m.f); }
    S.steps.forEach(m => { const c = camAt(m.f); if (c && c.kind === 'follow' && c.age > 8) moved.push(m.f); });
    if (moved.length) t.push(`The camera panned or zoomed before frame${moved.length > 1 ? 's' : ''} ${[...new Set(moved)].sort((a, b) => a - b).join(', ')}. <b>Calibrate one of those frames</b> (Follow camera then uses it) so those clicks measure accurately.`);
  }
  { // which film frame rate does the ball's flight agree with?
    const r = fpsCheck(); if (r) t.push(`The ball's flight fits <b>${r.best} fps</b> much better than ${S.fps} (gravity check). Set <b>Film fps</b> to ${r.best} unless you know otherwise.`);
  }
  if (SRC && SRC.kind === 'live' && S.fpsSure === false) t.push(S.timeBy === 'clock' ? `<b>Timing uses the recording clock</b> — DVSport stuttered or skipped frames while recording, so counting frames isn't reliable. Expect times within about ±0.03 s. For exact times, record again with DVSport at 0.25× (set the speed box to match).` : `<b>Check Film fps</b> (top bar, now ${S.fps}). DVSport stuttered or skipped frames while recording, so frame counts may be off — switch Timing to Recording clock, or record again with DVSport at 0.25×.`);
  const K = S.kType, hasCal = Object.keys(S.frames).some(f => manual(+f)), noCam = m => m && !camAt(m.f);
  if (!hasCal) t.push('<b>Calibrate</b> a frame: click 4+ spots where yard lines meet hashes, numbers or sidelines.');
  const ballSegs = [...new Set(Object.entries(S.frames).filter(([, fr]) => fr.ball).map(([f]) => seg(+f)))];
  // an end zone angle can't give flight heights, so a ball marked there doesn't need its own contact time
  const sideSeg = g => { const [x, y] = segRange(g); for (let f = x; f <= y; f++) if (manual(f)) { const cam = camAt(f); if (cam) return !alongLine(cam); } return true; };
  ballSegs.filter(g => evIn('contact', g) == null && sideSeg(g)).forEach(g => t.push(`Set <b>Foot contact</b> in ${segName(g)} too: you clicked the ball in that angle, and its flight is timed from the contact frame in the same angle. Step to the frame the foot hits the ball and press Set here next to Foot contact.`));
  if (!ballSegs.length && !Object.values(S.evs).some(e => e.contact != null)) t.push('Set <b>Foot contact</b> in Timing.');
  const hasBall = Object.entries(S.frames).some(([f, fr]) => { const c = evIn('contact', seg(+f)); return fr.ball && c != null && +f >= c; });
  if (!hasBall) t.push('<b>Ball</b> mode: click the ball on the contact frame on the side angle, then <b>Track ball</b>. This gives speed, height over the line, apex and the flight chart.');
  if (K !== 'KO' && (!S.marks.snapBall || !S.marks.snapArr)) t.push('<b>Measure</b> → <i>Ball at the snap</i> (on the snap frame) and <i>Ball reaches the holder’s / punter’s hands</i> (on the catch frame) for snap speed.');
  if (K === 'FG' && (!S.marks.hold || !S.marks.spotMark)) t.push('<b>Measure</b> → <i>The spot, before the snap</i> and <i>Ball put down</i> for spot accuracy (end zone angle is best).');
  if (K !== 'P' && (!S.marks.leanTop || !S.marks.leanBot)) t.push('<b>Measure</b> → <i>Ball lean</i> top and bottom tip, on the same frame.');
  if (!S.marks.plant) t.push('<b>Measure</b> → <i>Plant foot</i> on the contact frame.');
  if (S.steps.length < 2) t.push('<b>Measure</b> → <i>Kicker’s steps</i>: click each foot as it lands.');
  if (K === 'FG') { const cf = crossInfo && crossInfo.frames[0], pc = postCross();
    if (cf && (!pc || pc.mismatch != null || Math.abs(pc.f - cf.f) > 2)) t.push(`<b>Uprights:</b> the side angle times the ball reaching the posts at frame <b>${cf.f}</b> in the end zone angle. Go there, then Measure → left upright, right upright, and the ball (skip the ball if tracking already has it). <button data-goto="${cf.f}">Go to frame ${cf.f}</button>`);
    else if (!cf && (!S.marks.postL || !S.marks.postR)) t.push('<b>Measure</b> on the end zone angle → both uprights at the crossbar and the ball on the frame it gets there. (Track the side angle and set Foot contact in both angles, and the tool finds that frame for you.)'); }
  { const segsNeed = new Set(); const chk = f => { if (!camAt(f)) { const [a, b] = segRange(seg(f)); for (let k = a; k <= b; k++) if (manual(k)) { segsNeed.add(seg(f)); break; } } }; Object.values(S.marks).forEach(m => chk(m.f)); S.steps.forEach(m => chk(m.f)); Object.entries(S.frames).forEach(([f, fr]) => { if (fr.ball) chk(+f); });
    segsNeed.forEach(g => t.unshift(`Press <b>Follow camera</b> (key F) in ${segName(g)} so your calibration reaches every frame you clicked on.`)); }
  const lost = Object.entries(S.marks).filter(([k, m]) => MARKS[k] && MARKS[k].ground || k === 'snapArr').filter(([, m]) => noCam(m)).map(([, m]) => m.f).concat(S.steps.filter(noCam).map(m => m.f));
  if (lost.length) t.unshift(`Frame${lost.length > 1 ? 's' : ''} ${[...new Set(lost)].join(', ')} ${lost.length > 1 ? 'have' : 'has'} a click but no calibration nearby — calibrate a frame close to ${lost.length > 1 ? 'them' : 'it'} (same camera angle).`);
  return t;
}
let crossInfo = null;
function renderResults() {
  try { crossInfo = crossing(); } catch { crossInfo = null; }
  const { out, pts, fit } = results(); lastRes = out; let sec = '';
  const td = todo(); $('todo').hidden = !td.length; $('todo').innerHTML = td.length ? '<div class="sec" style="margin-top:0">Still needed</div><ul>' + td.map(x => `<li>${x}</li>`).join('') + '</ul>' : '';
  $('res').innerHTML = out.map(r => { const h = r.sec !== sec ? `<div class="sec">${esc(r.sec)}</div>` : ''; sec = r.sec; return h + `<div class="r ${r.val ? '' : 'na'}"><span>${esc(r.label)}${r.val ? `<span class="tag ${r.m ? 'm' : 'e'}">${r.m ? 'MEASURED' : 'ESTIMATE'}</span>` : ''}<small>${esc(r.sub || '')}</small></span><b>${esc(r.val || 'not visible')}</b></div>`; }).join('');
  chart(pts, fit);
}

// ---------- timeline / hint / render ----------
function timeline() {
  if (!total) { $('tl').innerHTML = ''; return; } const X = f => (f / total * 100) + '%'; let h = '';
  Object.entries(S.frames).forEach(([f, fr]) => { if (fr.cal && fr.cal.length >= 4) h += `<i style="left:${X(+f)};background:${fr.cal[0].auto ? '#9cc3ff' : '#2f6fd6'};top:0;height:50%"></i>`; if (fr.ball) h += `<i style="left:${X(+f)};background:#ff2d55;top:50%;height:50%"></i>`; });
  Object.values(S.evs).forEach(e => Object.values(e).forEach(f => { if (f != null) h += `<i style="left:${X(f)};background:#000;width:3px;top:0;height:30%"></i>`; }));
  (S.cuts || []).forEach(c => { h += `<i style="left:${X(c)};background:#f59e0b;width:3px;top:0;height:100%"></i>`; });
  if (S.trimA != null) h += `<i style="left:0;width:${X(S.trimA)};background:rgba(0,0,0,.25);top:0;height:100%"></i>`;
  if (S.trimB != null) h += `<i style="left:${X(S.trimB + 1)};right:0;width:auto;background:rgba(0,0,0,.25);top:0;height:100%"></i>`;
  h += `<i class="cur" style="left:${X(cur)}"></i>`; $('tl').innerHTML = h;
}
$('tl').onclick = async e => { if (!total) return; const r = $('tl').getBoundingClientRect(); await seek(Math.round((e.clientX - r.left) / r.width * total)); render(); };
function hint() {
  const cam = camAt(cur), fr = S.frames[cur] || {}; let t;
  if (live && live.view === 'preview') t = live.recording ? '<b>Recording.</b> Play the kick in DVSport at normal speed, then come back and press Stop.' : '<b>Watching your screen.</b> Drag a box around the DVSport video (optional), press Record, play the kick in DVSport, then press Stop.';
  else if (!vw) t = 'Click <b>Watch screen</b> and pick the DVSport window.';
  else if (autoP && autoP.f === cur && autoP.oneRow) t = `<b>Auto-calibrate — one more spot:</b> only one row of hash marks is in view. Click a spot you know on the far side (other hash, sideline or a number) and label it · <b>Esc</b> to cancel`;
  else if (autoP && autoP.f === cur) { const c = autoP.list[autoP.i]; t = `<b>Auto-calibrate:</b> does the orange grid sit on the lines${autoP.fromCam ? '' : ' and are the yard numbers right'}? <b>Enter</b> = use it · <b>,</b> / <b>.</b> = shift 5 yds (now ${fmtYd(c.pts[0].X)} …) · <b>R</b> = reverse direction · <b>Esc</b>`; }
  else if (doubt && doubt.f === cur) t = doubt.kind === 'ball' ? `<b>Paused — ${esc(doubt.why)}.</b> ${doubt.cand ? '<b>Enter</b> if the orange ring is the ball, or click the ball, then <b>Enter</b>.' : 'Click the ball, then <b>Enter</b>.'} <b>V</b> = can't see it · <b>Esc</b> = stop` : `<b>Paused — ${esc(doubt.why)}.</b> Drag the light-blue points onto their lines, then <b>Enter</b> to keep going (Enter alone if they already sit right) · <b>Esc</b> = stop`;
  else if (mode === 'cal' && ((fr.cal && fr.cal[0] && fr.cal[0].auto && fr.cal.length >= 4) || (!(fr.cal && fr.cal.length) && ghostCal().length >= 4))) t = `<b>Calibrate:</b> light-blue points come from the followed camera — <b>drag any that are off</b> onto their lines (this frame becomes a keyframe), or click to add one.`;
  else if (mode === 'cal') { const n = (fr.cal || []).filter(p => !p.auto).length; t = n < 4 ? `<b>Calibrate:</b> press <b>A</b> to auto-find the yard lines and hashes, or click a spot where a yard line meets a hash, the numbers or a sideline, and say which (${n}/4).` : `<b>${n} points.</b> Check that the blue grid sits on the real yard lines. Fit error under 3 px is good.`; }
  else if (mode === 'ball') t = fr.ball ? `Ball marked${fr.ball.auto ? ' by tracking (score ' + fr.ball.q + ')' : ''}. Drag the circle or click again to correct it, <b>Delete</b> to remove it, <b>X</b> to clear tracking from here on, or <b>Track ball from here</b>.` : '<b>Ball:</b> zoom in and click the center of the ball, then Track ball from here. Start on the contact frame.';
  else if ($('markSel').value === 'skel') { const nj = nextJoint(cur), n = Object.keys((S.skel || {})[cur] || {}).filter(k => k !== '_skip').length; t = nj ? `<b>Kicker body:</b> click the <b>${esc(nj[1])}</b> (${n + 1} of 16). <b>N</b> skips a joint you can't see; <b>Delete</b> removes the one under the mouse. Best on the plant and contact frames, from the side angle for leg angles.` : '<b>All joints marked on this frame.</b> Step to another frame (plant, contact, follow-through) to mark it too.'; }
  else t = `<b>Measure:</b> ${esc(MARKS[$('markSel').value] ? MARKS[$('markSel').value].label : '')}. Ground marks need a calibrated frame.`;
  if (vw && cam && alongLine(cam) && mode !== 'cal') t += ' <b>This angle looks down the kick line:</b> use it for the spot, lean, plant and uprights. Heights come from the side angle.';
  $('hint').innerHTML = t;
}
// timing comes from the clicks: each of these marks sets its time in the angle it was clicked in, unless you set that time yourself
const MARK_EV = { snapBall: 'snap', snapArr: 'catch', strike: 'contact', postBall: 'land', landB: 'land' };
function evFromMarks() {
  S.evSrc = S.evSrc || {}; const want = {};
  Object.entries(MARK_EV).forEach(([k, ev]) => { const m = S.marks[k]; if (!m || !EVS[S.kType].some(([e]) => e === ev)) return; want[seg(m.f) + ':' + ev] = m.f; });
  Object.entries(want).forEach(([key, f]) => { const [g, ev] = key.split(':'); if (S.evSrc[key] !== 'mark' && evIn(ev, +g) != null) return; (S.evs[g] = S.evs[g] || {})[ev] = f; S.evSrc[key] = 'mark'; });
  Object.keys(S.evSrc).forEach(key => { if (S.evSrc[key] === 'mark' && !(key in want)) { const [g, ev] = key.split(':'); if (S.evs[g]) delete S.evs[g][ev]; delete S.evSrc[key]; } });
}
function render() {
  evFromMarks(); if (typeof autosaveSoon === 'function') autosaveSoon();
  $('fno').textContent = vw ? `${cur} / ${total - 1} · ${tm(cur).toFixed(2)} s` : '—';
  $('clrAuto').textContent = mode === 'cal' ? 'Clear auto cam ▸' : 'Clear tracking ▸'; $('clrAuto').title = mode === 'cal' ? 'Remove automatic camera follow from this frame to the end of this angle (X)' : 'Remove tracked ball points from this frame to the end of this angle (X)'; $('autoBtn').style.display = $('numBtn').style.display = $('follow').style.display = mode === 'cal' ? '' : 'none'; if (mode !== 'cal' && numMode) { numMode = false; $('numBtn').classList.remove('on'); } $('track').style.display = mode === 'ball' ? '' : 'none'; $('lConfirm').style.display = mode === 'ball' ? 'flex' : 'none'; $('mCal').className = mode === 'cal' ? 'on' : ''; $('mBall').className = mode === 'ball' ? 'on' : ''; $('mMark').className = mode === 'mark' ? 'on' : '';
  $('markSel').hidden = mode !== 'mark'; fillMarks();
  $('lDepth').hidden = S.kType === 'KO'; $('lShield').hidden = S.kType !== 'P'; $('lHolder').hidden = S.kType !== 'FG'; $('lSnapper').hidden = S.kType === 'KO'; $('lKicker').firstChild.textContent = S.kType === 'P' ? 'Punter' : 'Kicker'; $('lDir').hidden = S.kType === 'FG';
  $('lDepth').firstChild.textContent = S.kType === 'P' ? 'Punter depth (yds)' : 'Hold spot depth (yds)';
  draw(); hint(); timeline(); evPanel(); cutUI(); renderResults();
}
// kick setup inputs
const bind = (id, key, num) => { const el = $(id); el.value = S[key]; el.onchange = () => { push(); S[key] = num ? +el.value : el.value; if (key === 'kType') { if (S.kType === 'P' && +S.depth === 7) { S.depth = 14; $('depth').value = 14; } if (S.kType === 'FG' && +S.depth === 14) { S.depth = 7; $('depth').value = 7; } if (S.kType === 'KO' && S.los === '+9') { S.los = '-35'; $('los').value = '-35'; } } render(); }; };
const PK = 'kftPlayers', players = () => { try { return JSON.parse(localStorage.getItem(PK) || '{}'); } catch { return {}; } };
function rememberPlayer(role, name) { name = (name || '').trim(); if (!name) return; const P = players(); P[role] = [name, ...(P[role] || []).filter(n => n !== name)].slice(0, 30); try { localStorage.setItem(PK, JSON.stringify(P)); } catch {} fillPlayers(); }
function fillPlayers() { const P = players(); ['kicker', 'snapper', 'holder'].forEach(r => { const dl = $('dl_' + r); if (dl) dl.innerHTML = (P[r] || []).map(n => `<option value="${esc(n)}">`).join(''); }); }
const bindPlayer = role => { const el = $('p_' + role); el.value = S[role] || ''; el.onchange = () => { push(); S[role] = el.value.trim(); rememberPlayer(role, S[role]); render(); }; };
const bindAll = () => { $('confirmEach').checked = !!S.confirmEach; $('confirmEach').onchange = () => { S.confirmEach = $('confirmEach').checked; }; fillPlayers(); ['kicker', 'snapper', 'holder'].forEach(bindPlayer); bind('kType', 'kType'); bind('los', 'los'); bind('hash', 'hash'); bind('depth', 'depth', true); bind('shield', 'shield', true); bind('dir', 'dir', true); bind('foot', 'foot'); $('fps').value = S.fps; $('timeBy').value = S.timeBy === 'clock' ? 'clock' : 'frames'; $('timeBy').disabled = !(SRC && SRC.kind === 'live'); $('speed').value = String(S.speed || 1); };
bindAll();

// ---------- export / sessions ----------
const resText = () => [['Video', S.video], ['Kick', $('kType').selectedOptions[0].text], ['LOS', S.los], ...lastRes.map(r => [r.label, (r.val || '') + (r.val ? (r.m ? '' : ' (est.)') : '')])];
$('copyR').onclick = async () => { const t = resText().map(r => r.join('\t')).join('\n'); try { await navigator.clipboard.writeText(t); toast('Results copied'); } catch { toast('Copy blocked — use Download CSV'); } };
const dl = (name, blob) => { if (CLOUD.dl) { CLOUD.dl.save({ filename: name, data: blob }).catch(() => toast('Download declined or blocked')); return; } const dl0 = 0; const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); };
const base0 = () => (S.video || 'kick').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, ' ').trim();
$('csvR').onclick = () => { const r = resText(); dl(base0() + ' results.csv', new Blob([r.map(x => x[0]).map(q).join(',') + '\n' + r.map(x => x[1]).map(q).join(',') + '\n'], { type: 'text/csv' })); };
const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
$('saveS').onclick = async () => { const out = { ...S }; if (SRC && SRC.kind === 'live') { toast('Saving the frames too…'); out.clip = await Promise.all(SRC.frames.slice(OFF(), OFF() + total).map(f => new Promise(r => { const fr = new FileReader(); fr.onload = () => r({ t: f.t, d: fr.result }); fr.readAsDataURL(f.blob); }))); } dl(base0() + ' tracking.json', new Blob([JSON.stringify(out)], { type: 'application/json' })); };
$('openS').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; openSessionFile(f); };
async function openSessionFile(f) { toast(`Opening ${f.name} (${(f.size / 1048576).toFixed(0)} MB)…`); let txt; try { txt = await f.text(); } catch (err) { toast('The browser could not read that file: ' + (err && err.message || err)); return; } try { const d = JSON.parse(txt); if (d.kftLibrary) { window.kftImportLib && window.kftImportLib(d); return; } if (!d.frames && !d.evs && !d.ev) { toast('That file is not a saved kick session'); return; } const clip = d.clip; delete d.clip; if (d.ev && !d.evs) { d.evs = { 0: d.ev }; delete d.ev; } push();
    if (clip && clip.length) { const frames = await Promise.all(clip.map(async c => ({ t: c.t, blob: await (await fetch(c.d)).blob() }))); await loadClip(frames, d.video); const ci = { capInfo: S.capInfo, fpsSure: S.fpsSure }; S = Object.assign(fresh(), d, d.capInfo ? {} : ci); if (!d.timeBy) S.timeBy = S.fpsSure === false ? 'clock' : 'frames'; bindAll(); render(); toast('Session opened with its frames'); }
    else { S = Object.assign(fresh(), d); bindAll(); render(); toast('Session opened' + (S.video ? ' — load ' + S.video + ' to see the frames' : '')); } } catch (err) { toast('Could not open that session: ' + (err && err.message || 'not a saved session file')); } }
new ResizeObserver(() => draw()).observe($('stage'));
document.addEventListener('dragover', e => { if ([...(e.dataTransfer.items || [])].some(i => i.kind === 'file')) e.preventDefault(); });
document.addEventListener('drop', e => { const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return; e.preventDefault(); if (/\.json$/i.test(f.name)) openSessionFile(f); else if (/^video\//.test(f.type)) { const dt = new DataTransfer(); dt.items.add(f); $('vfile').files = dt.files; $('vfile').dispatchEvent(new Event('change')); } else toast('Drop a saved session (.json) or a video file'); });
// ---------- autosave: the kick you're working on survives a reload or a new version ----------
const WK = { db: null, sig: null, t: null };
const wdb = () => WK.db || (WK.db = new Promise((res, rej) => { const r = indexedDB.open('kftWork', 1); r.onupgradeneeded = () => { r.result.createObjectStore('meta'); r.result.createObjectStore('frames'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const wtx = async (stores, mode, fn) => { const db = await wdb(); return new Promise((res, rej) => { const tx = db.transaction(stores, mode); const out = fn(tx); tx.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); };
async function autosave() { if (S.gf && GF.wide) filmPersistSoon(); try { if (!SRC || !vw) return; const live = SRC.kind === 'live', sig = live ? `${SRC.frames.length}:${OFF()}:${total}:${SRC.frames[0] && SRC.frames[0].t}` : 'video';
    if (live && sig !== WK.sig) { const fr = SRC.frames.slice(OFF(), OFF() + total); await wtx(['frames'], 'readwrite', tx => { const st = tx.objectStore('frames'); st.clear(); fr.forEach((f, i) => st.put({ t: f.t, blob: f.blob }, i)); }); WK.sig = sig; }
    const st = JSON.parse(JSON.stringify(S)); await wtx(['meta'], 'readwrite', tx => tx.objectStore('meta').put({ S: st, live, n: live ? total : 0, video: S.video, at: Date.now(), sig }, 'cur')); } catch (e) { console.warn('autosave', e); } }
function autosaveSoon() { clearTimeout(WK.t); WK.t = setTimeout(autosave, 1500); }
async function checkResume() { try { const m = await wtx(['meta'], 'readonly', tx => tx.objectStore('meta').get('cur')); if (!m || !m.at || SRC) return; const b = $('resumeBar'); b.hidden = false;
    $('resumeTxt').textContent = `Pick up where you left off: ${m.video || 'kick'}${m.live ? ` · ${m.n} frames` : ''} · saved ${new Date(m.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
    $('resumeGo').onclick = async () => { b.hidden = true; toast('Restoring your last kick…'); const d = m.S;
      if (m.live) { const all = await wtx(['frames'], 'readonly', tx => tx.objectStore('frames').getAll()); if (!all.length) { toast('The frames weren\'t saved — open your session file instead'); return; } await loadClip(all, d.video); const ci = { capInfo: S.capInfo, fpsSure: S.fpsSure }; S = Object.assign(fresh(), d, d.capInfo ? {} : ci); WK.sig = m.sig; }
      else { S = Object.assign(fresh(), d); }
      bindAll(); render(); toast(m.live ? 'Back where you left off' : 'Settings and clicks restored — load ' + (d.video || 'the video') + ' to see the frames'); };
    $('resumeNo').onclick = () => { b.hidden = true; }; } catch (e) { console.warn('resume', e); } }
checkResume();
window.kftState = () => S; window.kftSrc = () => SRC; window.kftT = { GF, seek: f => seek(f), total: () => total, vw: () => vw, vh: () => vh, gray: () => gray(), goodSpots, patch, match, camMotionFull };
document.addEventListener('click', e => { const b = e.target.closest('button'); if (b) b.blur(); });
render();

// ---------- 3D replay ----------
{
const M3 = $('m3d'), C3 = $('c3d'), X3 = C3.getContext('2d');
let picks = [], SC = null, view = { tx: 0, ty: 0, tz: 1, yaw: 0, pitch: 0.2, dist: 35 }, t3 = 0, playing = false, lastTs = 0;
const rv = (p) => [p[0], -p[1], p[2]]; // field (X downfield, Y from kicker's left) -> right-handed render space
function sceneData() {
  const nSeg = (S.cuts || []).length + 1, T = (a, b) => { for (let g = 0; g < nSeg; g++) { const x = evIn(a, g), y = evIn(b, g); if (x != null && y != null) return tm(y) - tm(x); } return null; };
  const sp = spotPt(), d = kickDir(), pr = [-d[1], d[0]], tSn = T('snap', 'contact'), tCa = T('catch', 'contact');
  const G3 = m => { if (!m) return null; const c = camAt(m.f); return c ? gnd(c, m.px, m.py, 0) : null; };
  const A = (() => { const m = S.marks.snapBall; if (!m) return null; const c = camAt(m.f); return c && gnd(c, m.px, m.py, 0.1); })();
  const B = (() => { const m = S.marks.snapArr; if (!m) return null; const c = camAt(m.f); if (!c) return null; const z = S.kType === 'P' ? 1 : 0.3; return alongLine(c) ? gnd(c, m.px, m.py, z) : KM.onPlane(c, m.px, m.py, [A ? A[0] : losX(), A ? A[1] : hashY()], [1, 0]); })();
  const H = G3(S.marks[S.kType === 'KO' ? 'tee' : 'hold']), SM = G3(S.marks.spotMark), PL = G3(S.marks.plant);
  const stAll = S.steps.map(m => { const c = camAt(m.f), g = seg(m.f), ct = evIn('contact', g); return c && { f: m.f, g, P: gnd(c, m.px, m.py, 0), t: ct != null ? tm(m.f) - tm(ct) : null }; }).filter(x => x && x.P);
  const bestG = [...new Set(stAll.map(x => x.g))].sort((a, b) => stAll.filter(x => x.g === b).length - stAll.filter(x => x.g === a).length)[0];
  const steps = stAll.filter(x => x.g === bestG).sort((a, b) => a.f - b.f);
  const pts = flight(), fit = pts.length >= 4 ? KM.fitFlight(pts) : null, pc = postCross(), sPost = (110 - sp[0]) / d[0];
  const LLs = latLine(pts), yk = LLs ? LLs.at : null;
  const latYd = pc && !pc.mismatch ? pc.off / 3 : 0, lat = s => yk ? yk(s) : latYd * Math.max(0, s) / sPost;
  const at = (s, z) => [sp[0] + d[0] * s + pr[0] * lat(s), sp[1] + d[1] * s + pr[1] * lat(s), z];
  const meas = pts.map(p => ({ t: p.t, f: p.f, P: p.y != null ? [sp[0] + d[0] * p.s + pr[0] * p.y, sp[1] + d[1] * p.s + pr[1] * p.y, p.z] : at(p.s, p.z) }));
  const proj = []; let tEnd = meas.length ? meas[meas.length - 1].t : 0;
  if (fit && fit.vs > 0) { for (let t = 0; t < 6; t += 0.01) { const s = fit.sAt(t), z = fit.zAt(t); proj.push({ t, P: at(s, Math.max(0, z)) }); if (z < 0 || s > sPost + 12) break; } tEnd = Math.max(tEnd, proj[proj.length - 1].t); }
  const hold = H || (S.kType === 'P' ? null : [sp[0], sp[1], 0]);
  const sf = snapFlight(), sa = snapAcc(); let snapPath = null; const A2 = sf ? sf.A : A, B2 = sf ? sf.B : B;
  if (A2 && B2) snapPath = [{ u: 0, P: A2 }, ...(sf ? sf.pts.slice().sort((a, b) => a.u - b.u).map(p => ({ u: p.u, P: p.P, f: p.f })) : []), { u: 1, P: B2 }];
  return { sp, d, pr, A: A2, B: B2, H: hold, SM, PL, steps, meas, proj, fit, pc, sPost, tSn, tCa, tEnd, at, latYd, snapPath, hand: sa && sa.handP, body: sa && sa.bodyP, sa };
}
function ballAt(t) {
  const D = SC; const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  if (t >= 0) { const m = D.meas; if (m.length >= 2 && t <= m[m.length - 1].t) { for (let i = 1; i < m.length; i++) if (m[i].t >= t) { const k = (t - m[i - 1].t) / Math.max(1e-6, m[i].t - m[i - 1].t); return { P: lerp(m[i - 1].P, m[i].P, Math.max(0, Math.min(1, k))), est: false }; } }
    if (D.proj.length) { for (let i = 1; i < D.proj.length; i++) if (D.proj[i].t >= t) return { P: D.proj[i].P, est: true }; return { P: D.proj[D.proj.length - 1].P, est: true }; }
    return m.length ? { P: m[m.length - 1].P, est: false } : (D.H ? { P: [D.H[0], D.H[1], 0.15], est: false } : null); }
  const hp = D.H ? [D.H[0], D.H[1], 0.15] : null;
  if (D.A && D.B && D.tSn != null && D.tCa != null) { if (t <= -D.tSn) return { P: D.A }; if (t <= -D.tCa) { const u = (t + D.tSn) / (D.tSn - D.tCa), sp = D.snapPath; if (sp && sp.length > 2) { for (let i = 1; i < sp.length; i++) if (sp[i].u >= u) return { P: lerp(sp[i - 1].P, sp[i].P, (u - sp[i - 1].u) / Math.max(1e-6, sp[i].u - sp[i - 1].u)) }; } return { P: lerp(D.A, D.B, u) }; } if (hp) { const k = Math.min(1, (t + D.tCa) / 0.2); return { P: lerp(D.B, hp, k) }; } return { P: D.B }; }
  return hp ? { P: hp } : null;
}
function kickerAt(t) {
  const st = SC.steps.filter(s => s.t != null); const pts = st.map(s => ({ t: s.t, P: s.P }));
  if (SC.PL) pts.push({ t: 0, P: SC.PL }); if (!pts.length) return null; pts.sort((a, b) => a.t - b.t);
  if (t <= pts[0].t) return pts[0].P; for (let i = 1; i < pts.length; i++) if (pts[i].t >= t) { const k = (t - pts[i - 1].t) / Math.max(1e-6, pts[i].t - pts[i - 1].t); return pts[i - 1].P.map((v, j) => v + (pts[i].P[j] - v) * k); }
  return pts[pts.length - 1].P;
}
function preset(v) {
  const D = SC, d = D.d, mid = D.H ? [(D.H[0] + 110) / 2, (D.H[1] + 26.667) / 2] : [D.sp[0] + 10, D.sp[1]];
  const dirYaw = (x, y) => { const r = rv([x, y, 0]); return Math.atan2(r[1], r[0]); };
  if (v === 'behind') Object.assign(view, { tx: mid[0], ty: mid[1], tz: 3, yaw: dirYaw(-d[0], -d[1]), pitch: 0.16, dist: 30 });
  if (v === 'side') Object.assign(view, { tx: mid[0], ty: mid[1], tz: 4, yaw: dirYaw(D.pr[0], D.pr[1]), pitch: 0.12, dist: 62 });
  if (v === 'top') Object.assign(view, { tx: mid[0], ty: mid[1], tz: 0, yaw: dirYaw(-d[0], -d[1]), pitch: 1.45, dist: 48 });
  if (v === 'posts') Object.assign(view, { tx: mid[0] - 3, ty: mid[1], tz: 3, yaw: dirYaw(d[0], d[1]), pitch: 0.14, dist: 34 });
  [...M3.querySelectorAll('[data-v]')].forEach(b => b.classList.toggle('on', b.dataset.v === v)); draw3();
}
function camBasis() {
  const T = rv([view.tx, view.ty, view.tz]), cp = Math.cos(view.pitch), E = [T[0] + view.dist * cp * Math.cos(view.yaw), T[1] + view.dist * cp * Math.sin(view.yaw), T[2] + view.dist * Math.sin(view.pitch)];
  const f = KM.unit(KM.sub(T, E)); let r = KM.cross(f, [0, 0, 1]); if (KM.len(r) < 1e-6) r = [1, 0, 0]; r = KM.unit(r); const u = KM.cross(r, f); return { E, f, r, u };
}
function draw3() {
  const W = C3.clientWidth, Hh = C3.clientHeight, dpr = devicePixelRatio || 1; if (C3.width !== W * dpr || C3.height !== Hh * dpr) { C3.width = W * dpr; C3.height = Hh * dpr; }
  const ctx = X3; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, Hh); ctx.fillStyle = '#0d1b2a'; ctx.fillRect(0, 0, W, Hh);
  picks = []; if (!SC) return; const cb = camBasis(), F = Hh / (2 * Math.tan(25 * Math.PI / 180)), NEAR = 0.3;
  const cam = p => { const v = KM.sub(rv(p), cb.E); return [KM.dot(v, cb.r), KM.dot(v, cb.u), KM.dot(v, cb.f)]; };
  const scr = c => [W / 2 + F * c[0] / c[2], Hh / 2 - F * c[1] / c[2]];
  const P2 = p => { const c = cam(p); return c[2] < NEAR ? null : scr(c); };
  const line = (a, b, col, w = 1, dash) => { let A = cam(a), B = cam(b); if (A[2] < NEAR && B[2] < NEAR) return; if (A[2] < NEAR || B[2] < NEAR) { const k = (NEAR - A[2]) / (B[2] - A[2]), Q = A.map((v, i) => v + (B[i] - v) * k); if (A[2] < NEAR) A = Q; else B = Q; } const a2 = scr(A), b2 = scr(B); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.setLineDash(dash ? [6, 5] : []); ctx.beginPath(); ctx.moveTo(a2[0], a2[1]); ctx.lineTo(b2[0], b2[1]); ctx.stroke(); ctx.setLineDash([]); };
  const poly = (ps, fill) => { let c = ps.map(cam), o = []; for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; if (a[2] >= NEAR) o.push(a); if ((a[2] >= NEAR) !== (b[2] >= NEAR)) { const k = (NEAR - a[2]) / (b[2] - a[2]); o.push(a.map((v, j) => v + (b[j] - v) * k)); } } if (o.length < 3) return; ctx.fillStyle = fill; ctx.beginPath(); o.map(scr).forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.fill(); };
  const dot = (p, r, col) => { const q = P2(p); if (!q) return; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 7); ctx.fill(); };
  const label = (p, txt, col = '#fff', dx = 8, dy = -8) => { const q = P2(p); if (!q) return; ctx.font = '600 12px system-ui,sans-serif'; const w = ctx.measureText(txt).width; ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(q[0] + dx - 3, q[1] + dy - 12, w + 6, 16); ctx.fillStyle = col; ctx.fillText(txt, q[0] + dx, q[1] + dy); };
  const D = SC, x0 = Math.max(-10, Math.min(D.sp[0], D.A ? D.A[0] : 1e9, ...D.steps.map(s => s.P[0])) - 15), x1 = 120;
  // field
  poly([[x0, -4, 0], [x1, -4, 0], [x1, 57.3, 0], [x0, 57.3, 0]], '#1f5e2c');
  for (let X = Math.ceil(x0 / 10) * 10; X < Math.min(100, x1); X += 10) poly([[X, 0, 0], [X + 5, 0, 0], [X + 5, 53.333, 0], [X, 53.333, 0]], '#226631');
  if (x1 > 100) poly([[100, 0, 0], [110, 0, 0], [110, 53.333, 0], [100, 53.333, 0]], '#173f24');
  for (let X = Math.ceil(x0 / 5) * 5; X <= 110; X += 5) line([X, 0, 0], [X, 53.333, 0], X === 100 || X === 110 ? '#fff' : 'rgba(255,255,255,.55)', X === 100 ? 2 : 1);
  line([x0, 0, 0], [110, 0, 0], '#fff', 2); line([x0, 53.333, 0], [110, 53.333, 0], '#fff', 2);
  for (let X = Math.ceil(x0); X < 100; X++) { line([X, 20, 0], [X, 20.6, 0], 'rgba(255,255,255,.5)'); line([X, 32.7, 0], [X, 33.333, 0], 'rgba(255,255,255,.5)'); }
  for (let X = Math.ceil(x0 / 10) * 10; X < 100; X += 10) { const yl = X <= 50 ? X : 100 - X; if (yl > 0) { label([X, 9, 0], String(yl), 'rgba(255,255,255,.8)', -6, 4); label([X, 44.3, 0], String(yl), 'rgba(255,255,255,.8)', -6, 4); } }
  if (S.kType !== 'KO') { line([losX(), 0, 0], [losX(), 53.333, 0], '#4d9bff', 2); label([losX(), 2, 0], 'LOS', '#9cc3ff'); }
  // goal posts
  const py = 26.667, hw = 18.5 / 6, cz = 10 / 3, tz = 40 / 3, gc = '#f2e14b';
  line([111, py, 0], [111, py, cz], gc, 4); line([111, py, cz], [110, py, cz], gc, 4); line([110, py - hw, cz], [110, py + hw, cz], gc, 4); line([110, py - hw, cz], [110, py - hw, tz], gc, 3); line([110, py + hw, cz], [110, py + hw, tz], gc, 3);
  // shadows of the flight
  const sh = (arr, col, dash) => { for (let i = 1; i < arr.length; i++) line([arr[i - 1].P[0], arr[i - 1].P[1], 0], [arr[i].P[0], arr[i].P[1], 0], col, 1, dash); };
  sh(D.proj, 'rgba(0,0,0,.35)', true); sh(D.meas, 'rgba(0,0,0,.45)');
  // projected and measured flight
  for (let i = 1; i < D.proj.length; i++) line(D.proj[i - 1].P, D.proj[i].P, 'rgba(255,210,77,.9)', 2, true);
  for (let i = 1; i < D.meas.length; i++) line(D.meas[i - 1].P, D.meas[i].P, '#ff4d6d', 3);
  D.meas.forEach(m => dot(m.P, 2.5, '#ff4d6d'));
  // snap
  if (D.snapPath) { for (let i = 1; i < D.snapPath.length; i++) { line(D.snapPath[i - 1].P, D.snapPath[i].P, '#4dd2ff', 2, D.snapPath.length <= 2); line([D.snapPath[i - 1].P[0], D.snapPath[i - 1].P[1], 0], [D.snapPath[i].P[0], D.snapPath[i].P[1], 0], 'rgba(0,0,0,.4)', 1); } D.snapPath.slice(1, -1).forEach(q => dot(q.P, 2, '#4dd2ff')); dot(D.A, 4, '#4dd2ff'); label(D.A, 'Snap', '#4dd2ff'); dot(D.B, 4, '#4dd2ff'); }
  if (D.body) { line([D.body[0], D.body[1], 0], D.body, '#c9a7ff', 5); dot(D.body, 6, '#c9a7ff'); label(D.body, `Holder's body${D.sa && D.sa.body && D.sa.body.lr != null ? ` · ${Math.hypot(D.sa.body.lr, D.sa.body.ud).toFixed(0)} in off` : ''}`, '#c9a7ff', 8, 16); }
  if (D.hand) { const q = P2(D.hand); if (q) { ctx.strokeStyle = '#ff6fd8'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q[0], q[1], 9, 0, 7); ctx.moveTo(q[0] - 13, q[1]); ctx.lineTo(q[0] + 13, q[1]); ctx.moveTo(q[0], q[1] - 13); ctx.lineTo(q[0], q[1] + 13); ctx.stroke(); } label(D.hand, `Hand target${D.sa && D.sa.hand && D.sa.hand.lr != null ? ` · snap ${Math.hypot(D.sa.hand.lr, D.sa.hand.ud).toFixed(0)} in off` : ''}`, '#ff6fd8', 12, -10); }
  if (D.B && D.H) line(D.B, [D.H[0], D.H[1], 0.15], 'rgba(77,210,255,.5)', 1, true);
  // hold / spot
  if (D.SM) { dot(D.SM, 4, '#c9a7ff'); label(D.SM, 'Marked spot', '#c9a7ff', 8, 14); }
  if (D.H) { dot(D.H, 5, '#fff'); label(D.H, S.kType === 'KO' ? 'Tee' : `Hold ${(losX() - D.H[0]).toFixed(1)} yds`, '#fff', 8, -10); }
  // steps
  D.steps.forEach((s, i) => { dot(s.P, 4, '#7dff7a'); label(s.P, 'Step ' + (i + 1), '#7dff7a', 6, 14); if (i) line(D.steps[i - 1].P, s.P, 'rgba(125,255,122,.7)', 2); });
  if (D.PL) { dot(D.PL, 5, '#7dff7a'); label(D.PL, 'Plant', '#7dff7a', 6, 14); if (D.steps.length) line(D.steps[D.steps.length - 1].P, D.PL, 'rgba(125,255,122,.7)', 2); }
  // key heights
  const losS = (losX() - D.sp[0]) / D.d[0], zAtS = s => { const arr = D.meas.concat(D.proj.filter(p => !D.meas.length || p.t > D.meas[D.meas.length - 1].t)); for (let i = 1; i < arr.length; i++) { const a = arr[i - 1], b = arr[i]; const sa = (a.P[0] - D.sp[0]) * D.d[0] + (a.P[1] - D.sp[1]) * D.d[1], sb = (b.P[0] - D.sp[0]) * D.d[0] + (b.P[1] - D.sp[1]) * D.d[1]; if ((sa - s) * (sb - s) <= 0 && sb !== sa) { const k = (s - sa) / (sb - sa); return { P: a.P.map((v, j) => v + (b.P[j] - v) * k), est: !!b.t && D.meas.length && b.t > D.meas[D.meas.length - 1].t }; } } return null; };
  if (S.kType !== 'KO') { const h = zAtS(losS); if (h) { line([h.P[0], h.P[1], 0], h.P, 'rgba(156,195,255,.8)', 1, true); label(h.P, `${(h.P[2] * 3).toFixed(1)} ft over the line`, '#9cc3ff', 8, -6); } }
  if (S.kType === 'FG') { const h = zAtS(D.sPost); if (h) { dot(h.P, 5, h.est ? '#ffd24d' : '#ff4d6d'); label(h.P, `${(h.P[2] * 3 - 10 >= 0 ? '+' : '') + (h.P[2] * 3 - 10).toFixed(1)} ft over the bar${D.pc && !D.pc.mismatch ? `, ${Math.abs(D.pc.off).toFixed(1)} ft ${D.pc.off >= 0 ? 'right' : 'left'}` : ''}${h.est ? ' (est.)' : ''}`, '#ffd24d', 10, -10); } }
  if (D.fit && D.fit.tApex > 0) { const ap = D.proj.find(p => p.t >= D.fit.tApex); if (ap) label(ap.P, `Apex ${(D.fit.apex * 3).toFixed(1)} ft${D.meas.length && D.fit.tApex > D.meas[D.meas.length - 1].t ? ' (est.)' : ''}`, '#ffd24d', 8, -12); }
  // clickable points: each one opens its frame in the video
  { const pk = (P, f, label) => { if (P && f != null) { const q = P2(P); if (q) picks.push({ x: q[0], y: q[1], f, label }); } }, mk = k => S.marks[k];
    D.meas.forEach((m, i) => pk(m.P, m.f, `Ball in flight, ${(m.P[2] * 3).toFixed(1)} ft high`));
    (D.snapPath || []).forEach(q => pk(q.P, q.f, `Snap, ${(q.P[2] * 3).toFixed(1)} ft high`));
    if (mk('snapBall')) pk(D.A, mk('snapBall').f, 'Ball at the snap'); if (mk('snapArr')) pk(D.B, mk('snapArr').f, 'Ball reaches the hands');
    const hk = S.kType === 'KO' ? 'tee' : 'hold'; if (mk(hk)) pk(D.H, mk(hk).f, S.kType === 'KO' ? 'Tee' : 'Ball put down'); if (mk('spotMark')) pk(D.SM, mk('spotMark').f, 'Marked spot');
    if (mk('plant')) pk(D.PL, mk('plant').f, 'Plant foot'); D.steps.forEach((st, i) => pk(st.P, st.f, `Step ${i + 1}`));
    if (mk('handT')) pk(D.hand, mk('handT').f, 'Target hand'); if (mk('bodyT')) pk(D.body, mk('bodyT').f, "Holder's body"); }
  // kicker and ball at time t3
  const kp = kickerAt(t3); if (kp) { line(kp, [kp[0], kp[1], 0.6], '#7dff7a', 6); dot([kp[0], kp[1], 0.6], 6, '#7dff7a'); }
  const b = ballAt(t3); if (b) { line([b.P[0], b.P[1], 0], b.P, 'rgba(255,255,255,.6)', 1, true); dot([b.P[0], b.P[1], 0], 3, 'rgba(0,0,0,.6)'); dot(b.P, 6, b.est ? '#ffd24d' : '#ff9f43'); }
  const ph = t3 < -(D.tSn ?? 1e9) ? 'before the snap' : D.tCa != null && t3 < -D.tCa ? 'snap' : t3 < 0 ? 'hold' : 'flight';
  $('tt3d').textContent = `${t3 >= 0 ? '+' : ''}${t3.toFixed(2)} s · ${ph}${b && t3 >= 0 ? ` · ${(b.P[2] * 3).toFixed(1)} ft high${b.est ? ' (est.)' : ''}` : ''}`;
}
const tMin = () => -((SC && SC.tSn) || 0.6) - 0.25, tMax = () => ((SC && SC.tEnd) || 1) + 0.2;
const setT = t => { t3 = Math.max(tMin(), Math.min(tMax(), t)); $('t3d').value = String(Math.round((t3 - tMin()) / (tMax() - tMin()) * 1000)); draw3(); };
function loop(ts) { if (!playing) return; const dt = lastTs ? (ts - lastTs) / 1000 : 0; lastTs = ts; let t = t3 + dt * +$('s3d').value; if (t >= tMax()) { t = tMax(); playing = false; $('p3d').textContent = '▶ Play'; } setT(t); if (playing) requestAnimationFrame(loop); }
$('v3d').onclick = () => { if (!SRC) { toast('Record or load a kick first'); return; } SC = sceneData(); if (!SC.meas.length && !SC.A && !SC.steps.length) toast('Not much to show yet — track the ball, mark the snap and steps, and it fills in'); M3.hidden = false; preset('behind'); setT(tMin()); };
$('x3d').onclick = () => { M3.hidden = true; playing = false; $('pick3d').hidden = true; };
$('p3d').onclick = () => { if (playing) { playing = false; $('p3d').textContent = '▶ Play'; return; } if (t3 >= tMax() - 0.01) setT(tMin()); playing = true; lastTs = 0; $('p3d').textContent = '❚❚ Pause'; requestAnimationFrame(loop); };
$('t3d').oninput = () => { playing = false; $('p3d').textContent = '▶ Play'; setT(tMin() + (+$('t3d').value / 1000) * (tMax() - tMin())); };
M3.querySelectorAll('[data-v]').forEach(b => b.onclick = () => preset(b.dataset.v));
let dr3 = null;
C3.addEventListener('pointerdown', e => { dr3 = { x: e.clientX, y: e.clientY, v: { ...view }, pan: e.shiftKey || e.button === 2 }; C3.setPointerCapture(e.pointerId); });
C3.addEventListener('pointermove', e => { if (!dr3) return; const dx = e.clientX - dr3.x, dy = e.clientY - dr3.y; if (dr3.pan) { const cb = camBasis(), k = view.dist / 600; const mv = [-(cb.r[0] * dx) * k + cb.u[0] * dy * k, -(cb.r[1] * dx) * k + cb.u[1] * dy * k]; view.tx = dr3.v.tx + mv[0]; view.ty = dr3.v.ty - mv[1]; } else { view.yaw = dr3.v.yaw - dx * 0.008; view.pitch = Math.max(0.02, Math.min(1.55, dr3.v.pitch + dy * 0.006)); } M3.querySelectorAll('[data-v]').forEach(b => b.classList.remove('on')); draw3(); });
C3.addEventListener('pointerup', e => { const d0 = dr3; dr3 = null; if (!d0 || Math.hypot(e.clientX - d0.x, e.clientY - d0.y) > 4) return; const r = C3.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  let best = null, bd = 12; picks.forEach(q => { const dd = Math.hypot(q.x - x, q.y - y); if (dd < bd) { bd = dd; best = q; } }); const pp = $('pick3d'); if (!best) { pp.hidden = true; return; }
  const g = seg(best.f), c = evIn('contact', g), others = []; if (c != null) for (let g2 = 0; g2 <= (S.cuts || []).length; g2++) { if (g2 === g) continue; const c2 = evIn('contact', g2); if (c2 == null) continue; const tt = tm(c2) + tm(best.f) - tm(c), [a, b] = segRange(g2); let bf = null, bdd = 1e9; for (let f = a; f <= b; f++) { const dd = Math.abs(tm(f) - tt); if (dd < bdd) { bdd = dd; bf = f; } } if (bf != null && bdd < 0.1) others.push({ g: g2, f: bf }); }
  pp.innerHTML = `<b>${esc(best.label)}</b><div style="color:#9fb3c8;margin:2px 0 6px">frame ${best.f} · ${esc(segName(g))}</div><button data-goto="${best.f}">Show in video</button>${others.map(o => `<button data-goto="${o.f}">Same moment, ${esc(segName(o.g))}</button>`).join('')}`;
  pp.style.left = Math.min(e.clientX + 10, innerWidth - 260) + 'px'; pp.style.top = Math.min(e.clientY + 10, innerHeight - 140) + 'px'; pp.hidden = false; });
C3.addEventListener('mousemove', e => { if (dr3) return; const r = C3.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; C3.style.cursor = picks.some(q => Math.hypot(q.x - x, q.y - y) < 12) ? 'pointer' : 'grab'; });
$('pick3d').onclick = async e => { const b = e.target.closest('[data-goto]'); if (!b) return; $('pick3d').hidden = true; M3.hidden = true; playing = false; await seek(+b.dataset.goto); render(); toast(`Frame ${cur} · ${segName(seg(cur))} — 3D button to go back`); }; C3.addEventListener('contextmenu', e => e.preventDefault());
C3.addEventListener('wheel', e => { e.preventDefault(); view.dist = Math.max(4, Math.min(150, view.dist * (e.deltaY > 0 ? 1.12 : 0.89))); draw3(); }, { passive: false });
document.addEventListener('keydown', e => { if (M3.hidden) return; if (e.key === 'Escape') { $('x3d').click(); e.stopImmediatePropagation(); } else if (e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); $('p3d').click(); } else e.stopImmediatePropagation(); }, true);
new ResizeObserver(() => { if (!M3.hidden) draw3(); }).observe(C3);
window.kft3d = { picks: () => picks, sceneData: () => (SC = sceneData()), setT, preset, ballAt: t => ballAt(t) };
}

// ---------- kick library: strike pictures, snaps, steps, flights, body, numbers — a season's worth ----------
{
KLIB.libGet = (...a) => libGet(...a); KLIB.localGet = (...a) => localGet(...a); KLIB.libPut = (...a) => libPut(...a); KLIB.strikeCands = (...a) => strikeCands(...a); KLIB.kickData = (...a) => kickData(...a); KLIB.libKeepClip = (...a) => libKeepClip(...a);
const LK = 'kftLibrary';
const col = (i, n) => n <= 6 ? ['#c8102e', '#1f6fd6', '#11865b', '#e08a00', '#7a3fd1', '#0aa3b5'][i] : `hsl(${Math.round(i * 137.5) % 360},70%,42%)`;
// storage: IndexedDB (room for a season), falling back to localStorage
const idb = () => new Promise((res, rej) => { try { const r = indexedDB.open('kftLibrary', 1); r.onupgradeneeded = () => r.result.createObjectStore('kicks', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } });
const txp = (db, mode, fn) => new Promise((res, rej) => { const tx = db.transaction('kicks', mode), st = tx.objectStore('kicks'); const out = fn(st); tx.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); tx.onerror = () => rej(tx.error); });
let useLS = false;
async function libGet() { if (CLOUD.on) return cloudLibGet(); return localGet(); }
async function cloudLibGet() { const s = await CLOUD.db.collection('kicks').get(); return s.docs.map(d => { const k = d.data(); return { ...k, pics: (k.pics || []).map(p => ({ ...p, src: p.asset ? blobUrl(p.asset) : p.src })) }; }).sort((a, b) => (a.when < b.when ? -1 : 1)); }
async function localGet() {
  if (!useLS) { try { const db = await idb(); let old = []; try { old = JSON.parse(localStorage.getItem(LK) || '[]'); } catch {} if (old.length) { await txp(db, 'readwrite', st => old.forEach(k => st.put(k))); try { localStorage.removeItem(LK); } catch {} }
    const all = await new Promise((res, rej) => { const q = db.transaction('kicks').objectStore('kicks').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); return all.sort((a, b) => (a.when < b.when ? -1 : 1)); } catch { useLS = true; } }
  try { return JSON.parse(localStorage.getItem(LK) || '[]'); } catch { return []; } }
async function libPut(arr) { if (CLOUD.on) { try { for (const k0 of arr) { const k = { ...k0, pics: [] }; for (const p of k0.pics || []) { if (p.asset) { k.pics.push({ kind: p.kind, asset: p.asset }); continue; } if (!p.src || !p.src.startsWith('data:')) continue; const bin = atob(p.src.split(',')[1]), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); k.pics.push({ kind: p.kind, asset: await cloudUpload(new Blob([u], { type: 'image/jpeg' })) }); } const old = await CLOUD.db.doc('kicks/' + k.id).get(); const keep = old.exists ? old.data() : {}; ['stateId', 'clipW', 'clipT'].forEach(f => { if (keep[f] && !k[f]) k[f] = keep[f]; }); await CLOUD.db.doc('kicks/' + k.id).set(JSON.parse(JSON.stringify(k))); } return true; } catch (e) { toast('Could not save to your Claude library: ' + (e.message || e)); return false; } }
  if (!useLS) { try { const db = await idb(); await txp(db, 'readwrite', st => arr.forEach(k => st.put(k))); return true; } catch { useLS = true; } }
  try { const L = JSON.parse(localStorage.getItem(LK) || '[]'); arr.forEach(k => { const i = L.findIndex(x => x.id === k.id); if (i >= 0) L[i] = k; else L.push(k); }); localStorage.setItem(LK, JSON.stringify(L)); return true; } catch { toast('The library is full in this browser — Export it, then delete some kicks'); return false; } }
async function libDel(id) { if (CLOUD.on) { try { const d = await CLOUD.db.doc('kicks/' + id).get(); if (d.exists) { const k = d.data(); await CLOUD.db.doc('kicks/' + id).delete(); for (const a of [k.stateId, k.clipW, k.clipT, ...(k.pics || []).map(p => p.asset)].filter(Boolean)) { try { await CLOUD.assets.delete(a); } catch (e) {} } } } catch (e) { toast('Could not delete from the library: ' + (e.message || e)); } return; } try { ftx('clips', 'readwrite', st => st.delete(id)); } catch (e) {} if (!useLS) { try { const db = await idb(); await txp(db, 'readwrite', st => st.delete(id)); return; } catch { useLS = true; } } try { localStorage.setItem(LK, JSON.stringify(JSON.parse(localStorage.getItem(LK) || '[]').filter(k => k.id !== id))); } catch {} }
let cands = [], sel = new Set((() => { try { return JSON.parse(localStorage.getItem(LK + 'Sel') || '[]'); } catch { return []; } })()), sortKey = null, sortDir = 1, picKind = null;
const saveSel = () => { try { localStorage.setItem(LK + 'Sel', JSON.stringify([...sel])); } catch {} };
const crop = async (f, cx, cy, size) => { const bm = await liveBmpAny(f); const c = document.createElement('canvas'); c.width = c.height = 320; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 320, 320); x.drawImage(bm, cx - size / 2, cy - size / 2, size, size, 0, 0, 320, 320); return c.toDataURL('image/jpeg', 0.8); };
async function liveBmpAny(f) { if (SRC && SRC.kind === 'live') return liveBmp(f); const cur0 = cur; await seek(f); const c = document.createElement('canvas'); c.width = vw; c.height = vh; c.getContext('2d').drawImage(img || vid, 0, 0); await seek(cur0); return c; }
async function strikeCands() {
  const out = [], nSeg = (S.cuts || []).length + 1;
  for (let g = 0; g < nSeg; g++) { const c = evIn('contact', g); if (c == null) continue; const fr = S.frames[c] || {}; let pt = null;
    const hm = S.marks[S.kType === 'KO' ? 'tee' : 'hold'], pl = S.marks.plant, stp = S.steps.filter(m => seg(m.f) === g).sort((a, b) => Math.abs(a.f - c) - Math.abs(b.f - c))[0], sk = (S.skel || {})[c];
    if (sk && (sk.kAnk || sk.pAnk)) pt = sk.kAnk || sk.pAnk; else if (pl && seg(pl.f) === g) pt = [pl.px, pl.py]; else if (hm && seg(hm.f) === g) pt = [hm.px, hm.py]; else if (stp) pt = [stp.px, stp.py]; else if (fr.ball) pt = [fr.ball.px, fr.ball.py];
    if (!pt) pt = [vw / 2, vh / 2];
    let size = vh / 3; const cam = camAt(c); if (cam && cam.H) { const G = gnd(cam, pt[0], pt[1], 0); if (G) { const a = KM.ap(cam.H, G[0], G[1] - 2), b = KM.ap(cam.H, G[0], G[1] + 2); const w = Math.hypot(b[0] - a[0], b[1] - a[1]); if (w > 10) size = Math.max(110, Math.min(vh * 0.8, w * 1.15)); } }
    out.push({ kind: cam ? (alongLine(cam) ? 'End zone' : 'Sideline') : `Angle ${g + 1}`, f: c, src: await crop(c, pt[0], pt[1] - size * 0.15, size), on: true }); }
  if (vw) { const w = vw / z, h = vh / z; out.push({ kind: 'This view', f: cur, src: await crop(cur, ox + w / 2, oy + h / 2, Math.min(w, h)), on: !out.length }); }
  return out;
}
function kickData() {
  const { out, pts, fit } = results(); const sp = spotPt(), d = kickDir(), pr = [-d[1], d[0]];
  const hm = S.marks[S.kType === 'KO' ? 'tee' : 'hold'], H = (hm && camAt(hm.f) && gnd(camAt(hm.f), hm.px, hm.py, 0)) || [sp[0], sp[1], 0];
  const rel = P => { const v = [P[0] - H[0], P[1] - H[1]]; return [+((v[0] * d[0] + v[1] * d[1]) * 3).toFixed(2), +((v[0] * pr[0] + v[1] * pr[1]) * 3).toFixed(2)]; };
  const stAll = S.steps.map(m => { const c = camAt(m.f), g = seg(m.f), ct = evIn('contact', g); return c && { f: m.f, g, P: gnd(c, m.px, m.py, 0), t: ct != null ? tm(m.f) - tm(ct) : null }; }).filter(x => x && x.P);
  const bestG = [...new Set(stAll.map(x => x.g))].sort((a, b) => stAll.filter(x => x.g === b).length - stAll.filter(x => x.g === a).length)[0];
  const steps = stAll.filter(x => x.g === bestG).sort((a, b) => a.f - b.f).map(s => ({ p: rel(s.P), t: s.t }));
  const pl = S.marks.plant, PL = pl && camAt(pl.f) && gnd(camAt(pl.f), pl.px, pl.py, 0);
  const hOff = (H[0] - sp[0]) * d[0] + (H[1] - sp[1]) * d[1];
  const meas = pts.map(p => p.y != null ? [+((p.s - hOff) * 3).toFixed(2), +(p.z * 3).toFixed(2), +(p.y * 3).toFixed(2)] : [+((p.s - hOff) * 3).toFixed(2), +(p.z * 3).toFixed(2)]);
  const proj = []; if (fit && fit.vs > 0) { for (let t = 0; t < 6; t += 0.03) { const s = fit.sAt(t), zz = fit.zAt(t); proj.push([+((s - hOff) * 3).toFixed(1), +(Math.max(0, zz) * 3).toFixed(1)]); if (zz < 0 || (s - hOff) * 3 > 200) break; } }
  const sf = snapFlight(), sa = snapAcc(); let snap = null;
  if (sf) { const dd = [sf.B[0] - sf.A[0], sf.B[1] - sf.A[1]], L = Math.hypot(dd[0], dd[1]) || 1, al = P => ((P[0] - sf.A[0]) * dd[0] + (P[1] - sf.A[1]) * dd[1]) / L * 3; snap = { pts: [sf.A, ...sf.pts.sort((a, b) => a.u - b.u).map(p => p.P), sf.B].map(P => [+al(P).toFixed(2), +(P[2] * 3).toFixed(2)]) }; }
  // body at contact (or the frame nearest it), normalized: hips at 0, trunk length 1, forward / kicker's right = +x
  let body = null; { const fs = Object.keys(S.skel || {}).map(Number); const sc = fs.map(f => ({ f, c: evIn('contact', seg(f)) })).filter(x => x.c != null).sort((a, b) => Math.abs(a.f - a.c) - Math.abs(b.f - b.c))[0];
    if (sc) { const A = skelAngles(sc.f), sk = S.skel[sc.f], hmid = hipMid(sk); if (A && hmid && sk.neck) { const right = [-A.up[1], A.up[0]], sgn = A.view === 'side' ? A.fwd : A.view === 'front' ? (facingKicker(sc.f) ? -1 : 1) : 1, tl = Math.hypot(sk.neck[0] - hmid[0], sk.neck[1] - hmid[1]) || 1;
      const P = {}; JOINTS().forEach(([k]) => { if (sk[k]) { const v = [sk[k][0] - hmid[0], sk[k][1] - hmid[1]]; P[k] = [+((v[0] * right[0] + v[1] * right[1]) * sgn / tl).toFixed(3), +((v[0] * A.up[0] + v[1] * A.up[1]) / tl).toFixed(3)]; } });
      body = { view: A.view, dFrames: sc.f - sc.c, P }; } } }
  const num = {}; Object.entries(NUM).forEach(([k, v]) => { if (typeof v === 'number' && isFinite(v)) num[k] = +v.toFixed(3); else if (typeof v === 'string') num[k] = v; });
  return { kType: S.kType, los: S.los, foot: S.foot, losFt: +((losX() - H[0]) * d[0] * 3).toFixed(1), postsFt: S.kType === 'FG' ? +((110 - H[0]) * d[0] * 3).toFixed(1) : null, steps, plant: PL ? rel(PL) : null, meas, proj, snap, hand: sa && sa.hand && sa.hand.lr != null ? [+sa.hand.lr.toFixed(1), +sa.hand.ud.toFixed(1)] : null, bodyOff: sa && sa.body && sa.body.lr != null ? [+sa.body.lr.toFixed(1), +sa.body.ud.toFixed(1)] : null, body, num, rows: out.filter(r => r.val).map(r => [r.sec, r.label, r.val, r.m ? 1 : 0]) };
}
const METRICS = [['snapTime', 'Snap time', 's', 2], ['snapSpeed', 'Snap speed', 'mph', 1], ['handOff', 'Snap off hand', 'in', 0], ['handLR', 'Snap vs hand, right +', 'in', 0], ['handUD', 'Snap vs hand, high +', 'in', 0], ['bodyOff', 'Snap off body', 'in', 0], ['snapPeak', 'Snap peak', 'ft', 1],
  ['h2f', 'Hand to foot', 's', 2], ['opTime', 'Operation / get-off', 's', 2], ['spotDeep', 'Spot, deep +', 'in', 0], ['spotRight', 'Spot, right +', 'in', 0], ['lean', 'Ball lean, right +', '°', 0],
  ['plantRight', 'Plant, right +', 'in', 0], ['plantAhead', 'Plant, ahead +', 'in', 0], ['approach', 'Approach', '°', 0], ['ballSpeed', 'Ball speed', 'mph', 0], ['launch', 'Launch', '°', 0], ['overShield', 'Over the shield', 'ft', 1], ['overLine', 'Over the line', 'ft', 1], ['crossbar', 'At the crossbar', 'ft', 1], ['latLOS', 'Line at the LOS, right +', 'ft', 1], ['latPosts', 'Line at the posts, right +', 'ft', 1], ['upOff', 'Uprights, right +', 'ft', 1], ['apex', 'Apex', 'ft', 1], ['hang', 'Contact → posts / hang', 's', 2], ['goodFrom', 'Good from', 'yds', 0],
  ['kneeK', 'Kick knee @ contact', '°', 0], ['hipK', 'Kick hip @ contact', '°', 0], ['ankleK', 'Kick ankle @ contact', '°', 0], ['kneeP', 'Plant knee @ contact', '°', 0], ['hipP', 'Plant hip @ contact', '°', 0], ['ankleP', 'Plant ankle @ contact', '°', 0], ['trunk', 'Trunk lean @ contact', '°', 0], ['headRel', 'Head vs trunk @ contact', '°', 0]];
$('libAdd').onclick = async () => { if (!SRC) { toast('Record or load a kick first'); return; } toast('Grabbing the strike pictures…'); cands = await strikeCands(); const L = await libGet();
  $('libName').value = `${S.video || 'Kick'} · ${$('kType').selectedOptions[0].text} · LOS ${S.los}`;
  const kk = [...new Set(L.map(k => k.kicker).filter(Boolean))], gg = [...new Set(L.map(k => k.game).filter(Boolean))]; $('libGames').innerHTML = gg.map(k => `<option value="${esc(k)}">`).join('');
  $('libKicker').value = S.kicker || $('libKicker').value || (kk.length ? kk[kk.length - 1] : ''); $('libSnapper').value = S.kType === 'KO' ? '' : S.snapper || ''; $('libHolder').value = S.kType === 'FG' ? S.holder || '' : ''; $('libSnapper').closest('label').hidden = S.kType === 'KO'; $('libHolder').closest('label').hidden = S.kType !== 'FG';
  $('libThumbs').innerHTML = cands.map((c, i) => `<figure data-i="${i}" class="${c.on ? 'on' : ''}"><img src="${c.src}"><figcaption>${esc(c.kind)} · frame ${c.f}</figcaption></figure>`).join('') || '<i>No contact frame set — set Foot contact in an angle to get strike pictures.</i>'; $('mAdd').hidden = false; $('libName').focus(); $('libName').select(); };
$('libThumbs').onclick = e => { const f = e.target.closest('figure'); if (!f) return; const c = cands[+f.dataset.i]; c.on = !c.on; f.classList.toggle('on', c.on); };
$('libCancel').onclick = () => $('mAdd').hidden = true;
// a library kick keeps its video: a pointer to the play kept in the site, or the clip's own frames
async function libKeepClip(k) { if (CLOUD.on) { try { return await cloudKeepClip(k); } catch (e) { return 'Saved the numbers, but the clip and clicks could not be uploaded (' + (e.message || e) + ').'; } } try { const rec = { id: k.id, S: JSON.stringify(S), name: k.name };
    if (S.gf && S.gf.key && GF.wide) { const pid = filmId(GF.wide) + '|' + S.gf.key, have = await ftx('plays', 'readonly', st => st.get(pid)); if (have) { rec.film = filmId(GF.wide); rec.key = S.gf.key; await ftx('clips', 'readwrite', st => st.put(rec)); return null; } }
    if (SRC && SRC.kind === 'live' && SRC.frames && SRC.frames.every(f => f.blob)) { rec.frames = SRC.frames.map(f => ({ t: f.t, blob: f.blob })); await ftx('clips', 'readwrite', st => st.put(rec)); return null; }
    return 'Saved the numbers — the video of this kick couldn\'t be kept (it was loaded as a video file). Load it through Game film or Watch screen to keep the clip with the kick.'; } catch (e) { return 'Saved the numbers, but the browser refused to keep the clip (' + (e.message || e) + ').'; } }
async function libOpenKick(id) { if (CLOUD.on) { try { await cloudOpenKick(id); } catch (e) { toast('Could not open the kick: ' + (e.message || e)); } return; } let rec; try { rec = await ftx('clips', 'readonly', st => st.get(id)); } catch (e) {} if (!rec) { toast('This kick was saved before kicks kept their video — open its session file or film instead.'); return; }
  $('mLib') && ($('mLib').hidden = true);
  if (rec.film) { await filmOpen(rec.film); const i = gfPairs().findIndex(q => gfKey(q) === rec.key); if (i < 0) { toast('That play is no longer in the saved film.'); return; } GF.saved[rec.key] = { S: rec.S, keep: (GF.saved[rec.key] || {}).keep || null }; $('mGF').hidden = true; await gfOpen(i); return; }
  await loadClip(rec.frames.map(f => ({ ...f })), rec.name); const sv = JSON.parse(rec.S); S = sv; trimHist = []; for (const k in camCache) delete camCache[k]; bindAll(); await seek(0); render(); toast(`Opened "${rec.name}" from the library.`); }
$('libSave').onclick = async () => { const k = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: $('libName').value.trim() || 'Kick', kicker: $('libKicker').value.trim(), snapper: $('libSnapper').value.trim(), holder: $('libHolder').value.trim(), game: $('libGame').value.trim(), result: $('libResult').value, seasonTag: localStorage.getItem('kftSeason') || `${new Date().getFullYear()} In-season`, when: new Date().toISOString(), pics: cands.filter(c => c.on).map(c => ({ kind: c.kind, src: c.src })), ...kickData() };
  ['kicker', 'snapper', 'holder'].forEach(r => { if (k[r]) { S[r] = k[r]; rememberPlayer(r, k[r]); } }); bindAll();
  if (await libPut([k])) { loadLibK(); libKeepClip(k).then(m => m && toast(m)); sel.add(k.id); saveSel(); $('mAdd').hidden = true; const n = (await libGet()).length; toast(`Saved to the library (${n} kick${n > 1 ? 's' : ''}). Compare kicks shows them side by side.`); } };
const fx = (v, dg) => { const t = v.toFixed(dg); return /^-0(\.0+)?$/.test(t) ? t.slice(1) : t; }, fmtN = (v, dg) => v == null || v === '' ? '—' : typeof v === 'number' ? fx(v, dg) : esc(String(v));
async function drawCompare() {
  const L = await libGet(), fK = $('cfKicker').value, fS = $('cfSnapper').value, fH = $('cfHolder').value, fT = $('cfType').value, fSe = $('cfSeason').value, fQ = $('cfText').value.trim().toLowerCase();
  const opt = (id, lab, key, cur0) => { const v = [...new Set(L.map(k => k[key]).filter(Boolean))].sort(); $(id).innerHTML = `<option value="">${lab}</option>` + v.map(n => `<option ${n === cur0 ? 'selected' : ''}>${esc(n)}</option>`).join(''); }; opt('cfSnapper', 'All snappers', 'snapper', fS); opt('cfSeason', 'All seasons', 'seasonTag', fSe); opt('cfHolder', 'All holders', 'holder', fH);
  const kickers = [...new Set(L.map(k => k.kicker).filter(Boolean))].sort(); $('cfKicker').innerHTML = '<option value="">All kickers / punters</option>' + kickers.map(k => `<option ${k === fK ? 'selected' : ''}>${esc(k)}</option>`).join('');
  const shown = L.filter(k => (!fK || k.kicker === fK) && (!fS || k.snapper === fS) && (!fH || k.holder === fH) && (!fT || k.kType === fT) && (!fSe || (k.seasonTag || '') === fSe) && (!fQ || `${k.name} ${k.game || ''} ${k.result || ''}`.toLowerCase().includes(fQ)));
  $('libList').innerHTML = shown.length ? shown.map(k => `<label><input type="checkbox" data-id="${k.id}" ${sel.has(k.id) ? 'checked' : ''}> <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(k.name)}</span><small style="color:#666">${esc([k.kicker, k.snapper && 'SN ' + k.snapper, k.holder && 'H ' + k.holder, k.game, k.result].filter(Boolean).join(' · '))}</small><small style="color:#999">${new Date(k.when).toLocaleDateString()}</small><span style="flex:1"></span><button data-open="${k.id}" title="Open this kick's video and clicks" style="min-height:22px;padding:0 6px">Open</button><button data-del="${k.id}" title="Delete from the library" style="min-height:22px;padding:0 6px">✕</button></label>`).join('') : `<i>${L.length ? 'No kicks match the filters.' : 'The library is empty. Work through a kick, then press Add to library.'}</i>`;
  $('cfCount').textContent = `${L.filter(k => sel.has(k.id)).length} selected of ${L.length}`;
  const K = L.filter(k => sel.has(k.id)); if (!K.length) { $('libView').innerHTML = ''; return; }
  const n = K.length, C = i => col(i, n), thin = n > 8 ? 1.5 : 2.5; let h = '';
  // season summary
  { const rows = METRICS.map(([key, lab, u, dg]) => { const v = K.map(k => k.num && k.num[key]).filter(x => typeof x === 'number'); if (!v.length) return ''; const m = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, v.length - 1));
      return `<tr><td>${esc(lab)}</td><td>${v.length}</td><td><b>${fx(m, dg)}</b> ${u}</td><td>±${fx(sd, dg)}</td><td>${fx(Math.min(...v), dg)}</td><td>${fx(Math.max(...v), dg)}</td></tr>`; }).join('');
    const res = {}; K.forEach(k => { if (k.result) res[k.result] = (res[k.result] || 0) + 1; });
    h += `<div class="card" style="margin-top:10px"><b>Summary of ${n} kick${n > 1 ? 's' : ''}${Object.keys(res).length ? ' · ' + Object.entries(res).map(([r, c]) => `${esc(r)} ${c}`).join(', ') : ''}</b><table class="cmp"><tr><th></th><th>n</th><th>Average</th><th>Spread (SD)</th><th>Low</th><th>High</th></tr>${rows || '<tr><td colspan=6><i>No numbers yet — re-add kicks with this version to get season numbers.</i></td></tr>'}</table></div>`; }
  h += '<div class="cmpgrid">';
  // snap location vs hand target (catcher's-eye view, kicker's left/right)
  { const W = 360, Hh = 330, pts = K.map((k, i) => ({ i, p: k.hand })).filter(x => x.p), R0 = Math.max(12, ...pts.map(x => Math.max(Math.abs(x.p[0]), Math.abs(x.p[1])))) * 1.15, sc = (W / 2 - 20) / R0, X = v => W / 2 + v * sc, Y = v => Hh / 2 - v * sc;
    let g = `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;max-width:${W}px"><rect width="${W}" height="${Hh}" fill="#f7f8fa" rx="8"/>`;
    [6, 12, 18, 24, 36].filter(r => r < R0).forEach(r => g += `<circle cx="${X(0)}" cy="${Y(0)}" r="${r * sc}" fill="none" stroke="#dde1e7"/><text x="${X(0) + r * sc + 2}" y="${Y(0) - 2}" font-size="9" fill="#999">${r}"</text>`);
    g += `<line x1="${X(-R0)}" x2="${X(R0)}" y1="${Y(0)}" y2="${Y(0)}" stroke="#ccd"/><line x1="${X(0)}" x2="${X(0)}" y1="${Y(R0)}" y2="${Y(-R0)}" stroke="#ccd"/><circle cx="${X(0)}" cy="${Y(0)}" r="7" fill="none" stroke="#ff2fa8" stroke-width="2.5"/><text x="8" y="14" font-size="10" fill="#666">high ↑ · kicker's left ← → right · rings = inches</text>`;
    pts.forEach(x => g += `<circle cx="${X(x.p[0])}" cy="${Y(x.p[1])}" r="${n > 12 ? 4 : 6}" fill="${C(x.i)}" fill-opacity=".85" stroke="#fff"><title>${esc(K[x.i].name)}: ${x.p[0].toFixed(0)} in ${x.p[0] >= 0 ? 'R' : 'L'}, ${x.p[1].toFixed(0)} in ${x.p[1] >= 0 ? 'high' : 'low'}</title></circle>`);
    if (pts.length > 1) { const mx = pts.reduce((a, x) => a + x.p[0], 0) / pts.length, my = pts.reduce((a, x) => a + x.p[1], 0) / pts.length; g += `<path d="M${X(mx) - 7} ${Y(my)}h14M${X(mx)} ${Y(my) - 7}v14" stroke="#111" stroke-width="2.5"/><text x="${X(mx) + 9}" y="${Y(my) - 6}" font-size="10" fill="#111">avg</text>`; }
    g += '</svg>'; h += `<div class="card"><b>Snap location vs the hand target</b>${pts.length ? g : '<i>Mark the target hand and where the ball arrives to fill this in.</i>'}</div>`; }
  // snap flight
  { const W = 420, Hh = 240, all = K.flatMap(k => k.snap ? k.snap.pts : []); if (all.length) { const mxS = Math.max(...all.map(p => p[0])) * 1.05, mxZ = Math.max(4, ...all.map(p => p[1])) * 1.2, X = s => 34 + s / mxS * (W - 44), Y = zz => Hh - 24 - zz / mxZ * (Hh - 36);
    let g = `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%"><rect width="${W}" height="${Hh}" fill="#fff"/>`; for (let zz = 0; zz <= mxZ; zz += 1) g += `<line x1="34" x2="${W - 10}" y1="${Y(zz)}" y2="${Y(zz)}" stroke="#f0f0f0"/><text x="30" y="${Y(zz) + 3}" font-size="9" text-anchor="end" fill="#888">${zz}</text>`;
    for (let s = 0; s <= mxS; s += 3) g += `<text x="${X(s)}" y="${Hh - 8}" font-size="9" text-anchor="middle" fill="#888">${s / 3}</text>`; g += `<text x="${W - 10}" y="${Hh - 1}" font-size="9" text-anchor="end" fill="#888">yds from the snapper · ft high</text>`;
    K.forEach((k, i) => { if (k.snap) g += `<polyline points="${k.snap.pts.map(p => X(p[0]) + ',' + Y(p[1])).join(' ')}" fill="none" stroke="${C(i)}" stroke-width="${thin}"/>`; }); g += '</svg>'; h += `<div class="card"><b>Snap flight (side view)</b>${g}</div>`; } }
  // steps
  { const W = 380, Hh = 360, all = K.flatMap(k => k.steps.map(s => s.p).concat(k.plant ? [k.plant] : [])).concat([[0, 0]]); const minF = Math.min(-2, ...all.map(p => p[0])) - 2, maxF = Math.max(3, ...all.map(p => p[0])) + 2, mxS = Math.max(4, ...all.map(p => Math.abs(p[1]))) + 2;
    const sc = Math.min((W - 40) / (2 * mxS), (Hh - 40) / (maxF - minF)), X = r => W / 2 + r * sc, Y = f => Hh - 20 - (f - minF) * sc;
    let g = `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;max-width:${W}px"><rect width="${W}" height="${Hh}" fill="#226631" rx="8"/>`;
    for (let f = Math.ceil(minF); f <= maxF; f++) g += `<line x1="0" x2="${W}" y1="${Y(f)}" y2="${Y(f)}" stroke="rgba(255,255,255,${f % 3 ? .07 : .22})"/>`;
    g += `<line x1="${X(0)}" x2="${X(0)}" y1="${Y(maxF)}" y2="${Y(minF)}" stroke="rgba(255,255,255,.35)" stroke-dasharray="4 4"/><text x="${X(0) + 4}" y="${Y(maxF) + 14}" fill="#fff" font-size="11">kick line ↑</text><circle cx="${X(0)}" cy="${Y(0)}" r="6" fill="#fff"/><text x="8" y="${Hh - 6}" fill="rgba(255,255,255,.7)" font-size="10">lines every 1 ft (bold = yards) · square = plant</text>`;
    K.forEach((k, i) => { const ps = k.steps.map(s => s.p).concat(k.plant ? [k.plant] : []); if (ps.length) g += `<polyline points="${ps.map(p => X(p[1]) + ',' + Y(p[0])).join(' ')}" fill="none" stroke="${C(i)}" stroke-width="${thin}"/>`; k.steps.forEach(s => g += `<circle cx="${X(s.p[1])}" cy="${Y(s.p[0])}" r="${n > 12 ? 3 : 4.5}" fill="${C(i)}" stroke="#fff"/>`); if (k.plant) g += `<rect x="${X(k.plant[1]) - 4}" y="${Y(k.plant[0]) - 4}" width="8" height="8" fill="${C(i)}" stroke="#fff"/>`; });
    h += `<div class="card"><b>Steps and plant (top view, from the ball)</b>${g}</svg></div>`; }
  // flights
  { const W = 560, Hh = 300, all = K.flatMap(k => k.meas.concat(k.proj)); const fg = K.every(k => k.postsFt), mxS = fg ? Math.max(...K.map(k => k.postsFt)) + 30 : Math.max(60, ...all.map(p => p[0]).filter(v => v < 260)), mxZ = Math.max(20, ...all.filter(p => p[0] <= mxS).map(p => p[1])) * 1.1;
    const X = s => 40 + s / mxS * (W - 55), Y = zz => Hh - 28 - zz / mxZ * (Hh - 45);
    let g = `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%"><rect width="${W}" height="${Hh}" fill="#fff"/>`;
    for (let zz = 0; zz <= mxZ; zz += 10) g += `<line x1="40" x2="${W - 10}" y1="${Y(zz)}" y2="${Y(zz)}" stroke="#eee"/><text x="34" y="${Y(zz) + 4}" font-size="10" text-anchor="end" fill="#777">${zz}</text>`;
    for (let s = 0; s <= mxS; s += 15) g += `<text x="${X(s)}" y="${Hh - 12}" font-size="10" text-anchor="middle" fill="#777">${s / 3}</text>`;
    g += `<text x="${W - 12}" y="${Hh - 2}" font-size="10" text-anchor="end" fill="#777">yds from the ball · ft high</text>`;
    K.forEach((k, i) => { if (k.postsFt) g += `<line x1="${X(k.postsFt)}" x2="${X(k.postsFt)}" y1="${Y(0)}" y2="${Y(40)}" stroke="${C(i)}" stroke-opacity=".5"/><line x1="${X(k.postsFt) - 4}" x2="${X(k.postsFt) + 4}" y1="${Y(10)}" y2="${Y(10)}" stroke="${C(i)}" stroke-width="3"/>`;
      if (k.proj.length) g += `<polyline points="${k.proj.filter(p => p[0] <= mxS).map(p => X(p[0]) + ',' + Y(p[1])).join(' ')}" fill="none" stroke="${C(i)}" stroke-width="1.2" stroke-dasharray="5 4"/>`;
      if (k.meas.length) g += `<polyline points="${k.meas.map(p => X(p[0]) + ',' + Y(p[1])).join(' ')}" fill="none" stroke="${C(i)}" stroke-width="${thin}"/>`; });
    h += `<div class="card"><b>Ball flight (solid measured, dashed projected)</b>${g}</svg></div>`; }
  // body at contact — stick figures, side and end zone views separately
  ['side', 'front'].forEach(view => { const B = K.map((k, i) => ({ i, b: k.body })).filter(x => x.b && x.b.view === view); if (!B.length) return; const W = 300, Hh = 330, sc = 70, X = v => W / 2 + v * sc, Y = v => Hh * 0.42 - v * sc;
    let g = `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;max-width:${W}px"><rect width="${W}" height="${Hh}" fill="#f7f8fa" rx="8"/><text x="8" y="14" font-size="10" fill="#666">${view === 'side' ? 'side view · target → right' : "end zone view · kicker's right → right"} · hips at the center, scaled to trunk length</text>`;
    B.forEach(x => { const P = x.b.P; [...BONES, ['neck', 'hm']].forEach(([a, b]) => { const pa = a === 'hm' ? [0, 0] : P[a], pb = b === 'hm' ? [0, 0] : P[b]; if (pa && pb) g += `<line x1="${X(pa[0])}" y1="${Y(pa[1])}" x2="${X(pb[0])}" y2="${Y(pb[1])}" stroke="${C(x.i)}" stroke-width="${a[0] === 'k' || b[0] === 'k' ? thin + 1 : thin}" stroke-opacity=".85" stroke-linecap="round"/>`; }); if (P.head) g += `<circle cx="${X(P.head[0])}" cy="${Y(P.head[1])}" r="7" fill="none" stroke="${C(x.i)}" stroke-width="2"/>`; });
    h += `<div class="card"><b>Body at contact — ${view === 'side' ? 'side' : 'end zone'} view (thick = kicking leg)</b>${g}</svg></div>`; });
  h += '</div>';
  // strike pictures
  { const kinds = [...new Set(K.flatMap(k => k.pics.map(p => p.kind.replace(/ \(frame \d+\)/, ''))))]; if (!picKind || !kinds.includes(picKind)) picKind = kinds[0];
    if (kinds.length) h += `<div class="card" style="margin-top:12px"><div class="row" style="margin:0 0 6px"><b style="margin:0">Foot strike</b>${kinds.map(kd => `<button data-pk="${esc(kd)}" class="${kd === picKind ? 'primary' : ''}" style="min-height:24px">${esc(kd)}</button>`).join('')}</div><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(${n > 8 ? 150 : 210}px,1fr));gap:8px">` + K.map((k, i) => { const p = k.pics.find(q => q.kind.replace(/ \(frame \d+\)/, '') === picKind); return `<div><div style="font-size:11px;font-weight:700;color:${C(i)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(k.name)}</div>${p ? `<img src="${p.src}" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px">` : `<div style="aspect-ratio:1;border:1px dashed #ccc;border-radius:6px;display:grid;place-items:center;font-size:11px;color:#999">no ${esc(picKind)}</div>`}</div>`; }).join('') + '</div></div>'; }
  // per-kick table (sortable)
  { const cols = METRICS.filter(([key]) => K.some(k => k.num && typeof k.num[key] === 'number')); let rows = K.map((k, i) => ({ k, i }));
    if (sortKey) rows.sort((a, b) => { const va = a.k.num && a.k.num[sortKey], vb = b.k.num && b.k.num[sortKey]; return (va == null) - (vb == null) || sortDir * ((va ?? 0) - (vb ?? 0)); });
    h += `<div class="card" style="margin-top:12px;overflow:auto;max-height:420px"><b>Every kick (click a column to sort)</b><table class="cmp"><tr><th>Kick</th><th>Kicker</th><th>Snapper</th><th>Holder</th><th>Result</th>${cols.map(([key, lab, u]) => `<th data-sort="${key}" style="cursor:pointer;white-space:nowrap">${esc(lab)} <small>${u}</small>${sortKey === key ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr>` + rows.map(({ k, i }) => `<tr><td style="color:${C(i)};font-weight:700;white-space:nowrap">${esc(k.name)}</td><td>${esc(k.kicker || '')}</td><td>${esc(k.snapper || '')}</td><td>${esc(k.holder || '')}</td><td>${esc(k.result || '')}</td>${cols.map(([key, , , dg]) => `<td>${fmtN(k.num && k.num[key], dg)}</td>`).join('')}</tr>`).join('') + '</table>' + (cols.length ? '' : '<i>Kicks saved before this version have no numbers for the table — open their sessions and Add to library again.</i>') + '</div>'; }
  $('libView').innerHTML = h;
}
$('libCmp').onclick = () => { $('mLib').hidden = false; drawCompare(); };
$('libClose').onclick = () => $('mLib').hidden = true;
['cfKicker', 'cfSnapper', 'cfHolder', 'cfType', 'cfSeason'].forEach(id => $(id).onchange = drawCompare); $('cfText').oninput = drawCompare;
$('cfAll').onclick = async () => { const L = await libGet(), fK = $('cfKicker').value, fS = $('cfSnapper').value, fH = $('cfHolder').value, fT = $('cfType').value, fSe = $('cfSeason').value, fQ = $('cfText').value.trim().toLowerCase(); L.filter(k => (!fK || k.kicker === fK) && (!fS || k.snapper === fS) && (!fH || k.holder === fH) && (!fT || k.kType === fT) && (!fSe || (k.seasonTag || '') === fSe) && (!fQ || `${k.name} ${k.game || ''} ${k.result || ''}`.toLowerCase().includes(fQ))).forEach(k => sel.add(k.id)); saveSel(); drawCompare(); };
$('cfNone').onclick = () => { sel.clear(); saveSel(); drawCompare(); };
$('libView').onclick = e => { const s = e.target.closest('[data-sort]'); if (s) { if (sortKey === s.dataset.sort) sortDir = -sortDir; else { sortKey = s.dataset.sort; sortDir = 1; } drawCompare(); return; } const pk = e.target.closest('[data-pk]'); if (pk) { picKind = pk.dataset.pk; drawCompare(); } };
$('libList').onclick = async e => { const op = e.target.closest('[data-open]'); if (op) { e.preventDefault(); libOpenKick(op.dataset.open); return; } const del = e.target.closest('[data-del]'); if (del) { e.preventDefault(); const k = (await libGet()).find(x => x.id === del.dataset.del); if (k && confirm(`Delete "${k.name}" from the library?`)) { await libDel(k.id); sel.delete(k.id); saveSel(); drawCompare(); } } };
$('libList').onchange = e => { const c = e.target.closest('[data-id]'); if (!c) return; if (c.checked) sel.add(c.dataset.id); else sel.delete(c.dataset.id); saveSel(); drawCompare(); };
$('libExp').onclick = async () => dl(`Kick library ${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify({ kftLibrary: await libGet(), kftLearn: learnGet(), kftPlayers: players() })], { type: 'application/json' }));
window.kftImportLib = async d => { if (d.kftLearn) { const L = learnGet(); Object.entries(d.kftLearn).forEach(([k, arr]) => { const have = new Set((L[k] || []).map(q => q.t)); L[k] = [...(L[k] || []), ...arr.filter(q => !have.has(q.t))].slice(-300); }); learnPut(L); } if (d.kftPlayers) Object.entries(d.kftPlayers).forEach(([r, arr]) => arr.slice().reverse().forEach(n => rememberPlayer(r, n))); const add = (d.kftLibrary || []).filter(k => k && k.id), L = await libGet(), ids = new Set(L.map(k => k.id)), nw = add.filter(k => !ids.has(k.id)); if (await libPut(nw)) { toast(`Imported ${nw.length} kick${nw.length === 1 ? '' : 's'} into the library`); if (!$('mLib').hidden) drawCompare(); } };
$('libImp').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if (f.size > 40e6) { $('mLib').hidden = true; openSessionFile(f); return; } try { const d = JSON.parse(await f.text()); if (!d.kftLibrary) { $('mLib').hidden = true; openSessionFile(f); return; } window.kftImportLib(d); } catch { toast('That is not a kick library file'); } };
document.addEventListener('keydown', e => { if (!$('mLib').hidden || !$('mAdd').hidden) { if (e.key === 'Escape') { $('mLib').hidden = true; $('mAdd').hidden = true; } if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) e.stopImmediatePropagation(); } }, true);
window.kftLib = { libGet, kickData, strikeCands, drawCompare };
}

}
