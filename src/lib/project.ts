import { m } from '#lib/paraglide/messages.js';
import type { Scene, SceneObject, Vec2, Vec3 } from './model-types';
import { DEFAULT_BUMP_STRENGTH, defaultDesignMaterial, MATERIAL_FINISHES, MAX_BUMP_STRENGTH, MAX_TEXTURE_SCALE, MIN_TEXTURE_SCALE, type SurfaceMaterial } from './materials';
import { LIGHT_KINDS, LIGHT_NAMES, MAX_LIGHT_ANGLE, MAX_LIGHT_POWER, MAX_LIGHT_RANGE, MAX_LIGHTS, MIN_LIGHT_ANGLE, MIN_LIGHT_RANGE, type DesignLight, type LightKind, type LightPatch, type Lighting } from './lights';
import { ASSET_ID, MAX_ASSETS, MAX_ASSET_CATALOG_TRIANGLES, MAX_ASSET_PARTS, MAX_ASSET_TRIANGLES, MAX_PROP_TRIANGLES, type ModelAsset } from './props/types';

export type { MaterialFinish, SurfaceMaterial } from './materials';

export type PrimitiveObjectKind = 'showcase' | 'pedestal' | 'panel' | 'bench';
export type ObjectKind = PrimitiveObjectKind | 'imported';
export type ObjectOrigin = 'demo' | 'user' | 'ai';

interface ObjectFields {
	readonly id: string;
	readonly name: string;
	readonly roomCode: string;
	/** Centre in XZ, with the base (not the centre) at Y. All distances are metres. */
	readonly position: Vec3;
	readonly rotationY: number;
	readonly dimensions: Vec3;
	readonly color: string;
	readonly origin: ObjectOrigin;
}

export type DesignObject = ObjectFields & (
	| { readonly kind: PrimitiveObjectKind }
	| { readonly kind: 'imported'; readonly assetId: string }
);

export interface Project {
	readonly version: 4;
	readonly sourceId: string;
	readonly sourceRevision: number;
	readonly revision: number;
	/** Immutable model metadata; verified geometry belongs to the local project file. */
	readonly assets: readonly ModelAsset[];
	readonly objects: readonly DesignObject[];
	/** Source and furniture appearance only; source geometry and provenance stay immutable. */
	readonly materialOverrides: Readonly<Record<string, SurfaceMaterial>>;
	readonly lights: readonly DesignLight[];
	readonly lighting: Lighting;
}

export type Operation =
	| { readonly type: 'registerAsset'; readonly asset: ModelAsset }
	| { readonly type: 'addObject'; readonly object: DesignObject }
	| { readonly type: 'moveObject'; readonly id: string; readonly position: Vec3 }
	| { readonly type: 'rotateObject'; readonly id: string; readonly rotationY: number }
	| { readonly type: 'resizeObject'; readonly id: string; readonly dimensions: Vec3 }
	| { readonly type: 'setMaterial'; readonly id: string; readonly color: string }
	| { readonly type: 'setSurfaceMaterial'; readonly ids: readonly string[]; readonly material: SurfaceMaterial | null }
	| { readonly type: 'removeObject'; readonly id: string }
	| { readonly type: 'addLight'; readonly light: DesignLight }
	| { readonly type: 'updateLight'; readonly id: string; readonly patch: LightPatch }
	| { readonly type: 'removeLight'; readonly id: string }
	| { readonly type: 'setLighting'; readonly daylight: number };

export interface OperationBatch {
	readonly expectedRevision: number;
	readonly operations: readonly Operation[];
}

export const PROJECT_STORAGE_KEY = 'mia02-interior-project:v1';
export const MAX_OPERATIONS = 100;
export const MAX_OBJECTS = 200;
export const OBJECT_NAMES: Readonly<Record<PrimitiveObjectKind, string>> = {
	showcase: 'Gablota',
	pedestal: 'Postument',
	panel: 'Panel wystawowy',
	bench: 'Ławka'
};

