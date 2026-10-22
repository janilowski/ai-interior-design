import { afterEach, describe, expect, test } from 'bun:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, Vector3, type Camera, type Object3D } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '#lib/model-types.js';
import { createProject, type DesignObject, type OperationBatch, type Project } from '#lib/project.js';
import { ObjectDrag } from './object-drag.js';

const source = sourceData as unknown as Scene;
const room = source.rooms.find((entry) => entry.sourceCode === '011')!;
const floor = source.objects.find((entry) => entry.id === room.floorObjectId)!;
const fixtureSource: Scene = {
  ...source,
  objects: [{ ...floor, id: 'test-floor', roomIds: ['test'], transform: { position: [0, 0, 0], rotationY: 0, scale: [1, 1, 1] }, geometry: { ...floor.geometry, outer: [[-4, -4], [4, -4], [4, 4], [-4, 4]], holes: [] } }],
  rooms: [{ ...room, id: 'room-test', sourceCode: 'test', floorObjectId: 'test-floor' }]
};

class FakeCanvas extends EventTarget {
  readonly view = new EventTarget();
  readonly ownerDocument = Object.assign(new EventTarget(), { defaultView: this.view });
  readonly style = { cursor: 'crosshair' };
  readonly captures = new Set<number>();
  readonly clientWidth = 1000;
  readonly clientHeight = 1000;
  capturesStarted = 0;
  focused = false;

  getBoundingClientRect(): DOMRect { return { left: 20, top: 30, width: 1000, height: 1000 } as DOMRect; }
  getRootNode(): EventTarget { return this.ownerDocument; }
  setPointerCapture(id: number): void { this.captures.add(id); this.capturesStarted++; }
  hasPointerCapture(id: number): boolean { return this.captures.has(id); }
  releasePointerCapture(id: number): void { this.captures.delete(id); }
  focus(): void { this.focused = true; }
}

function pointer(target: EventTarget, type: string, x = 520, y = 530, extra: Record<string, unknown> = {}): Event {
  const event = new Event(type, { cancelable: true, bubbles: true });
  Object.defineProperties(event, Object.fromEntries(Object.entries({
    pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, isPrimary: true,
    clientX: x, clientY: y, pageX: x, pageY: y, pointerType: 'mouse', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...extra
  }).map(([key, value]) => [key, { value }])));
  target.dispatchEvent(event);
  return event;
}

// Route the event through window capture before canvas and document controls.
function canvasPointer(canvas: FakeCanvas, type: string, x = 520, y = 530, extra: Record<string, unknown> = {}): void {
  if (pointer(canvas.view, type, x, y, extra).defaultPrevented) { return; }
  if (pointer(canvas, type, x, y, extra).defaultPrevented) { return; }
  pointer(canvas.ownerDocument, type, x, y, extra);
}

function key(target: EventTarget, value: string): Event {
  const event = new Event('keydown', { cancelable: true });
  Object.defineProperty(event, 'key', { value });
  target.dispatchEvent(event);
  return event;
}

const fixtures: { drag: ObjectDrag; pickables: Object3D[] }[] = [];

