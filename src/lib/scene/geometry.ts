import {
  BoxGeometry,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Path,
  Shape,
  Vector2,
  type Material,
  type Object3D
} from 'three';
import type { SceneObject } from '#lib/model-types.js';
import type { DesignObject } from '#lib/project.js';

/** Reflect the polygon's second axis before rotating so XZ metres stay unchanged. */
export function sourceGeometry(object: SceneObject): ExtrudeGeometry {
  const shape = new Shape(object.geometry.outer.map(([x, z]) => new Vector2(x, -z)));
  shape.holes = object.geometry.holes.map((ring) => new Path(ring.map(([x, z]) => new Vector2(x, -z))));

  const geometry = new ExtrudeGeometry(shape, {
    depth: object.geometry.height,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 1,
    UVGenerator: {
      generateTopUV(_geometry, vertices, a, b, c) {
        return [a, b, c].map((index) => new Vector2(vertices[index * 3], vertices[index * 3 + 1]));
      },
      generateSideWallUV(_geometry, vertices, a, b, c, d) {
        const dx = vertices[b * 3] - vertices[a * 3];
        const dy = vertices[b * 3 + 1] - vertices[a * 3 + 1];
        const length = Math.hypot(dx, dy) || 1;
        // Project along each edge, rather than an axis that stretches diagonal walls.
        return [a, b, c, d].map((index) => new Vector2(
          (vertices[index * 3] * dx + vertices[index * 3 + 1] * dy) / length,
          vertices[index * 3 + 2] + object.geometry.baseY
        ));
      }
    }
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, object.geometry.baseY, 0);
  geometry.computeBoundingBox();
  return geometry;
}

/** The group owns the supplied opaque surface material, but not its shared maps. */
export function designGroup(object: DesignObject, surface?: MeshStandardMaterial): Group {
  const group = new Group();
  const [width, height, depth] = object.dimensions;
  surface ??= new MeshStandardMaterial({ color: object.color, roughness: 0.68 });
  surface.name = 'design-surface';
  const metal = new MeshStandardMaterial({ color: '#4e605d', roughness: 0.45, metalness: 0.4 });

  if (object.kind === 'showcase') {
    const baseHeight = height * 0.23;
    const frameWidth = Math.min(width, depth) * 0.035;
    const glass = new MeshStandardMaterial({
      color: new Color(object.color).lerp(new Color('#d3eee6'), 0.75),
      transparent: true,
      opacity: 0.23,
      roughness: 0.13,
      metalness: 0.08,
      depthWrite: false,
      side: DoubleSide
    });
    const base = new Mesh(new BoxGeometry(width, baseHeight, depth), surface);
    base.position.y = baseHeight / 2;
    group.add(base);

    const caseMesh = new Mesh(new BoxGeometry(width, height - baseHeight, depth), glass);
    caseMesh.position.y = baseHeight + (height - baseHeight) / 2;
    group.add(caseMesh);

    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const frame = new Mesh(new BoxGeometry(frameWidth, height - baseHeight, frameWidth), metal);
        frame.position.set(x * (width - frameWidth) / 2, (height + baseHeight) / 2, z * (depth - frameWidth) / 2);
        group.add(frame);
      }
    }

    const exhibit = new Mesh(new BoxGeometry(width * 0.3, height * 0.23, depth * 0.3), surface);
    exhibit.rotation.y = Math.PI / 6;
    exhibit.position.y = baseHeight + height * 0.23 / 2;
    group.add(exhibit);
    const lid = new Mesh(new BoxGeometry(width, frameWidth, depth), metal);
    lid.position.y = height - frameWidth / 2;
    group.add(lid);
  } else if (object.kind === 'bench') {
    const seatHeight = height * 0.22;
    const seat = new Mesh(new BoxGeometry(width, seatHeight, depth), surface);
    seat.position.y = height - seatHeight / 2;
    group.add(seat);

    for (const x of [-1, 1]) {
      const leg = new Mesh(new BoxGeometry(width * 0.08, height - seatHeight, depth * 0.7), metal);
      leg.position.set(x * width * 0.34, (height - seatHeight) / 2, 0);
      group.add(leg);
    }
  } else if (object.kind === 'panel') {
    const footHeight = height * 0.025;
    const board = new Mesh(new BoxGeometry(width, height - footHeight, depth * 0.35), surface);
    board.position.y = (height + footHeight) / 2;
    group.add(board);

    for (const x of [-1, 1]) {
      const foot = new Mesh(new BoxGeometry(width * 0.13, footHeight, depth), metal);
      foot.position.set(x * width * 0.32, footHeight / 2, 0);
      group.add(foot);
    }
  } else {
    const body = new Mesh(new BoxGeometry(width, height, depth), surface);
    body.position.y = height / 2;
    group.add(body);
  }

  group.position.set(...object.position);
  group.rotation.y = object.rotationY;
  group.userData.objectId = object.id;
  group.traverse((child) => {
    child.userData.objectId = object.id;
    if (child instanceof Mesh) {
      child.castShadow = !child.material.transparent;
      child.receiveShadow = true;
      if (child.material === surface) {
        const dimensions = child.geometry.parameters;
        const uv = child.geometry.getAttribute('uv');
        const sizes = [
          [dimensions.depth, dimensions.height], [dimensions.depth, dimensions.height],
          [dimensions.width, dimensions.depth], [dimensions.width, dimensions.depth],
          [dimensions.width, dimensions.height], [dimensions.width, dimensions.height]
        ];
        // A 2 m seat repeats twice, rather than stretching the entire pattern once.
        for (let face = 0; face < sizes.length; face += 1) {
          for (let vertex = face * 4; vertex < (face + 1) * 4; vertex += 1) {
            uv.setXY(vertex, uv.getX(vertex) * sizes[face]![0]!, uv.getY(vertex) * sizes[face]![1]!);
          }
        }
      }
    }
  });
  return group;
}

/** Raw Three objects are outside Threlte's automatic resource ownership. */
export function disposeGroup(group: Object3D): void {
  const materials = new Set<Material>();
  group.traverse((object) => {
    if (!(object instanceof Mesh)) {
      return;
    }

    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
    }
  });
  for (const material of materials) {
    material.dispose();
  }
  group.clear();
}