const MAX_COORDINATE = 100;
const MAX_DIMENSION = 20;
const MIN_DIMENSION = 0.05;
const MAX_ROTATION = Math.PI * 200;
const MAX_NAME_LENGTH = 100;
const MAX_SOURCE_NAME_LENGTH = 255;
const POSITION_STEP = 0.5;
const GEOMETRY_EPSILON = 1e-7;
const MAX_HISTORY = 100;
const DESIGN_ID = /^design-[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const LIGHT_ID = /^light-[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const KINDS: readonly string[] = ['showcase', 'pedestal', 'panel', 'bench'];
const ORIGINS: readonly string[] = ['demo', 'user', 'ai'];
const LIGHT_FIELDS = ['id', 'name', 'kind', 'roomCode', 'position', 'target', 'color', 'power', 'range', 'angle', 'enabled', 'origin'];
const LIGHT_PATCH_FIELDS = LIGHT_FIELDS.filter((field) => field !== 'id' && field !== 'origin');
const DEFAULTS: Readonly<Record<PrimitiveObjectKind, { dimensions: Vec3; color: string }>> = {
	showcase: { dimensions: [1.2, 1.5, 0.7], color: '#749b94' },
	pedestal: { dimensions: [0.7, 0.9, 0.7], color: '#e0d7c4' },
	panel: { dimensions: [2, 2.1, 0.16], color: '#c2a185' },
	bench: { dimensions: [1.8, 0.45, 0.55], color: '#a67d58' }
};

function record(value: unknown, label: string): Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error(m.err_expected_object({ label }));
	}

	return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
	const actual = Object.keys(value);
	if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) {
		throw new Error(m.err_invalid_fields({ label }));
	}
}

function boundedNumber(value: unknown, minimum: number, maximum: number, label: string): number {
	if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
		throw new Error(m.err_bounded_number({ label, minimum, maximum }));
	}

	return value;
}

function vector(value: unknown, minimum: number, maximum: number, label: string): Vec3 {
	if (!Array.isArray(value) || value.length !== 3) {
		throw new Error(m.err_three_coordinates({ label }));
	}

	return Object.freeze([
		boundedNumber(value[0], minimum, maximum, label),
		boundedNumber(value[1], minimum, maximum, label),
		boundedNumber(value[2], minimum, maximum, label)
	]);
}

function revision(value: unknown): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		throw new Error(m.err_revision_integer());
	}

	return value;
}

function nextRevision(value: number): number {
	if (value === Number.MAX_SAFE_INTEGER) {
		throw new Error(m.err_revision_max());
	}

	return value + 1;
}

function parseAsset(input: unknown): ModelAsset {
	const value = record(input, 'Model asset');
	exactKeys(value, ['id', 'name', 'sourceName', 'dimensions', 'triangleCount', 'partCount'], 'Model asset');
	if (typeof value.id !== 'string' || !ASSET_ID.test(value.id)) {
		throw new Error('Invalid model asset ID.');
	}
	for (const [field, maximum] of [['name', MAX_NAME_LENGTH], ['sourceName', MAX_SOURCE_NAME_LENGTH]] as const) {
		const text = value[field];
		if (typeof text !== 'string' || text.trim().length === 0 || text.length > maximum || /[\u0000-\u001f]/.test(text)) {
			throw new Error(`Invalid model asset ${field}.`);
		}
	}
	const triangleCount = boundedNumber(value.triangleCount, 1, MAX_ASSET_TRIANGLES, 'Asset triangle count');
	const partCount = boundedNumber(value.partCount, 1, MAX_ASSET_PARTS, 'Asset part count');
	if (!Number.isSafeInteger(triangleCount) || !Number.isSafeInteger(partCount)) {
		throw new Error('Model asset counts must be integers.');
	}
	if (partCount > triangleCount) {
		throw new Error('Each model asset part requires a triangle.');
	}

	return Object.freeze({
		id: value.id,
		name: (value.name as string).trim(),
		sourceName: (value.sourceName as string).trim(),
		dimensions: vector(value.dimensions, MIN_DIMENSION, MAX_DIMENSION, 'Asset dimensions'),
		triangleCount,
		partCount
	});
}

