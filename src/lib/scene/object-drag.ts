import { Mesh, Plane, Raycaster, Vector2, Vector3, type Camera, type Group, type Object3D } from 'three';
import type { Scene, Vec3 } from '#lib/model-types.js';
import type { DesignObject, OperationBatch, Project } from '#lib/project.js';
import { FloorDragArea } from './floor-drag.js';

interface ObjectDragOptions {
  getProject: () => Project;
  getGroup: (id: string) => Group | undefined;
  getPickables: () => Object3D[];
  canStart: () => boolean;
  onselect: (id: string) => void;
  onpreview: () => void;
  onstatechange: (active: boolean) => void;
  oncommit: (batch: OperationBatch) => boolean;
}

interface DragGesture {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly project: Project;
  readonly revision: number;
  readonly object: DesignObject;
  readonly group: Group;
  readonly area: FloorDragArea;
  readonly clientX: number;
  readonly clientY: number;
  readonly offsetX: number;
  readonly offsetZ: number;
  readonly controlsEnabled: boolean;
  readonly cursor: string;
  dragged: boolean;
  position: Vec3;
}

const DRAG_THRESHOLD_PX = 5;
const POSITION_EPSILON = 1e-7;

enum DragEnd {
  Commit,
  Cancel
}

/** A gesture previews Three objects; its single shared operation owns project changes. */
export class ObjectDrag {
  private readonly view: Window;
  private readonly raycaster = new Raycaster();
  private readonly mouse = new Vector2();
  private readonly floor = new Plane(new Vector3(0, 1, 0), 0);
  private readonly point = new Vector3();
  private readonly cancelledTouches = new Set<number>();
  private gesture: DragGesture | undefined;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
    private readonly controls: { enabled: boolean },
    private readonly source: Scene,
    private readonly options: ObjectDragOptions
  ) {
    this.view = canvas.ownerDocument.defaultView ?? window;
    canvas.addEventListener('pointerdown', this.pointerDown, true);
    canvas.addEventListener('lostpointercapture', this.lostCapture);
    canvas.addEventListener('wheel', this.wheel, { capture: true, passive: false });
    this.view.addEventListener('pointerdown', this.secondPointer, true);
    this.view.addEventListener('pointermove', this.pointerMove, true);
    this.view.addEventListener('pointerup', this.pointerUp, true);
    this.view.addEventListener('pointercancel', this.pointerCancel, true);
    this.view.addEventListener('blur', this.blur);
    this.view.addEventListener('keydown', this.keyDown, true);
  }

  cancel(): void {
    this.finish(DragEnd.Cancel);
  }

  validate(): void {
    const gesture = this.gesture;
    if (!gesture) {
      return;
    }
    const project = this.options.getProject();
    if (project !== gesture.project || project.revision !== gesture.revision || !this.options.canStart()) {
      this.cancel();
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cancel();
    this.cancelledTouches.clear();
    this.canvas.removeEventListener('pointerdown', this.pointerDown, true);
    this.canvas.removeEventListener('lostpointercapture', this.lostCapture);
    this.canvas.removeEventListener('wheel', this.wheel, true);
    this.view.removeEventListener('pointerdown', this.secondPointer, true);
    this.view.removeEventListener('pointermove', this.pointerMove, true);
    this.view.removeEventListener('pointerup', this.pointerUp, true);
    this.view.removeEventListener('pointercancel', this.pointerCancel, true);
    this.view.removeEventListener('blur', this.blur);
    this.view.removeEventListener('keydown', this.keyDown, true);
  }

  private setRay(event: PointerEvent): boolean {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) {
      return false;
    }
    this.mouse.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    this.camera.updateWorldMatrix(true, false);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    return true;
  }

  private readonly pointerDown = (event: PointerEvent): void => {
    if (this.disposed || this.gesture || event.button !== 0 || !event.isPrimary || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || !this.options.canStart() || !this.setRay(event)) {
      return;
    }
    const pickables = this.options.getPickables();
    for (const object of pickables) {
      object.updateWorldMatrix(true, true);
    }
    const hit = this.raycaster.intersectObjects(pickables, true).find(({ object }) => {
      if (!(object instanceof Mesh) || typeof object.userData.objectId !== 'string') {
        return false;
      }
      for (let current: Object3D | null = object; current; current = current.parent) {
        if (!current.visible) {
          return false;
        }
      }
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      return materials.some((material) => material.visible);
    });
    const project = this.options.getProject();
    const object = project.objects.find((entry) => entry.id === hit?.object.userData.objectId);
    const group = object ? this.options.getGroup(object.id) : undefined;
    if (!object || !group || !this.raycaster.ray.intersectPlane(this.floor, this.point)) {
      return;
    }

    // The floor intersection avoids an elevated mesh shifting sideways when grounded.
    this.gesture = {
      pointerId: event.pointerId, pointerType: event.pointerType, project, revision: project.revision, object, group,
      area: new FloorDragArea(this.source, object.roomCode),
      clientX: event.clientX, clientY: event.clientY,
      offsetX: object.position[0] - this.point.x, offsetZ: object.position[2] - this.point.z,
      controlsEnabled: this.controls.enabled, cursor: this.canvas.style.cursor,
      dragged: false, position: object.position
    };
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      this.gesture = undefined;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.controls.enabled = false;
    this.canvas.style.cursor = 'grab';
    this.canvas.focus({ preventScroll: true });
    this.options.onstatechange(true);
    this.options.onselect(object.id);
  };

  private readonly pointerMove = (event: PointerEvent): void => {
    if (this.cancelledTouches.has(event.pointerId)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.pointerId !== this.gesture?.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.validate();
    const gesture = this.gesture;
    if (!gesture) {
      return;
    }
    if (!gesture.dragged && Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) <= DRAG_THRESHOLD_PX) {
      return;
    }
    gesture.dragged = true;
    this.canvas.style.cursor = 'grabbing';
    if (!this.setRay(event) || !this.raycaster.ray.intersectPlane(this.floor, this.point)) {
      return;
    }
    const position = gesture.area.position(gesture.object, this.point.x + gesture.offsetX, this.point.z + gesture.offsetZ);
    if (!position) {
      return;
    }
    gesture.position = position;
    gesture.group.position.set(...position);
    this.options.onpreview();
  };

  private readonly pointerUp = (event: PointerEvent): void => {
    if (this.cancelledTouches.delete(event.pointerId)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.pointerId !== this.gesture?.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.validate();
    this.finish(DragEnd.Commit);
  };

  private readonly secondPointer = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' && this.cancelledTouches.size > 0) {
      this.cancelledTouches.add(event.pointerId);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (this.gesture && event.pointerId !== this.gesture.pointerId) {
      // OrbitControls never saw the first touch, so suppress this entire sequence.
      if (this.gesture.pointerType === 'touch' && event.pointerType === 'touch') {
        this.cancelledTouches.add(this.gesture.pointerId);
        this.cancelledTouches.add(event.pointerId);
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      this.cancel();
    }
  };

  private readonly pointerCancel = (event: PointerEvent): void => {
    if (this.cancelledTouches.delete(event.pointerId)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.pointerId === this.gesture?.pointerId || event.pointerId === undefined) {
      this.cancel();
    }
  };

  private readonly lostCapture = (event: PointerEvent): void => {
    if (event.pointerId === this.gesture?.pointerId) {
      this.cancel();
    }
  };

  private readonly blur = (): void => {
    this.cancel();
    this.cancelledTouches.clear();
  };

  private readonly keyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.gesture) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.cancel();
  };

  private readonly wheel = (event: WheelEvent): void => {
    if (this.gesture) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  private restore(gesture: DragGesture): void {
    const object = this.options.getProject().objects.find((entry) => entry.id === gesture.object.id);
    const group = this.options.getGroup(gesture.object.id) ?? gesture.group;
    group.position.set(...(object?.position ?? gesture.object.position));
    this.options.onpreview();
  }

  private finish(mode: DragEnd): void {
    const gesture = this.gesture;
    if (!gesture) {
      return;
    }
    this.gesture = undefined;
    this.controls.enabled = gesture.controlsEnabled;
    this.canvas.style.cursor = gesture.cursor;
    if (this.canvas.hasPointerCapture(gesture.pointerId)) {
      this.canvas.releasePointerCapture(gesture.pointerId);
    }
    this.options.onstatechange(false);
    const changed = gesture.position.some((coordinate, index) => Math.abs(coordinate - gesture.object.position[index]!) > POSITION_EPSILON);
    if (mode === DragEnd.Cancel || !gesture.dragged || !changed) {
      this.restore(gesture);
      return;
    }
    let accepted = false;
    try {
      accepted = this.options.oncommit({
        expectedRevision: gesture.revision,
        operations: [{ type: 'moveObject', id: gesture.object.id, position: gesture.position }]
      });
    } finally {
      if (!accepted) {
        this.restore(gesture);
      }
    }
  }
}
