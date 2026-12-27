// Havok packfile (hk_2010.2.0-r1, 32/64-bit = Skyrim LE/SE) reader: skeletons + spline-compressed animations.
// Output: { skeleton:{name,bones:[{name,parent,t:[x,y,z],r:[x,y,z,w],s}]} } and/or { anim:{duration,numFrames,frameDt,tracks:[boneIndex],data:Float32Array(frame*tracks*10)} }

export function parseHKX(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  if (u8[0] === 0x3C || (u8[0] === 0xEF && u8[3] === 0x3C)) return parseXML(new TextDecoder().decode(u8));
  if (dv.getUint32(0, true) !== 0x57E0E057) throw new Error('Not a Havok packfile (binary tagfile not supported)');
  const P = u8[16], A = P === 8 ? 16 : 12, BASE = P === 8 ? 16 : 8;
  const nSec = dv.getInt32(20, true);
  let hdr = 64; if (dv.getInt32(12, true) >= 11) hdr += 16 + dv.getInt16(62, true); // newer packfiles have predicate block
  const secs = [];
  for (let i = 0; i < nSec; i++) {
    const o = hdr + i * 48, f = k => dv.getUint32(o + 20 + k * 4, true);
    let tag = ''; for (let k = 0; k < 19 && u8[o + k]; k++) tag += String.fromCharCode(u8[o + k]);
    secs.push({ tag, start: f(0), local: f(1), global: f(2), virt: f(3), exp: f(4), imp: f(5), end: f(6) });
  }
  const cstr = o => { let s = ''; while (u8[o]) s += String.fromCharCode(u8[o++]); return s; };
  const ptr = new Map(), objs = [];
  secs.forEach((s, si) => {
    for (let o = s.start + s.local; o + 8 <= s.start + s.global; o += 8) {
      const src = dv.getUint32(o, true); if (src === 0xFFFFFFFF) continue;
      ptr.set(s.start + src, s.start + dv.getUint32(o + 4, true));
    }
    for (let o = s.start + s.global; o + 12 <= s.start + s.virt; o += 12) {
      const src = dv.getUint32(o, true); if (src === 0xFFFFFFFF) continue;
      ptr.set(s.start + src, secs[dv.getUint32(o + 4, true)].start + dv.getUint32(o + 8, true));
    }
    for (let o = s.start + s.virt; o + 12 <= s.start + s.exp; o += 12) {
      const src = dv.getUint32(o, true); if (src === 0xFFFFFFFF) continue;
      objs.push({ cls: cstr(secs[dv.getUint32(o + 4, true)].start + dv.getUint32(o + 8, true)), off: s.start + src });
    }
  });
  const str = o => ptr.has(o) ? cstr(ptr.get(o)) : '';
  const arr = o => ({ p: ptr.get(o), n: dv.getInt32(o + P, true) });
  const out = { skeletons: [], anims: [], bindings: [] };

  for (const ob of objs) {
    let o = ob.off + BASE;
    if (ob.cls === 'hkaSkeleton') {
      const name = str(o); o += P;
      const par = arr(o); o += A; const bones = arr(o); o += A; const ref = arr(o);
      const B = [], bs = P === 8 ? 16 : 8;
      for (let i = 0; i < bones.n; i++) {
        const q = ref.p + i * 48, f = k => dv.getFloat32(q + k * 4, true);
        B.push({ name: str(bones.p + i * bs), parent: dv.getInt16(par.p + i * 2, true),
          t: [f(0), f(1), f(2)], r: [f(4), f(5), f(6), f(7)], s: f(8) });
      }
      out.skeletons.push({ name, bones: B });
    } else if (ob.cls === 'hkaAnimationBinding') {
      const skel = str(o); o += P; const anim = ptr.get(o); o += P; const t2b = arr(o);
      const idx = []; for (let i = 0; i < t2b.n; i++) idx.push(dv.getInt16(t2b.p + i * 2, true));
      out.bindings.push({ skel, anim, idx });
    } else if (ob.cls === 'hkaSplineCompressedAnimation') {
      out.anims.push({ off: ob.off, ...readSpline(dv, u8, ob.off, P, A, BASE, arr) });
    } else if (ob.cls === 'hkaInterleavedUncompressedAnimation') {
      const duration = dv.getFloat32(o + 4, true), nT = dv.getInt32(o + 8, true);
      const so = o + 16 + P + A, tr = arr(so);
      const nF = Math.round(tr.n / Math.max(1, nT)), data = new Float32Array(nF * nT * 10);
      for (let i = 0; i < nF * nT; i++) { const q = tr.p + i * 48, f = k => dv.getFloat32(q + k * 4, true);
        data.set([f(0), f(1), f(2), f(4), f(5), f(6), f(7), f(8), f(9), f(10)], i * 10); }
      out.anims.push({ off: ob.off, duration, numFrames: nF, numTracks: nT, data });
    }
  }
  for (const a of out.anims) { const b = out.bindings.find(b => b.anim === a.off); a.tracks = b && b.idx.length ? b.idx : [...Array(a.numTracks).keys()];
    // annotation track names = bone names of the skeleton the animation was authored on (lets us retarget by name)
    try { const at = arr(a.off + BASE + 16 + P); if (at.n >= a.numTracks && at.n < 4096) { const nm = []; for (let i = 0; i < at.n; i++) nm.push(str(at.p + i * (P + A))); if (nm.filter(Boolean).length > a.numTracks / 2) a.names = nm; } } catch { } }
  return out;
}

