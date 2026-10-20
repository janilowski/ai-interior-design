import { defaultSurfaceMaterial, MATERIAL_FINISHES, MAX_TEXTURE_SCALE, MIN_TEXTURE_SCALE } from '../materials.js';
import type { Scene, SceneObject } from '../model-types.js';
import { applyOperations, MAX_OPERATIONS, type Operation, type Project } from '../project.js';

const VECTOR_SCHEMA = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const ID_SCHEMA = { type: 'string', pattern: '^design-[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$' };
const COLOR_SCHEMA = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
const SURFACE_MATERIAL_SCHEMA = {
	type: 'object', additionalProperties: false, required: ['finish', 'color', 'roughness', 'textureScale'],
	properties: {
		finish: { type: 'string', enum: MATERIAL_FINISHES.map((finish) => finish.value) },
		color: COLOR_SCHEMA,
		roughness: { type: 'number', minimum: 0, maximum: 1 },
		textureScale: { type: 'number', minimum: MIN_TEXTURE_SCALE, maximum: MAX_TEXTURE_SCALE }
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

const OPERATION_SCHEMAS = [
	{ type: 'object', additionalProperties: false, required: ['type', 'object'], properties: { type: { const: 'addObject' }, object: OBJECT_SCHEMA } },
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
	{ type: 'function', name: 'getSelection', description: 'Read selected room and object, staged furniture and surface materials, separate geometry/material permissions, finish presets and original project revision.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
	{ type: 'function', name: 'inspectRoom', description: 'Read room polygon in metres in XZ, architecture and editable furniture. Defaults to selected room. Filter category walls for exact wall IDs and current materials. Inspect before arranging furniture.', inputSchema: { type: 'object', properties: { roomCode: { type: 'string' }, category: { type: 'string', enum: CATEGORIES } }, additionalProperties: false } },
	{ type: 'function', name: 'getObject', description: 'Read exact object ID, geometry permissions and effective material. Source architecture geometry is locked, but its surface material is editable through setSurfaceMaterial.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
	{ type: 'function', name: 'applySceneChanges', description: 'Stage an atomic transaction. expectedRevision is the original revision on every call this turn. All calls commit as one undo action; any invalid call cancels the entire turn. New furniture requires origin ai and design- IDs. setMaterial changes furniture color. setSurfaceMaterial changes only source architecture appearance, using exact source IDs and a finish, color, roughness and textureScale in metres; material null restores the original. Architecture position, shape, dimensions, rotation and existence remain locked.', inputSchema: { type: 'object', additionalProperties: false, required: ['expectedRevision', 'operations'], properties: { expectedRevision: { type: 'integer', minimum: 0 }, operations: { type: 'array', minItems: 1, maxItems: MAX_OPERATIONS, items: { anyOf: OPERATION_SCHEMAS } } } } }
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
				throw new Error('Argumenty narzędzia muszą być obiektem.');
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
				const architecture = this.source.objects.filter((object) => object.roomIds.includes(this.selectedRoomCode)).map((object) => ({
					id: object.id, category: object.category, roomCodes: object.roomIds,
					permissions: { geometryLocked: true, materialEditable: true },
					material: this.draft.materialOverrides[object.id] ?? defaultSurfaceMaterial(this.source, object),
					materialOverride: this.draft.materialOverrides[object.id] ?? null
				}));
				return {
					expectedRevision: this.project.revision, selectedRoomCode: this.selectedRoomCode,
					selectedObjectId: this.selectedObjectId ?? null,
					selectedObject: selectedOriginal ? this.describeSourceObject(selectedOriginal) : selectedDesign ? { ...selectedDesign, permissions: { geometryLocked: false, materialEditable: true } } : null,
					editableObjects: this.draft.objects.filter((object) => object.roomCode === this.selectedRoomCode),
					architecture, materialOverrides: Object.fromEntries(architecture.filter((object) => object.materialOverride !== null).map((object) => [object.id, object.materialOverride])),
					materialFinishes: MATERIAL_FINISHES
				};
			}
			if (name === 'inspectRoom') {
				this.checkKeys(args, [], ['roomCode', 'category']);
				if (args.category !== undefined && (typeof args.category !== 'string' || !CATEGORIES.includes(args.category))) {
					throw new Error('Nieznana kategoria obiektów.');
				}
				const room = this.source.rooms.find((entry) => entry.sourceCode === (args.roomCode ?? this.selectedRoomCode));
				if (!room) {
					throw new Error('Nieznany kod pomieszczenia.');
				}
				const floor = this.source.objects.find((object) => object.id === room.floorObjectId);
				return {
					roomCode: room.sourceCode, areaM2: room.netAreaM2, labelPosition: room.labelPosition,
					floor: floor ? { geometry: floor.geometry, transform: floor.transform } : null,
					architecture: this.source.objects.filter((object) => object.roomIds.includes(room.sourceCode) && (!args.category || object.category === args.category)).map((object) => this.describeSourceObject(object)),
					objects: this.draft.objects.filter((object) => object.roomCode === room.sourceCode),
					materialFinishes: MATERIAL_FINISHES,
					stairsExcluded: room.flatStairPlaceholder, assumedHeightM: this.source.assumptions.ceilingUndersideM
				};
			}
			if (name === 'getObject') {
				this.checkKeys(args, ['id']);
				const object = this.draft.objects.find((entry) => entry.id === args.id);
				if (object) {
					return { ...object, permissions: { geometryLocked: false, materialEditable: true } };
				}
				const original = this.source.objects.find((entry) => entry.id === args.id);
				if (!original) {
					throw new Error('Nieznany identyfikator obiektu.');
				}
				return this.describeSourceObject(original);
			}
			if (name !== 'applySceneChanges') {
				throw new Error('Dozwolone są wyłącznie narzędzia sceny.');
			}
			this.checkKeys(args, ['expectedRevision', 'operations']);
			if (args.expectedRevision !== this.project.revision || !Array.isArray(args.operations)) {
				throw new Error('Nieaktualna rewizja lub nieprawidłowe operacje.');
			}
			for (const operation of args.operations) {
				if (operation?.type === 'addObject' && operation.object?.origin !== 'ai') {
					throw new Error('Nowe obiekty agenta muszą mieć pochodzenie ai.');
				}
			}
			const combined = [...this.operations, ...args.operations] as Operation[];
			this.draft = applyOperations(this.source, this.project, { expectedRevision: this.project.revision, operations: combined });
			this.operations = combined;
			return { staged: combined.length, expectedRevision: this.project.revision, objects: this.draft.objects.filter((object) => object.roomCode === this.selectedRoomCode), materialOverrides: this.draft.materialOverrides, note: 'Changes are staged until the entire turn succeeds.' };
		} catch (reason) {
			this.failed = true;
			throw reason;
		}
	}

	finish(): readonly Operation[] {
		if (this.failed) {
			throw new Error('Narzędzie odrzuciło zmianę. Cała tura została anulowana; projekt pozostaje bez zmian.');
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

	private checkKeys(args: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): void {
		if (keys.some((key) => !(key in args)) || Object.keys(args).some((key) => !keys.includes(key) && !optional.includes(key))) {
			throw new Error('Nieprawidłowe pola narzędzia.');
		}
	}
}
