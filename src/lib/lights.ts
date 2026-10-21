import type { Vec3 } from './model-types';

export type LightKind = 'ceiling' | 'spot' | 'point';

export interface DesignLight {
	readonly id: string;
	readonly name: string;
	readonly kind: LightKind;
	readonly roomCode: string;
	/** Actual emitter and target positions in metres, Y-up. */
	readonly position: Vec3;
	readonly target: Vec3;
	readonly color: string;
	/** Luminous flux in lumens; the renderer converts this to light intensity. */
	readonly power: number;
	readonly range: number;
	readonly angle: number;
	readonly enabled: boolean;
	readonly origin: 'demo' | 'user' | 'ai';
}

export type LightPatch = Partial<Omit<DesignLight, 'id' | 'origin'>>;

export interface Lighting {
	readonly daylight: number;
}

export const LIGHT_KINDS: readonly LightKind[] = ['ceiling', 'spot', 'point'];
export const MAX_LIGHTS = 8;
export const MAX_LIGHT_POWER = 10_000;
export const MIN_LIGHT_RANGE = 1;
export const MAX_LIGHT_RANGE = 30;
export const MIN_LIGHT_ANGLE = 0.1;
export const MAX_LIGHT_ANGLE = Math.PI / 2;
export const LIGHT_NAMES: Readonly<Record<LightKind, string>> = {
	ceiling: 'Lampa sufitowa',
	spot: 'Reflektor',
	point: 'Światło punktowe'
};
