<script lang="ts">
  import { onMount } from 'svelte';
  import { AgXToneMapping, Box3, Color, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Group } from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  import type { Scene as SourceScene } from '#lib/model-types.js';
  import type { ModelAsset, PropMesh } from '#lib/props/types.js';
  import { PropModels } from '#lib/scene/prop-models.js';
  import { SceneMaterials } from '#lib/scene/materials.js';
  import { m } from '#lib/paraglide/messages.js';

  let { source, asset, mesh }: { source: SourceScene; asset: ModelAsset; mesh: PropMesh } = $props();
  let host: HTMLDivElement;
  let ready = $state(false);
  let failure = $state('');
  let showModel: (() => void) | undefined;

  onMount(() => {
    const scene = new Scene();
    scene.background = new Color(getComputedStyle(host).getPropertyValue('--canvas').trim());
    let renderer: WebGLRenderer;
    try { renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' }); }
    catch { failure = m.cmp_webgl_help(); return; }
    renderer.toneMapping = AgXToneMapping;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.domElement.setAttribute('aria-label', m.prop_preview());
    renderer.domElement.tabIndex = 0;
    host.append(renderer.domElement);
    const camera = new PerspectiveCamera(40, 1, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2;
    controls.minDistance = 0.1;
    const surfaces = new SceneMaterials(source);
    const models = new PropModels(surfaces);
    scene.add(new HemisphereLight(0xffffff, 0x68736d, 3));
    const light = new DirectionalLight(0xffffff, 3);
    light.position.set(3, 5, 4);
    scene.add(light);
    let group: Group | undefined;
    let frame: number | undefined;
    const invalidate = () => {
      frame ??= requestAnimationFrame(() => { frame = undefined; renderer.render(scene, camera); });
    };
    const resize = () => {
      const { width, height } = host.getBoundingClientRect();
      if (!width || !height) { return; }
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      invalidate();
    };
    showModel = () => {
      if (group) { scene.remove(group); models.disposeInstance(group); }
      group = models.create({
        id: 'design-preview', kind: 'imported', assetId: asset.id, name: asset.name,
        roomCode: 'preview', position: [0, 0, 0], dimensions: asset.dimensions,
        rotationY: 0, color: '#ffffff', origin: 'user'
      }, asset, mesh);
      scene.add(group);
      const bounds = new Box3().setFromObject(group);
      const center = bounds.getCenter(new Vector3());
      const size = bounds.getSize(new Vector3());
      const distance = Math.max(size.x / Math.max(camera.aspect, 0.4), size.y, size.z) / (2 * Math.tan(camera.fov * Math.PI / 360)) * 1.5;
      camera.position.set(center.x + distance * 0.7, center.y + distance * 0.6, center.z + distance);
      controls.target.copy(center);
      controls.update();
      invalidate();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    controls.addEventListener('change', invalidate);
    resize();
    ready = true;
    return () => {
      ready = false;
      showModel = undefined;
      observer.disconnect();
      if (frame !== undefined) { cancelAnimationFrame(frame); }
      controls.dispose();
      models.dispose();
      surfaces.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      scene.clear();
    };
  });

  $effect(() => {
    if (!ready) { return; }
    asset;
    mesh;
    showModel?.();
  });
</script>

<div class="prop-preview" bind:this={host}>
  {#if failure}<p role="alert">{failure}</p>{/if}
</div>

<style>
  .prop-preview { position: relative; min-height: var(--prop-preview-height); background: var(--canvas); overflow: hidden; border-radius: var(--radius-sm); }
  .prop-preview :global(canvas) { display: block; width: 100%; height: 100%; }
  .prop-preview p { padding: var(--space-4); color: var(--danger); }
</style>
