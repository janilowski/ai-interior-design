import { describe, expect, test } from 'bun:test';
import { Group, Mesh, PointLight, SpotLight, WebGLRenderTarget, type WebGLRenderer } from 'three';
import type { DesignLight, LightKind } from '../lights';
import { LOCAL_SHADOW_LIMIT, LOCAL_SHADOW_MAP_SIZE, LocalLights } from './lights';

function lamp(id: string, kind: LightKind = 'spot'): DesignLight {
  return { id, name: 'Test light', kind, roomCode: '011', position: [2, 2.5, 3], target: [2, 0, 3], color: '#ffcc88', power: 1_000, range: 8, angle: Math.PI / 4, enabled: true, origin: 'user' };
}

function fixtureLight(group: Group): SpotLight | PointLight {
  let light: SpotLight | PointLight | undefined;
  group.traverse((child) => {
    if (child instanceof SpotLight || child instanceof PointLight) {
      light = child;
    }
  });
  if (!light) {
    throw new Error('Fixture has no light.');
  }
  return light;
}

describe('bounded editable lights', () => {
  test('uses photometric light values and selectable low-poly fixtures', () => {
    const renderer = { shadowMap: { needsUpdate: false } } as WebGLRenderer;
    const lights = new LocalLights(renderer);
    lights.update([lamp('light-spot'), lamp('light-point', 'point')], 'balanced');
    const spot = fixtureLight(lights.group.children[0] as Group) as SpotLight;
    const point = fixtureLight(lights.group.children[1] as Group) as PointLight;
    expect(spot.power).toBeCloseTo(1_000);
    expect(point.power).toBeCloseTo(1_000);
    expect(spot.distance).toBe(8);
    expect(spot.angle).toBe(Math.PI / 4);
    expect(spot.decay).toBe(2);
    expect(point.decay).toBe(2);
    lights.group.updateMatrixWorld(true);
    expect(spot.getWorldPosition(spot.position.clone()).toArray()).toEqual([2, 2.5, 3]);
    expect(spot.target.getWorldPosition(spot.position.clone()).toArray()).toEqual([2, 0, 3]);
    for (const fixture of lights.group.children) {
      let meshCount = 0;
      fixture.traverse((child) => {
        if (child instanceof Mesh) {
          expect(child.userData.objectId).toBe(fixture.userData.objectId);
          expect(child.geometry.getAttribute('position').count).toBeLessThan(200);
          meshCount += 1;
        }
      });
      expect(meshCount).toBeGreaterThan(0);
    }
    lights.dispose();
  });

  test('reuses fixtures, shared geometry and materials during property edits', () => {
    const renderer = { shadowMap: { needsUpdate: false } } as WebGLRenderer;
    const lights = new LocalLights(renderer);
    const initial = lamp('light-spot');
    lights.update([initial], 'balanced');
    const fixture = lights.group.children[0] as Group;
    const light = fixtureLight(fixture) as SpotLight;
    const meshes: Mesh[] = [];
    fixture.traverse((child) => { if (child instanceof Mesh) { meshes.push(child); } });
    const resources = meshes.map((mesh) => ({ geometry: mesh.geometry, material: mesh.material }));
    light.shadow.needsUpdate = false;
    renderer.shadowMap.needsUpdate = false;

    lights.update([{ ...initial, color: '#88bbff', power: 600 }], 'balanced');
    expect(lights.group.children[0]).toBe(fixture);
    expect(fixtureLight(fixture)).toBe(light);
    expect(light.power).toBeCloseTo(600);
    expect(light.shadow.needsUpdate).toBe(false);
    expect(renderer.shadowMap.needsUpdate).toBe(false);
    meshes.forEach((mesh, index) => {
      expect(mesh.geometry).toBe(resources[index]!.geometry);
      expect(mesh.material).toBe(resources[index]!.material);
    });

    lights.update([{ ...initial, position: [3, 2.5, 3] }], 'balanced');
    expect(light.shadow.needsUpdate).toBe(true);
    expect(renderer.shadowMap.needsUpdate).toBe(true);
    lights.dispose();
  });

  test('caps cached shadows at two spotlights, never point lights, and zero in economy', () => {
    const renderer = { shadowMap: { needsUpdate: false } } as WebGLRenderer;
    const lights = new LocalLights(renderer);
    const data = [lamp('light-1', 'ceiling'), lamp('light-2'), lamp('light-3'), lamp('light-4', 'point')];
    lights.update(data, 'balanced');
    const actual = lights.group.children.map((fixture) => fixtureLight(fixture as Group));
    expect(LOCAL_SHADOW_LIMIT).toBe(2);
    expect(actual.filter((light) => light.castShadow)).toHaveLength(LOCAL_SHADOW_LIMIT);
    expect(actual[3]!.castShadow).toBe(false);
    for (const light of actual) {
      expect(light.shadow.autoUpdate).toBe(false);
      if (light instanceof SpotLight) {
        expect(light.shadow.mapSize.toArray()).toEqual([LOCAL_SHADOW_MAP_SIZE, LOCAL_SHADOW_MAP_SIZE]);
      }
    }
    const shadow = actual[0]!.shadow;
    const map = new WebGLRenderTarget(LOCAL_SHADOW_MAP_SIZE, LOCAL_SHADOW_MAP_SIZE);
    let disposals = 0;
    map.addEventListener('dispose', () => { disposals += 1; });
    shadow.map = map;
    lights.update(data, 'economy');
    expect(actual.filter((light) => light.castShadow)).toHaveLength(0);
    expect(disposals).toBe(1);
    expect(shadow.map).toBeNull();
    lights.update(data, 'balanced');
    expect(actual.filter((light) => light.castShadow)).toHaveLength(LOCAL_SHADOW_LIMIT);
    expect(actual[0]!.shadow.needsUpdate).toBe(true);
    lights.dispose();
  });

  test('removal, kind changes and final disposal release only their owned resources', () => {
    const renderer = { shadowMap: { needsUpdate: false } } as WebGLRenderer;
    const lights = new LocalLights(renderer);
    lights.update([lamp('light-1'), lamp('light-2')], 'balanced');
    const geometries = new Set<Mesh['geometry']>();
    const materials = new Set<Mesh['material']>();
    lights.group.traverse((child) => {
      if (child instanceof Mesh) { geometries.add(child.geometry); materials.add(child.material); }
    });
    let geometryDisposals = 0;
    let materialDisposals = 0;
    for (const geometry of geometries) { geometry.addEventListener('dispose', () => { geometryDisposals += 1; }); }
    for (const material of materials) {
      if (!Array.isArray(material)) { material.addEventListener('dispose', () => { materialDisposals += 1; }); }
    }
    lights.update([lamp('light-1', 'point')], 'balanced');
    expect(lights.group.children).toHaveLength(1);
    expect(fixtureLight(lights.group.children[0] as Group)).toBeInstanceOf(PointLight);
    expect(geometryDisposals).toBe(0);
    lights.dispose();
    expect(lights.group.children).toHaveLength(0);
    expect(geometryDisposals).toBe(geometries.size);
    expect(materialDisposals).toBe(materials.size);
  });
});
