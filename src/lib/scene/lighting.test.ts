import { describe, expect, test } from 'bun:test';
import { AmbientLight, Box3, DirectionalLight, HemisphereLight, Scene as ThreeScene, Texture, Vector3, type WebGLRenderer } from 'three';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../model-types';
import { worldFootprint } from '../project';
import { fitSunlight, SceneLighting, SHADOW_MAP_SIZE } from './lighting';

describe('bounded architectural sunlight', () => {
  test('covers every source corner, including neighbouring rooms and ceilings', () => {
    const source = sourceData as unknown as Scene;
    const bounds = new Box3();
    for (const object of source.objects) {
      if (!object.enabled) {
        continue;
      }
      for (const [x, z] of worldFootprint(object).outer) {
        for (const y of [object.geometry.baseY, object.geometry.baseY + object.geometry.height]) {
          bounds.expandByPoint(new Vector3(x, object.transform.position[1] + y * object.transform.scale[1], z));
        }
      }
    }
    const light = new DirectionalLight();
    fitSunlight(light, bounds);
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
          const projected = new Vector3(x, y, z).project(light.shadow.camera);
          expect(Math.abs(projected.x)).toBeLessThan(1);
          expect(Math.abs(projected.y)).toBeLessThan(1);
          expect(Math.abs(projected.z)).toBeLessThan(1);
        }
      }
    }
    expect(light.shadow.camera.far).toBeGreaterThan(light.shadow.camera.near);
    expect(light.shadow.needsUpdate).toBe(true);
    expect(SHADOW_MAP_SIZE).toBe(1024);
    light.shadow.dispose();
  });

  test('does not introduce invalid projection values for empty bounds', () => {
    const light = new DirectionalLight();
    const projection = light.shadow.camera.projectionMatrix.clone();
    fitSunlight(light, new Box3());
    expect(light.shadow.camera.projectionMatrix.elements).toEqual(projection.elements);
    expect(light.position.toArray().every(Number.isFinite)).toBe(true);
    light.shadow.dispose();
  });

  test('economy avoids GPU targets, and disposal restores renderer ownership', () => {
    const renderer = { toneMappingExposure: 0.9, shadowMap: { autoUpdate: true, needsUpdate: false } } as WebGLRenderer;
    const scene = new ThreeScene();
    const previousEnvironment = new Texture();
    scene.environment = previousEnvironment;
    scene.environmentIntensity = 0.7;
    const lighting = new SceneLighting(renderer, scene, new Box3(new Vector3(-5, 0, -5), new Vector3(5, 3, 5)));
    lighting.setQuality('economy');
    const sun = scene.children[0]!.children.find((object) => object instanceof DirectionalLight) as DirectionalLight;
    expect(sun.shadow.mapSize.toArray()).toEqual([SHADOW_MAP_SIZE, SHADOW_MAP_SIZE]);
    expect(sun.castShadow).toBe(false);
    expect(renderer.shadowMap.autoUpdate).toBe(false);
    expect(scene.environment).toBeNull();

    sun.shadow.needsUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    lighting.setQuality('economy');
    expect(sun.shadow.needsUpdate).toBe(false);
    expect(renderer.shadowMap.needsUpdate).toBe(false);
    lighting.invalidateShadows();
    expect(sun.shadow.needsUpdate).toBe(true);
    expect(renderer.shadowMap.needsUpdate).toBe(true);

    lighting.dispose();
    expect(scene.children).toHaveLength(0);
    expect(scene.environment).toBe(previousEnvironment);
    expect(scene.environmentIntensity).toBe(0.7);
    expect(renderer.toneMappingExposure).toBe(0.9);
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    previousEnvironment.dispose();
  });

  test('daylight dims every environmental source and restores the existing daytime appearance', () => {
    const renderer = { toneMappingExposure: 0.9, shadowMap: { autoUpdate: true, needsUpdate: false } } as WebGLRenderer;
    const scene = new ThreeScene();
    const lighting = new SceneLighting(renderer, scene, new Box3());
    lighting.setQuality('economy');
    const lights = scene.children[0]!.children;
    const sun = lights.find((object) => object instanceof DirectionalLight) as DirectionalLight;
    const ambient = lights.find((object) => object instanceof AmbientLight) as AmbientLight;
    const hemisphere = lights.find((object) => object instanceof HemisphereLight) as HemisphereLight;

    sun.shadow.needsUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    lighting.setDaylight(0.25);
    expect(sun.intensity).toBeCloseTo(0.6);
    expect(ambient.intensity).toBeCloseTo(0.075);
    expect(hemisphere.intensity).toBeCloseTo(0.2125);
    expect(scene.environmentIntensity).toBeCloseTo(0.1);
    expect(sun.shadow.needsUpdate).toBe(false);
    expect(renderer.shadowMap.needsUpdate).toBe(false);

    lighting.setDaylight(0);
    expect([sun.intensity, ambient.intensity, hemisphere.intensity, scene.environmentIntensity]).toEqual([0, 0, 0, 0]);
    lighting.setDaylight(1);
    expect([sun.intensity, ambient.intensity, hemisphere.intensity, scene.environmentIntensity]).toEqual([2.4, 0.3, 0.85, 0.4]);
    lighting.dispose();
  });
});
