// ===== camera math: field coords in yards. X = yards from kicking team's goal line (downfield +),
// Y = yards from kicking team's left sideline (facing downfield), Z = yards up.
const KM = (() => {
  const mul = (A, B) => { const C = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let s = 0; for (let k = 0; k < 3; k++) s += A[i * 3 + k] * B[k * 3 + j]; C.push(s); } return C; };
  const inv = m => { const [a, b, c, d, e, f, g, h, i] = m; const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = a * A + b * B + c * C; if (Math.abs(D) < 1e-15) return null; return [A / D, -(b * i - c * h) / D, (b * f - c * e) / D, B / D, (a * i - c * g) / D, -(a * f - c * d) / D, C / D, -(a * h - b * g) / D, (a * e - b * d) / D]; };
  const ap = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
  const norm = P => { const n = P.length, mx = P.reduce((s, p) => s + p[0], 0) / n, my = P.reduce((s, p) => s + p[1], 0) / n; const d = P.reduce((s, p) => s + Math.hypot(p[0] - mx, p[1] - my), 0) / n || 1; const k = Math.SQRT2 / d; return [k, 0, -k * mx, 0, k, -k * my, 0, 0, 1]; };
  // least-squares homography src -> dst (>= 4 points)
  function homog(src, dst) {
    if (src.length < 4) return null;
    const Ts = norm(src), Td = norm(dst), s = src.map(p => ap(Ts, p[0], p[1])), d = dst.map(p => ap(Td, p[0], p[1]));
    const M = Array.from({ length: 8 }, () => Array(9).fill(0));
    s.forEach(([x, y], k) => { const [u, v] = d[k]; [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]].forEach(r => { for (let i = 0; i < 8; i++) { for (let j = 0; j < 8; j++) M[i][j] += r[i] * r[j]; M[i][8] += r[i] * r[8]; } }); });
    for (let c = 0; c < 8; c++) { let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-12) return null; [M[c], M[p]] = [M[p], M[c]]; for (let r = 0; r < 8; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let j = c; j < 9; j++) M[r][j] -= f * M[c][j]; } }
    const h = M.map((r, i) => r[8] / r[i]); h.push(1);
    const Ti = inv(Td); if (!Ti) return null;
    const H = mul(Ti, mul(h, Ts)); const n = H[8]; return H.map(v => v / n);
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]), unit = a => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
  // camera from a ground homography (field X,Y -> image px). Principal point = image centre, square pixels.
  function camera(H, W, Hh, fGuess, refPt) {
    const cx = W / 2, cy = Hh / 2;
    const Hp = mul([1, 0, -cx, 0, 1, -cy, 0, 0, 1], H);
    const c1 = [Hp[0], Hp[3], Hp[6]], c2 = [Hp[1], Hp[4], Hp[7]], c3 = [Hp[2], Hp[5], Hp[8]];
    // u = 1/f^2 from the two orthogonality constraints (least squares)
    const A1 = c1[0] * c2[0] + c1[1] * c2[1], B1 = -c1[2] * c2[2];
    const A2 = c1[0] ** 2 + c1[1] ** 2 - c2[0] ** 2 - c2[1] ** 2, B2 = c2[2] ** 2 - c1[2] ** 2;
    let u = (A1 * B1 + A2 * B2) / (A1 * A1 + A2 * A2);
    let f = u > 0 ? 1 / Math.sqrt(u) : (fGuess || W * 1.5), fOk = u > 0 && f > W * 0.3 && f < W * 40;
    if (!fOk) f = fGuess || W * 1.5;
    const Ki = v => [v[0] / f, v[1] / f, v[2]];
    let k1 = Ki(c1), k2 = Ki(c2), k3 = Ki(c3);
    let lam = 2 / (len(k1) + len(k2));
    // Field coordinates (X downfield, Y from the LEFT sideline, Z up) are a mirror of a right-handed world, so solve with Y flipped
    // (a real camera), then fold the flip into R so everything else keeps using field coordinates.
    const ref = refPt || [50, 26.667];
    let best = null;
    const k2m = [-k2[0], -k2[1], -k2[2]]; // column for Y' = -Y
    for (const sgn of [1, -1]) {
      let r1 = k1.map(v => v * lam * sgn), r2 = k2m.map(v => v * lam * sgn), t = k3.map(v => v * lam * sgn);
      r1 = unit(r1); r2 = unit(sub(r2, r1.map(v => v * dot(r1, r2)))); const r3 = cross(r1, r2);
      // R in field coordinates: second column negated back
      const R = [r1[0], -r2[0], r3[0], r1[1], -r2[1], r3[1], r1[2], -r2[2], r3[2]];
      const C = [-(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]), -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]), -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2])];
      const depth = R[6] * ref[0] + R[7] * ref[1] + t[2];
      if (depth > 0 && C[2] > 0) { best = { R, t, C }; break; }
    }
    if (best) { const tmp = { f, cx, cy, ...best }, P = project(tmp, [ref[0], ref[1], 0]), d = ray(tmp, P[0], P[1]); if (d[2] >= 0) best = null; }
    if (!best) return null;
    return { f, cx, cy, fOk, ...best };
  }
  // world point -> pixel
  function project(cam, P) { const { R, t, f, cx, cy } = cam; const x = R[0] * P[0] + R[1] * P[1] + R[2] * P[2] + t[0], y = R[3] * P[0] + R[4] * P[1] + R[5] * P[2] + t[1], z = R[6] * P[0] + R[7] * P[1] + R[8] * P[2] + t[2]; return [f * x / z + cx, f * y / z + cy, z]; }
  // pixel -> ray direction in world
  function ray(cam, px, py) { const { R, f, cx, cy } = cam; const d = [(px - cx) / f, (py - cy) / f, 1]; return unit([R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]]); }
  // intersect ray with vertical plane through point S along horizontal direction dir [dx,dy]
  function onPlane(cam, px, py, S, dir) {
    const n = unit([-dir[1], dir[0], 0]), d = ray(cam, px, py), den = dot(n, d);
    if (Math.abs(den) < 1e-6) return null;
    const s = dot(n, sub([S[0], S[1], 0], cam.C)) / den; if (s <= 0) return null;
    return [cam.C[0] + d[0] * s, cam.C[1] + d[1] * s, cam.C[2] + d[2] * s];
  }
  // intersect ray with horizontal plane Z = z
  function onGround(cam, px, py, z = 0) { const d = ray(cam, px, py); if (Math.abs(d[2]) < 1e-9) return null; const s = (z - cam.C[2]) / d[2]; if (s <= 0) return null; return [cam.C[0] + d[0] * s, cam.C[1] + d[1] * s, z]; }
  // reprojection error of the calibration points (px)
  function calErr(cam, pts) { let e = 0; for (const p of pts) { const q = project(cam, [p.X, p.Y, p.Z || 0]); e += Math.hypot(q[0] - p.px, q[1] - p.py); } return e / pts.length; }
  // flight fit: z(t) = z0 + vz t - g t^2/2 (yards, g in yd/s^2); horizontal distance s(t) = s0 + vs t
  const G = 32.174 / 3;
  function fitFlight(pts) { // pts [{t, s, z}]
    const n = pts.length; if (n < 3) return null;
    let St = 0, Stt = 0, Sz = 0, Stz = 0, Ss = 0, Sts = 0;
    for (const p of pts) { const zz = p.z + G * p.t * p.t / 2; St += p.t; Stt += p.t * p.t; Sz += zz; Stz += p.t * zz; Ss += p.s; Sts += p.t * p.s; }
    const D = n * Stt - St * St; if (Math.abs(D) < 1e-12) return null;
    const vz = (n * Stz - St * Sz) / D, z0 = (Sz - vz * St) / n, vs = (n * Sts - St * Ss) / D, s0 = (Ss - vs * St) / n;
    const tA = vz / G; const res = Math.sqrt(pts.reduce((e, p) => e + (z0 + vz * p.t - G * p.t * p.t / 2 - p.z) ** 2, 0) / n);
    return { z0, vz, s0, vs, tApex: tA, apex: z0 + vz * tA - G * tA * tA / 2, sApex: s0 + vs * tA, rms: res,
      zAt: t => z0 + vz * t - G * t * t / 2, sAt: t => s0 + vs * t, tAtS: s => (s - s0) / vs };
  }
  return { mul, inv, ap, homog, camera, project, ray, onPlane, onGround, calErr, fitFlight, G, unit, len, sub, dot, cross };
})();
if (typeof module !== 'undefined') module.exports = KM;
