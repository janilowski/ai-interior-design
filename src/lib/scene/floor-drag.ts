import type { Scene, Vec2, Vec3 } from '#lib/model-types.js';
import { worldFootprint, type DesignObject } from '#lib/project.js';

const GEOMETRY_EPSILON = 1e-7;
const DESIGN_ID = /^design-[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;

function pointOnSegment(point: Vec2, start: Vec2, end: Vec2): boolean {
  const cross = (point[0] - start[0]) * (end[1] - start[1]) - (point[1] - start[1]) * (end[0] - start[0]);
  return Math.abs(cross) <= GEOMETRY_EPSILON
    && point[0] >= Math.min(start[0], end[0]) - GEOMETRY_EPSILON
    && point[0] <= Math.max(start[0], end[0]) + GEOMETRY_EPSILON
    && point[1] >= Math.min(start[1], end[1]) - GEOMETRY_EPSILON
    && point[1] <= Math.max(start[1], end[1]) + GEOMETRY_EPSILON;
}

function pointInRing(point: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const start = ring[previous]!;
    const end = ring[index]!;
    if (pointOnSegment(point, start, end)) {
      return true;
    }
    if ((start[1] > point[1]) !== (end[1] > point[1])
      && point[0] < (end[0] - start[0]) * (point[1] - start[1]) / (end[1] - start[1]) + start[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const first = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const second = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  const third = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]);
  const fourth = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
  if (((first > GEOMETRY_EPSILON && second < -GEOMETRY_EPSILON) || (first < -GEOMETRY_EPSILON && second > GEOMETRY_EPSILON))
    && ((third > GEOMETRY_EPSILON && fourth < -GEOMETRY_EPSILON) || (third < -GEOMETRY_EPSILON && fourth > GEOMETRY_EPSILON))) {
    return true;
  }
  return pointOnSegment(a, c, d) || pointOnSegment(b, c, d)
    || pointOnSegment(c, a, b) || pointOnSegment(d, a, b);
}

/** Check every interval between crossings, including crossings at concave vertices. */
function segmentInsideRing(start: Vec2, end: Vec2, ring: readonly Vec2[]): boolean {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const fractions = [0, 1];
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const a = ring[previous]!;
    const b = ring[index]!;
    const edgeX = b[0] - a[0];
    const edgeZ = b[1] - a[1];
    const denominator = dx * edgeZ - dz * edgeX;
    if (Math.abs(denominator) > GEOMETRY_EPSILON) {
      const fraction = ((a[0] - start[0]) * edgeZ - (a[1] - start[1]) * edgeX) / denominator;
      const edgeFraction = ((a[0] - start[0]) * dz - (a[1] - start[1]) * dx) / denominator;
      if (fraction > 0 && fraction < 1 && edgeFraction >= -GEOMETRY_EPSILON && edgeFraction <= 1 + GEOMETRY_EPSILON) {
        fractions.push(fraction);
      }
      continue;
    }
    if (!pointOnSegment(a, start, end) && !pointOnSegment(b, start, end)) {
      continue;
    }
    const lengthSquared = dx * dx + dz * dz;
    for (const point of [a, b]) {
      const fraction = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dz) / lengthSquared;
      if (fraction > 0 && fraction < 1) {
        fractions.push(fraction);
      }
    }
  }
  fractions.sort((a, b) => a - b);
  for (let index = 1; index < fractions.length; index++) {
    const fraction = (fractions[index - 1]! + fractions[index]!) / 2;
    if (!pointInRing([start[0] + dx * fraction, start[1] + dz * fraction], ring)) {
      return false;
    }
  }
  return true;
}

/** A drag caches one authoritative room floor; it never changes project geometry. */
export class FloorDragArea {
  private readonly floor: { outer: readonly Vec2[]; holes: readonly (readonly Vec2[])[] } | null = null;
  private readonly sourceIds: ReadonlySet<string>;

  constructor(source: Scene, private readonly roomCode: string) {
    this.sourceIds = new Set(source.objects.map((object) => object.id));
    const room = source.rooms.find((candidate) => candidate.sourceCode === roomCode);
    const floor = source.objects.find((object) => object.id === room?.floorObjectId);
    if (!floor?.enabled || floor.category !== 'floors') {
      return;
    }
    const top = floor.transform.position[1] + (floor.geometry.baseY + floor.geometry.height) * floor.transform.scale[1];
    if (!Number.isFinite(top) || Math.abs(top) > GEOMETRY_EPSILON || floor.geometry.height <= 0
      || !Number.isFinite(floor.transform.rotationY)
      || floor.transform.position.some((value) => !Number.isFinite(value))
      || floor.transform.scale.some((value) => !Number.isFinite(value) || value === 0)) {
      return;
    }
    const footprint = worldFootprint(floor);
    if ([footprint.outer, ...footprint.holes].some((ring) => ring.length < 3
      || ring.some((point) => point.some((value) => !Number.isFinite(value))))) {
      return;
    }
    this.floor = footprint;
  }

  position(object: DesignObject, x: number, z: number): Vec3 | null {
    if (!this.floor || object.roomCode !== this.roomCode || !DESIGN_ID.test(object.id) || this.sourceIds.has(object.id)
      || !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(object.rotationY)
      || object.position.length !== 3 || object.position.some((value) => !Number.isFinite(value))
      || object.dimensions.length !== 3 || object.dimensions.some((value) => !Number.isFinite(value) || value <= 0)) {
      return null;
    }

    const cosine = Math.cos(object.rotationY);
    const sine = Math.sin(object.rotationY);
    const halfWidth = object.dimensions[0] / 2;
    const halfDepth = object.dimensions[2] / 2;
    const localCorners: Vec2[] = [[-halfWidth, -halfDepth], [halfWidth, -halfDepth], [halfWidth, halfDepth], [-halfWidth, halfDepth]];
    const corners = localCorners.map(([localX, localZ]): Vec2 => [x + localX * cosine + localZ * sine, z - localX * sine + localZ * cosine]);
    const floor = this.floor;
    if (corners.some((corner) => !pointInRing(corner, floor.outer))) {
      return null;
    }

    // Containment alone must also catch a small hole enclosed by the entire prop.
    for (const hole of floor.holes) {
      if (hole.some((point) => pointInRing(point, corners)) || corners.some((corner) => pointInRing(corner, hole))) {
        return null;
      }
    }

    for (let index = 0; index < corners.length; index++) {
      const start = corners[index]!;
      const end = corners[(index + 1) % corners.length]!;
      if (!segmentInsideRing(start, end, floor.outer)) {
        return null;
      }
      for (const hole of floor.holes) {
        for (let edge = 0, previous = hole.length - 1; edge < hole.length; previous = edge++) {
          if (segmentsIntersect(start, end, hole[previous]!, hole[edge]!)) {
            return null;
          }
        }
      }
    }
    return [x, 0, z];
  }
}
