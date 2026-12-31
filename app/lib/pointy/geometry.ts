/**
 * Wire geometry.
 *
 * Encodes the execution-model drawing settled in design (docs/ui-migration.md
 * §6). The numbers here are not arbitrary — they were tuned against the Figma
 * canvases and each one fixes a specific legibility problem:
 *
 *   PULLBACK    the arrow tip stops at the port's ring instead of vanishing
 *               under the 10px port dot
 *   HEAD_LENGTH a head small enough not to dominate a 72px wire, large enough
 *               to read at 92% zoom
 *   handles     follow the port's axis, so a wire leaves a side port sideways
 *               and a top port downwards — anything else reads as broken
 */

export type Side = 'left' | 'right' | 'top' | 'bottom';

export interface Point {
  x: number;
  y: number;
}

export const PORT_RADIUS = 5;
/** Tip stops one pixel clear of the port ring. */
export const PULLBACK = PORT_RADIUS + 1;
export const HEAD_LENGTH = 10.5;
export const HEAD_HALF_WIDTH = 4.4;
/** Perpendicular offset of each lane in a `||` pair. */
export const LANE_OFFSET = 8;
/** Where the chevrons sit along a streaming wire. */
export const CHEVRON_TS = [0.35, 0.7] as const;
/** Stub distance a routed orthogonal wire travels before turning. */
const ORTHO_STUB = 24;
/** Corner radius for rounded orthogonal turns. */
const ORTHO_RADIUS = 12;
/** Clearance below cards when wrapping backward on the same row. */
const SAME_ROW_CLEARANCE = 68;

/** Direction a wire travels as it *leaves* a port on this side. */
function outward(side: Side): Point {
  switch (side) {
    case 'right':
      return { x: 1, y: 0 };
    case 'left':
      return { x: -1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'top':
      return { x: 0, y: -1 };
  }
}

/** Direction a wire travels as it *arrives* at a port on this side. */
function inward(side: Side): Point {
  const o = outward(side);
  return { x: -o.x, y: -o.y };
}

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const scale = (p: Point, k: number): Point => ({ x: p.x * k, y: p.y * k });
const perp = (p: Point): Point => ({ x: -p.y, y: p.x });

function cubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

function cubicTangent(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const d = {
    x: 3 * u * u * (p1.x - p0.x) + 6 * u * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
    y: 3 * u * u * (p1.y - p0.y) + 6 * u * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y),
  };
  const len = Math.hypot(d.x, d.y) || 1;
  return { x: d.x / len, y: d.y / len };
}

export interface WireInput {
  source: Point;
  target: Point;
  sourceSide: Side;
  targetSide: Side;
  /** Optional operator hint so branch wires can use crisp stepped elbows. */
  operator?: 'seq' | 'pipe' | 'parallel' | 'branch' | 'group';
}

export interface Chevron {
  /** `M a L b L c` — an open chevron straddling the strand. */
  d: string;
}

export interface ParallelRig {
  /** Short stem from source port to fork bracket. */
  stemIn: string;
  /** Perpendicular fork bracket splitting into twin tracks. */
  forkBar: string;
  /** Two genuinely parallel tracks running from fork to join. */
  rails: [string, string];
  /** Center spine between fork and join for subtle translucent lane fill. */
  band: string;
  /** Twin synchronized barbed arrowheads landing on the join bar. */
  heads: [string, string];
  /** Perpendicular join/sync bracket where both parallel workers converge. */
  joinBar: string;
  /** Short stem from join bracket into the target port. */
  stemOut: string;
}

export interface WireGeometry {
  /** Single strand. Used by sequential, streaming, and branch. */
  path: string;
  /** The two lanes of a `||` pair, split and rejoined. */
  lanes: [string, string];
  /** Architectural fork-join twin-rail rig for `||` parallel execution. */
  parallelRig: ParallelRig | null;
  /** Filled sleek barbed arrowhead, apex at the port ring. */
  head: string;
  /** Subtle origin tick / perpendicular bar for streaming (`|->`) and parallel (`||`). */
  originBar: string;
  /** Midpoint along the strand for inline operator/descriptor badges. */
  midpoint: Point;
  chevrons: Chevron[];
}

/**
 * Returns an orthogonal waypoint list when a naive cubic bezier would loop
 * backwards through node cards (stacked rows, backward wraps, or right→top
 * drops to a column further left). Returns null for clean forward runs where
 * a smooth cubic bezier reads best.
 */
