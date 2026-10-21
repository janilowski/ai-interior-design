import type { Room, Scene, Vec2 } from '#lib/model-types.js';
import type { DesignObject } from '#lib/project.js';
import { pointInRoom, worldFootprint } from '#lib/project.js';

export const EYE_HEIGHT = 1.65;
export const BODY_RADIUS = 0.22;
export const WALK_SPEED = 2.2;
const SWEEP_STEP = 0.08;
const CLEARANCE_SAMPLES = 12;
const EXCLUDED_ROOMS = new Set(['004', '025', '026', '013b', '020b', '027', '032', '033']);

interface Obstacle {
  outer: readonly Vec2[];
  holes: readonly (readonly Vec2[])[];
  bounds: readonly [number, number, number, number];
}

function insideRing(point: Vec2, ring: readonly Vec2[]): boolean {
  const [x, z] = point;
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [ax, az] = ring[index];
    const [bx, bz] = ring[previous];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToRing(point: Vec2, ring: readonly Vec2[]): number {
  let distance = Infinity;
  for (let index = 0; index < ring.length; index++) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = dx * dx + dz * dz;
    const fraction = length === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length));
    distance = Math.min(distance, Math.hypot(point[0] - a[0] - dx * fraction, point[1] - a[1] - dz * fraction));
  }
  return distance;
}

/** Conservative floor coverage plus source polygon clearance; no inferred stairs. */
export class WalkArea {
  readonly rooms: readonly Room[];
  private readonly obstacles: Obstacle[];
  private readonly floors: Obstacle[];

  constructor(private readonly source: Scene, private readonly bodyHeight = EYE_HEIGHT) {
    this.rooms = source.rooms.filter((room) => room.candidateWalkable && !room.flatStairPlaceholder && !EXCLUDED_ROOMS.has(room.sourceCode));
    this.floors = this.rooms.flatMap((room): Obstacle[] => {
      const floor = source.objects.find((object) => object.id === room.floorObjectId);
      if (!floor?.enabled) {
        return [];
      }
      const footprint = worldFootprint(floor);
      const xs = footprint.outer.map(([x]) => x);
      const zs = footprint.outer.map(([, z]) => z);
      return [{ ...footprint, bounds: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] }];
    });
    this.obstacles = source.objects.filter((object) => {
      if (!object.enabled || !object.collision || object.category === 'floors') {
        return false;
      }
      const base = object.transform.position[1] + object.geometry.baseY * object.transform.scale[1];
      const top = base + object.geometry.height * object.transform.scale[1];
      return base < this.bodyHeight + BODY_RADIUS && top > BODY_RADIUS;
    }).map((object) => {
      const footprint = worldFootprint(object);
      const xs = footprint.outer.map(([x]) => x);
      const zs = footprint.outer.map(([, z]) => z);
      return { ...footprint, bounds: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] };
    });
  }

  canStand(x: number, z: number, furniture: readonly DesignObject[] = []): boolean {
    // Check the body disk rather than allowing the camera to cross a void edge.
    for (let index = -1; index < CLEARANCE_SAMPLES; index++) {
      const angle = index * Math.PI * 2 / CLEARANCE_SAMPLES;
      const px = x + (index < 0 ? 0 : Math.cos(angle) * BODY_RADIUS);
      const pz = z + (index < 0 ? 0 : Math.sin(angle) * BODY_RADIUS);
      if (!this.floors.some((floor) => {
        const [minX, maxX, minZ, maxZ] = floor.bounds;
        return px >= minX && px <= maxX && pz >= minZ && pz <= maxZ && insideRing([px, pz], floor.outer)
          && !floor.holes.some((hole) => insideRing([px, pz], hole));
      })) {
        return false;
      }
    }

    for (const obstacle of this.obstacles) {
      const [minX, maxX, minZ, maxZ] = obstacle.bounds;
      if (x < minX - BODY_RADIUS || x > maxX + BODY_RADIUS || z < minZ - BODY_RADIUS || z > maxZ + BODY_RADIUS) {
        continue;
      }
      if (insideRing([x, z], obstacle.outer) && !obstacle.holes.some((hole) => insideRing([x, z], hole))) {
        return false;
      }
      if ([obstacle.outer, ...obstacle.holes].some((ring) => distanceToRing([x, z], ring) < BODY_RADIUS)) {
        return false;
      }
    }

    for (const object of furniture) {
      if (object.position[1] > this.bodyHeight + BODY_RADIUS || object.position[1] + object.dimensions[1] < BODY_RADIUS) {
        continue;
      }
      const dx = x - object.position[0];
      const dz = z - object.position[2];
      const cos = Math.cos(object.rotationY);
      const sin = Math.sin(object.rotationY);
      const localX = cos * dx - sin * dz;
      const localZ = sin * dx + cos * dz;
      const beyondX = Math.max(0, Math.abs(localX) - object.dimensions[0] / 2);
      const beyondZ = Math.max(0, Math.abs(localZ) - object.dimensions[2] / 2);
      if (Math.hypot(beyondX, beyondZ) < BODY_RADIUS) {
        return false;
      }
    }
    return true;
  }

  start(roomCode: string, furniture: readonly DesignObject[]): Vec2 | null {
    const room = this.rooms.find((candidate) => candidate.sourceCode === roomCode);
    if (!room) {
      return null;
    }

    const [x, , z] = room.labelPosition;
    if (this.canStand(x, z, furniture)) {
      return [x, z];
    }

    // Labels can sit beside columns; search nearby before refusing the walk.
    const searchStep = BODY_RADIUS * 2;
    const maxRings = 30;
    for (let ring = 1; ring <= maxRings; ring++) {
      for (let index = 0; index < CLEARANCE_SAMPLES * ring; index++) {
        const angle = index * Math.PI * 2 / (CLEARANCE_SAMPLES * ring);
        const px = x + Math.cos(angle) * ring * searchStep;
        const pz = z + Math.sin(angle) * ring * searchStep;
        if (pointInRoom(this.source, roomCode, px, pz) && this.canStand(px, pz, furniture)) {
          return [px, pz];
        }
      }
    }
    return null;
  }

  move(from: Vec2, delta: Vec2, furniture: readonly DesignObject[]): Vec2 {
    const steps = Math.max(1, Math.ceil(Math.hypot(...delta) / SWEEP_STEP));
    let [x, z] = from;
    for (let step = 0; step < steps; step++) {
      // Separate axes allow sliding along walls while every step retains clearance.
      const nextX = x + delta[0] / steps;
      const nextZ = z + delta[1] / steps;
      if (this.canStand(nextX, z, furniture)) {
        x = nextX;
      }
      if (this.canStand(x, nextZ, furniture)) {
        z = nextZ;
      }
    }
    return [x, z];
  }
}
