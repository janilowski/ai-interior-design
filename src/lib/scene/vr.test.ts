import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { DoubleSide, Group, Line, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene as ThreeScene, type Object3D, type WebGLRenderer } from 'three';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene, SceneObject } from '#lib/model-types.js';
import { createProject, type Project } from '#lib/project.js';
import { VrController, type VrError, type VrStatus } from './vr.js';
import { WalkArea } from './walk.js';

type Controller = ReturnType<WebGLRenderer['xr']['getController']>;
const INPUT_SOURCE: XRInputSource = {
  handedness: 'right', targetRayMode: 'tracked-pointer', profiles: [],
  targetRaySpace: {} as XRSpace
};
const source = sourceData as unknown as Scene;
const room = source.rooms.find((entry) => entry.sourceCode === '011')!;
const originalFloor = source.objects.find((entry) => entry.id === room.floorObjectId)!;
const floorObject: SceneObject = {
  ...originalFloor, id: 'test-floor', enabled: true, collision: false, roomIds: ['test'],
  geometry: { type: 'extrudedPolygon', outer: [[-4, -4], [4, -4], [4, 4], [-4, 4]], holes: [], baseY: -0.12, height: 0.12 },
  transform: { position: [0, 0, 0], rotationY: 0, scale: [1, 1, 1] }
};
const testSource: Scene = {
  ...source,
  objects: [floorObject],
  rooms: [{ ...room, id: 'room-test', sourceCode: 'test', floorObjectId: floorObject.id, labelPosition: [-2, 0, 0] }]
};

class FakeSession extends EventTarget {
  visibilityState: XRVisibilityState = 'visible';
  inputSources: XRInputSource[] = [];
  endCalls = 0;

  async end(): Promise<void> {
    this.endCalls++;
    this.dispatchEvent(new Event('end'));
  }
}

class FakeManager {
  enabled = false;
  referenceType: XRReferenceSpaceType | undefined;
  framebufferScale: number | undefined;
  foveation: number | undefined;
  session: XRSession | undefined;
  viewerPosition = { x: 0, y: 1.7, z: 0 };
  tracking = true;
  failSession = false;
  readonly controllers = [new Group(), new Group()] as unknown as Controller[];

  getController(index: number): Controller { return this.controllers[index]!; }
  setReferenceSpaceType(type: XRReferenceSpaceType): void { this.referenceType = type; }
  setFramebufferScaleFactor(value: number): void { this.framebufferScale = value; }
  setFoveation(value: number): void { this.foveation = value; }
  async setSession(session: XRSession): Promise<void> {
    this.session = session;
    if (this.failSession) { throw new Error('Renderer setup failed'); }
  }
  getReferenceSpace(): XRReferenceSpace { return {} as XRReferenceSpace; }
  getFrame(): XRFrame {
    return {
      getViewerPose: () => this.tracking ? { transform: { position: this.viewerPosition } } : null
    } as unknown as XRFrame;
  }
}

const activeFixtures: { controller: VrController; pickables: Object3D[] }[] = [];

function fixture(options: { request?: () => Promise<XRSession>; secure?: boolean; supported?: boolean; xrEnabled?: boolean } = {}) {
  const manager = new FakeManager();
  manager.enabled = options.xrEnabled ?? false;
  const session = new FakeSession();
  const requestCalls: { mode: XRSessionMode; options: XRSessionInit | undefined }[] = [];
  const system = {
    isSessionSupported: async () => options.supported ?? true,
    requestSession: (mode: XRSessionMode, sessionOptions?: XRSessionInit) => {
      requestCalls.push({ mode, options: sessionOptions });
      return options.request?.() ?? Promise.resolve(session as unknown as XRSession);
    }
  } as unknown as XRSystem;
  const scene = new ThreeScene();
  const parent = new Group();
  const camera = new PerspectiveCamera(47, 1.6, 0.1, 100);
  camera.position.set(4, 5, 6);
  camera.rotation.set(0.1, 0.5, 0.2);
  camera.zoom = 1.3;
  camera.updateProjectionMatrix();
  parent.add(camera);
  scene.add(parent);
  const project: Project = { ...createProject(testSource), objects: [] };
  const pickables: Object3D[] = [];
  const statuses: VrStatus[] = [];
  const errors: VrError[] = [];
  const controller = new VrController(
    { xr: manager } as unknown as WebGLRenderer, scene, camera, new WalkArea(testSource, 2.2),
    () => project, () => pickables, (status) => statuses.push(status), (error) => errors.push(error), system, options.secure ?? true
  );
  const result = { controller, manager, session, scene, parent, camera, project, pickables, statuses, errors, requestCalls };
  activeFixtures.push(result);
  return result;
}