function parseObject(source: Scene, input: unknown, assets: readonly ModelAsset[] = []): DesignObject {
	const value = record(input, m.err_label_object());
	const imported = value.kind === 'imported';
	exactKeys(
		value,
		['id', 'name', 'kind', 'roomCode', 'position', 'rotationY', 'dimensions', 'color', 'origin', ...(imported ? ['assetId'] : [])],
		m.err_label_object()
	);
	if (typeof value.id !== 'string' || !DESIGN_ID.test(value.id)) {
		throw new Error(m.err_design_id());
	}
	if (source.objects.some((object) => object.id === value.id)) {
		throw new Error(m.err_architecture_locked());
	}
	if (
		typeof value.name !== 'string' ||
		value.name.trim().length === 0 ||
		value.name.length > MAX_NAME_LENGTH ||
		/[\u0000-\u001f]/.test(value.name)
	) {
		throw new Error(m.err_object_name());
	}
	if (typeof value.kind !== 'string' || (!imported && !KINDS.includes(value.kind))) {
		throw new Error(m.err_object_kind());
	}
	if (imported && !assets.some((asset) => asset.id === value.assetId)) {
		throw new Error('Imported object requires a registered model asset.');
	}
	if (typeof value.origin !== 'string' || !ORIGINS.includes(value.origin)) {
		throw new Error(m.err_object_origin());
	}
	if (
		typeof value.roomCode !== 'string' ||
		!source.rooms.some((room) => room.sourceCode === value.roomCode)
	) {
		throw new Error(m.err_room_code_hint());
	}
	if (typeof value.color !== 'string' || !HEX_COLOR.test(value.color)) {
		throw new Error(m.err_color_format());
	}

	const position = vector(value.position, -MAX_COORDINATE, MAX_COORDINATE, m.err_label_position());
	const dimensions = vector(value.dimensions, MIN_DIMENSION, MAX_DIMENSION, m.err_label_dimensions());
	if (position[1] < 0 || position[1] + dimensions[1] > source.assumptions.ceilingUndersideM) {
		throw new Error(m.err_object_height());
	}

	const fields: ObjectFields = {
		id: value.id,
		name: value.name.trim(),
		roomCode: value.roomCode,
		position,
		rotationY: boundedNumber(value.rotationY, -MAX_ROTATION, MAX_ROTATION, m.err_label_rotation()),
		dimensions,
		color: value.color.toLowerCase(),
		origin: value.origin as ObjectOrigin
	};
	return imported
		? Object.freeze({ ...fields, kind: 'imported', assetId: value.assetId as string })
		: Object.freeze({ ...fields, kind: value.kind as PrimitiveObjectKind });
}

function parseSurfaceMaterial(input: unknown): SurfaceMaterial {
	const value = record(input, m.err_label_surface_material());
	const hasBumpStrength = Object.hasOwn(value, 'bumpStrength');
	exactKeys(value, hasBumpStrength
		? ['finish', 'color', 'roughness', 'textureScale', 'bumpStrength']
		: ['finish', 'color', 'roughness', 'textureScale'], m.err_label_surface_material());
	const finish = MATERIAL_FINISHES.find((item) => item.value === value.finish)?.value;
	if (!finish) {
		throw new Error(m.err_surface_finish());
	}
	if (typeof value.color !== 'string' || !HEX_COLOR.test(value.color)) {
		throw new Error(m.err_color_format());
	}

	return Object.freeze({
		finish,
		color: value.color.toLowerCase(),
		roughness: boundedNumber(value.roughness, 0, 1, m.err_label_roughness()),
		textureScale: boundedNumber(value.textureScale, MIN_TEXTURE_SCALE, MAX_TEXTURE_SCALE, m.err_label_texture_scale()),
		bumpStrength: hasBumpStrength ? boundedNumber(value.bumpStrength, 0, MAX_BUMP_STRENGTH, m.err_label_bump_strength()) : DEFAULT_BUMP_STRENGTH
	});
}