// ---- XML tagfile (hkxcmd / HCT "xml" export, e.g. BFPoser): same spline byte stream, members as text ----
function parseXML(t) {
  const objs = new Map(); for (const m of t.matchAll(/<object id="([^"]+)" type="(\w+)">([\s\S]*?)<\/object>/g)) objs.set(m[1], { type: m[2], body: m[3] });
  const mem = (b, n) => b.match(new RegExp('<\\w+ name="' + n + '"[^>]*>([\\s\\S]*?)</\\w+>'))?.[1] ?? null;
  const num = v => { v = (v || '').replace(/<!--[\s\S]*?-->/g, '').trim(); if (/^x[0-9a-f]+$/i.test(v)) { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, parseInt(v.slice(1), 16)); return b.getFloat32(0); } return +v; };
  const ints = v => (v || '').replace(/<!--[\s\S]*?-->/g, '').trim().split(/\s+/).filter(Boolean).map(Number);
  const out = { skeletons: [], anims: [], bindings: [] };
  let bind = null; for (const o of objs.values()) if (o.type === 'hkaAnimationBinding') bind = ints(mem(o.body, 'transformTrackToBoneIndices'));
  for (const [id, o] of objs) {
    const b = o.body; let a = null;
    if (o.type === 'hkaSplineCompressedAnimation') {
      const bytes = new Uint8Array(ints(mem(b, 'data'))); const dv = new DataView(bytes.buffer);
      a = decodeSpline(dv, bytes, 0, { duration: num(mem(b, 'duration')), nT: num(mem(b, 'numberOfTransformTracks')), nFT: num(mem(b, 'numberOfFloatTracks')) || 0,
        numFrames: num(mem(b, 'numFrames')), numBlocks: num(mem(b, 'numBlocks')), maxF: num(mem(b, 'maxFramesPerBlock')), blockOffsets: ints(mem(b, 'blockOffsets')), transformOffsets: ints(mem(b, 'transformOffsets')) });
    } else if (o.type === 'hkaInterleavedUncompressedAnimation') {
      const nT = num(mem(b, 'numberOfTransformTracks')), v = (mem(b, 'transforms') || '').match(/-?[\d.e+-]+/gi)?.map(Number) || [];
      const nF = Math.round(v.length / 12 / Math.max(1, nT)), data = new Float32Array(nF * nT * 10);
      for (let i = 0; i < nF * nT; i++) data.set([...v.slice(i * 12, i * 12 + 7), 1, 1, 1], i * 10);
      a = { duration: num(mem(b, 'duration')), numFrames: nF, numTracks: nT, data };
    }
    if (!a) continue;
    a.tracks = bind?.length ? bind : [...Array(a.numTracks).keys()];
    const refs = [...(b.match(/<array name="annotationTracks"[^>]*>([\s\S]*?)<\/array>/)?.[1] || '').matchAll(/<ref>([^<]+)<\/ref>/g)].map(m => objs.get(m[1])?.body.match(/<string name="trackName">([^<]*)</)?.[1] || '');
    if (refs.filter(Boolean).length > a.numTracks / 2) a.names = refs.map(x => x.replace(/&amp;/g, '&'));
    out.anims.push(a);
  }
  if (!out.anims.length) throw new Error('XML tagfile without animation');
  return out;
}

