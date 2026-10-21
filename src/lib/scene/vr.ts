import {
  BufferGeometry, Group, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial,
  PerspectiveCamera, Raycaster, RingGeometry, Vector3,
  type Object3D, type Scene, type WebGLRenderer
} from 'three';
import type { Project } from '#lib/project.js';
import { VrNavigation } from './vr-navigation.js';
import type { WalkArea } from './walk.js';

export type VrStatus = 'checking' | 'insecure' | 'unsupported' | 'ready' | 'entering' | 'active';
export type VrError = 'permission' | 'floor' | 'start' | 'room' | 'tracking';
export interface VrActions {
  enter: () => Promise<void>;
  exit: () => Promise<void>;
}

const FRAMEBUFFER_SCALE = 0.75;
const TELEPORT_RANGE = 12;
const TURN_THRESHOLD = 0.75;
const TURN_RELEASE = 0.25;
const VALID_COLOR = '#286349';
const INVALID_COLOR = '#a13a32';
type Controller = ReturnType<WebGLRenderer['xr']['getController']>;

/** WebXR owns the headset pose; the rig adds only floor translation and yaw. */
export class VrController {
  private readonly rig = new Group();
  private readonly raycaster = new Raycaster();
  private readonly direction = new Vector3();
  private readonly rotation = new Matrix4();
  private readonly marker = new Mesh(new RingGeometry(0.18, 0.22, 32), new MeshBasicMaterial({ color: VALID_COLOR }));
  private readonly lineGeometry = new BufferGeometry().setFromPoints([new Vector3(), new Vector3(0, 0, -1)]);
  private readonly lineMaterial = new LineBasicMaterial({ color: VALID_COLOR });
  private readonly controllers: { controller: Controller; line: Line; start: () => void; end: () => void }[] = [];
  private session: XRSession | undefined;
  private navigation: VrNavigation | undefined;
  private aiming: Controller | undefined;
  private target: Vector3 | undefined;
  private savedCamera: { parent: Object3D | null; position: Vector3; quaternion: PerspectiveCamera['quaternion']; fov: number; aspect: number; zoom: number } | undefined;
  private previousXrEnabled = false;
  private turnLatched = false;
  private pending = false;
  private disposed = false;
  private trackingValid = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly area: WalkArea,
    private readonly getProject: () => Project,
    private readonly getPickables: () => Object3D[],
    private readonly onstatus: (status: VrStatus) => void,
    private readonly onerror: (error: VrError) => void,
    private readonly xr: XRSystem | undefined = navigator.xr,
    private readonly secure = window.isSecureContext
  ) {
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;
    this.raycaster.far = TELEPORT_RANGE;
  }

  async checkSupport(): Promise<void> {
    if (!this.secure) { this.onstatus('insecure'); return; }
    try {
      const supported = await this.xr?.isSessionSupported('immersive-vr');
      if (!this.disposed) { this.onstatus(supported ? 'ready' : 'unsupported'); }
    } catch {
      if (!this.disposed) { this.onstatus('unsupported'); }
    }
  }

  async enter(roomCode: string): Promise<void> {
    if (this.pending || this.session || this.disposed || !this.secure || !this.xr) { return; }
    const start = this.area.start(roomCode, this.getProject().objects);
    if (!start) { this.onerror('room'); return; }
    this.pending = true;
    this.onstatus('entering');
    try {
      // Called before the first await so browser transient activation is retained.
      const session = await this.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'] });
      if (this.disposed) { await session.end(); return; }
      this.session = session;
      session.addEventListener('end', this.ended);
      this.savedCamera = {
        parent: this.camera.parent, position: this.camera.position.clone(), quaternion: this.camera.quaternion.clone(),
        fov: this.camera.fov, aspect: this.camera.aspect, zoom: this.camera.zoom
      };
      this.previousXrEnabled = this.renderer.xr.enabled;
      this.rig.add(this.camera);
      this.camera.position.set(0, 0, 0);
      this.camera.quaternion.identity();
      this.navigation = new VrNavigation(this.rig, this.area, () => this.getProject().objects, start);
      this.scene.add(this.rig, this.marker);
      this.addControllers();
      this.renderer.xr.enabled = true;
      this.renderer.xr.setReferenceSpaceType('local-floor');
      this.renderer.xr.setFramebufferScaleFactor(FRAMEBUFFER_SCALE);
      await this.renderer.xr.setSession(session);
      if (this.disposed || this.session !== session) { return; }
      this.renderer.xr.setFoveation(1);
      this.onstatus('active');
    } catch (reason) {
      await this.exit();
      if (!this.disposed) {
        const name = reason instanceof Error ? reason.name : '';
        this.onerror(name === 'NotAllowedError' || name === 'SecurityError' ? 'permission' : name === 'NotSupportedError' ? 'floor' : 'start');
      }
    } finally {
      this.pending = false;
      if (!this.session && !this.disposed) { void this.checkSupport(); }
    }
  }

  async exit(): Promise<void> {
    const session = this.session;
    if (!session) { return; }
    try { await session.end(); } catch { /* An already-ended session still needs local cleanup. */ }
    if (this.session === session) { this.ended(); }
  }

  /** Runs inside Threlte's existing XR-driven animation loop, never a second RAF. */
  update(): void {
    if (!this.session || !this.navigation) { return; }
    if (this.session.visibilityState !== 'visible') { this.cancelAim(); return; }
    const frame = this.renderer.xr.getFrame();
    const space = this.renderer.xr.getReferenceSpace();
    if (!frame || !space) { this.cancelAim(); return; }
    const pose = frame.getViewerPose(space);
    if (!pose) { this.cancelAim(); return; }
    const { x, y, z } = pose.transform.position;
    if (!this.navigation.updateHead([x, y, z])) {
      this.cancelAim();
      this.onerror('tracking');
      void this.exit();
      return;
    }
    this.trackingValid = true;
    let turn = 0;
    for (const input of this.session.inputSources) {
      if (input.handedness === 'left' || input.gamepad?.mapping !== 'xr-standard') { continue; }
      const axes = input.gamepad.axes;
      const value = axes[axes.length >= 4 ? 2 : 0] ?? 0;
      if (Math.abs(value) > Math.abs(turn)) { turn = value; }
    }
    if (Math.abs(turn) < TURN_RELEASE) { this.turnLatched = false; }
    if (!this.turnLatched && Math.abs(turn) >= TURN_THRESHOLD) {
      this.navigation.snapTurn(turn > 0 ? -1 : 1);
      this.turnLatched = true;
    }
    this.rig.updateWorldMatrix(true, true);
    if (this.aiming) { this.aim(this.aiming); }
  }

  dispose(): void {
    if (this.disposed) { return; }
    this.disposed = true;
    void this.exit();
    this.ended();
    this.marker.geometry.dispose();
    this.marker.material.dispose();
    this.lineGeometry.dispose();
    this.lineMaterial.dispose();
  }

  private addControllers(): void {
    for (const index of [0, 1]) {
      const controller = this.renderer.xr.getController(index);
      const line = new Line(this.lineGeometry, this.lineMaterial);
      line.visible = false;
      const start = () => {
        if (!this.trackingValid || this.session?.visibilityState !== 'visible') { return; }
        for (const entry of this.controllers) { entry.line.visible = false; }
        this.aiming = controller;
        line.visible = true;
      };
      const end = () => {
        line.visible = false;
        if (!this.trackingValid || this.session?.visibilityState !== 'visible') { this.cancelAim(); return; }
        if (this.aiming !== controller) { return; }
        this.aim(controller);
        if (this.target) { this.navigation?.teleport(this.target.toArray()); }
        this.aiming = undefined;
        this.marker.visible = false;
      };
      controller.addEventListener('selectstart', start);
      controller.addEventListener('selectend', end);
      controller.add(line);
      this.rig.add(controller);
      this.controllers.push({ controller, line, start, end });
    }
  }

  private aim(controller: Controller): void {
    controller.updateWorldMatrix(true, false);
    this.rotation.extractRotation(controller.matrixWorld);
    this.raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
    this.direction.set(0, 0, -1).transformDirection(this.rotation);
    this.raycaster.ray.direction.copy(this.direction);
    // The nearest wall or furnishing blocks teleportation even if a floor is behind it.
    const hit = this.raycaster.intersectObjects(this.getPickables(), true).find((item) => item.object.visible && item.object instanceof Mesh);
    this.target = undefined;
    const valid = hit?.object.userData.category === 'floors' && this.area.canStand(hit.point.x, hit.point.z, this.getProject().objects);
    if (valid && hit) { this.target = new Vector3(hit.point.x, 0, hit.point.z); }
    this.lineMaterial.color.set(valid ? VALID_COLOR : INVALID_COLOR);
    const line = this.controllers.find((item) => item.controller === controller)?.line;
    if (line) { line.scale.z = hit?.distance ?? TELEPORT_RANGE; }
    this.marker.visible = Boolean(hit?.object.userData.category === 'floors');
    if (hit) { this.marker.position.set(hit.point.x, 0.015, hit.point.z); }
    this.marker.material.color.set(valid ? VALID_COLOR : INVALID_COLOR);
  }

  private cancelAim(): void {
    this.trackingValid = false;
    this.aiming = undefined;
    this.target = undefined;
    this.marker.visible = false;
    for (const entry of this.controllers) { entry.line.visible = false; }
  }

  private readonly ended = (): void => {
    const session = this.session;
    session?.removeEventListener('end', this.ended);
    this.session = undefined;
    for (const { controller, line, start, end } of this.controllers) {
      controller.removeEventListener('selectstart', start);
      controller.removeEventListener('selectend', end);
      controller.remove(line);
      controller.removeFromParent();
    }
    this.controllers.length = 0;
    if (this.savedCamera) {
      const saved = this.savedCamera;
      if (saved.parent) { saved.parent.add(this.camera); } else { this.camera.removeFromParent(); }
      this.camera.position.copy(saved.position);
      this.camera.quaternion.copy(saved.quaternion);
      this.camera.fov = saved.fov;
      this.camera.aspect = saved.aspect;
      this.camera.zoom = saved.zoom;
      this.camera.updateProjectionMatrix();
      this.savedCamera = undefined;
      this.renderer.xr.enabled = this.previousXrEnabled;
    }
    this.navigation = undefined;
    this.cancelAim();
    this.turnLatched = false;
    this.marker.visible = false;
    this.marker.removeFromParent();
    this.rig.removeFromParent();
    if (!this.disposed && session) { this.onstatus('ready'); }
  };
}