function parseLight(source: Scene, input: unknown): DesignLight {
	const value = record(input, m.err_label_light());
	exactKeys(value, LIGHT_FIELDS, m.err_label_light());
	if (typeof value.id !== 'string' || !LIGHT_ID.test(value.id)) {
		throw new Error(m.err_light_id());
	}
	if (source.objects.some((object) => object.id === value.id)) {
		throw new Error(m.err_architecture_locked());
	}
	if (
		typeof value.name !== 'string' || value.name.trim().length === 0 ||
		value.name.length > MAX_NAME_LENGTH || /[\u0000-\u001f]/.test(value.name)
	) {
		throw new Error(m.err_object_name());
	}
	if (typeof value.kind !== 'string' || !LIGHT_KINDS.includes(value.kind as LightKind)) {
		throw new Error(m.err_light_kind());
	}
	if (typeof value.origin !== 'string' || !ORIGINS.includes(value.origin)) {
		throw new Error(m.err_object_origin());
	}
	if (typeof value.roomCode !== 'string' || !source.rooms.some((room) => room.sourceCode === value.roomCode)) {
		throw new Error(m.err_room_code_hint());
	}
	if (typeof value.color !== 'string' || !HEX_COLOR.test(value.color)) {
		throw new Error(m.err_color_format());
	}
	if (typeof value.enabled !== 'boolean') {
		throw new Error(m.err_light_enabled());
	}

	const position = vector(value.position, -MAX_COORDINATE, MAX_COORDINATE, m.err_label_position());
	const target = vector(value.target, -MAX_COORDINATE, MAX_COORDINATE, m.err_label_light_target());
	const ceiling = source.assumptions.ceilingUndersideM;
	if (position[1] < MIN_DIMENSION || position[1] > ceiling || !pointInRoom(source, value.roomCode, position[0], position[2])) {
		throw new Error(m.err_light_position());
	}
	if (target[1] < 0 || target[1] > ceiling) {
		throw new Error(m.err_light_position());
	}
	if (value.kind !== 'point' && Math.hypot(...position.map((coordinate, index) => coordinate - target[index]!)) < MIN_DIMENSION) {
		throw new Error(m.err_light_target());
	}

	return Object.freeze({
		id: value.id, name: value.name.trim(), kind: value.kind as LightKind, roomCode: value.roomCode,
		position, target, color: value.color.toLowerCase(),
		power: boundedNumber(value.power, 0, MAX_LIGHT_POWER, m.err_label_light_power()),
		range: boundedNumber(value.range, MIN_LIGHT_RANGE, MAX_LIGHT_RANGE, m.err_label_light_range()),
		angle: boundedNumber(value.angle, MIN_LIGHT_ANGLE, MAX_LIGHT_ANGLE, m.err_label_light_angle()),
		enabled: value.enabled, origin: value.origin as ObjectOrigin
	});
}

function parseLighting(input: unknown): Lighting {
	const value = record(input, m.err_label_lighting());
	exactKeys(value, ['daylight'], m.err_label_lighting());
	return Object.freeze({ daylight: boundedNumber(value.daylight, 0, 1, m.err_label_daylight()) });
}

/** Transform the source footprint once; coordinates are already metres and Y-up. */
export function worldFootprint(object: SceneObject): { outer: Vec2[]; holes: Vec2[][] } {
	const { position, rotationY, scale } = object.transform;
	const cosine = Math.cos(rotationY);
	const sine = Math.sin(rotationY);
	const rings = [object.geometry.outer, ...object.geometry.holes].map((ring) =>
		ring.map(([x, z]): Vec2 => [
			position[0] + x * scale[0] * cosine + z * scale[2] * sine,
			position[2] - x * scale[0] * sine + z * scale[2] * cosine
		])
	);

	return { outer: rings[0]!, holes: rings.slice(1) };
}

function pointInRing(ring: readonly Vec2[], x: number, z: number): boolean {
	let inside = false;
	for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
		const start = ring[previous]!;
		const end = ring[index]!;
		const cross = (x - start[0]) * (end[1] - start[1]) - (z - start[1]) * (end[0] - start[0]);
		const onSegment =
			Math.abs(cross) < GEOMETRY_EPSILON &&
			x >= Math.min(start[0], end[0]) - GEOMETRY_EPSILON &&
			x <= Math.max(start[0], end[0]) + GEOMETRY_EPSILON &&
			z >= Math.min(start[1], end[1]) - GEOMETRY_EPSILON &&
			z <= Math.max(start[1], end[1]) + GEOMETRY_EPSILON;
		if (onSegment) {
			return true;
		}
		if (
			start[1] > z !== end[1] > z &&
			x < ((end[0] - start[0]) * (z - start[1])) / (end[1] - start[1]) + start[0]
		) {
			inside = !inside;
		}
	}

	return inside;
}

export function pointInRoom(source: Scene, roomCode: string, x: number, z: number): boolean {
	if (!Number.isFinite(x) || !Number.isFinite(z)) {
		return false;
	}

	const room = source.rooms.find((item) => item.sourceCode === roomCode);
	const floor = source.objects.find((item) => item.id === room?.floorObjectId);
	if (!floor) {
		return false;
	}

	const footprint = worldFootprint(floor);
	return (
		pointInRing(footprint.outer, x, z) &&
		!footprint.holes.some((ring) => pointInRing(ring, x, z))
	);
}

function fitsRoom(source: Scene, object: DesignObject): boolean {
	const cosine = Math.cos(object.rotationY);
	const sine = Math.sin(object.rotationY);
	// A nine-point check keeps default placement away from boundaries and floor exclusions.
	for (const x of [-object.dimensions[0] / 2, 0, object.dimensions[0] / 2]) {
		for (const z of [-object.dimensions[2] / 2, 0, object.dimensions[2] / 2]) {
			const worldX = object.position[0] + x * cosine + z * sine;
			const worldZ = object.position[2] - x * sine + z * cosine;
			if (!pointInRoom(source, object.roomCode, worldX, worldZ)) {
				return false;
			}
		}
	}

	return true;
}

