import {
  AmbientLight, Box3, DirectionalLight, Group, HemisphereLight, PMREMGenerator,
  Scene, Vector3, WebGLRenderer, type WebGLRenderTarget
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type RenderQuality = 'balanced' | 'economy';

export const SHADOW_MAP_SIZE = 1024;
const ENVIRONMENT_SIZE = 128;
const SHADOW_PADDING = 0.8;
const SUN_DIRECTION = new Vector3(-0.5, 1, 0.65).normalize();
const TONE_MAPPING_EXPOSURE = 1.05;
const SUN_INTENSITY = 2.4;
const ENVIRONMENT_INTENSITY = 0.4;
const AMBIENT_INTENSITY: Record<RenderQuality, number> = { balanced: 0.1, economy: 0.3 };
const HEMISPHERE_INTENSITY: Record<RenderQuality, number> = { balanced: 0.55, economy: 0.85 };

/** Fit all source geometry, rather than clipping shadows to the selected room. */
export function fitSunlight(light: DirectionalLight, bounds: Box3): void {
  if (bounds.isEmpty()) {
    return;
  }

  const center = bounds.getCenter(new Vector3());
  const distance = bounds.getSize(new Vector3()).length() + SHADOW_PADDING;
  light.position.copy(center).addScaledVector(SUN_DIRECTION, distance);
  light.target.position.copy(center);
  light.updateWorldMatrix(true, false);
  light.target.updateWorldMatrix(true, false);
  light.shadow.updateMatrices(light);

  const lightBounds = new Box3();
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        lightBounds.expandByPoint(new Vector3(x, y, z).applyMatrix4(light.shadow.camera.matrixWorldInverse));
      }
    }
  }

  const camera = light.shadow.camera;
  camera.left = lightBounds.min.x - SHADOW_PADDING;
  camera.right = lightBounds.max.x + SHADOW_PADDING;
  camera.bottom = lightBounds.min.y - SHADOW_PADDING;
  camera.top = lightBounds.max.y + SHADOW_PADDING;
  camera.near = Math.max(0.1, -lightBounds.max.z - SHADOW_PADDING);
  camera.far = -lightBounds.min.z + SHADOW_PADDING;
  camera.updateProjectionMatrix();
  light.shadow.updateMatrices(light);
  light.shadow.needsUpdate = true;
}

/** Own one cached shadow and one small, local PBR environment per viewport. */
export class SceneLighting {
  private readonly lights = new Group();
  private readonly ambient = new AmbientLight('#ffffff', 0.1);
  private readonly hemisphere = new HemisphereLight('#ffffff', '#a3b4a6', 0.55);
  private readonly sun = new DirectionalLight('#fff3db', SUN_INTENSITY);
  private readonly previousEnvironment;
  private readonly previousEnvironmentIntensity: number;
  private readonly previousExposure: number;
  private readonly previousShadowAutoUpdate: boolean;
  private environment: WebGLRenderTarget | undefined;
  private quality: RenderQuality | undefined;
  private daylight = 1;

  constructor(private readonly renderer: WebGLRenderer, private readonly scene: Scene, bounds: Box3) {
    this.previousEnvironment = scene.environment;
    this.previousEnvironmentIntensity = scene.environmentIntensity;
    this.previousExposure = renderer.toneMappingExposure;
    this.previousShadowAutoUpdate = renderer.shadowMap.autoUpdate;
    this.sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.normalBias = 0.018;
    this.sun.shadow.bias = -0.00015;
    this.sun.shadow.intensity = 0.8;
    this.lights.add(this.ambient, this.hemisphere, this.sun, this.sun.target);
    scene.add(this.lights);
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMappingExposure = TONE_MAPPING_EXPOSURE;
    fitSunlight(this.sun, bounds);
  }

  setQuality(quality: RenderQuality): void {
    if (quality === this.quality) {
      return;
    }
    this.quality = quality;
    if (quality === 'balanced' && !this.environment) {
      this.createEnvironment();
    }

    this.sun.castShadow = quality === 'balanced';
    this.scene.environment = quality === 'balanced' ? this.environment!.texture : null;
    this.setDaylight(this.daylight);
    this.invalidateShadows();
  }

  /** Night removes the environmental fill, not just the directional sunlight. */
  setDaylight(value: number): void {
    this.daylight = value;
    const quality = this.quality ?? 'balanced';
    this.sun.intensity = SUN_INTENSITY * value;
    this.ambient.intensity = AMBIENT_INTENSITY[quality] * value;
    this.hemisphere.intensity = HEMISPHERE_INTENSITY[quality] * value;
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY * value;
  }

  /** Camera and surface edits reuse the map; only changed occluders need this. */
  invalidateShadows(): void {
    this.sun.shadow.needsUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  restore(): void {
    this.environment?.dispose();
    this.environment = undefined;
    const quality = this.quality;
    this.quality = undefined;
    if (quality) {
      this.setQuality(quality);
    }
    this.invalidateShadows();
  }

  dispose(): void {
    this.scene.remove(this.lights);
    this.scene.environment = this.previousEnvironment;
    this.scene.environmentIntensity = this.previousEnvironmentIntensity;
    this.renderer.toneMappingExposure = this.previousExposure;
    this.renderer.shadowMap.autoUpdate = this.previousShadowAutoUpdate;
    this.sun.shadow.dispose();
    this.environment?.dispose();
    this.environment = undefined;
    this.lights.clear();
  }

  private createEnvironment(): void {
    const room = new RoomEnvironment();
    const generator = new PMREMGenerator(this.renderer);
    try {
      this.environment = generator.fromScene(room, 0.04, 0.1, 100, { size: ENVIRONMENT_SIZE });
    } finally {
      room.dispose();
      generator.dispose();
    }
  }
}
