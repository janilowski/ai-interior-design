import type { Scene, SceneObject } from './model-types';
import { Color } from 'three';

export type MaterialFinish = 'paint' | 'stone' | 'brick' | 'wood' | 'concrete';

export interface SurfaceMaterial {
	readonly finish: MaterialFinish;
	readonly color: string;
	readonly roughness: number;
	/** Metres represented by one repeating texture tile. */
	readonly textureScale: number;
}

export const MIN_TEXTURE_SCALE = 0.1;
export const MAX_TEXTURE_SCALE = 5;
export const MATERIAL_FINISHES = [
	{ value: 'paint', label: 'Farba', color: '#e4dfd5', roughness: 0.85, textureScale: 1 },
	{ value: 'stone', label: 'Kamień', color: '#b8aea0', roughness: 0.95, textureScale: 1.5 },
	{ value: 'brick', label: 'Cegła', color: '#b27b62', roughness: 0.9, textureScale: 1 },
	{ value: 'wood', label: 'Drewno', color: '#b5946a', roughness: 0.7, textureScale: 1 },
	{ value: 'concrete', label: 'Beton', color: '#aaa9a3', roughness: 0.95, textureScale: 1.5 }
] as const satisfies readonly (Omit<SurfaceMaterial, 'finish'> & { readonly value: MaterialFinish; readonly label: string })[];

/** Defaults describe the source finish without creating a project override. */
export function defaultSurfaceMaterial(source: Scene, object: SceneObject): SurfaceMaterial {
	const material = source.materials[object.materialId];
	const channels = material?.baseColor.slice(0, 3) ?? [0.7, 0.7, 0.7];
	const color = new Color().setRGB(channels[0]!, channels[1]!, channels[2]!);
	if (object.category === 'walls' || object.category === 'ceilings') {
		color.lerp(new Color('#faf9f3'), 0.35);
	}
	if (object.category === 'floors' && object.roomIds.includes('011')) {
		color.set('#c1cdc2');
	}

	// Keep color stable when editing only roughness or pattern size.
	return { finish: 'paint', color: `#${color.getHexString()}`, roughness: material?.roughness ?? 0.85, textureScale: 1 };
}