export function createObject(
	source: Scene,
	roomCode: string,
	kind: PrimitiveObjectKind,
	origin: ObjectOrigin = 'user'
): DesignObject {
	const room = source.rooms.find((item) => item.sourceCode === roomCode);
	if (!room || !KINDS.includes(kind)) {
		throw new Error(m.err_room_or_kind());
	}

	return placeObject(source, {
		id: `design-${crypto.randomUUID()}`,
		name: OBJECT_NAMES[kind],
		kind,
		roomCode,
		position: [room.labelPosition[0], 0, room.labelPosition[2]],
		rotationY: 0,
		dimensions: DEFAULTS[kind].dimensions,
		color: DEFAULTS[kind].color,
		origin
	});
}

export function createImportedObject(
	source: Scene,
	roomCode: string,
	input: ModelAsset,
	origin: ObjectOrigin = 'user'
): DesignObject {
	const asset = parseAsset(input);
	const room = source.rooms.find((item) => item.sourceCode === roomCode);
	if (!room) {
		throw new Error(m.err_room_code_hint());
	}

	return placeObject(source, {
		id: `design-${crypto.randomUUID()}`,
		name: asset.name,
		kind: 'imported',
		assetId: asset.id,
		roomCode,
		position: [room.labelPosition[0], 0, room.labelPosition[2]],
		rotationY: 0,
		dimensions: asset.dimensions,
		color: '#ffffff',
		origin
	}, [asset]);
}

/** Place either model kind against the same authoritative room floor. */
function placeObject(source: Scene, object: DesignObject, assets: readonly ModelAsset[] = []): DesignObject {
	const room = source.rooms.find((item) => item.sourceCode === object.roomCode);
	const floor = source.objects.find((item) => item.id === room?.floorObjectId);
	if (!floor) {
		throw new Error(m.err_room_or_kind());
	}
	if (fitsRoom(source, object)) {
		return parseObject(source, object, assets);
	}

	const { outer } = worldFootprint(floor);
	const minimumX = Math.min(...outer.map(([x]) => x));
	const maximumX = Math.max(...outer.map(([x]) => x));
	const minimumZ = Math.min(...outer.map(([, z]) => z));
	const maximumZ = Math.max(...outer.map(([, z]) => z));
	for (let x = minimumX + POSITION_STEP; x < maximumX; x += POSITION_STEP) {
		for (let z = minimumZ + POSITION_STEP; z < maximumZ; z += POSITION_STEP) {
			const candidate = { ...object, position: [x, 0, z] as Vec3 };
			if (fitsRoom(source, candidate)) {
				return parseObject(source, candidate, assets);
			}
		}
	}

	throw new Error(m.err_room_too_small());
}

export function createLight(
	source: Scene,
	roomCode: string,
	kind: LightKind,
	origin: ObjectOrigin = 'user'
): DesignLight {
	if (!LIGHT_KINDS.includes(kind)) {
		throw new Error(m.err_light_kind());
	}

	// Reuse verified floor placement rather than trusting the room label inside holes.
	const anchor = createObject(source, roomCode, 'pedestal', origin);
	const ceilingHeight = source.assumptions.ceilingUndersideM - 0.15;
	return parseLight(source, {
		id: `light-${crypto.randomUUID()}`, name: LIGHT_NAMES[kind], kind, roomCode,
		position: [anchor.position[0], kind === 'point' ? Math.min(1.8, ceilingHeight) : ceilingHeight, anchor.position[2]],
		target: [anchor.position[0], 0, anchor.position[2]],
		color: '#fff0d2', power: kind === 'ceiling' ? 2400 : kind === 'spot' ? 1600 : 900,
		range: 12, angle: kind === 'spot' ? Math.PI / 6 : Math.PI / 3,
		enabled: true, origin
	});
}