function orthogonalWaypoints(
  source: Point,
  strandEnd: Point,
  sourceSide: Side,
  targetSide: Side,
  operator?: WireInput['operator'],
): Point[] | null {
  // Branch wires leaving a right descriptor port always use a crisp stepped
  // orthogonal elbow so multi-way branch fans read like architectural circuits
  // instead of overlapping S-curves.
  if (
    operator === 'branch' &&
    sourceSide === 'right' &&
    targetSide === 'left' &&
    strandEnd.x >= source.x + ORTHO_STUB &&
    Math.abs(strandEnd.y - source.y) > 8
  ) {
    const midX = source.x + Math.max(ORTHO_STUB, (strandEnd.x - source.x) * 0.42);
    return [
      source,
      { x: midX, y: source.y },
      { x: midX, y: strandEnd.y },
      strandEnd,
    ];
  }

  // Right -> Left wrap-around or vertically stacked nodes
  if (sourceSide === 'right' && targetSide === 'left' && strandEnd.x < source.x + ORTHO_STUB) {
    const outX = source.x + ORTHO_STUB;
    const inX = strandEnd.x - ORTHO_STUB;
    const midY =
      Math.abs(strandEnd.y - source.y) >= 84
        ? (source.y + strandEnd.y) / 2
        : Math.max(source.y, strandEnd.y) + SAME_ROW_CLEARANCE;
    return [
      source,
      { x: outX, y: source.y },
      { x: outX, y: midY },
      { x: inX, y: midY },
      { x: inX, y: strandEnd.y },
      strandEnd,
    ];
  }

  // Right -> Top drop when the target sits left of (or nearly aligned with) source
  if (sourceSide === 'right' && targetSide === 'top' && strandEnd.x < source.x + 16) {
    const outX = source.x + ORTHO_STUB;
    const midY =
      strandEnd.y > source.y + 44
        ? (source.y + strandEnd.y) / 2
        : Math.min(source.y, strandEnd.y) - 56;
    return [
      source,
      { x: outX, y: source.y },
      { x: outX, y: midY },
      { x: strandEnd.x, y: midY },
      strandEnd,
    ];
  }

  // Bottom -> Top wrap when target sits above source
  if (sourceSide === 'bottom' && targetSide === 'top' && strandEnd.y < source.y + ORTHO_STUB) {
    const outY = source.y + ORTHO_STUB;
    const inY = strandEnd.y - ORTHO_STUB;
    const midX =
      Math.abs(strandEnd.x - source.x) >= 120
        ? (source.x + strandEnd.x) / 2
        : Math.max(source.x, strandEnd.x) + 120;
    return [
      source,
      { x: source.x, y: outY },
      { x: midX, y: outY },
      { x: midX, y: inY },
      { x: strandEnd.x, y: inY },
      strandEnd,
    ];
  }

  return null;
}

/** Drop consecutive duplicate or collinear points so rounded corners stay crisp. */
function simplifyPolyline(pts: Point[]): Point[] {
  const dedup: Point[] = [];
  for (const p of pts) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) dedup.push(p);
  }
  return dedup;
}

/** Convert an orthogonal waypoint list into a smooth SVG path with rounded corners. */
function roundedPolylinePath(rawPts: Point[], radius = ORTHO_RADIUS): string {
  const pts = simplifyPolyline(rawPts);
  if (pts.length < 2) return '';
  if (pts.length === 2) return `M${pts[0].x} ${pts[0].y} L${pts[1].x} ${pts[1].y}`;

  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const v1 = { x: prev.x - curr.x, y: prev.y - curr.y };
    const v2 = { x: next.x - curr.x, y: next.y - curr.y };
    const len1 = Math.hypot(v1.x, v1.y);
    const len2 = Math.hypot(v2.x, v2.y);

    if (len1 < 1 || len2 < 1) {
      d += ` L${curr.x} ${curr.y}`;
      continue;
    }

    const r = Math.min(radius, len1 / 2, len2 / 2);
    const start = { x: curr.x + (v1.x / len1) * r, y: curr.y + (v1.y / len1) * r };
    const end = { x: curr.x + (v2.x / len2) * r, y: curr.y + (v2.y / len2) * r };
    d += ` L${start.x} ${start.y} Q${curr.x} ${curr.y} ${end.x} ${end.y}`;
  }
  const last = pts[pts.length - 1];
  d += ` L${last.x} ${last.y}`;
  return d;
}

