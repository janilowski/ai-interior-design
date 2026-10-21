import {
  CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PointLight, SphereGeometry, SpotLight, Vector3, type WebGLRenderer
} from 'three';
import type { DesignLight } from '#lib/lights.js';
import type { RenderQuality } from './lighting.js';

export const LOCAL_SHADOW_LIMIT = 2;
export const LOCAL_SHADOW_MAP_SIZE = 512;
const FIXTURE_SEGMENTS = 12;
const SPOT_PENUMBRA = 0.35;
const SHADOW_NEAR = 0.1;
const DOWN = new Vector3(0, -1, 0);
const INACTIVE_COLOR = '#6b6d68';

interface Fixture {
  data: DesignLight;
  group: Group;
  housing: Group;
  light: SpotLight | PointLight;
  material: MeshBasicMaterial;
}

/** Shared low-poly fixtures and a fixed shadow budget keep additions inexpensive. */
export class LocalLights {
  readonly group = new Group();
  private readonly fixtures = new Map<string, Fixture>();
  private readonly cylinder = new CylinderGeometry(1, 1, 1, FIXTURE_SEGMENTS);
  private readonly sphere = new SphereGeometry(1, FIXTURE_SEGMENTS, 8);
  private readonly housingMaterial = new MeshStandardMaterial({ color: '#525650', roughness: 0.4, metalness: 0.65 });
  private readonly direction = new Vector3();

  constructor(private readonly renderer: WebGLRenderer) {}

  update(lights: readonly DesignLight[], quality: RenderQuality): void {
    const ids = new Set(lights.map((light) => light.id));
    for (const [id, fixture] of this.fixtures) {
      if (!ids.has(id)) {
        this.removeFixture(fixture);
        this.fixtures.delete(id);
      }
    }

    let shadowCount = 0;
    for (const data of lights) {
      let fixture = this.fixtures.get(data.id);
      if (fixture && fixture.data.kind !== data.kind) {
        this.removeFixture(fixture);
        this.fixtures.delete(data.id);
        fixture = undefined;
      }
      if (!fixture) {
        fixture = this.createFixture(data);
        this.fixtures.set(data.id, fixture);
        this.group.add(fixture.group);
      }

      const previous = fixture.data;
      const projectionChanged = previous.range !== data.range || previous.angle !== data.angle
        || previous.position.some((value, index) => value !== data.position[index])
        || previous.target.some((value, index) => value !== data.target[index]);
      const light = fixture.light;
      fixture.group.position.set(...data.position);
      fixture.material.color.set(data.enabled && data.power > 0 ? data.color : INACTIVE_COLOR);
      light.color.set(data.color);
      light.power = data.power;
      light.distance = data.range;
      light.visible = data.enabled && data.power > 0;

      if (light instanceof SpotLight) {
        light.angle = data.angle;
        light.target.position.set(...data.target).sub(fixture.group.position);
        this.direction.copy(light.target.position).normalize();
        fixture.housing.quaternion.setFromUnitVectors(DOWN, this.direction);
        light.shadow.camera.far = data.range;
        light.shadow.camera.updateProjectionMatrix();
      }

      const castShadow = light instanceof SpotLight && light.visible && quality === 'balanced' && shadowCount < LOCAL_SHADOW_LIMIT;
      if (castShadow) {
        shadowCount += 1;
      }
      if (light.castShadow && !castShadow) {
        light.shadow.dispose();
        // Three does not clear disposed targets; null makes re-enabling allocate safely.
        light.shadow.map = null;
        light.shadow.mapPass = null;
      }
      if (castShadow && (!light.castShadow || projectionChanged)) {
        light.shadow.needsUpdate = true;
        this.renderer.shadowMap.needsUpdate = true;
      }
      light.castShadow = castShadow;
      fixture.data = data;
    }
  }

  /** Occluder edits invalidate maps; orbiting or editing colour does not. */
  invalidateShadows(): void {
    for (const fixture of this.fixtures.values()) {
      if (fixture.light.castShadow) {
        fixture.light.shadow.needsUpdate = true;
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const fixture of this.fixtures.values()) {
      this.removeFixture(fixture);
    }
    this.fixtures.clear();
    this.cylinder.dispose();
    this.sphere.dispose();
    this.housingMaterial.dispose();
    this.group.removeFromParent();
  }

  private createFixture(data: DesignLight): Fixture {
    const group = new Group();
    const housing = new Group();
    const material = new MeshBasicMaterial({ color: data.color });
    group.userData.objectId = data.id;
    group.add(housing);
    const body = new Mesh(this.cylinder, this.housingMaterial);
    const diffuser = new Mesh(data.kind === 'point' ? this.sphere : this.cylinder, material);
    if (data.kind === 'ceiling') {
      body.scale.set(0.2, 0.06, 0.2);
      body.position.y = 0.04;
      diffuser.scale.set(0.17, 0.01, 0.17);
    } else if (data.kind === 'spot') {
      body.scale.set(0.075, 0.18, 0.075);
      body.position.y = 0.09;
      diffuser.scale.set(0.06, 0.01, 0.06);
    } else {
      body.scale.set(0.04, 0.08, 0.04);
      body.position.y = 0.14;
      diffuser.scale.setScalar(0.1);
    }
    for (const mesh of [body, diffuser]) {
      mesh.userData.objectId = data.id;
      // Fixtures never shadow their own emitter, nor add more shadow draw calls.
      mesh.castShadow = false;
      housing.add(mesh);
    }

    const light = data.kind === 'point' ? new PointLight() : new SpotLight();
    light.position.set(0, 0, 0);
    light.shadow.autoUpdate = false;
    if (light instanceof SpotLight) {
      light.penumbra = SPOT_PENUMBRA;
      light.shadow.mapSize.set(LOCAL_SHADOW_MAP_SIZE, LOCAL_SHADOW_MAP_SIZE);
      light.shadow.camera.near = SHADOW_NEAR;
      light.shadow.normalBias = 0.012;
      light.shadow.bias = -0.00015;
      group.add(light.target);
    }
    group.add(light);
    return { data, group, housing, light, material };
  }

  private removeFixture(fixture: Fixture): void {
    this.group.remove(fixture.group);
    fixture.light.dispose();
    fixture.material.dispose();
    fixture.group.clear();
  }
}
