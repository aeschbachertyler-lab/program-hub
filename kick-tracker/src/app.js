{
const $ = id => document.getElementById(id);
const vid = $('vid'), cv = $('cv'), ctx = cv.getContext('2d');
const YD2FT = 3, YDS2MPH = 3600 / 1760;
let SRC = null, img = null, live = null; const bmpCache = new Map();
let S = fresh(), cur = 0, total = 0, mode = 'cal', z = 1, ox = 0, oy = 0, vw = 0, vh = 0, hist = [], tracking = false, pend = null, playing = false;
// ---------- number boxing (stronger anchors) ----------
let boxMode = false, boxStart = null, boxRect = null;
function numbersY(side) { return side === 'L' ? 12 : 41; }
$('boxNum').onclick = () => { if (mode !== 'cal') setMode('cal'); boxMode = true; boxStart = null; boxRect = null; toast('Drag a box around a yard number, then type its value (e.g. 20)'); };
cv.addEventListener('pointerdown', e => {
  if (!boxMode || mode !== 'cal') return;
  const r = cv.getBoundingClientRect();
  boxStart = [e.clientX - r.left, e.clientY - r.top];
  boxRect = null;
});
cv.addEventListener('pointermove', e => {
  if (!boxMode || !boxStart) return;
  const r = cv.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  boxRect = { x: Math.min(boxStart[0], x), y: Math.min(boxStart[1], y), w: Math.abs(x - boxStart[0]), h: Math.abs(y - boxStart[1]) };
  render();
});
cv.addEventListener('pointerup', e => {
  if (!boxMode || !boxRect || boxRect.w < 10 || boxRect.h < 10) { boxMode = false; return; }
  const val = prompt('What yard number is this? (e.g. 20, 30, 40)', '20');
  if (val == null) { boxMode = false; boxRect = null; render(); return; }
  const X = yardX(val.trim());
  if (X == null) { toast('Could not parse yard number'); boxMode = false; return; }
  const side = confirm('Is this on the LEFT numbers (as kicker faces downfield)? OK = Left, Cancel = Right') ? 'L' : 'R';
  const Y = numbersY(side);
  const cx = boxRect.x + boxRect.w / 2, cy = boxRect.y + boxRect.h / 2;
  const fr = S.frames[cur] = S.frames[cur] || {};
  fr.cal = fr.cal || [];
  fr.cal.push({ px: cx, py: cy, X, Y, num: true, side, box: { ...boxRect } });
  delete fr.noCal;
  learn('field', cx, cy, { X, Y, num: true });
  for (const k in camCache) delete camCache[k];
  toast(`Added number ${val} at (${X}, ${Y.toFixed(0)}) as calibration point`);
  boxMode = false; boxRect = null; render();
});
// ---------- number boxing (stronger anchors) ----------
let boxMode = false, boxStart = null, boxRect = null;
function numbersY(side) { return side === 'L' ? 12 : 41; }
$('boxNum').onclick = () => { if (mode !== 'cal') setMode('cal'); boxMode = true; boxStart = null; boxRect = null; toast('Drag a box around a yard number, then type its value (e.g. 20)'); };
cv.addEventListener('pointerdown', e => {
  if (!boxMode || mode !== 'cal') return;
  const r = cv.getBoundingClientRect();
  boxStart = [e.clientX - r.left, e.clientY - r.top];
  boxRect = null;
});
cv.addEventListener('pointermove', e => {
  if (!boxMode || !boxStart) return;
  const r = cv.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  boxRect = { x: Math.min(boxStart[0], x), y: Math.min(boxStart[1], y), w: Math.abs(x - boxStart[0]), h: Math.abs(y - boxStart[1]) };
  render();
});
cv.addEventListener('pointerup', e => {
  if (!boxMode || !boxRect || boxRect.w < 10 || boxRect.h < 10) { boxMode = false; return; }
  const val = prompt('What yard number is this? (e.g. 20, 30, 40)', '20');
  if (val == null) { boxMode = false; boxRect = null; render(); return; }
  const X = yardX(val.trim());
  if (X == null) { toast('Could not parse yard number'); boxMode = false; return; }
  const side = confirm('Is this on the LEFT numbers (as kicker faces downfield)? OK = Left, Cancel = Right') ? 'L' : 'R';
  const Y = numbersY(side);
  const cx = boxRect.x + boxRect.w / 2, cy = boxRect.y + boxRect.h / 2;
  const fr = S.frames[cur] = S.frames[cur] || {};
  fr.cal = fr.cal || [];
  fr.cal.push({ px: cx, py: cy, X, Y, num: true, side, box: { ...boxRect } });
  delete fr.noCal;
  learn('field', cx, cy, { X, Y, num: true });
  for (const k in camCache) delete camCache[k];
  toast(`Added number ${val} at (${X}, ${Y.toFixed(0)}) as calibration point`);
  boxMode = false; boxRect = null; render();
});

function fresh() { return { fps: 30, speed: 1, kType: 'FG', los: '+9', hash: '26.667', depth: 7, shield: 5, dir: 0, foot: 'R', kicker: '', snapper: '', holder: '', skel: {}, frames: {}, evs: {}, cuts: [], marks: {}, steps: [], video: '' }; }
// ... rest of the original file continues exactly as you pasted it ...

// ---------- trim ----------
let trimHist = [];

  // ---------- splicer for long videos (scoreboard / wide / tight) ----------
$('splice').onclick = async () => {
  if (!SRC || !total) { toast('Load a video first'); return; }
  if (!S.cuts || !S.cuts.length) { toast('No camera cuts detected — run a scan or mark them manually'); return; }
  const segs = [];
  const c = [0, ...(S.cuts || []), total];
  for (let i = 0; i < c.length - 1; i++) segs.push({ a: c[i], b: c[i + 1] - 1, name: `Seg ${i + 1} (${c[i + 1] - c[i]} fr)` });
  let msg = 'Detected segments (frame ranges):\n';
  segs.forEach((s, i) => msg += `${i}: frames ${s.a}–${s.b} (${s.b - s.a + 1} fr)\n`);
  msg += '\nEnter play ranges as comma-separated pairs of segment indices to keep as one clip, e.g. "1-2,4-5" for wide+tight pairs.\nOr leave blank to just list them.';
  const input = prompt(msg, '1-2');
  if (!input) return;
  const ranges = input.split(',').map(s => s.trim()).filter(Boolean).map(r => {
    const [a, b] = r.split('-').map(n => parseInt(n, 10));
    return isNaN(b) ? [a, a] : [a, b];
  }).filter(([a, b]) => a >= 0 && b < segs.length && a <= b);
  if (!ranges.length) { toast('No valid ranges'); return; }
  toast(`Would extract ${ranges.length} play clip(s). Full export of separate sessions is next — for now use Trim on each range.`);
  const first = ranges[0];
  S.trimA = segs[first[0]].a;
  S.trimB = segs[first[1]].b;
  cur = S.trimA;
  await seek(cur);
  render();
  toast(`Trim set to first play (segments ${first[0]}–${first[1]}). Press Trim to extract, then load next range.`);
};
// ---------- splicer for long videos (scoreboard / wide / tight) ----------
$('splice').onclick = async () => {
  if (!SRC || !total) { toast('Load a video first'); return; }
  if (!S.cuts || !S.cuts.length) { toast('No camera cuts detected — run a scan or mark them manually'); return; }
  const segs = [];
  const c = [0, ...(S.cuts || []), total];
  for (let i = 0; i < c.length - 1; i++) segs.push({ a: c[i], b: c[i + 1] - 1, name: `Seg ${i + 1} (${c[i + 1] - c[i]} fr)` });
  let msg = 'Detected segments (frame ranges):\n';
  segs.forEach((s, i) => msg += `${i}: frames ${s.a}–${s.b} (${s.b - s.a + 1} fr)\n`);
  msg += '\nEnter play ranges as comma-separated pairs of segment indices to keep as one clip, e.g. "1-2,4-5" for wide+tight pairs.\nOr leave blank to just list them.';
  const input = prompt(msg, '1-2');
  if (!input) return;
  const ranges = input.split(',').map(s => s.trim()).filter(Boolean).map(r => {
    const [a, b] = r.split('-').map(n => parseInt(n, 10));
    return isNaN(b) ? [a, a] : [a, b];
  }).filter(([a, b]) => a >= 0 && b < segs.length && a <= b);
  if (!ranges.length) { toast('No valid ranges'); return; }
  toast(`Would extract ${ranges.length} play clip(s). Full export of separate sessions is next — for now use Trim on each range.`);
  const first = ranges[0];
  S.trimA = segs[first[0]].a;
  S.trimB = segs[first[1]].b;
  cur = S.trimA;
  await seek(cur);
  render();
  toast(`Trim set to first play (segments ${first[0]}–${first[1]}). Press Trim to extract, then load next range.`);
};

function applyTrim(a, b) {
  // ... original applyTrim and the rest of the file continues ...
}

// Inside the draw() function, after the ball drawing line, add:
if (boxRect) { ctx.save(); ctx.strokeStyle = '#ffe600'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.strokeRect(boxRect.x, boxRect.y, boxRect.w, boxRect.h); ctx.setLineDash([]); ctx.restore(); }