function floorMesh(): Mesh {
  const floor = new Mesh(new PlaneGeometry(8, 8), new MeshBasicMaterial({ side: DoubleSide }));
  floor.rotation.x = -Math.PI / 2;
  floor.userData.category = 'floors';
  return floor;
}

afterEach(() => {
  for (const entry of activeFixtures.splice(0)) {
    entry.controller.dispose();
    for (const object of entry.pickables) {
      object.traverse((child) => {
        if (child instanceof Mesh) {
          child.geometry.dispose();
          for (const material of Array.isArray(child.material) ? child.material : [child.material]) { material.dispose(); }
        }
      });
    }
  }
});

describe('VR session lifecycle', () => {
  test('checks secure context and device support without requesting a session', async () => {
    const insecure = fixture({ secure: false });
    await insecure.controller.checkSupport();
    expect(insecure.statuses).toEqual(['insecure']);
    expect(insecure.requestCalls).toHaveLength(0);
    const unsupported = fixture({ supported: false });
    await unsupported.controller.checkSupport();
    expect(unsupported.statuses).toEqual(['unsupported']);
    const supported = fixture();
    await supported.controller.checkSupport();
    expect(supported.statuses).toEqual(['ready']);
  });

  test('requests local-floor synchronously and ignores a duplicate pending enter', async () => {
    let grant: (session: XRSession) => void = () => {};
    const pending = new Promise<XRSession>((resolve) => { grant = resolve; });
    const entry = fixture({ request: () => pending });
    const entering = entry.controller.enter('test');
    expect(entry.requestCalls).toEqual([{ mode: 'immersive-vr', options: { requiredFeatures: ['local-floor'] } }]);
    await entry.controller.enter('test');
    expect(entry.requestCalls).toHaveLength(1);
    grant(entry.session as unknown as XRSession);
    await entering;
    expect(entry.statuses).toEqual(['entering', 'active']);
    expect(entry.manager.referenceType).toBe('local-floor');
    expect(entry.manager.framebufferScale).toBe(0.75);
    expect(entry.manager.foveation).toBe(1);
    expect(entry.manager.enabled).toBe(true);
  });

  test('restores camera parent, pose and projection on session end', async () => {
    const entry = fixture({ xrEnabled: true });
    const position = entry.camera.position.clone();
    const quaternion = entry.camera.quaternion.clone();
    const projection = entry.camera.projectionMatrix.clone();
    await entry.controller.enter('test');
    expect(entry.camera.parent).not.toBe(entry.parent);
    expect(entry.camera.position.toArray()).toEqual([0, 0, 0]);
    entry.camera.position.set(8, 8, 8);
    entry.camera.rotation.set(1, 2, 3);
    entry.camera.fov = 90;
    entry.camera.aspect = 2;
    entry.camera.zoom = 2;
    await entry.session.end();
    expect(entry.camera.parent).toBe(entry.parent);
    expect(entry.camera.position.equals(position)).toBe(true);
    expect(entry.camera.quaternion.equals(quaternion)).toBe(true);
    expect(entry.camera.fov).toBe(47);
    expect(entry.camera.aspect).toBe(1.6);
    expect(entry.camera.zoom).toBe(1.3);
    expect(entry.camera.projectionMatrix.equals(projection)).toBe(true);
    expect(entry.manager.enabled).toBe(true);
    expect(entry.statuses).toEqual(['entering', 'active', 'ready']);
    expect(entry.scene.children).toEqual([entry.parent]);
  });

  test('restores an originally unparented camera and disabled XR renderer', async () => {
    const entry = fixture();
    entry.camera.removeFromParent();
    const originalPosition = entry.camera.position.clone();
    await entry.controller.enter('test');
    await entry.controller.exit();
    expect(entry.camera.parent).toBeNull();
    expect(entry.camera.position.equals(originalPosition)).toBe(true);
    expect(entry.manager.enabled).toBe(false);
  });

  test('an old exit completion does not tear down a newer active session', async () => {
    const sessions: XRSession[] = [];
    const entry = fixture({ request: () => Promise.resolve(sessions.shift()!) });
    const second = new FakeSession();
    sessions.push(entry.session as unknown as XRSession, second as unknown as XRSession);
    let finishFirstEnd: () => void = () => {};
    const firstEnded = new Promise<void>((resolve) => { finishFirstEnd = resolve; });
    entry.session.end = async () => {
      entry.session.endCalls++;
      entry.session.dispatchEvent(new Event('end'));
      await firstEnded;
    };
    await entry.controller.enter('test');
    const exiting = entry.controller.exit();
    await entry.controller.enter('test');
    const secondRig = entry.camera.parent;
    expect(secondRig).not.toBe(entry.parent);

    finishFirstEnd();
    await exiting;
    expect(entry.camera.parent === secondRig).toBe(true);
    expect(entry.statuses).toEqual(['entering', 'active', 'ready', 'entering', 'active']);
    expect(second.endCalls).toBe(0);
    await entry.controller.exit();
    expect(second.endCalls).toBe(1);
  });

  test('disposes controllers, markers, resources and event listeners', async () => {
    const entry = fixture();
    const sessionRemove = spyOn(entry.session, 'removeEventListener');
    const controllerRemoves = entry.manager.controllers.map((controller) => spyOn(controller, 'removeEventListener'));
    await entry.controller.enter('test');
    const line = entry.manager.controllers[0]!.children.find((child) => child instanceof Line) as Line;
    const marker = entry.scene.children.find((child) => child instanceof Mesh) as Mesh;
    const disposed: string[] = [];
    line.geometry.addEventListener('dispose', () => disposed.push('line-geometry'));
    const lineMaterial = Array.isArray(line.material) ? line.material[0]! : line.material;
    lineMaterial.addEventListener('dispose', () => disposed.push('line-material'));
    marker.geometry.addEventListener('dispose', () => disposed.push('marker-geometry'));
    const markerMaterial = Array.isArray(marker.material) ? marker.material[0]! : marker.material;
    markerMaterial.addEventListener('dispose', () => disposed.push('marker-material'));
    entry.controller.dispose();
    expect(entry.session.endCalls).toBe(1);
    expect(entry.camera.parent).toBe(entry.parent);
    expect(entry.scene.children).toEqual([entry.parent]);
    expect(disposed.sort()).toEqual(['line-geometry', 'line-material', 'marker-geometry', 'marker-material']);
    expect(sessionRemove.mock.calls.some(([type]) => type === 'end')).toBe(true);
    for (const [index, remove] of controllerRemoves.entries()) {
      expect(remove.mock.calls.map(([type]) => type)).toEqual(['selectstart', 'selectend']);
      expect(entry.manager.controllers[index]!.parent).toBeNull();
      expect(entry.manager.controllers[index]!.children).toHaveLength(0);
    }
    expect(entry.statuses).toEqual(['entering', 'active']);
  });

  test('ends a session granted after disposal without attaching the camera', async () => {
    let grant: (session: XRSession) => void = () => {};
    const pending = new Promise<XRSession>((resolve) => { grant = resolve; });
    const entry = fixture({ request: () => pending });
    const entering = entry.controller.enter('test');
    entry.controller.dispose();
    grant(entry.session as unknown as XRSession);
    await entering;
    expect(entry.session.endCalls).toBe(1);
    expect(entry.camera.parent).toBe(entry.parent);
    expect(entry.scene.children).toEqual([entry.parent]);
    expect(entry.statuses).toEqual(['entering']);
  });

  test('disposal is idempotent and releases each GPU resource once', async () => {
    const entry = fixture();
    await entry.controller.enter('test');
    const line = entry.manager.controllers[0]!.children.find((child) => child instanceof Line) as Line;
    const marker = entry.scene.children.find((child) => child instanceof Mesh) as Mesh;
    const lineDispose = spyOn(line.geometry, 'dispose');
    const markerDispose = spyOn(marker.geometry, 'dispose');
    entry.controller.dispose();
    entry.controller.dispose();
    expect(lineDispose).toHaveBeenCalledTimes(1);
    expect(markerDispose).toHaveBeenCalledTimes(1);
    expect(entry.session.endCalls).toBe(1);
  });

  test('disposal during renderer setup prevents a late active status', async () => {
    const entry = fixture();
    let finishSetup: () => void = () => {};
    entry.manager.setSession = () => new Promise<void>((resolve) => { finishSetup = resolve; });
    const entering = entry.controller.enter('test');
    await Promise.resolve();
    entry.controller.dispose();
    expect(entry.session.endCalls).toBe(1);
    expect(entry.camera.parent).toBe(entry.parent);
    finishSetup();
    await entering;
    expect(entry.statuses).toEqual(['entering']);
    expect(entry.manager.enabled).toBe(false);
  });

  test('cleans up after renderer setup fails and reports a start error', async () => {
    const entry = fixture();
    entry.manager.failSession = true;
    await entry.controller.enter('test');
    expect(entry.errors).toEqual(['start']);
    expect(entry.session.endCalls).toBe(1);
    expect(entry.camera.parent).toBe(entry.parent);
    expect(entry.manager.enabled).toBe(false);
    expect(entry.scene.children).toEqual([entry.parent]);
    expect(entry.statuses).not.toContain('active');
    expect(entry.statuses.at(-1)).toBe('ready');
  });

  test('maps denied permission and missing floor support without changing the camera', async () => {
    for (const [name, expected] of [['NotAllowedError', 'permission'], ['NotSupportedError', 'floor']] as const) {
      const entry = fixture({ request: () => Promise.reject(new DOMException('Denied', name)) });
      await entry.controller.enter('test');
      expect(entry.errors).toEqual([expected]);
      expect(entry.camera.parent).toBe(entry.parent);
      expect(entry.statuses.at(-1)).toBe('ready');
    }
  });

  test('refuses an excluded room before requesting permission', async () => {
    const entry = fixture();
    await entry.controller.enter('unknown');
    expect(entry.errors).toEqual(['room']);
    expect(entry.requestCalls).toHaveLength(0);
  });

  test('leaves the session after invalid tracked coordinates', async () => {
    const entry = fixture();
    await entry.controller.enter('test');
    entry.manager.viewerPosition.x = NaN;
    entry.controller.update();
    await Promise.resolve();
    expect(entry.errors).toEqual(['tracking']);
    expect(entry.session.endCalls).toBe(1);
    expect(entry.camera.parent).toBe(entry.parent);
  });

  test('snap-turns only on a new right-hand stick press', async () => {
    const entry = fixture();
    await entry.controller.enter('test');
    const axes = [0, 0, 1, 0];
    entry.session.inputSources = [{ handedness: 'right', gamepad: { mapping: 'xr-standard', axes } } as unknown as XRInputSource];
    entry.controller.update();
    expect(entry.camera.parent!.rotation.y).toBeCloseTo(-Math.PI / 6);
    entry.controller.update();
    expect(entry.camera.parent!.rotation.y).toBeCloseTo(-Math.PI / 6);
    axes[2] = 0;
    entry.controller.update();
    axes[2] = -1;
    entry.controller.update();
    expect(entry.camera.parent!.rotation.y).toBeCloseTo(0);
    entry.session.inputSources = [{ handedness: 'left', gamepad: { mapping: 'xr-standard', axes } } as unknown as XRInputSource];
    entry.controller.update();
    expect(entry.camera.parent!.rotation.y).toBeCloseTo(0);
  });
});