// ---- spline-compressed animation ----
const ROT_SIZE = [4, 5, 6, 3, 2, 16], ROT_ALIGN = [4, 1, 2, 1, 2, 4];
function readSpline(dv, u8, base, P, A, BASE, arr) {
  let o = base + BASE;
  const duration = dv.getFloat32(o + 4, true), nT = dv.getInt32(o + 8, true), nFT = dv.getInt32(o + 12, true);
  const S = o + 16 + P + A;
  const numFrames = dv.getInt32(S, true), numBlocks = dv.getInt32(S + 4, true), maxF = dv.getInt32(S + 8, true);
  let ao = S + 28; if (P === 8) ao = S + 32;
  const rd = (a) => { const r = []; for (let i = 0; i < a.n; i++) r.push(dv.getUint32(a.p + i * 4, true)); return r; };
  const blockOffsets = rd(arr(ao)); ao += A; ao += A; const transformOffsets = rd(arr(ao)); ao += A; ao += A;
  return decodeSpline(dv, u8, arr(ao).p, { duration, nT, nFT, numFrames, numBlocks, maxF, blockOffsets, transformOffsets });
}
function decodeSpline(dv, u8, D, { duration, nT, nFT, numFrames, numBlocks, maxF, blockOffsets, transformOffsets }) {
  const data = new Float32Array(numFrames * nT * 10);
  let c = 0;
  const al = n => { c = D + Math.ceil((c - D) / n) * n; };
  const f32 = () => { const v = dv.getFloat32(c, true); c += 4; return v; };
  const quat = (t) => { const q = readQuat(dv, u8, c, t); c += ROT_SIZE[t]; return q; };
  for (let b = 0; b < numBlocks; b++) {
    const bo = D + blockOffsets[b], masks = [];
    for (let t = 0; t < nT; t++) masks.push([u8[bo + t * 4], u8[bo + t * 4 + 1], u8[bo + t * 4 + 2], u8[bo + t * 4 + 3]]);
    c = transformOffsets.length ? bo + transformOffsets[b] : bo + Math.ceil((nT * 4 + nFT) / 4) * 4;
    const f0 = b * (maxF - 1), nf = Math.min(maxF, numFrames - f0);
    for (let t = 0; t < nT; t++) {
      const [qt, pt, rt, st] = masks[t];
      const vec = (types, qz, def) => { // position / scale
        const res = new Array(nf);
        if (types & 0x70) {
          const n = dv.getUint16(c, true), deg = u8[c + 2]; c += 3;
          const knots = u8.slice(c, c + n + deg + 2); c += n + deg + 2; al(4);
          const mn = [], mx = [], st = [...def];
          for (let k = 0; k < 3; k++) { if (types & (16 << k)) { mn[k] = f32(); mx[k] = f32(); } else if (types & (1 << k)) st[k] = f32(); }
          const cp = [];
          for (let i = 0; i <= n; i++) { const p = [...st];
            for (let k = 0; k < 3; k++) if (types & (16 << k)) {
              let v; if (qz === 0) { v = u8[c] / 255; c += 1; } else { v = dv.getUint16(c, true) / 65535; c += 2; }
              p[k] = mn[k] + (mx[k] - mn[k]) * v; }
            cp.push(p); }
          al(4);
          for (let i = 0; i < nf; i++) res[i] = bspline(i, deg, knots, cp, n, 3);
        } else {
          const v = [...def]; for (let k = 0; k < 3; k++) if (types & (1 << k)) v[k] = f32(); al(4);
          res.fill(v);
        }
        return res;
      };
      const pos = vec(pt, qt & 3, [0, 0, 0]);
      const rq = (qt >> 2) & 15, rot = new Array(nf);
      if (rt & 0xF0) {
        const n = dv.getUint16(c, true), deg = u8[c + 2]; c += 3;
        const knots = u8.slice(c, c + n + deg + 2); c += n + deg + 2; al(ROT_ALIGN[rq]);
        const cp = []; for (let i = 0; i <= n; i++) cp.push(quat(rq));
        for (let i = 0; i < nf; i++) { const q = bspline(i, deg, knots, cp, n, 4); const l = Math.hypot(...q) || 1; rot[i] = q.map(x => x / l); }
      } else if (rt & 0x0F) { al(ROT_ALIGN[rq]); rot.fill(quat(rq)); }
      else rot.fill([0, 0, 0, 1]);
      al(4);
      const scl = vec(st, (qt >> 6) & 3, [1, 1, 1]);
      for (let i = 0; i < nf; i++) {
        const k = ((f0 + i) * nT + t) * 10, p = pos[i], r = rot[i], s = scl[i];
        data[k] = p[0]; data[k + 1] = p[1]; data[k + 2] = p[2]; data[k + 3] = r[0]; data[k + 4] = r[1]; data[k + 5] = r[2]; data[k + 6] = r[3];
        data[k + 7] = s[0]; data[k + 8] = s[1]; data[k + 9] = s[2];
      }
    }
  }
  // scale channels are unreliable (garbage in many SexLab exports, e.g. root at 0.33) and Skyrim anims don't use them: force 1
  for (let k = 7; k < data.length; k += 10) data[k] = data[k + 1] = data[k + 2] = 1;
  return { duration, numFrames, numTracks: nT, data };
}