/** Sample point and unit tangent along a polyline at normalized arc-length `t` in [0, 1]. */
function samplePolyline(rawPts: Point[], t: number): { point: Point; tangent: Point } {
  const pts = simplifyPolyline(rawPts);
  let total = 0;
  const segs: { a: Point; b: Point; len: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segs.push({ a: pts[i], b: pts[i + 1], len });
    total += len;
  }
  if (total === 0 || segs.length === 0) {
    return { point: pts[0] ?? { x: 0, y: 0 }, tangent: { x: 1, y: 0 } };
  }

  let targetDist = Math.max(0, Math.min(1, t)) * total;
  for (const s of segs) {
    if (targetDist <= s.len || s === segs[segs.length - 1]) {
      const f = s.len > 0 ? Math.max(0, Math.min(1, targetDist / s.len)) : 0;
      const dx = s.b.x - s.a.x;
      const dy = s.b.y - s.a.y;
      return {
        point: { x: s.a.x + dx * f, y: s.a.y + dy * f },
        tangent: s.len > 0 ? { x: dx / s.len, y: dy / s.len } : { x: 1, y: 0 },
      };
    }
    targetDist -= s.len;
  }
  const last = segs[segs.length - 1];
  return { point: last.b, tangent: { x: 1, y: 0 } };
}

/** Offset interior waypoints perpendicular to the primary middle segment for `||` lanes. */
function offsetPolyline(pts: Point[], offset: number): Point[] {
  if (pts.length <= 2) return pts;
  return pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p;
    return { x: p.x + offset * 0.5, y: p.y + offset };
  });
}

function chevronAt(p: Point, u: Point): Chevron {
  const v = perp(u);
  const backA = add(p, add(scale(u, -3.6), scale(v, 4)));
  const backB = add(p, add(scale(u, -3.6), scale(v, -4)));
  return { d: `M${backA.x} ${backA.y} L${p.x} ${p.y} L${backB.x} ${backB.y}` };
}

function barbedHead(apex: Point, dirIn: Point, length = HEAD_LENGTH, halfW = HEAD_HALF_WIDTH): string {
  const base = add(apex, scale(dirIn, -length));
  const notch = add(apex, scale(dirIn, -length * 0.72));
  const across = scale(perp(dirIn), halfW);
  return (
    `M${apex.x} ${apex.y} ` +
    `L${base.x + across.x} ${base.y + across.y} ` +
    `L${notch.x} ${notch.y} ` +
    `L${base.x - across.x} ${base.y - across.y} Z`
  );
}

/**
 * Architectural fork-join twin-rail rig for forward `||` parallel pairs.
 * Splits cleanly at a perpendicular fork bar into two genuinely parallel tracks
 * (±7px), each ending in its own synchronized barbed head at a join/sync bar.
 */
