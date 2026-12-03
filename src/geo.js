import { LOOKAHEAD_MIN } from "./config";

const R_NM = 3440.065;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export const toKnots = (mps) => mps * 1.943844;
export const norm360 = (d) => ((d % 360) + 360) % 360;
export const signedDelta = (from, to) => ((to - from + 540) % 360) - 180;

export function distanceNm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.sqrt(h));
}

export function bearingDeg(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return norm360(deg(Math.atan2(y, x)));
}

export function offsetPosition(p, course, nm) {
  const h = rad(course);
  return {
    lat: p.lat + (nm * Math.cos(h)) / 60,
    lng: p.lng + (nm * Math.sin(h)) / (60 * Math.cos(rad(p.lat))),
  };
}

// Flat local projection in nautical miles (fine for areas of a few tens of miles).
const toXY = (p, ref) => ({ x: (p.lng - ref.lng) * Math.cos(rad(ref.lat)) * 60, y: (p.lat - ref.lat) * 60 });

function inside(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

// Distance (nm) along `course` from o to the first boundary edge, or null.
function rayHit(o, course, poly) {
  const d = { x: Math.sin(rad(course)), y: Math.cos(rad(course)) };
  let best = null;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    const e = { x: B.x - A.x, y: B.y - A.y };
    const denom = d.x * e.y - d.y * e.x;
    if (Math.abs(denom) < 1e-9) continue;
    const w = { x: A.x - o.x, y: A.y - o.y };
    const t = (w.x * e.y - w.y * e.x) / denom;
    const u = (w.x * d.y - w.y * d.x) / denom;
    if (t > 1e-6 && u >= 0 && u <= 1 && (best === null || t < best)) best = t;
  }
  return best;
}

function nearestPoint(o, poly) {
  let best = null;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    const ab = { x: B.x - A.x, y: B.y - A.y };
    const t = Math.max(0, Math.min(1, ((o.x - A.x) * ab.x + (o.y - A.y) * ab.y) / (ab.x ** 2 + ab.y ** 2)));
    const p = { x: A.x + t * ab.x, y: A.y + t * ab.y };
    const dist = Math.hypot(p.x - o.x, p.y - o.y);
    if (!best || dist < best.dist) best = { ...p, dist };
  }
  return best;
}

/**
 * boat: { lat, lng, speed (knots), course (deg true) }
 * returns { status: "safe" | "warning" | "outside", distToEdgeNm, etaMin, advice: { course, turn } | null }
 * turn > 0 means turn to starboard (right), turn < 0 to port (left).
 */
export function assess(boat, boundary) {
  const ref = boundary[0];
  const poly = boundary.map((p) => toXY(p, ref));
  const o = toXY(boat, ref);
  const speed = boat.speed || 0;

  if (!inside(o, poly)) {
    const np = nearestPoint(o, poly);
    const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
    const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
    const len = Math.hypot(cx - np.x, cy - np.y) || 1;
    // Aim just past the nearest edge point, toward the middle of the zone.
    const tx = np.x + (0.2 * (cx - np.x)) / len, ty = np.y + (0.2 * (cy - np.y)) / len;
    const course = norm360(deg(Math.atan2(tx - o.x, ty - o.y)));
    return { status: "outside", distToEdgeNm: np.dist, etaMin: null, advice: { course, turn: signedDelta(boat.course, course) } };
  }

  const t = rayHit(o, boat.course, poly);
  const lookNm = Math.max((speed * LOOKAHEAD_MIN) / 60, 0.3);
  if (speed < 0.5 || t === null || t >= lookNm) {
    return { status: "safe", distToEdgeNm: t, etaMin: speed >= 0.5 && t !== null ? (t / speed) * 60 : null, advice: null };
  }

  // Smallest turn (either side) that clears the boundary for the whole look-ahead distance.
  let advice = null;
  for (let step = 5; step <= 180 && !advice; step += 5) {
    for (const sign of [1, -1]) {
      const c = norm360(boat.course + sign * step);
      const th = rayHit(o, c, poly);
      if (th === null || th >= lookNm) { advice = { course: c, turn: sign * step }; break; }
    }
  }
  return { status: "warning", distToEdgeNm: t, etaMin: (t / speed) * 60, advice };
}
