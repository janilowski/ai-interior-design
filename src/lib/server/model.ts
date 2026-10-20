import data from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '#lib/model-types.js';

// The supplied package is immutable. User arrangements are stored separately.
export const source = data as unknown as Scene;