function buildParallelRig(
  source: Point,
  apex: Point,
  dirOut: Point,
  dirIn: Point,
): ParallelRig | null {
  const span = Math.hypot(apex.x - source.x, apex.y - source.y);
  if (span < 56) return null;

  const railOffset = 7;
  const forkDist = 14;
  const joinDist = 14;
  const miniHeadLen = 7.5;
  const miniHeadHalfW = 3.2;

  const forkCenter = add(source, scale(dirOut, forkDist));
  const joinCenter = add(apex, scale(dirIn, -joinDist));

  const outPerp = perp(dirOut);
  const inPerp = perp(dirIn);

  const fA = add(forkCenter, scale(outPerp, railOffset));
  const fB = add(forkCenter, scale(outPerp, -railOffset));

  const jA = add(joinCenter, scale(inPerp, railOffset));
  const jB = add(joinCenter, scale(inPerp, -railOffset));

  const railEndA = add(jA, scale(dirIn, -miniHeadLen));
  const railEndB = add(jB, scale(dirIn, -miniHeadLen));

  const innerSpan = Math.hypot(railEndA.x - fA.x, railEndA.y - fA.y);
  const h = Math.max(20, innerSpan * 0.42);

  const railPath = (start: Point, end: Point) => {
    const c1 = add(start, scale(dirOut, h));
    const c2 = add(end, scale(dirIn, -h));
    return `M${start.x} ${start.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
  };

  const cBand1 = add(forkCenter, scale(dirOut, h));
  const cBand2 = add(joinCenter, scale(dirIn, -h));
  const band = `M${forkCenter.x} ${forkCenter.y} C${cBand1.x} ${cBand1.y} ${cBand2.x} ${cBand2.y} ${joinCenter.x} ${joinCenter.y}`;

  return {
    stemIn: `M${source.x} ${source.y} L${forkCenter.x} ${forkCenter.y}`,
    forkBar: `M${fA.x} ${fA.y} L${fB.x} ${fB.y}`,
    rails: [railPath(fA, railEndA), railPath(fB, railEndB)],
    band,
    heads: [
      barbedHead(jA, dirIn, miniHeadLen, miniHeadHalfW),
      barbedHead(jB, dirIn, miniHeadLen, miniHeadHalfW),
    ],
    joinBar: `M${jA.x} ${jA.y} L${jB.x} ${jB.y}`,
    stemOut: `M${joinCenter.x} ${joinCenter.y} L${apex.x} ${apex.y}`,
  };
}

export function wireGeometry({
  source,
  target,
  sourceSide,
  targetSide,
  operator,
}: WireInput): WireGeometry {
  const dirOut = outward(sourceSide);
  const dirIn = inward(targetSide);

  // The tip sits short of the port centre so the head is not buried under the
  // port dot, and the strand stops short of the tip so the head reads solid.
  const apex = add(target, scale(dirIn, -PULLBACK));
  const strandEnd = add(apex, scale(dirIn, -HEAD_LENGTH));

  // Sleek indented dart/barbed arrowhead (apex -> wingA -> notch -> wingB -> Z)
  const head = barbedHead(apex, dirIn);

  // Perpendicular origin bar positioned just outside the source port (used for `|->` pipe entry)
  const barCenter = add(source, scale(dirOut, 9));
  const barHalf = scale(perp(dirOut), 6);
  const originBar =
    `M${barCenter.x + barHalf.x} ${barCenter.y + barHalf.y} ` +
    `L${barCenter.x - barHalf.x} ${barCenter.y - barHalf.y}`;

  const ortho = orthogonalWaypoints(source, strandEnd, sourceSide, targetSide, operator);
  if (ortho) {
    const path = roundedPolylinePath(ortho);
    const lanes: [string, string] = [
      roundedPolylinePath(offsetPolyline(ortho, LANE_OFFSET)),
      roundedPolylinePath(offsetPolyline(ortho, -LANE_OFFSET)),
    ];
    const chevrons = CHEVRON_TS.map((t) => {
      const { point, tangent } = samplePolyline(ortho, t);
      return chevronAt(point, tangent);
    });
    const midpoint = samplePolyline(ortho, 0.5).point;
    return { path, lanes, parallelRig: null, head, originBar, midpoint, chevrons };
  }

  const span = Math.hypot(strandEnd.x - source.x, strandEnd.y - source.y);
  const handle = Math.max(40, span * 0.45);

  const p0 = source;
  const p1 = add(source, scale(dirOut, handle));
  const p2 = add(strandEnd, scale(dirIn, -handle));
  const p3 = strandEnd;

  const path = `M${p0.x} ${p0.y} C${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`;

  // `||` splits into two wider twin tracks through the middle and converges on
  // one head, so both ends still attach cleanly to a single port.
  const axis = perp(dirIn);
  const lane = (sign: number) => {
    const o = scale(axis, LANE_OFFSET * sign);
    return (
      `M${p0.x} ${p0.y} ` +
      `C${p1.x + o.x} ${p1.y + o.y} ${p2.x + o.x} ${p2.y + o.y} ${p3.x} ${p3.y}`
    );
  };

  const chevrons = CHEVRON_TS.map((t) =>
    chevronAt(cubic(p0, p1, p2, p3, t), cubicTangent(p0, p1, p2, p3, t)),
  );
  const midpoint = cubic(p0, p1, p2, p3, 0.5);
  const parallelRig = buildParallelRig(source, apex, dirOut, dirIn);

  return { path, lanes: [lane(1), lane(-1)], parallelRig, head, originBar, midpoint, chevrons };
}

/** Midpoint of the strand — where the wire popover and inline badge anchor. */
export function wireMidpoint(input: WireInput): Point {
  return wireGeometry(input).midpoint;
}
