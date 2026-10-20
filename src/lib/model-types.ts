export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

export type ObjectCategory =
	| 'floors'
	| 'walls'
	| 'columns'
	| 'sills'
	| 'glazing'
	| 'doors'
	| 'partitions'
	| 'railings'
	| 'ceilings'
	| 'unresolved'
	| 'furniture'
	| 'exhibits';

export interface SceneObject {
	readonly id: string;
	readonly name: string;
	readonly category: ObjectCategory;
	/** Original room codes, for example 011, rather than catalogue IDs. */
	readonly roomIds: readonly string[];
	readonly enabled: boolean;
	readonly materialId: string;
	readonly collision: boolean;
	readonly transform: {
		readonly position: Vec3;
		readonly rotationY: number;
		readonly scale: Vec3;
	};
	readonly geometry: {
		readonly type: 'extrudedPolygon';
		readonly outer: readonly Vec2[];
		readonly holes: readonly (readonly Vec2[])[];
		readonly baseY: number;
		readonly height: number;
	};
	readonly source: {
		readonly handles: readonly string[];
		readonly layers: readonly string[];
		readonly method?: string;
		readonly state?: string;
	};
	readonly confidence: string;
	readonly verticalDimensions: 'assumed';
}

export interface Room {
	readonly id: string;
	readonly sourceCode: string;
	readonly name: string;
	readonly floorObjectId: string;
	readonly grossAreaM2: number;
	readonly netAreaM2: number;
	readonly polygonHandle: string;
	readonly labelHandle: string;
	readonly holeHandles: readonly string[];
	readonly flatStairPlaceholder: boolean;
	readonly stairLineLengthM: number;
	readonly candidateWalkable: boolean;
	readonly labelMatch: string;
	readonly labelPosition: Vec3;
}

export interface Scene {
	readonly schemaVersion: '1.0.0';
	readonly id: string;
	readonly revision: number;
	readonly title: string;
	readonly coordinates: {
		readonly unit: 'metre';
		readonly handedness: 'right';
		readonly upAxis: '+Y';
		readonly cadOriginXY: Vec2;
		readonly sourceFloorElevationM: number;
		readonly localWalkingFloorY: 0;
		readonly cadToScene: string;
		readonly sceneToCadXY: string;
		readonly sceneToSourceElevation: string;
	};
	readonly source: {
		readonly fileName: string;
		readonly sha256: string;
		readonly dxfVersion: string;
		readonly originalDwgDecoded: boolean;
		readonly buildingCode: string;
		readonly floorCode: string;
		readonly unitEvidence: readonly string[];
	};
	readonly assumptions: {
		readonly wallHeightM: number;
		readonly ceilingUndersideM: number;
		readonly ceilingThicknessM: number;
		readonly slabThicknessM: number;
		readonly doorHeightM: number;
		readonly sillHeightM: number;
		readonly glazingHeadM: number;
		readonly glazingThicknessM: number;
		readonly partitionHeightM: number;
		readonly railingTopBarBaseM: number;
		readonly railingTopBarDepthM: number;
		readonly status: string;
	};
	readonly limitations: readonly string[];
	readonly materials: Readonly<
		Record<
			string,
			{
				readonly baseColor: readonly [number, number, number, number];
				readonly roughness: number;
				readonly metallic?: number;
			}
		>
	>;
	readonly rooms: readonly Room[];
	readonly objects: readonly SceneObject[];
	readonly viewpoints: readonly {
		readonly id: string;
		readonly roomId: string;
		readonly eye: Vec3;
		readonly target: Vec3;
	}[];
	readonly editContract: {
		readonly identity: string;
		readonly sourceOfTruth: 'scene.json';
		readonly derivedFiles: readonly string[];
		readonly rotationUnit: 'radian';
		readonly editableFields: readonly string[];
		readonly futureActions: readonly string[];
		readonly validation: string;
		readonly architectureProtection: string;
	};
}
