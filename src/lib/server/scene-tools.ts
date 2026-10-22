import { m } from '#lib/paraglide/messages.js';
import { defaultDesignMaterial, defaultSurfaceMaterial, MATERIAL_FINISHES, MAX_BUMP_STRENGTH, MAX_TEXTURE_SCALE, MIN_TEXTURE_SCALE } from '../materials.js';
import type { Scene, SceneObject } from '../model-types.js';
import { applyOperations, MAX_OPERATIONS, type DesignObject, type Operation, type Project } from '../project.js';
import { LIGHT_KINDS, MAX_LIGHT_ANGLE, MAX_LIGHT_POWER, MAX_LIGHT_RANGE, MAX_LIGHTS, MIN_LIGHT_ANGLE, MIN_LIGHT_RANGE, type DesignLight } from '../lights.js';
import { ASSET_ID } from '../props/types.js';

const VECTOR_SCHEMA = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const ID_SCHEMA = { type: 'string', pattern: '^design-[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$' };
const COLOR_SCHEMA = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
const LIGHT_ID_SCHEMA = { type: 'string', pattern: '^light-[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$' };
const LIGHT_PATCH_PROPERTIES = {
	name: { type: 'string', minLength: 1, maxLength: 100 },
	kind: { type: 'string', enum: LIGHT_KINDS }, roomCode: { type: 'string' },
	position: VECTOR_SCHEMA, target: VECTOR_SCHEMA, color: COLOR_SCHEMA,
	power: { type: 'number', minimum: 0, maximum: MAX_LIGHT_POWER },
	range: { type: 'number', minimum: MIN_LIGHT_RANGE, maximum: MAX_LIGHT_RANGE },
	angle: { type: 'number', minimum: MIN_LIGHT_ANGLE, maximum: MAX_LIGHT_ANGLE },
	enabled: { type: 'boolean' }
};
const LIGHT_SCHEMA = {
	type: 'object', additionalProperties: false,
	required: ['id', ...Object.keys(LIGHT_PATCH_PROPERTIES), 'origin'],
	properties: { id: LIGHT_ID_SCHEMA, ...LIGHT_PATCH_PROPERTIES, origin: { type: 'string', const: 'ai' } }
};
const SURFACE_MATERIAL_SCHEMA = {
	type: 'object', additionalProperties: false, required: ['finish', 'color', 'roughness', 'textureScale', 'bumpStrength'],
	properties: {
		finish: { type: 'string', enum: MATERIAL_FINISHES.map((finish) => finish.value) },
		color: COLOR_SCHEMA,
		roughness: { type: 'number', minimum: 0, maximum: 1 },
		textureScale: { type: 'number', minimum: MIN_TEXTURE_SCALE, maximum: MAX_TEXTURE_SCALE },
		bumpStrength: { type: 'number', minimum: 0, maximum: MAX_BUMP_STRENGTH }
	}
};
const CATEGORIES = ['floors', 'walls', 'columns', 'sills', 'glazing', 'doors', 'partitions', 'railings', 'ceilings', 'unresolved', 'furniture', 'exhibits'];

const OBJECT_SCHEMA = {
	type: 'object', additionalProperties: false,
	required: ['id', 'name', 'kind', 'roomCode', 'position', 'rotationY', 'dimensions', 'color', 'origin'],
	properties: {
		id: ID_SCHEMA, name: { type: 'string', minLength: 1, maxLength: 100 },
		kind: { type: 'string', enum: ['showcase', 'pedestal', 'panel', 'bench'] },
		roomCode: { type: 'string' }, position: VECTOR_SCHEMA, rotationY: { type: 'number' }, dimensions: VECTOR_SCHEMA,
		color: COLOR_SCHEMA, origin: { type: 'string', const: 'ai' }
	}
};

const IMPORTED_OBJECT_SCHEMA = {
	...OBJECT_SCHEMA,
	required: [...OBJECT_SCHEMA.required, 'assetId'],
	properties: {
		...OBJECT_SCHEMA.properties,
		kind: { type: 'string', const: 'imported' },
		assetId: { type: 'string', pattern: ASSET_ID.source }
	}
};