function bspline(t, deg, knots, cp, n, dim) {
  let span;
  if (t >= knots[n + 1]) span = n;
  else { let lo = deg, hi = n + 1; span = (lo + hi) >> 1;
    while (t < knots[span] || t >= knots[span + 1]) { if (t < knots[span]) hi = span; else lo = span; span = (lo + hi) >> 1; } }
  const N = [1, 0, 0, 0, 0, 0];
  for (let i = 1; i <= deg; i++) for (let j = i - 1; j >= 0; j--) {
    const den = knots[span + i - j] - knots[span - j];
    const a = den ? (t - knots[span - j]) / den : 0, tmp = N[j] * a;
    N[j + 1] += N[j] - tmp; N[j] = tmp;
  }
  const r = new Array(dim).fill(0);
  for (let i = 0; i <= deg; i++) { const p = cp[span - i]; if (!p) continue; for (let k = 0; k < dim; k++) r[k] += p[k] * N[i]; }
  return r;
}

function place(v, shift, neg) {
  let w = Math.sqrt(Math.max(0, 1 - v[0] * v[0] - v[1] * v[1] - v[2] * v[2])); if (neg) w = -w;
  const q = [...v]; q.splice(shift, 0, w); return q;
}
function readQuat(dv, u8, c, t) {
  switch (t) {
    case 0: { // POLAR32
      const v = dv.getUint32(c, true), rF = 1 / 1023;
      let R = ((v >>> 18) & 1023) * rF; R = 1 - R * R;
      const pt = v & 0x3FFFF; let phi = Math.floor(Math.sqrt(pt)), th = 0;
      if (phi > 0) { th = (Math.PI / 4) * (pt - phi * phi) / phi; phi = (Math.PI / 2 / 511) * phi; }
      const m = Math.sqrt(1 - R * R);
      const q = [Math.sin(phi) * Math.cos(th) * m, Math.sin(phi) * Math.sin(th) * m, Math.cos(phi) * m, R];
      if (v & 0x10000000) q[0] = -q[0]; if (v & 0x20000000) q[1] = -q[1]; if (v & 0x40000000) q[2] = -q[2]; if (v & 0x80000000) q[3] = -q[3];
      return q;
    }
    case 1: { // THREECOMP40
      const lo = dv.getUint32(c, true), hi = u8[c + 4], M = 4095, F = 0.000345436;
      const x = lo & M, y = (lo >>> 12) & M, z = ((lo >>> 24) | (hi << 8)) & M, shift = (hi >> 4) & 3, neg = (hi >> 6) & 1;
      return place([(x - 2047) * F, (y - 2047) * F, (z - 2047) * F], shift, neg);
    }
    case 2: { // THREECOMP48
      const x = dv.getUint16(c, true), y = dv.getUint16(c + 2, true), z = dv.getUint16(c + 4, true), M = 32767, F = 0.000043161;
      const shift = ((y >> 14) & 2) | ((x >> 15) & 1), neg = (z >> 15) & 1;
      return place([((x & M) - 16383) * F, ((y & M) - 16383) * F, ((z & M) - 16383) * F], shift, neg);
    }
    case 3: { // THREECOMP24
      const a = u8[c], b = u8[c + 1], d = u8[c + 2], F = 0.7071067 / 63;
      const v = a | (b << 8) | (d << 16), x = v & 127, y = (v >> 7) & 127, z = (v >> 14) & 127;
      return place([(x - 63) * F, (y - 63) * F, (z - 63) * F], (v >> 21) & 3, (v >> 23) & 1);
    }
    case 4: { // STRAIGHT16 (rare) - approximate as identity-ish smallest-3 8bit
      return [0, 0, 0, 1];
    }
    default: return [dv.getFloat32(c, true), dv.getFloat32(c + 4, true), dv.getFloat32(c + 8, true), dv.getFloat32(c + 12, true)];
  }
}
