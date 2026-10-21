import type { Group } from 'three';
import type { Vec2, Vec3 } from '#lib/model-types.js';
import type { DesignObject } from '#lib/project.js';
import type { WalkArea } from './walk.js';

const SNAP_ANGLE = Math.PI / 6;
const FLOOR_TOLERANCE = 0.05;
const MAX_TRACKING_MOVE = 20;
const TRACKING_EPSILON = 1e-5;

/** Keep tracked head movement inside the same verified floor area as desktop walking. */
export class VrNavigation {
  private localHead: Vec3 = [0, 0, 0];
  private head: Vec2;
  private tracked = false;

  constructor(
    private readonly rig: Group,
    private readonly area: WalkArea,
    private readonly getFurniture: () => readonly DesignObject[],
    start: Vec2
  ) {
    if (!Number.isFinite(start[0]) || !Number.isFinite(start[1]) || !area.canStand(...start, getFurniture())) {
      throw new Error('VR start position is not walkable.');
    }

    this.head = [...start];
    this.rig.position.set(start[0], 0, start[1]);
    this.rig.rotation.set(0, this.rig.rotation.y, 0);
  }

  updateHead(localHead: Vec3): boolean {
    if (!localHead.every(Number.isFinite)) {
      return false;
    }

    const cosine = Math.cos(this.rig.rotation.y);
    const sine = Math.sin(this.rig.rotation.y);
    const offsetX = cosine * localHead[0] + sine * localHead[2];
    const offsetZ = -sine * localHead[0] + cosine * localHead[2];
    if (!Number.isFinite(offsetX) || !Number.isFinite(offsetZ)) {
      return false;
    }

    // A local-floor origin can be elsewhere in the room. Anchor the first pose to the safe start.
    if (this.tracked) {
      let dx = this.rig.position.x + offsetX - this.head[0];
      let dz = this.rig.position.z + offsetZ - this.head[1];
      const distance = Math.hypot(dx, dz);
      if (!Number.isFinite(distance)) {
        return false;
      }
      if (distance > MAX_TRACKING_MOVE) {
        dx *= MAX_TRACKING_MOVE / distance;
        dz *= MAX_TRACKING_MOVE / distance;
      }

      if (distance > TRACKING_EPSILON) {
        this.head = this.area.move(this.head, [dx, dz], this.getFurniture());
      }
    }

    this.localHead = [...localHead];
    this.tracked = true;
    this.rig.position.set(this.head[0] - offsetX, 0, this.head[1] - offsetZ);
    return true;
  }

  teleport(target: Vec3): boolean {
    if (!target.every(Number.isFinite) || Math.abs(target[1]) > FLOOR_TOLERANCE || !this.area.canStand(target[0], target[2], this.getFurniture())) {
      return false;
    }

    const cosine = Math.cos(this.rig.rotation.y);
    const sine = Math.sin(this.rig.rotation.y);
    this.head = [target[0], target[2]];
    this.rig.position.set(
      target[0] - cosine * this.localHead[0] - sine * this.localHead[2],
      0,
      target[2] + sine * this.localHead[0] - cosine * this.localHead[2]
    );
    return true;
  }

  snapTurn(direction: -1 | 1): void {
    this.rig.rotation.y += direction * SNAP_ANGLE;
    const cosine = Math.cos(this.rig.rotation.y);
    const sine = Math.sin(this.rig.rotation.y);

    // Rotate around the head, not around the tracked-space origin, to prevent sideways jumps.
    this.rig.position.set(
      this.head[0] - cosine * this.localHead[0] - sine * this.localHead[2],
      0,
      this.head[1] + sine * this.localHead[0] - cosine * this.localHead[2]
    );
  }

  getHeadPosition(): Vec3 {
    return [this.head[0], this.localHead[1], this.head[1]];
  }
}