export function createProject(source: Scene): Project {
	const objects: DesignObject[] = [];
	if (source.rooms.some((room) => room.sourceCode === '011')) {
		const seeds: readonly { kind: PrimitiveObjectKind; position: Vec3 }[] = [
			{ kind: 'showcase', position: [-16, 0, 0.7] },
			{ kind: 'showcase', position: [-13, 0, 0.7] },
			{ kind: 'pedestal', position: [-14.5, 0, -2] },
			{ kind: 'bench', position: [-14.5, 0, 3] }
		];
		for (const [index, seed] of seeds.entries()) {
			const object = createObject(source, '011', seed.kind, 'demo');
			const placed: DesignObject = {
				...object,
				id: `design-demo-${index + 1}`,
				name: `${OBJECT_NAMES[seed.kind]} · demo`,
				position: seed.position
			};
			objects.push(fitsRoom(source, placed) ? placed : { ...object, id: placed.id, name: placed.name });
		}
	}

	return parseProject(source, {
		version: 4,
		sourceId: source.id,
		sourceRevision: source.revision,
		revision: 0,
		assets: [],
		objects,
		materialOverrides: {},
		lights: [],
		lighting: { daylight: 1 }
	});
}

export function parseProject(source: Scene, input: unknown): Project {
	const value = record(input, m.err_label_project());
	const versionOne = value.version === 1;
	const legacy = value.version === 1 || value.version === 2;
	const hasAssets = value.version === 4;
	exactKeys(value, versionOne
		? ['version', 'sourceId', 'sourceRevision', 'revision', 'objects']
		: legacy ? ['version', 'sourceId', 'sourceRevision', 'revision', 'objects', 'materialOverrides']
			: ['version', 'sourceId', 'sourceRevision', 'revision', 'objects', 'materialOverrides', 'lights', 'lighting', ...(hasAssets ? ['assets'] : [])], m.err_label_project());
	if ((value.version !== 1 && value.version !== 2 && value.version !== 3 && value.version !== 4) || value.sourceId !== source.id || value.sourceRevision !== source.revision) {
		throw new Error(m.err_project_version());
	}
	const assetInputs = hasAssets ? value.assets : [];
	if (!Array.isArray(assetInputs) || assetInputs.length > MAX_ASSETS) {
		throw new Error(`A project supports at most ${MAX_ASSETS} model assets.`);
	}
	const assets = assetInputs.map(parseAsset);
	if (new Set(assets.map((asset) => asset.id)).size !== assets.length) {
		throw new Error('Model asset IDs must be unique.');
	}
	if (assets.reduce((sum, asset) => sum + asset.triangleCount, 0) > MAX_ASSET_CATALOG_TRIANGLES) {
		throw new Error(`Model assets exceed ${MAX_ASSET_CATALOG_TRIANGLES} triangles.`);
	}
	if (!Array.isArray(value.objects) || value.objects.length > MAX_OBJECTS) {
		throw new Error(m.err_project_max_objects({ maximum: MAX_OBJECTS }));
	}

	const objects = value.objects.map((object) => parseObject(source, object, assets));
	if (new Set(objects.map((object) => object.id)).size !== objects.length) {
		throw new Error(m.err_unique_ids());
	}
	const triangleCount = objects.reduce((sum, object) => sum + (object.kind === 'imported' ? assets.find((asset) => asset.id === object.assetId)!.triangleCount : 0), 0);
	if (triangleCount > MAX_PROP_TRIANGLES) {
		throw new Error(`Imported objects exceed ${MAX_PROP_TRIANGLES} rendered triangles.`);
	}
	const overrides = versionOne ? {} : record(value.materialOverrides, m.err_label_surface_materials());
	const objectIds = new Set([...source.objects, ...objects].map((object) => object.id));
	const materialOverrides: Record<string, SurfaceMaterial> = {};
	for (const [id, material] of Object.entries(overrides)) {
		if (!objectIds.has(id)) {
			throw new Error(m.err_surface_missing({ id }));
		}
		materialOverrides[id] = parseSurfaceMaterial(material);
	}
	const lightInputs = legacy ? [] : value.lights;
	if (!Array.isArray(lightInputs) || lightInputs.length > MAX_LIGHTS) {
		throw new Error(m.err_light_limit({ maximum: MAX_LIGHTS }));
	}
	const lights = lightInputs.map((light) => parseLight(source, light));
	if (new Set(lights.map((light) => light.id)).size !== lights.length) {
		throw new Error(m.err_unique_ids());
	}

	return Object.freeze({
		version: 4,
		sourceId: source.id,
		sourceRevision: source.revision,
		revision: revision(value.revision),
		assets: Object.freeze(assets),
		objects: Object.freeze(objects),
		materialOverrides: Object.freeze(materialOverrides),
		lights: Object.freeze(lights),
		lighting: parseLighting(legacy ? { daylight: 1 } : value.lighting)
	});
}

export function serializeProject(project: Project): string {
	return JSON.stringify(project, null, 2);
}