function fixture(camera?: Camera, controls: { enabled: boolean } = { enabled: true }) {
  const canvas = new FakeCanvas();
  const view = canvas.view;
  const object: DesignObject = {
    id: 'design-test', name: 'Test bench', kind: 'bench', roomCode: 'test', origin: 'user',
    position: [0, 1, 0], rotationY: 0, dimensions: [2, 0.45, 1], color: '#729688'
  };
  let project: Project = { ...createProject(fixtureSource), objects: [object] };
  const group = new Group();
  group.position.set(...object.position);
  const mesh = new Mesh(new BoxGeometry(...object.dimensions), new MeshBasicMaterial());
  mesh.position.y = object.dimensions[1] / 2;
  mesh.userData.objectId = object.id;
  group.add(mesh);
  const pickables: Object3D[] = [group];
  camera ??= new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  camera.position.set(0, 10, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  let enabled = true;
  let accepted = true;
  let previews = 0;
  const states: boolean[] = [];
  const selections: string[] = [];
  const batches: OperationBatch[] = [];
  const drag = new ObjectDrag(canvas as unknown as HTMLCanvasElement, camera, controls, fixtureSource, {
    getProject: () => project,
    getGroup: (id) => id === object.id ? group : undefined,
    getPickables: () => pickables,
    canStart: () => enabled,
    onselect: (id) => selections.push(id),
    onpreview: () => { previews++; },
    onstatechange: (active) => states.push(active),
    oncommit: (batch) => {
      expect(states.at(-1)).toBe(false);
      batches.push(batch);
      return accepted;
    }
  });
  const result = {
    drag, canvas, view, camera, object, group, pickables, controls, states, selections, batches,
    setProject: (value: Project) => { project = value; }, getProject: () => project,
    setEnabled: (value: boolean) => { enabled = value; }, rejectCommit: () => { accepted = false; },
    previewCount: () => previews
  };
  fixtures.push(result);
  return result;
}

afterEach(() => {
  for (const entry of fixtures.splice(0)) {
    entry.drag.dispose();
    for (const object of entry.pickables) {
      object.traverse((child) => {
        if (child instanceof Mesh) {
          child.geometry.dispose();
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          for (const material of materials) { material.dispose(); }
        }
      });
    }
  }
});

describe('native furniture dragging', () => {
  test('preserves the grabbed offset, grounds the preview and commits exactly once', () => {
    const entry = fixture();
    const before = JSON.stringify(entry.getProject());
    pointer(entry.canvas, 'pointerdown', 550, 540);
    expect(entry.selections).toEqual([entry.object.id]);
    expect(entry.controls.enabled).toBe(false);
    expect(entry.canvas.hasPointerCapture(1)).toBe(true);
    expect(entry.canvas.focused).toBe(true);
    pointer(entry.view, 'pointermove', 650, 640);
    expect(entry.group.position.x).toBeCloseTo(1);
    expect(entry.group.position.y).toBe(0);
    expect(entry.group.position.z).toBeCloseTo(1);
    expect(JSON.stringify(entry.getProject())).toBe(before);
    pointer(entry.view, 'pointerup', 650, 640);
    pointer(entry.view, 'pointerup', 650, 640);
    expect(entry.batches).toHaveLength(1);
    expect(entry.batches[0]!.expectedRevision).toBe(entry.getProject().revision);
    const operation = entry.batches[0]!.operations[0]!;
    expect(operation.type).toBe('moveObject');
    if (operation.type !== 'moveObject') { throw new Error('Expected a move'); }
    expect(operation.id).toBe(entry.object.id);
    expect(operation.position[0]).toBeCloseTo(1);
    expect(operation.position[1]).toBe(0);
    expect(operation.position[2]).toBeCloseTo(1);
    expect(entry.states).toEqual([true, false]);
    expect(entry.controls.enabled).toBe(true);
    expect(entry.canvas.style.cursor).toBe('crosshair');
    expect(entry.canvas.captures.size).toBe(0);
  });

  test('click and movement below the threshold select without editing or grounding', () => {
    const entry = fixture();
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 523, 534);
    pointer(entry.view, 'pointerup', 523, 534);
    expect(entry.selections).toEqual([entry.object.id]);
    expect(entry.batches).toEqual([]);
    expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
  });

  test('retains the last supported footprint when the pointer leaves the floor', () => {
    const entry = fixture();
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 620, 530);
    pointer(entry.view, 'pointermove', 1020, 530);
    expect(entry.group.position.x).toBeCloseTo(1);
    pointer(entry.view, 'pointerup', 1020, 530);
    expect(entry.batches).toHaveLength(1);
    expect(entry.batches[0]!.operations[0]).toMatchObject({ type: 'moveObject', position: [expect.closeTo(1), 0, expect.closeTo(0)] });
  });

  test('does not commit an invalid-only gesture', () => {
    const entry = fixture();
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 1020, 530);
    pointer(entry.view, 'pointerup', 1020, 530);
    expect(entry.batches).toHaveLength(0);
    expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
  });

  test('returning a grounded object to its starting position creates no operation', () => {
    const entry = fixture();
    const grounded = { ...entry.object, position: [0, 0, 0] as const };
    entry.setProject({ ...entry.getProject(), objects: [grounded] });
    entry.group.position.set(...grounded.position);
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 620, 530);
    pointer(entry.view, 'pointermove');
    pointer(entry.view, 'pointerup');
    expect(entry.batches).toHaveLength(0);
    expect(entry.group.position.length()).toBeCloseTo(0);
  });

  test('computes the grab offset on the floor rather than on an elevated mesh', () => {
    const camera = new PerspectiveCamera(50, 1, 0.1, 100);
    const entry = fixture(camera);
    camera.up.set(0, 1, 0);
    camera.position.set(0, 10, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    const start = new Vector3(0.3, 0, -1).project(camera);
    const end = new Vector3(1.3, 0, -1).project(camera);
    pointer(entry.canvas, 'pointerdown', 20 + (start.x + 1) * 500, 30 + (1 - start.y) * 500);
    expect(entry.selections).toEqual([entry.object.id]);
    pointer(entry.view, 'pointermove', 20 + (end.x + 1) * 500, 30 + (1 - end.y) * 500);
    pointer(entry.view, 'pointerup');
    expect(entry.group.position.x).toBeCloseTo(1);
    expect(entry.group.position.z).toBeCloseTo(0);
    expect(entry.group.position.y).toBe(0);
  });

  for (const terminal of ['pointercancel', 'lostpointercapture', 'blur', 'Escape']) {
    test(`${terminal} restores the model without a history operation`, () => {
      const entry = fixture();
      pointer(entry.canvas, 'pointerdown');
      pointer(entry.view, 'pointermove', 620, 530);
      if (terminal === 'Escape') {
        expect(key(entry.view, terminal).defaultPrevented).toBe(true);
      } else if (terminal === 'lostpointercapture') {
        pointer(entry.canvas, terminal);
      } else {
        entry.view.dispatchEvent(new Event(terminal));
      }
      expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
      expect(entry.batches).toHaveLength(0);
      expect(entry.controls.enabled).toBe(true);
      expect(entry.canvas.style.cursor).toBe('crosshair');
      expect(entry.states).toEqual([true, false]);
      pointer(entry.view, 'pointerup');
      expect(entry.batches).toHaveLength(0);
    });
  }

  test('cancels on revision changes and project replacement before release', () => {
    for (const revision of [0, 1]) {
      const entry = fixture();
      pointer(entry.canvas, 'pointerdown');
      pointer(entry.view, 'pointermove', 620, 530);
      entry.setProject({ ...entry.getProject(), revision, objects: [{ ...entry.object, position: [2, 0, 0] }] });
      pointer(entry.view, 'pointerup', 620, 530);
      expect(entry.batches).toHaveLength(0);
      expect(entry.group.position.toArray()).toEqual([2, 0, 0]);
    }
  });

  test('validate cancels a newly blocked edit and restores current project state', () => {
    const entry = fixture();
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 620, 530);
    entry.setEnabled(false);
    entry.drag.validate();
    expect(entry.states).toEqual([true, false]);
    expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
    pointer(entry.view, 'pointerup');
    expect(entry.batches).toHaveLength(0);
  });

  test('restores current project coordinates when a shared operation is rejected', () => {
    const entry = fixture();
    entry.rejectCommit();
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 620, 530);
    pointer(entry.view, 'pointerup', 620, 530);
    expect(entry.batches).toHaveLength(1);
    expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
  });

  test('leaves secondary buttons, modifier panning and blocked edits to camera controls', () => {
    const entry = fixture();
    for (const extra of [{ button: 2 }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isPrimary: false }]) {
      expect(pointer(entry.canvas, 'pointerdown', 520, 530, extra).defaultPrevented).toBe(false);
    }
    entry.setEnabled(false);
    pointer(entry.canvas, 'pointerdown');
    expect(entry.selections).toEqual([]);
    expect(entry.controls.enabled).toBe(true);
    expect(entry.canvas.capturesStarted).toBe(0);
  });

  test('consumes an accepted pointer before orbit and selection bubble listeners', () => {
    const entry = fixture();
    let orbitStarts = 0;
    entry.canvas.addEventListener('pointerdown', () => { orbitStarts++; });
    expect(pointer(entry.canvas, 'pointerdown').defaultPrevented).toBe(true);
    expect(orbitStarts).toBe(0);
    entry.drag.cancel();
    pointer(entry.canvas, 'pointerdown', 520, 530, { shiftKey: true });
    expect(orbitStarts).toBe(1);
  });

  test('never drags architecture or lights and respects visible mesh occlusion', () => {
    for (const id of ['test-floor', 'light-test']) {
      const entry = fixture();
      const blocker = new Mesh(new BoxGeometry(2, 1, 1), new MeshBasicMaterial());
      blocker.position.set(0, 3, 0);
      blocker.userData.objectId = id;
      entry.pickables.push(blocker);
      pointer(entry.canvas, 'pointerdown');
      expect(entry.selections).toEqual([]);
      expect(entry.canvas.capturesStarted).toBe(0);
      blocker.visible = false;
      pointer(entry.canvas, 'pointerdown');
      expect(entry.selections).toEqual([entry.object.id]);
    }
  });

  test('does not pick furniture hidden by an ancestor', () => {
    const entry = fixture();
    entry.group.visible = false;
    pointer(entry.canvas, 'pointerdown');
    expect(entry.selections).toEqual([]);
  });

  test('a second pointer cancels without capturing it and restores disabled controls', () => {
    const entry = fixture();
    entry.controls.enabled = false;
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 620, 530);
    pointer(entry.view, 'pointerdown', 620, 530, { pointerId: 2, isPrimary: false });
    expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
    expect(entry.controls.enabled).toBe(false);
    expect(entry.canvas.hasPointerCapture(2)).toBe(false);
    pointer(entry.view, 'pointerup');
    expect(entry.batches).toHaveLength(0);
  });

  test('keeps real orbit controls stable until every cancelled touch ends', () => {
    const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    const controls = new OrbitControls(camera);
    const entry = fixture(camera, controls);
    controls.connect(entry.canvas as unknown as HTMLElement);
    const position = camera.position.clone();
    const rotation = camera.quaternion.clone();
    const touch = { pointerType: 'touch' };
    try {
      canvasPointer(entry.canvas, 'pointerdown', 520, 530, touch);
      canvasPointer(entry.canvas, 'pointermove', 620, 530, touch);
      canvasPointer(entry.canvas, 'pointerdown', 820, 830, { ...touch, pointerId: 2, isPrimary: false });
      expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
      canvasPointer(entry.canvas, 'pointermove', 621, 530, touch);
      expect(camera.position.toArray()).toEqual(position.toArray());
      expect(camera.quaternion.toArray()).toEqual(rotation.toArray());
      canvasPointer(entry.canvas, 'pointerdown', 920, 930, { ...touch, pointerId: 3, isPrimary: false });
      canvasPointer(entry.canvas, 'pointerup', 820, 830, { ...touch, pointerId: 2, isPrimary: false });
      canvasPointer(entry.canvas, 'pointermove', 640, 550, touch);
      canvasPointer(entry.canvas, 'pointercancel', 920, 930, { ...touch, pointerId: 3, isPrimary: false });
      canvasPointer(entry.canvas, 'pointerup', 640, 550, touch);
      expect(camera.position.toArray()).toEqual(position.toArray());
      expect(camera.quaternion.toArray()).toEqual(rotation.toArray());
      expect(entry.batches).toHaveLength(0);
      expect(entry.canvas.captures.size).toBe(0);

      canvasPointer(entry.canvas, 'pointerdown', 520, 530, { ...touch, pointerId: 4 });
      canvasPointer(entry.canvas, 'pointermove', 620, 530, { ...touch, pointerId: 4 });
      canvasPointer(entry.canvas, 'pointerup', 620, 530, { ...touch, pointerId: 4 });
      expect(entry.batches).toHaveLength(1);
      expect(entry.states).toEqual([true, false, true, false]);
      canvasPointer(entry.canvas, 'pointerdown', 920, 930, { ...touch, pointerId: 5 });
      canvasPointer(entry.canvas, 'pointermove', 930, 940, { ...touch, pointerId: 5 });
      canvasPointer(entry.canvas, 'pointerup', 930, 940, { ...touch, pointerId: 5 });
      expect(camera.position.distanceTo(position)).toBeGreaterThan(0);
    } finally {
      controls.dispose();
    }
  });

  for (const terminal of ['blur', 'dispose']) {
    test(`${terminal} clears cancelled touches for the next gesture`, () => {
      const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
      const controls = new OrbitControls(camera);
      const entry = fixture(camera, controls);
      controls.connect(entry.canvas as unknown as HTMLElement);
      const position = camera.position.clone();
      const touch = { pointerType: 'touch' };
      try {
        canvasPointer(entry.canvas, 'pointerdown', 520, 530, touch);
        canvasPointer(entry.canvas, 'pointermove', 620, 530, touch);
        canvasPointer(entry.canvas, 'pointerdown', 820, 830, { ...touch, pointerId: 2, isPrimary: false });
        if (terminal === 'blur') { entry.view.dispatchEvent(new Event('blur')); }
        else { entry.drag.dispose(); }
        canvasPointer(entry.canvas, 'pointerdown', 520, 530, { ...touch, pointerId: 3 });
        canvasPointer(entry.canvas, 'pointermove', 620, 530, { ...touch, pointerId: 3 });
        canvasPointer(entry.canvas, 'pointerup', 620, 530, { ...touch, pointerId: 3 });
        expect(entry.controls.enabled).toBe(true);
        if (terminal === 'blur') {
          expect(entry.batches).toHaveLength(1);
          expect(camera.position.toArray()).toEqual(position.toArray());
        } else {
          expect(entry.batches).toHaveLength(0);
          expect(camera.position.distanceTo(position)).toBeGreaterThan(0);
        }
      } finally {
        controls.dispose();
      }
    });
  }

  test('blocks wheel events only while a gesture is active and cleans up idempotently', () => {
    const entry = fixture();
    const before = new Event('wheel', { cancelable: true });
    entry.canvas.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(false);
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointermove', 620, 530);
    const during = new Event('wheel', { cancelable: true });
    entry.canvas.dispatchEvent(during);
    expect(during.defaultPrevented).toBe(true);
    entry.drag.dispose();
    entry.drag.dispose();
    expect(entry.states).toEqual([true, false]);
    expect(entry.group.position.toArray()).toEqual([...entry.object.position]);
    expect(entry.controls.enabled).toBe(true);
    pointer(entry.canvas, 'pointerdown');
    pointer(entry.view, 'pointerup');
    expect(entry.selections).toHaveLength(1);
    expect(entry.batches).toHaveLength(0);
  });
});