const OPERATION_SCHEMAS = [
	{ type: 'object', additionalProperties: false, required: ['type', 'light'], properties: { type: { const: 'addLight' }, light: LIGHT_SCHEMA } },
	{ type: 'object', additionalProperties: false, required: ['type', 'id', 'patch'], properties: { type: { const: 'updateLight' }, id: LIGHT_ID_SCHEMA, patch: { type: 'object', additionalProperties: false, minProperties: 1, properties: LIGHT_PATCH_PROPERTIES } } },
	{ type: 'object', additionalProperties: false, required: ['type', 'id'], properties: { type: { const: 'removeLight' }, id: LIGHT_ID_SCHEMA } },
	{ type: 'object', additionalProperties: false, required: ['type', 'daylight'], properties: { type: { const: 'setLighting' }, daylight: { type: 'number', minimum: 0, maximum: 1 } } },
	{ type: 'object', additionalProperties: false, required: ['type', 'object'], properties: { type: { const: 'addObject' }, object: { anyOf: [OBJECT_SCHEMA, IMPORTED_OBJECT_SCHEMA] } } },
	...([
		['moveObject', 'position', VECTOR_SCHEMA],
		['rotateObject', 'rotationY', { type: 'number' }],
		['resizeObject', 'dimensions', VECTOR_SCHEMA],
		['setMaterial', 'color', COLOR_SCHEMA]
	] as const).map(([type, key, schema]) => ({ type: 'object', additionalProperties: false, required: ['type', 'id', key], properties: { type: { const: type }, id: ID_SCHEMA, [key]: schema } })),
	{ type: 'object', additionalProperties: false, required: ['type', 'id'], properties: { type: { const: 'removeObject' }, id: ID_SCHEMA } },
	{
		type: 'object', additionalProperties: false, required: ['type', 'ids', 'material'],
		properties: {
			type: { const: 'setSurfaceMaterial' },
			ids: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', minLength: 1 } },
			material: { anyOf: [SURFACE_MATERIAL_SCHEMA, { type: 'null' }] }
		}
	}
];