/** Validate an entire batch on a copy, publishing exactly one new revision on success. */
export function applyOperations(source: Scene, project: Project, input: unknown): Project {
	const batch = record(input, m.err_label_batch());
	exactKeys(batch, ['expectedRevision', 'operations'], m.err_label_batch());
	if (revision(batch.expectedRevision) !== project.revision) {
		throw new Error(m.err_stale_project());
	}
	if (
		!Array.isArray(batch.operations) ||
		batch.operations.length === 0 ||
		batch.operations.length > MAX_OPERATIONS
	) {
		throw new Error(m.err_batch_size({ maximum: MAX_OPERATIONS }));
	}

	const validated = parseProject(source, project);
	const assets = [...validated.assets];
	const objects = [...validated.objects];
	const materialOverrides = { ...validated.materialOverrides };
	const lights = [...validated.lights];
	let lighting = validated.lighting;
	for (const inputOperation of batch.operations) {
		const operation = record(inputOperation, m.err_label_operation());
		if (operation.type === 'registerAsset') {
			exactKeys(operation, ['type', 'asset'], 'registerAsset');
			const asset = parseAsset(operation.asset);
			if (assets.some((entry) => entry.id === asset.id)) {
				throw new Error('Model asset is already registered.');
			}
			assets.push(asset);
			continue;
		}
		if (operation.type === 'addLight') {
			exactKeys(operation, ['type', 'light'], 'addLight');
			const light = parseLight(source, operation.light);
			if (lights.some((item) => item.id === light.id)) {
				throw new Error(m.err_object_exists({ id: light.id }));
			}
			lights.push(light);
			continue;
		}
		if (operation.type === 'setLighting') {
			exactKeys(operation, ['type', 'daylight'], 'setLighting');
			lighting = parseLighting({ daylight: operation.daylight });
			continue;
		}
		if (operation.type === 'updateLight' || operation.type === 'removeLight') {
			exactKeys(operation, operation.type === 'updateLight' ? ['type', 'id', 'patch'] : ['type', 'id'], operation.type);
			const index = lights.findIndex((light) => light.id === operation.id);
			const light = lights[index];
			if (!light) {
				throw new Error(m.err_light_missing({ id: String(operation.id) }));
			}
			if (operation.type === 'removeLight') {
				lights.splice(index, 1);
				continue;
			}

			const patch = record(operation.patch, m.err_label_light());
			if (Object.keys(patch).length === 0 || Object.keys(patch).some((key) => !LIGHT_PATCH_FIELDS.includes(key))) {
				throw new Error(m.err_light_patch());
			}
			lights[index] = parseLight(source, { ...light, ...patch });
			continue;
		}
		if (operation.type === 'addObject') {
			exactKeys(operation, ['type', 'object'], 'addObject');
			const object = parseObject(source, operation.object, assets);
			if (objects.some((item) => item.id === object.id)) {
				throw new Error(m.err_object_exists({ id: object.id }));
			}
			objects.push(object);
			continue;
		}
		if (operation.type === 'setSurfaceMaterial') {
			exactKeys(operation, ['type', 'ids', 'material'], 'setSurfaceMaterial');
			if (
				!Array.isArray(operation.ids) || operation.ids.length === 0 ||
				operation.ids.length > source.objects.length + objects.length || new Set(operation.ids).size !== operation.ids.length
			) {
				throw new Error(m.err_surface_ids());
			}
			const objectIds = new Set([...source.objects, ...objects].map((object) => object.id));
			const material = operation.material === null ? null : parseSurfaceMaterial(operation.material);
			for (const id of operation.ids) {
				if (typeof id !== 'string' || !objectIds.has(id)) {
					throw new Error(m.err_surface_missing({ id: String(id) }));
				}
				if (material === null) {
					delete materialOverrides[id];
					continue;
				}
				materialOverrides[id] = material;
			}
			continue;
		}
		if (typeof operation.id !== 'string') {
			throw new Error(m.err_operation_id());
		}
		if (source.objects.some((object) => object.id === operation.id)) {
			throw new Error(m.err_architecture_locked());
		}

		const index = objects.findIndex((object) => object.id === operation.id);
		const object = objects[index];
		if (!object) {
			throw new Error(m.err_object_missing({ id: operation.id }));
		}

		switch (operation.type) {
			case 'moveObject':
				exactKeys(operation, ['type', 'id', 'position'], 'moveObject');
				objects[index] = parseObject(source, { ...object, position: operation.position }, assets);
				break;
			case 'rotateObject':
				exactKeys(operation, ['type', 'id', 'rotationY'], 'rotateObject');
				objects[index] = parseObject(source, { ...object, rotationY: operation.rotationY }, assets);
				break;
			case 'resizeObject':
				exactKeys(operation, ['type', 'id', 'dimensions'], 'resizeObject');
				objects[index] = parseObject(source, { ...object, dimensions: operation.dimensions }, assets);
				break;
			case 'setMaterial':
				exactKeys(operation, ['type', 'id', 'color'], 'setMaterial');
				objects[index] = parseObject(source, { ...object, color: operation.color }, assets);
				if (materialOverrides[object.id]) {
					materialOverrides[object.id] = Object.freeze({ ...materialOverrides[object.id]!, color: objects[index]!.color });
				} else if (object.kind === 'imported') {
					materialOverrides[object.id] = Object.freeze(defaultDesignMaterial(objects[index]!));
				}
				break;
			case 'removeObject':
				exactKeys(operation, ['type', 'id'], 'removeObject');
				objects.splice(index, 1);
				delete materialOverrides[object.id];
				break;
			default:
				throw new Error(m.err_unknown_operation());
		}
	}

	return parseProject(source, { ...validated, revision: nextRevision(project.revision), assets, objects, materialOverrides, lights, lighting });
}

