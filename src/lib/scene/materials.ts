import {
  DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter,
  MeshStandardMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace
} from 'three';
import { defaultSurfaceMaterial, type MaterialFinish, type SurfaceMaterial } from '#lib/materials.js';
import type { Scene, SceneObject } from '#lib/model-types.js';

const TEXTURE_SIZE = 256;
const TEXTURE_CHANNELS = 4;
const BUMP_DEPTH: Record<Exclude<MaterialFinish, 'paint'>, number> = {
  stone: 0.025,
  brick: 0.012,
  wood: 0.004,
  concrete: 0.003
};

interface SurfaceTextures {
  color: DataTexture;
  bump: DataTexture;
}

/** Integer noise keeps the local material repeatable across refreshes and devices. */
function noise(x: number, y: number, seed = 0): number {
  let value = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ seed;
  value = Math.imul(value ^ value >>> 13, 1274126177);
  return ((value ^ value >>> 16) >>> 0) / 4294967295;
}

/** Color and bump describe a surface only; no displacement or geometry is generated. */
function createTextures(finish: Exclude<MaterialFinish, 'paint'>, scale: number): SurfaceTextures {
  const colorData = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * TEXTURE_CHANNELS);
  const bumpData = new Uint8Array(colorData.length);
  for (let y = 0; y < TEXTURE_SIZE; y += 1) {
    for (let x = 0; x < TEXTURE_SIZE; x += 1) {
      const u = x / TEXTURE_SIZE;
      const v = y / TEXTURE_SIZE;
      const grain = noise(x, y);
      let color: number;
      let height: number;

      if (finish === 'stone' || finish === 'brick') {
        const rows = finish === 'stone' ? 3 : 6;
        const columns = finish === 'stone' ? 2 : 3;
        const uneven = finish === 'stone' ? Math.sin(u * Math.PI * 6) * 0.014 : 0;
        const rowPosition = ((v + uneven + 1) % 1) * rows;
        const row = Math.floor(rowPosition);
        const offset = row % 2 / 2;
        const columnPosition = ((u * columns + offset) % columns + columns) % columns;
        const column = Math.floor(columnPosition);
        const edge = Math.min(
          Math.min(rowPosition % 1, 1 - rowPosition % 1) / rows,
          Math.min(columnPosition % 1, 1 - columnPosition % 1) / columns
        );
        const jointWidth = finish === 'stone' ? 0.012 : 0.008;
        const bevel = Math.min(1, Math.max(0, (edge - jointWidth) / jointWidth));
        const block = noise(column, row, finish === 'stone' ? 79 : 113);
        const weathering = Math.sin(u * Math.PI * 8 + Math.sin(v * Math.PI * 6)) * 6;
        const blockColor = 177 + block * 58 + (grain - 0.5) * 25 + weathering;
        color = (80 + grain * 16) * (1 - bevel) + blockColor * bevel;
        height = 35 * (1 - bevel) + (178 + block * 30 + grain * 22) * bevel;
      } else if (finish === 'wood') {
        const planks = 4;
        const plankPosition = u * planks;
        const plank = Math.floor(plankPosition);
        const seam = Math.min(plankPosition % 1, 1 - plankPosition % 1);
        const end = (v + noise(plank, 0, 47)) % 1;
        const grainWave = Math.sin(u * Math.PI * 160 + Math.sin(v * Math.PI * 8) * 2 + Math.sin(v * Math.PI * 2) * 5);
        const joint = seam < 0.016 || end < 0.008;
        color = joint ? 86 : 177 + noise(plank, 0, 67) * 35 + grainWave * 15 + (grain - 0.5) * 12;
        height = joint ? 55 : 180 + grainWave * 16 + grain * 16;
      } else {
        const cloud = Math.sin(u * Math.PI * 6 + Math.cos(v * Math.PI * 4)) * 8;
        const pore = grain < 0.035;
        color = pore ? 137 + grain * 600 : 215 + cloud + (grain - 0.5) * 28;
        height = pore ? 95 : 175 + cloud + grain * 35;
      }

      const offset = (y * TEXTURE_SIZE + x) * TEXTURE_CHANNELS;
      for (let channel = 0; channel < 3; channel += 1) {
        colorData[offset + channel] = Math.max(0, Math.min(255, Math.round(color)));
        bumpData[offset + channel] = Math.max(0, Math.min(255, Math.round(height)));
      }
      colorData[offset + 3] = 255;
      bumpData[offset + 3] = 255;
    }
  }

  const color = new DataTexture(colorData, TEXTURE_SIZE, TEXTURE_SIZE);
  const bump = new DataTexture(bumpData, TEXTURE_SIZE, TEXTURE_SIZE);
  color.colorSpace = SRGBColorSpace;
  bump.colorSpace = NoColorSpace;
  for (const texture of [color, bump]) {
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    // Source UV coordinates are metres, so one tile spans `scale` metres.
    texture.repeat.set(1 / scale, 1 / scale);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
  }
  return { color, bump };
}

/** Own shared textures per viewport and preserve the original model's display on reset. */
export class SceneMaterials {
  private readonly textures = new Map<string, SurfaceTextures>();

  constructor(private readonly source: Scene) {}

  create(object: SceneObject): MeshStandardMaterial {
    const original = this.source.materials[object.materialId];
    const material = new MeshStandardMaterial({
      transparent: original.baseColor[3] < 1,
      opacity: original.baseColor[3],
      side: DoubleSide,
      depthWrite: original.baseColor[3] === 1
    });
    this.apply(material, object);
    return material;
  }

  apply(material: MeshStandardMaterial, object: SceneObject, override?: SurfaceMaterial): void {
    const original = this.source.materials[object.materialId];
    const hadTexture = material.map !== null;
    material.metalness = override ? 0 : original.metallic ?? 0;
    material.roughness = override?.roughness ?? original.roughness;
    material.map = null;
    material.bumpMap = null;
    material.bumpScale = 0;

    if (!override) {
      material.color.set(defaultSurfaceMaterial(this.source, object).color);
    } else {
      material.color.set(override.color);
      if (override.finish !== 'paint') {
        const key = `${override.finish}:${override.textureScale}`;
        let textures = this.textures.get(key);
        if (!textures) {
          textures = createTextures(override.finish, override.textureScale);
          this.textures.set(key, textures);
        }
        material.map = textures.color;
        material.bumpMap = textures.bump;
        material.bumpScale = BUMP_DEPTH[override.finish];
      }
    }

    // Shader defines change only when maps are attached or removed.
    if (hadTexture !== (material.map !== null)) {
      material.needsUpdate = true;
    }
  }

  releaseUnused(overrides: Readonly<Record<string, SurfaceMaterial>>): void {
    const active = new Set(Object.values(overrides).filter((material) => material.finish !== 'paint').map((material) => `${material.finish}:${material.textureScale}`));
    for (const [key, textures] of this.textures) {
      if (active.has(key)) {
        continue;
      }
      textures.color.dispose();
      textures.bump.dispose();
      this.textures.delete(key);
    }
  }

  dispose(): void {
    for (const textures of this.textures.values()) {
      textures.color.dispose();
      textures.bump.dispose();
    }
    this.textures.clear();
  }
}