// These are the only tools made available to the design agent.
export const SCENE_TOOLS = [
	{ type: 'function', name: 'listRooms', description: 'Read room catalogue. sourceCode is used in object roomCode; catalogue id is different.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
	{ type: 'function', name: 'getSelection', description: 'Read selected room and object, staged furniture, registered model asset metadata, lights, daylight and surface materials, permissions, limits and original project revision. Assets provide IDs and native dimensions in metres; geometry data is unavailable.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
	{ type: 'function', name: 'inspectRoom', description: 'Read room polygon in metres in XZ, architecture, editable furniture and lights. Defaults to selected room. Filter category walls for exact wall IDs and current materials. Inspect before arranging furniture or lights.', inputSchema: { type: 'object', properties: { roomCode: { type: 'string' }, category: { type: 'string', enum: CATEGORIES } }, additionalProperties: false } },
	{ type: 'function', name: 'getObject', description: 'Read exact object or light ID, permissions and effective material. Source architecture geometry is locked; architecture and furniture surfaces are editable through setSurfaceMaterial. Lights are edited through updateLight.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
	{ type: 'function', name: 'applySceneChanges', description: 'Stage an atomic transaction. expectedRevision is the original revision on every call this turn. All calls commit as one undo action; any invalid call cancels the entire turn. New furniture requires origin ai and design- IDs. addObject with kind imported requires an existing assetId from getSelection.assets; use its dimensions for native size and color #ffffff to preserve the original palette. Assets cannot be registered or changed by these tools. New lights require origin ai and light- IDs; at most 8 lights per project. addLight, updateLight (nonempty patch, no id/origin changes) and removeLight edit ceiling, spot or point lights. Light position and target are actual emitter/aim points in metres; power is lumens, range metres, angle radians. setLighting changes daylight from 0 to 1. setMaterial changes furniture color. setSurfaceMaterial changes architecture or furniture appearance, using exact IDs and a finish, color, roughness, textureScale in metres, and bumpStrength from 0 (flat) to 2 (strong); material null restores the original. Furniture surface overrides preserve glass and metal parts. Architecture position, shape, dimensions, rotation and existence remain locked.', inputSchema: { type: 'object', additionalProperties: false, required: ['expectedRevision', 'operations'], properties: { expectedRevision: { type: 'integer', minimum: 0 }, operations: { type: 'array', minItems: 1, maxItems: MAX_OPERATIONS, items: { anyOf: OPERATION_SCHEMAS } } } } }
];

export class SceneTools {
	private operations: Operation[] = [];
	private draft: Project;
	private failed = false;

	constructor(private readonly source: Scene, private readonly project: Project, private readonly selectedRoomCode: string, private readonly selectedObjectId?: string) {
		this.draft = project;
	}

	call(name: string, input: unknown): unknown {
		try {
			if (typeof input !== 'object' || input === null || Array.isArray(input)) {
				throw new Error(m.err_tool_arguments());
			}
			const args = input as Record<string, unknown>;
			if (name === 'listRooms') {
				this.checkKeys(args, []);
				return this.source.rooms.map((room) => ({ id: room.id, roomCode: room.sourceCode, areaM2: room.netAreaM2, stairsExcluded: room.flatStairPlaceholder }));
			}
			if (name === 'getSelection') {
				this.checkKeys(args, []);
				const selectedOriginal = this.source.objects.find((object) => object.id === this.selectedObjectId);
				const selectedDesign = this.draft.objects.find((object) => object.id === this.selectedObjectId);
				const selectedLight = this.draft.lights.find((light) => light.id === this.selectedObjectId);
				const editableObjects = this.draft.objects.filter((object) => object.roomCode === this.selectedRoomCode).map((object) => this.describeDesignObject(object));
				const architecture = this.source.objects.filter((object) => object.roomIds.includes(this.selectedRoomCode)).map((object) => ({
					id: object.id, category: object.category, roomCodes: object.roomIds,
					permissions: { geometryLocked: true, materialEditable: true },
					material: this.draft.materialOverrides[object.id] ?? defaultSurfaceMaterial(this.source, object),
					materialOverride: this.draft.materialOverrides[object.id] ?? null
				}));
				return {
					expectedRevision: this.project.revision, selectedRoomCode: this.selectedRoomCode,
					selectedObjectId: this.selectedObjectId ?? null,
					selectedObject: selectedOriginal ? this.describeSourceObject(selectedOriginal) : selectedDesign ? this.describeDesignObject(selectedDesign) : selectedLight ? this.describeLight(selectedLight) : null,
					editableObjects,
					assets: this.draft.assets,
					lights: this.draft.lights.filter((light) => light.roomCode === this.selectedRoomCode).map((light) => this.describeLight(light)),
					lighting: this.draft.lighting,
					lightLimits: { maximum: MAX_LIGHTS, remaining: MAX_LIGHTS - this.draft.lights.length, maximumPower: MAX_LIGHT_POWER, minimumRange: MIN_LIGHT_RANGE, maximumRange: MAX_LIGHT_RANGE, minimumAngle: MIN_LIGHT_ANGLE, maximumAngle: MAX_LIGHT_ANGLE },
					architecture, materialOverrides: Object.fromEntries([...architecture, ...editableObjects].filter((object) => object.materialOverride !== null).map((object) => [object.id, object.materialOverride])),
					materialFinishes: MATERIAL_FINISHES
				};
			}
			if (name === 'inspectRoom') {
				this.checkKeys(args, [], ['roomCode', 'category']);
				if (args.category !== undefined && (typeof args.category !== 'string' || !CATEGORIES.includes(args.category))) {
					throw new Error(m.err_unknown_category());
				}
				const room = this.source.rooms.find((entry) => entry.sourceCode === (args.roomCode ?? this.selectedRoomCode));
				if (!room) {
					throw new Error(m.err_unknown_room());
				}
				const floor = this.source.objects.find((object) => object.id === room.floorObjectId);
				return {
					roomCode: room.sourceCode, areaM2: room.netAreaM2, labelPosition: room.labelPosition,
					floor: floor ? { geometry: floor.geometry, transform: floor.transform } : null,
					architecture: this.source.objects.filter((object) => object.roomIds.includes(room.sourceCode) && (!args.category || object.category === args.category)).map((object) => this.describeSourceObject(object)),
					objects: this.draft.objects.filter((object) => object.roomCode === room.sourceCode).map((object) => this.describeDesignObject(object)),
					lights: this.draft.lights.filter((light) => light.roomCode === room.sourceCode).map((light) => this.describeLight(light)),
					lighting: this.draft.lighting,
					lightLimits: { maximum: MAX_LIGHTS, remaining: MAX_LIGHTS - this.draft.lights.length, maximumPower: MAX_LIGHT_POWER, minimumRange: MIN_LIGHT_RANGE, maximumRange: MAX_LIGHT_RANGE, minimumAngle: MIN_LIGHT_ANGLE, maximumAngle: MAX_LIGHT_ANGLE },
					materialFinishes: MATERIAL_FINISHES,
					stairsExcluded: room.flatStairPlaceholder, assumedHeightM: this.source.assumptions.ceilingUndersideM
				};
			}
			if (name === 'getObject') {
				this.checkKeys(args, ['id']);
				const light = this.draft.lights.find((entry) => entry.id === args.id);
				if (light) {
					return this.describeLight(light);
				}
				const object = this.draft.objects.find((entry) => entry.id === args.id);
				if (object) {
					return this.describeDesignObject(object);
				}
				const original = this.source.objects.find((entry) => entry.id === args.id);
				if (!original) {
					throw new Error(m.err_unknown_object_id());
				}
				return this.describeSourceObject(original);
			}
			if (name !== 'applySceneChanges') {
				throw new Error(m.err_scene_tools_only());
			}
			this.checkKeys(args, ['expectedRevision', 'operations']);
			if (args.expectedRevision !== this.project.revision || !Array.isArray(args.operations)) {
				throw new Error(m.err_tool_revision());
			}
			for (const operation of args.operations) {
				if (operation?.type === 'registerAsset') {
					throw new Error('Model assets can only be registered through local import.');
				}
				if ((operation?.type === 'addObject' && operation.object?.origin !== 'ai') || (operation?.type === 'addLight' && operation.light?.origin !== 'ai')) {
					throw new Error(m.err_ai_origin());
				}
			}
			const combined = [...this.operations, ...args.operations] as Operation[];
			this.draft = applyOperations(this.source, this.project, { expectedRevision: this.project.revision, operations: combined });
			this.operations = combined;
			return { staged: combined.length, expectedRevision: this.project.revision, objects: this.draft.objects.filter((object) => object.roomCode === this.selectedRoomCode), lights: this.draft.lights.filter((light) => light.roomCode === this.selectedRoomCode), lighting: this.draft.lighting, materialOverrides: this.draft.materialOverrides, note: 'Changes are staged until the entire turn succeeds.' };
		} catch (reason) {
			this.failed = true;
			throw reason;
		}
	}

	finish(): readonly Operation[] {
		if (this.failed) {
			throw new Error(m.err_tool_rejected());
		}
		return this.operations;
	}

	cancel(): void {
		this.failed = true;
		this.operations = [];
		this.draft = this.project;
	}

	private describeSourceObject(object: SceneObject) {
		return {
			...object, permissions: { geometryLocked: true, materialEditable: true },
			material: this.draft.materialOverrides[object.id] ?? defaultSurfaceMaterial(this.source, object),
			materialOverride: this.draft.materialOverrides[object.id] ?? null
		};
	}

	private describeDesignObject(object: DesignObject) {
		return {
			...object, permissions: { geometryLocked: false, materialEditable: true },
			material: this.draft.materialOverrides[object.id] ?? (object.kind === 'imported' ? null : defaultDesignMaterial(object)),
			materialOverride: this.draft.materialOverrides[object.id] ?? null
		};
	}

	private describeLight(light: DesignLight) {
		return { ...light, permissions: { lightingEditable: true, removable: true } };
	}

	private checkKeys(args: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): void {
		if (keys.some((key) => !(key in args)) || Object.keys(args).some((key) => !keys.includes(key) && !optional.includes(key))) {
			throw new Error(m.err_tool_fields());
		}
	}
}