export class ProjectHistory {
	readonly #source: Scene;
	#current: Project;
	#undo: Project[] = [];
	#redo: Project[] = [];

	constructor(source: Scene, initial: Project) {
		this.#source = source;
		this.#current = parseProject(source, initial);
	}

	get current(): Project {
		return this.#current;
	}

	get canUndo(): boolean {
		return this.#undo.length > 0;
	}

	get canRedo(): boolean {
		return this.#redo.length > 0;
	}

	/** Keep local model data alive while any reversible project still owns it. */
	get referencedAssetIds(): ReadonlySet<string> {
		const ids = new Set<string>();
		for (const project of [this.#current, ...this.#undo, ...this.#redo]) {
			for (const asset of project.assets) {
				ids.add(asset.id);
			}
		}
		return ids;
	}

	apply(batch: unknown): Project {
		const next = applyOperations(this.#source, this.#current, batch);
		this.#undo.push(this.#current);
		this.#undo = this.#undo.slice(-MAX_HISTORY);
		this.#redo = [];
		this.#current = next;
		return next;
	}

	undo(): Project {
		const previous = this.#undo.at(-1);
		if (!previous) {
			return this.#current;
		}

		const next = parseProject(this.#source, {
			...previous,
			revision: nextRevision(this.#current.revision)
		});
		this.#undo.pop();
		this.#redo.push(this.#current);
		this.#current = next;
		return next;
	}

	redo(): Project {
		const previous = this.#redo.at(-1);
		if (!previous) {
			return this.#current;
		}

		const next = parseProject(this.#source, {
			...previous,
			revision: nextRevision(this.#current.revision)
		});
		this.#redo.pop();
		this.#undo.push(this.#current);
		this.#current = next;
		return next;
	}

	/** Import and reset are themselves undoable; imported revisions never rewind the clock. */
	replace(project: Project): Project {
		const next = parseProject(this.#source, {
			...project,
			revision: nextRevision(this.#current.revision)
		});
		this.#undo.push(this.#current);
		this.#undo = this.#undo.slice(-MAX_HISTORY);
		this.#redo = [];
		this.#current = next;
		return next;
	}
}

interface ProjectStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export function loadProject(
	source: Scene,
	storage: Pick<ProjectStorage, 'getItem'>
): { project: Project; error: string | null; restored: boolean } {
	try {
		const saved = storage.getItem(PROJECT_STORAGE_KEY);
		if (saved === null) {
			return { project: createProject(source), error: null, restored: false };
		}

		return { project: parseProject(source, JSON.parse(saved)), error: null, restored: true };
	} catch (error) {
		return {
			project: createProject(source),
			error: m.err_local_load({ detail: error instanceof Error ? error.message : String(error) }),
			restored: false
		};
	}
}

export function saveProject(
	storage: Pick<ProjectStorage, 'setItem'>,
	project: Project
): { ok: true } | { ok: false; error: string } {
	try {
		storage.setItem(PROJECT_STORAGE_KEY, serializeProject(project));
		return { ok: true };
	} catch (error) {
		return {
			ok: false,
			error: m.err_project_save({ detail: error instanceof Error ? error.message : String(error) })
		};
	}
}