describe('VR teleport ray', () => {
  test('does not aim or teleport before the first valid headset pose', async () => {
    const entry = fixture();
    const floor = floorMesh();
    entry.scene.add(floor);
    entry.pickables.push(floor);
    await entry.controller.enter('test');
    const controller = entry.manager.controllers[0]!;
    controller.position.set(0, 1.6, 0);
    controller.rotation.x = -Math.PI / 4;
    entry.scene.updateMatrixWorld(true);
    const line = controller.children.find((child) => child instanceof Line)!;
    controller.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
    expect(line.visible).toBe(false);
    controller.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
    expect(entry.camera.parent!.position.toArray()).toEqual([-2, 0, 0]);
  });

  test('teleports to a visible floor on select release', async () => {
    const entry = fixture();
    const floor = floorMesh();
    entry.scene.add(floor);
    entry.pickables.push(floor);
    await entry.controller.enter('test');
    const controller = entry.manager.controllers[0]!;
    controller.position.set(0, 1.6, 0);
    controller.rotation.x = -Math.PI / 4;
    entry.scene.updateMatrixWorld(true);
    entry.controller.update();
    controller.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
    entry.controller.update();
    const rig = entry.camera.parent!;
    expect(rig.position.z).toBe(0);
    controller.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
    expect(rig.position.x).toBeCloseTo(-2);
    expect(rig.position.z).toBeCloseTo(-1.6);
    expect(rig.position.y).toBe(0);
  });

  test('the nearest wall or furnishing blocks the floor behind it', async () => {
    for (const category of ['walls', 'furniture']) {
      const entry = fixture();
      const floor = floorMesh();
      const obstruction = new Mesh(new PlaneGeometry(3, 3), new MeshBasicMaterial({ side: DoubleSide }));
      obstruction.position.set(-2, 1.5, -0.6);
      obstruction.userData.category = category;
      entry.scene.add(floor, obstruction);
      entry.pickables.push(floor, obstruction);
      await entry.controller.enter('test');
      const controller = entry.manager.controllers[0]!;
      controller.position.set(0, 1.6, 0);
      controller.rotation.x = -Math.PI / 4;
      entry.scene.updateMatrixWorld(true);
      entry.controller.update();
      controller.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
      entry.controller.update();
      controller.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
      expect(entry.camera.parent!.position.toArray()).toEqual([-2, 0, 0]);
    }
  });

  test('hidden ceiling meshes do not block the floor behind them', async () => {
    const entry = fixture();
    const floor = floorMesh();
    const ceiling = new Mesh(new PlaneGeometry(3, 3), new MeshBasicMaterial({ side: DoubleSide }));
    ceiling.position.set(-2, 1.5, -0.6);
    ceiling.userData.category = 'ceilings';
    ceiling.visible = false;
    entry.scene.add(floor, ceiling);
    entry.pickables.push(floor, ceiling);
    await entry.controller.enter('test');
    const controller = entry.manager.controllers[0]!;
    controller.position.set(0, 1.6, 0);
    controller.rotation.x = -Math.PI / 4;
    entry.scene.updateMatrixWorld(true);
    entry.controller.update();
    controller.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
    entry.controller.update();
    controller.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
    expect(entry.camera.parent!.position.z).toBeCloseTo(-1.6);
  });

  test('switching aiming controllers hides the previous controller ray', async () => {
    const entry = fixture();
    await entry.controller.enter('test');
    entry.controller.update();
    const [first, second] = entry.manager.controllers;
    const firstLine = first!.children.find((child) => child instanceof Line)!;
    const secondLine = second!.children.find((child) => child instanceof Line)!;
    first!.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
    expect(firstLine.visible).toBe(true);
    second!.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
    expect(firstLine.visible).toBe(false);
    expect(secondLine.visible).toBe(true);
    first!.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
    expect(firstLine.visible).toBe(false);
    expect(secondLine.visible).toBe(true);
    second!.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
    expect(secondLine.visible).toBe(false);
  });

  test('lost tracking cancels aiming before select release', async () => {
    const entry = fixture();
    const floor = floorMesh();
    entry.scene.add(floor);
    entry.pickables.push(floor);
    await entry.controller.enter('test');
    const controller = entry.manager.controllers[0]!;
    controller.position.set(0, 1.6, 0);
    controller.rotation.x = -Math.PI / 4;
    entry.scene.updateMatrixWorld(true);
    entry.controller.update();
    controller.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
    entry.controller.update();
    const line = controller.children.find((child) => child instanceof Line)!;
    const marker = entry.scene.children.find((child) => child instanceof Mesh && child !== floor)!;
    expect(line.visible).toBe(true);
    expect(marker.visible).toBe(true);
    entry.manager.tracking = false;
    entry.controller.update();
    controller.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
    expect(entry.camera.parent!.position.toArray()).toEqual([-2, 0, 0]);
    expect(line.visible).toBe(false);
    expect(marker.visible).toBe(false);
  });

  test('a hidden session cancels aiming before select release', async () => {
    const entry = fixture();
    const floor = floorMesh();
    entry.scene.add(floor);
    entry.pickables.push(floor);
    await entry.controller.enter('test');
    const controller = entry.manager.controllers[0]!;
    controller.position.set(0, 1.6, 0);
    controller.rotation.x = -Math.PI / 4;
    entry.scene.updateMatrixWorld(true);
    entry.controller.update();
    controller.dispatchEvent({ type: 'selectstart', data: INPUT_SOURCE });
    entry.controller.update();
    const line = controller.children.find((child) => child instanceof Line)!;
    const marker = entry.scene.children.find((child) => child instanceof Mesh && child !== floor)!;
    expect(marker.visible).toBe(true);
    entry.session.visibilityState = 'hidden';
    entry.controller.update();
    controller.dispatchEvent({ type: 'selectend', data: INPUT_SOURCE });
    expect(entry.camera.parent!.position.toArray()).toEqual([-2, 0, 0]);
    expect(line.visible).toBe(false);
    expect(marker.visible).toBe(false);
  });
});
