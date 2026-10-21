import {
  DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  MeshStandardMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace
} from 'three';
import { defaultDesignMaterial, defaultSurfaceMaterial, type MaterialFinish, type SurfaceMaterial } from '#lib/materials.js';
import type { Scene, SceneObject } from '#lib/model-types.js';
import type { DesignObject } from '#lib/project.js';

const TEXTURE_SIZE = 256;
const TEXTURE_CHANNELS = 4;
// Three's bump shader uses screen-space height differences, not displacement in metres.
const BUMP_DEPTH: Record<Exclude<MaterialFinish, 'paint'>, number> = {
  stone: 3,
  brick: 2.5,
  wood: 0.15,
  concrete: 2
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

/** Periodic, interpolated noise survives filtering and joins without a hard tile seam. */
function smoothNoise(u: number, v: number, frequency: number, seed: number): number {
  const x = u * frequency;
  const y = v * frequency;
  const column = Math.floor(x);
  const row = Math.floor(y);
  const tx = MathUtils.smoothstep(x - column, 0, 1);
  const ty = MathUtils.smoothstep(y - row, 0, 1);
  const left = column % frequency;
  const right = (column + 1) % frequency;
  const bottom = row % frequency;
  const top = (row + 1) % frequency;
  const a = noise(left, bottom, seed) * (1 - tx) + noise(right, bottom, seed) * tx;
  const b = noise(left, top, seed) * (1 - tx) + noise(right, top, seed) * tx;
  return a * (1 - ty) + b * ty;
}

/** Color and bump describe a surface only; no displacement or geometry is generated. */
function createTextures(finish: Exclude<MaterialFinish, 'paint'>): SurfaceTextures {
  const colorData = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * TEXTURE_CHANNELS);
  const bumpData = new Uint8Array(colorData.length);
  for (let y = 0; y < TEXTURE_SIZE; y += 1) {
    for (let x = 0; x < TEXTURE_SIZE; x += 1) {
      const u = x / TEXTURE_SIZE;
      const v = y / TEXTURE_SIZE;
      const grain = noise(x, y);
      let color: number;
      let height: number;
      let roughness: number;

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
        const jointWidth = finish === 'stone' ? 0.006 : 0.004;
        const bevelWidth = finish === 'stone' ? 0.045 : 0.026;
        const weathering = smoothNoise(u, v, 24, 31);
        const bevel = MathUtils.smoothstep(edge + (weathering - 0.5) * 0.008, jointWidth, jointWidth + bevelWidth);
        const block = noise(column, row, finish === 'stone' ? 79 : 113);
        const face = (1 - (2 * (columnPosition % 1) - 1) ** 2) * (1 - (2 * (rowPosition % 1) - 1) ** 2);
        const blockColor = 186 + block * 42 + (weathering - 0.5) * 25 + (grain - 0.5) * 5;
        // Dark crevices sell occlusion; broad rounded faces also react to moving lights.
        color = (90 + grain * 8) * (1 - bevel) + blockColor * bevel;
        height = 20 * (1 - bevel) + (178 + block * 18 + face * 35 + (weathering - 0.5) * 16) * bevel;
        roughness = 248 - bevel * (25 + block * 15) + (weathering - 0.5) * 12;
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
        roughness = joint ? 245 : 190 + grainWave * 16 + grain * 24;
      } else {
        const cloud = smoothNoise(u, v, 8, 53);
        const aggregate = smoothNoise(u, v, 48, 89);
        let pore = 0;
        // Rounded cavities span several texels instead of disappearing as one-pixel speckle.
        for (const frequency of [18, 42]) {
          const cellX = Math.floor(u * frequency);
          const cellY = Math.floor(v * frequency);
          if (noise(cellX, cellY, 137) > 0.58) {
            continue;
          }
          const centerX = 0.3 + noise(cellX, cellY, 151) * 0.4;
          const centerY = 0.3 + noise(cellX, cellY, 163) * 0.4;
          const radius = 0.14 + noise(cellX, cellY, 179) * 0.14;
          const distance = Math.hypot(
            (u * frequency - cellX - centerX) / radius,
            (v * frequency - cellY - centerY) / (radius * 0.8)
          );
          pore = Math.max(pore, 1 - MathUtils.smoothstep(distance, 0.2, 1));
        }
        color = 215 + (cloud - 0.5) * 22 + (aggregate - 0.5) * 15 - pore * 91 + (grain - 0.5) * 4;
        height = 198 + (cloud - 0.5) * 16 + (aggregate - 0.5) * 15 - pore * 133;
        roughness = 221 + aggregate * 12 + pore * 22;
      }

      const offset = (y * TEXTURE_SIZE + x) * TEXTURE_CHANNELS;
      for (let channel = 0; channel < 3; channel += 1) {
        colorData[offset + channel] = Math.max(0, Math.min(255, Math.round(color)));
        // Three reads bump from red and roughness from green: one shared detail map.
        bumpData[offset + channel] = Math.max(0, Math.min(255, Math.round(channel === 1 ? roughness : height)));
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
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
  }
  return { color, bump };
}

/** Own shared textures per viewport and preserve the original model's display on reset. */
export class SceneMaterials {
  private readonly sources = new Map<Exclude<MaterialFinish, 'paint'>, SurfaceTextures>();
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
    this.applySurface(material, override ?? defaultSurfaceMaterial(this.source, object));
    material.metalness = override ? 0 : original.metallic ?? 0;
  }

  /** The caller owns the material; this service owns only its shared texture resources. */
  createDesign(object: DesignObject, override?: SurfaceMaterial): MeshStandardMaterial {
    const material = new MeshStandardMaterial();
    material.name = 'design-surface';
    this.applyDesign(material, object, override);
    return material;
  }

  applyDesign(material: MeshStandardMaterial, object: DesignObject, override?: SurfaceMaterial): void {
    this.applySurface(material, override ?? defaultDesignMaterial(object));
    material.metalness = 0;
  }

  private applySurface(material: MeshStandardMaterial, surface: SurfaceMaterial): void {
    const hadTexture = material.map !== null;
    material.color.set(surface.color);
    material.roughness = surface.roughness;
    material.map = null;
    material.bumpMap = null;
    material.roughnessMap = null;
    material.bumpScale = 0;

    if (surface.finish !== 'paint') {
      const key = `${surface.finish}:${surface.textureScale}`;
      let textures = this.textures.get(key);
      if (!textures) {
        let source = this.sources.get(surface.finish);
        if (!source) {
          source = createTextures(surface.finish);
          this.sources.set(surface.finish, source);
        }
        // Different metre repeats share Texture.source and therefore the same GPU images.
        textures = { color: source.color.clone(), bump: source.bump.clone() };
        for (const texture of [textures.color, textures.bump]) {
          texture.repeat.set(1 / surface.textureScale, 1 / surface.textureScale);
          texture.needsUpdate = true;
        }
        this.textures.set(key, textures);
      }
      material.map = textures.color;
      material.bumpMap = textures.bump;
      material.roughnessMap = textures.bump;
      material.bumpScale = BUMP_DEPTH[surface.finish] * surface.bumpStrength;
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
    const activeFinishes = new Set(Object.values(overrides).map((material) => material.finish));
    for (const [finish, textures] of this.sources) {
      if (activeFinishes.has(finish)) {
        continue;
      }
      textures.color.dispose();
      textures.bump.dispose();
      this.sources.delete(finish);
    }
  }

  dispose(): void {
    for (const textures of this.textures.values()) {
      textures.color.dispose();
      textures.bump.dispose();
    }
    this.textures.clear();
    for (const textures of this.sources.values()) {
      textures.color.dispose();
      textures.bump.dispose();
    }
    this.sources.clear();
  }
}
