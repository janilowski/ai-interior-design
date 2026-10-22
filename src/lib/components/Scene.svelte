<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { useTask, useThrelte } from '@threlte/core';
  import {
    Box3, BoxHelper, Color, EdgesGeometry,
    Group, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial,
    PerspectiveCamera, PlaneGeometry, Raycaster, Vector2, Vector3
  } from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  import type { Scene } from '#lib/model-types.js';
  import type { DesignObject, OperationBatch, Project } from '#lib/project.js';
  import { designGroup, disposeGroup, sourceGeometry } from '#lib/scene/geometry.js';
  import { SceneLighting, type RenderQuality } from '#lib/scene/lighting.js';
  import { LocalLights } from '#lib/scene/lights.js';
  import { SceneMaterials } from '#lib/scene/materials.js';
  import { EYE_HEIGHT, WALK_SPEED, WalkArea } from '#lib/scene/walk.js';
  import { m } from '#lib/paraglide/messages.js';
  import { VrController, type VrActions, type VrStatus, type VrError } from '#lib/scene/vr.js';
  import { ObjectDrag } from '#lib/scene/object-drag.js';
  import { PropModels } from '#lib/scene/prop-models.js';
  import type { AssetMeshes } from '#lib/props/types.js';

  interface Props {
    source: Scene;
    project: Project;
    selectedId: string | null;
    roomCode: string;
    onselect: (id: string) => void;
    onroom?: (code: string) => void;
    showCeilings: boolean;
    renderQuality?: RenderQuality;
    command: { type: 'top' | 'home' | 'room' | 'walk' | 'orbit' | 'focus'; serial: number };
    onerror?: (message: string) => void;
    onmodechange?: (walking: boolean) => void;
    onvrready?: (actions: VrActions | null) => void;
    onvrstatus?: (status: VrStatus) => void;
    canEdit?: boolean;
    onedit?: (batch: OperationBatch) => boolean;
    ondragchange?: (active: boolean) => void;
    assetMeshes?: AssetMeshes;
  }

  let { source, project, selectedId, roomCode, onselect, onroom, showCeilings, renderQuality = 'balanced', command, onerror, onmodechange, onvrready, onvrstatus, canEdit = false, onedit, ondragchange, assetMeshes = {} }: Props = $props();
  const context = useThrelte();
  const architecture = new Group();
  const furniture = new Group();
  const environment = new Group();
  const meshes = new Map<string, Mesh>();
  const designMeshes = new Map<string, { object: DesignObject; group: Group; material?: MeshStandardMaterial }>();
  const surfaces = untrack(() => new SceneMaterials(source));
  const propModels = new PropModels(surfaces);
  const raycaster = new Raycaster();
  const mouse = new Vector2();
  const keys = new Set<string>();
  const look = new Vector3();
  let controls: OrbitControls | undefined;
  let camera: PerspectiveCamera;
  let walkArea: WalkArea;
  let lighting: SceneLighting | undefined;
  let localLights: LocalLights | undefined;
  let objectDrag: ObjectDrag | undefined;
  let vr: VrController | undefined;
  let vrStatus = $state<VrStatus>('checking');
  const immersive = $derived(vrStatus === 'active' || vrStatus === 'entering');
  const quality = $derived(immersive ? 'economy' : renderQuality);
  let selection: BoxHelper | LineSegments | undefined;
  let ready = $state(false);
  let walking = $state(false);
  let yaw = 0;
  let pitch = 0;
  let pointer: { x: number; y: number; lastX: number; lastY: number; dragged: boolean } | undefined;
  const ORBIT_POLAR_LIMIT = Math.PI / 2 - 0.025;
  const WALK_LOOK_SPEED = 0.004;
  const WALK_PITCH_LIMIT = Math.PI * 0.43;
  const PICK_DRAG_THRESHOLD = 5;
  const GROUND_SIZE = 1000;
  const VR_BODY_HEIGHT = 2.2;

  function exitWalk(): void {
    if (!walking || !controls) {
      return;
    }
    walking = false;
    keys.clear();
    controls.enabled = true;
    controls.target.copy(camera.position).addScaledVector(camera.getWorldDirection(look), 5);
    controls.target.y = 0.5;
    camera.position.y = Math.max(camera.position.y, 4);
    controls.update();
    onmodechange?.(false);
    context.invalidate();
  }

  function frame(box: Box3, mode: 'perspective' | 'top' = 'perspective'): void {
    if (!controls || box.isEmpty() || immersive) {
      return;
    }
    objectDrag?.cancel();
    exitWalk();
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const aspect = Math.max(camera.aspect, 0.4);
    const span = Math.max(size.z, size.x / aspect, 4);
    const distance = span / (2 * Math.tan(camera.fov * Math.PI / 360));
    controls.target.set(center.x, Math.min(center.y, 1), center.z);
    if (mode === 'top') {
      camera.position.set(center.x, distance * 1.12 + 4, center.z + 0.01);
    } else {
      camera.position.set(center.x + distance * 0.55, distance * 0.78 + 3, center.z + distance * 0.72);
    }
    controls.update();
    context.invalidate();
  }

  function roomBounds(): Box3 {
    const room = source.rooms.find((candidate) => candidate.sourceCode === roomCode);
    const floor = room ? meshes.get(room.floorObjectId) : undefined;
    return new Box3().setFromObject(floor ?? architecture);
  }

  function beginWalk(): void {
    if (!controls || immersive) {
      return;
    }
    objectDrag?.cancel();
    const start = walkArea.start(roomCode, project.objects);
    if (!start) {
      onerror?.(m.cmp_walk_unavailable());
      return;
    }
    controls.enabled = false;
    walking = true;
    yaw = 0;
    pitch = 0;
    camera.position.set(start[0], EYE_HEIGHT, start[1]);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(pitch, yaw, 0);
    context.canvas.focus();
    onmodechange?.(true);
    context.invalidate();
  }

  function clearSelection(): void {
    if (!selection) {
      return;
    }
    context.scene.remove(selection);
    selection.geometry.dispose();
    if (Array.isArray(selection.material)) {
      selection.material.forEach((material) => material.dispose());
    } else {
      selection.material.dispose();
    }
    selection = undefined;
  }

  function removeFurniture(id: string): void {
    const entry = designMeshes.get(id);
    if (!entry) { return; }
    furniture.remove(entry.group);
    if (entry.object.kind === 'imported') { propModels.disposeInstance(entry.group); }
    else { disposeGroup(entry.group); }
    designMeshes.delete(id);
  }

  function selectAt(event: PointerEvent): void {
    if (walking || immersive || !pointer || pointer.dragged || event.button !== 0) {
      return;
    }
    const rect = context.canvas.getBoundingClientRect();
    mouse.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(mouse, camera);
    const hit = raycaster.intersectObjects([furniture, architecture, ...(localLights ? [localLights.group] : [])], true).find((result) => {
      const object = result.object;
      return object.visible && typeof object.userData.objectId === 'string';
    });
    if (!hit) {
      return;
    }
    const id = hit.object.userData.objectId as string;
    onselect(id);
    const original = source.objects.find((object) => object.id === id);
    const added = project.objects.find((object) => object.id === id);
    const light = project.lights.find((object) => object.id === id);
    const code = added?.roomCode ?? light?.roomCode ?? original?.roomIds[0];
    if (code) {
      onroom?.(code);
    }
  }

  function pointerDown(event: PointerEvent): void {
    context.canvas.focus({ preventScroll: true });
    pointer = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, dragged: false };
  }

  function pointerMove(event: PointerEvent): void {
    if (!pointer) {
      return;
    }
    if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > PICK_DRAG_THRESHOLD) {
      pointer.dragged = true;
    }
    if (walking && event.buttons === 1) {
      yaw -= (event.clientX - pointer.lastX) * WALK_LOOK_SPEED;
      pitch = Math.max(-WALK_PITCH_LIMIT, Math.min(WALK_PITCH_LIMIT, pitch - (event.clientY - pointer.lastY) * WALK_LOOK_SPEED));
      camera.rotation.set(pitch, yaw, 0, 'YXZ');
      context.invalidate();
    }
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
  }

  function keyDown(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) {
      return;
    }
    if (event.key === 'Escape' && vrStatus === 'active') { void vr?.exit(); return; }
    if (event.key === 'Escape' && walking) {
      exitWalk();
      return;
    }
    if (!walking || !['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
      return;
    }
    event.preventDefault();
    keys.add(event.code);
  }

  useTask((delta) => {
    if (!walking || !ready) {
      return;
    }
    const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const sideways = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    if (!forward && !sideways) {
      return;
    }
    const distance = WALK_SPEED * Math.min(delta, 0.05) / Math.max(1, Math.hypot(forward, sideways));
    const dx = (Math.cos(yaw) * sideways - Math.sin(yaw) * forward) * distance;
    const dz = (-Math.sin(yaw) * sideways - Math.cos(yaw) * forward) * distance;
    const [x, z] = walkArea.move([camera.position.x, camera.position.z], [dx, dz], project.objects);
    camera.position.set(x, EYE_HEIGHT, z);
    context.invalidate();
  }, { running: () => walking, autoInvalidate: false });

  useTask(() => { vr?.update(); }, { running: () => vrStatus === 'active', autoInvalidate: false });

  onMount(() => {
    camera = context.camera.current as PerspectiveCamera;
    camera.fov = 40;
    camera.near = 0.05;
    camera.far = 500;
    camera.updateProjectionMatrix();
    context.scene.background = new Color('#e8ede8');
    controls = new OrbitControls(camera, context.canvas);
    controls.maxPolarAngle = ORBIT_POLAR_LIMIT;
    controls.minDistance = 0.8;
    controls.maxDistance = 180;
    controls.enableDamping = false;
    controls.addEventListener('change', context.invalidate);
    context.canvas.setAttribute('aria-label', `${m.cmp_canvas_help()}${onedit ? ` ${m.cmp_drag_help()}` : ''}`);
    context.canvas.tabIndex = 0;

    for (const object of source.objects) {
      if (!object.enabled) {
        continue;
      }
      const mesh = new Mesh(sourceGeometry(object), surfaces.create(object));
      mesh.position.set(...object.transform.position);
      mesh.rotation.y = object.transform.rotationY;
      mesh.scale.set(...object.transform.scale);
      mesh.userData.objectId = object.id;
      mesh.userData.category = object.category;
      mesh.visible = object.category !== 'ceilings' || showCeilings;
      // A single-level slab only receives shadows; casting it creates floor acne.
      mesh.castShadow = object.category !== 'floors' && (mesh.material as MeshStandardMaterial).opacity === 1;
      mesh.receiveShadow = true;
      architecture.add(mesh);
      meshes.set(object.id, mesh);
    }

    const ground = new Mesh(new PlaneGeometry(GROUND_SIZE, GROUND_SIZE), new MeshStandardMaterial({ color: '#e3e9e2', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.14;
    ground.receiveShadow = true;
    environment.add(ground);
    context.scene.add(architecture, furniture, environment);
    lighting = new SceneLighting(context.renderer, context.scene, new Box3().setFromObject(architecture));
    lighting.setQuality(untrack(() => renderQuality));
    localLights = new LocalLights(context.renderer);
    context.scene.add(localLights.group);
    walkArea = new WalkArea(source);
    objectDrag = new ObjectDrag(context.canvas, camera, controls, source, {
      getProject: () => project,
      getGroup: (id) => designMeshes.get(id)?.group,
      getPickables: () => [furniture, architecture, localLights!.group],
      canStart: () => canEdit && Boolean(onedit) && !walking && !immersive,
      onselect,
      onpreview: () => {
        if (selection instanceof BoxHelper) { selection.update(); }
        lighting?.invalidateShadows();
        localLights?.invalidateShadows();
        context.invalidate();
      },
      onstatechange: (active) => { pointer = undefined; ondragchange?.(active); },
      oncommit: (batch) => onedit?.(batch) ?? false
    });
    const previousRenderMode = context.renderMode.current;
    vr = new VrController(context.renderer, context.scene, camera, new WalkArea(source, VR_BODY_HEIGHT), () => project, () => [architecture, furniture], (status) => {
      if (status === 'entering') { objectDrag?.cancel(); exitWalk(); clearSelection(); }
      vrStatus = status;
      if (controls) { controls.enabled = status !== 'entering' && status !== 'active'; }
      context.renderMode.set(status === 'active' ? 'always' : previousRenderMode);
      onvrstatus?.(status);
      context.invalidate();
    }, (reason: VrError) => {
      const messages = { permission: m.vr_permission, floor: m.vr_floor, start: m.vr_start_failed, room: m.vr_room, tracking: m.vr_tracking };
      onerror?.(messages[reason]());
    });
    onvrready?.({ enter: () => vr!.enter(roomCode), exit: () => vr!.exit() });
    void vr.checkSupport();
    context.canvas.addEventListener('pointerdown', pointerDown);
    context.canvas.addEventListener('pointermove', pointerMove);
    context.canvas.addEventListener('pointerup', selectAt);
    const endPointer = () => { pointer = undefined; };
    const keyUp = (event: KeyboardEvent) => { keys.delete(event.code); };
    const clearKeys = () => { keys.clear(); pointer = undefined; };
    const lostContext = (event: Event) => { event.preventDefault(); objectDrag?.cancel(); onerror?.(m.cmp_webgl_context_lost()); };
    const restoredContext = () => { lighting?.restore(); localLights?.invalidateShadows(); context.invalidate(); };
    context.canvas.addEventListener('webglcontextlost', lostContext);
    context.canvas.addEventListener('webglcontextrestored', restoredContext);
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', clearKeys);
    ready = true;
    frame(roomBounds());

    return () => {
      ready = false;
      objectDrag?.dispose();
      objectDrag = undefined;
      onvrready?.(null);
      vr?.dispose();
      vr = undefined;
      context.renderMode.set(previousRenderMode);
      controls?.removeEventListener('change', context.invalidate);
      controls?.dispose();
      context.canvas.removeEventListener('pointerdown', pointerDown);
      context.canvas.removeEventListener('pointermove', pointerMove);
      context.canvas.removeEventListener('pointerup', selectAt);
      context.canvas.removeEventListener('webglcontextlost', lostContext);
      context.canvas.removeEventListener('webglcontextrestored', restoredContext);
      window.removeEventListener('pointerup', endPointer);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', clearKeys);
      clearSelection();
      lighting?.dispose();
      lighting = undefined;
      localLights?.dispose();
      localLights = undefined;
      context.scene.remove(architecture, furniture, environment);
      for (const id of designMeshes.keys()) { removeFurniture(id); }
      propModels.dispose();
      disposeGroup(architecture);
      disposeGroup(furniture);
      disposeGroup(environment);
      surfaces.dispose();
      meshes.clear();
      designMeshes.clear();
    };
  });

  $effect(() => {
    if (!ready) { return; }
    // Reject stale previews before another edit or mode can own the scene.
    project.revision;
    canEdit;
    walking;
    immersive;
    objectDrag?.validate();
  });

  $effect(() => {
    if (!ready) {
      return;
    }
    for (const object of source.objects) {
      const mesh = meshes.get(object.id);
      if (mesh) {
        surfaces.apply(mesh.material as MeshStandardMaterial, object, project.materialOverrides[object.id]);
      }
    }
    surfaces.releaseUnused(project.materialOverrides);
    context.invalidate();
  });

  $effect(() => {
    if (!ready) {
      return;
    }
    const objects = project.objects;
    const overrides = project.materialOverrides;
    const assets = project.assets;
    const importedMeshes = assetMeshes;
    const activeIds = new Set(objects.map((object) => object.id));
    let shadowsChanged = false;
    for (const [id, entry] of designMeshes) {
      if (activeIds.has(id)) {
        continue;
      }
      removeFurniture(id);
      shadowsChanged = true;
    }
    for (const object of objects) {
      let entry = designMeshes.get(object.id);
      const geometryChanged = !entry || entry.object.kind !== object.kind
        || (object.kind === 'imported' ? entry.object.kind === 'imported' && entry.object.assetId !== object.assetId
          : entry.object.dimensions.some((value, index) => value !== object.dimensions[index]));
      if (geometryChanged) {
        if (entry) { removeFurniture(object.id); }
        if (object.kind === 'imported') {
          const asset = assets.find((asset) => asset.id === object.assetId);
          const mesh = importedMeshes[object.assetId];
          if (!asset || !mesh) { throw new Error(m.prop_missing_mesh()); }
          entry = { object, group: propModels.create(object, asset, mesh) };
        } else {
          const material = surfaces.createDesign(object, overrides[object.id]);
          entry = { object, group: designGroup(object, material), material };
        }
        designMeshes.set(object.id, entry);
        furniture.add(entry.group);
        shadowsChanged = true;
      }
      if (!entry) {
        continue;
      }
      if (object.kind === 'imported') {
        if (entry.object.rotationY !== object.rotationY
          || entry.object.position.some((value, index) => value !== object.position[index])
          || entry.object.dimensions.some((value, index) => value !== object.dimensions[index])) { shadowsChanged = true; }
        propModels.update(entry.group, object, overrides[object.id] ?? null);
        entry.object = object;
        continue;
      }
      if (entry.object.rotationY !== object.rotationY || entry.object.position.some((value, index) => value !== object.position[index])) {
        entry.group.position.set(...object.position);
        entry.group.rotation.y = object.rotationY;
        shadowsChanged = true;
      }
      // Preserve glass tint on colour edits without rebuilding its geometry.
      if (entry.object.color !== object.color) {
        entry.group.traverse((child) => {
          if (child instanceof Mesh && child.material instanceof MeshStandardMaterial && child.material.transparent) {
            child.material.color.set(object.color).lerp(new Color('#d3eee6'), 0.75);
          }
        });
      }
      surfaces.applyDesign(entry.material!, object, overrides[object.id]);
      entry.object = object;
    }
    if (shadowsChanged) {
      lighting?.invalidateShadows();
      localLights?.invalidateShadows();
    }
    context.invalidate();
  });

  $effect(() => {
    if (!ready) {
      return;
    }
    lighting?.setQuality(quality);
    lighting?.setDaylight(project.lighting.daylight);
    localLights?.update(project.lights, quality);
    context.invalidate();
  });

  $effect(() => {
    if (!ready) {
      return;
    }
    for (const mesh of meshes.values()) {
      if (mesh.userData.category === 'ceilings') {
        mesh.visible = showCeilings || immersive;
      }
    }
    lighting?.invalidateShadows();
    localLights?.invalidateShadows();
    context.invalidate();
  });

  $effect(() => {
    if (!ready) {
      return;
    }
    for (const mesh of meshes.values()) {
      if (mesh.userData.category === 'floors') {
        const material = mesh.material as MeshStandardMaterial;
        const object = source.objects.find((candidate) => candidate.id === mesh.userData.objectId);
        material.emissive.set(object?.roomIds.includes(roomCode) ? '#547c69' : '#000000');
        material.emissiveIntensity = 0.1;
      }
    }
    context.invalidate();
  });

  $effect(() => {
    if (!ready) {
      return;
    }
    const id = selectedId;
    // Refresh the outline after transforms and mesh replacements.
    project.revision;
    clearSelection();
    if (immersive) { return; }
    const original = id ? meshes.get(id) : undefined;
    const object = original ?? furniture.children.find((child) => child.userData.objectId === id) ?? localLights?.group.children.find((child) => child.userData.objectId === id);
    if (object) {
      object.updateWorldMatrix(true, true);
      if (original) {
        const line = new LineSegments(new EdgesGeometry(original.geometry, 30), new LineBasicMaterial({ color: '#267660', depthTest: false, transparent: true, opacity: 0.8 }));
        line.matrix.copy(original.matrixWorld);
        line.matrixAutoUpdate = false;
        selection = line;
      } else {
        selection = new BoxHelper(object, '#267660');
        (selection.material as LineBasicMaterial).depthTest = false;
      }
      selection.renderOrder = 10;
      context.scene.add(selection);
    }
    context.invalidate();
  });

  $effect(() => {
    if (!ready) {
      return;
    }
    const next = command;
    untrack(() => {
      if (next.type === 'walk') {
        beginWalk();
      } else if (next.type === 'orbit') {
        exitWalk();
      } else if (next.type === 'home') {
        frame(new Box3().setFromObject(architecture));
      } else if (next.type === 'focus' && selectedId) {
        const selected = meshes.get(selectedId) ?? furniture.children.find((child) => child.userData.objectId === selectedId) ?? localLights?.group.children.find((child) => child.userData.objectId === selectedId);
        const bounds = selected ? new Box3().setFromObject(selected) : roomBounds();
        const light = project.lights.find((item) => item.id === selectedId);
        if (light && light.kind !== 'point') { bounds.expandByPoint(new Vector3(...light.target)); }
        frame(bounds);
      } else {
        frame(roomBounds(), next.type === 'top' ? 'top' : 'perspective');
      }
    });
  });
</script>
