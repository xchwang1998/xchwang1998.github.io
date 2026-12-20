async function showScanner() {
  const stage = document.getElementById('stage');
  const status = document.getElementById('msg');
  const views = [...document.querySelectorAll('[data-a]')];
  const spin = document.getElementById('spin');
  const scene = new Scanner3D.Scene();
  const camera = new Scanner3D.PerspectiveCamera(27, 1, 0.1, 100);
  const renderer = new Scanner3D.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = Scanner3D.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  stage.append(renderer.domElement);

  const controls = new Scanner3D.OrbitControls(camera, renderer.domElement);
  controls.zoomSpeed = 0.83;
  const pmrem = new Scanner3D.PMREMGenerator(renderer);
  const room = new Scanner3D.RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.035).texture;
  scene.environmentIntensity = 0.92;
  pmrem.dispose();
  room.dispose();
  for (const [position, color, intensity] of [
    [[-4, 6, 6], 16775149, 1.68],
    [[4, 3, -3], 15135231, 1.24],
    [[1, -3, 2], 15397887, 0.38]
  ]) {
    const light = new Scanner3D.DirectionalLight(color, intensity);
    light.position.set(...position);
    scene.add(light);
  }

  // Keep the viewer self-contained and load only the embedded model.
  const manager = new Scanner3D.LoadingManager();
  manager.setURLModifier(url => {
    if (/^(data:|blob:)/.test(url)) return url;
    throw new Error('External model resources are disabled.');
  });
  const packed = document.getElementById('packed');
  const base64 = packed.textContent.trim();
  packed.remove();
  const bytes = Uint8Array.fromBase64
    ? Uint8Array.fromBase64(base64)
    : Uint8Array.from(atob(base64), character => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const loader = new Scanner3D.GLTFLoader(manager);
  const model = await loader.parseAsync(await new Response(stream).arrayBuffer(), '');
  scene.add(model.scene);
  const bounds = new Scanner3D.Box3().setFromObject(model.scene, true);
  const size = bounds.getSize(new Scanner3D.Vector3());
  const radius = Math.max(size.x, size.y, size.z) / 2;
  const center = bounds.getCenter(new Scanner3D.Vector3());
  center.z = 0.012; // Match the framing of the original scanner export.
  camera.near = radius * 0.006;
  camera.far = radius * 200;
  controls.minDistance = radius * 0.16;
  controls.maxDistance = radius * 30;

  let active = views[0];
  function select(button) {
    active = button;
    for (const view of views) {
      view.classList.toggle('on', view === button);
      view.setAttribute('aria-pressed', String(view === button));
    }
  }
  function rotate(enabled) {
    controls.autoRotate = enabled;
    spin.setAttribute('aria-pressed', String(enabled));
    spin.textContent = enabled ? 'Pause' : 'Auto-rotate';
    if (enabled) select(null);
    renderer.setAnimationLoop(enabled ? () => controls.update() : null);
  }
  function setView(button) {
    rotate(false);
    select(button);
    const azimuth = Number(button.dataset.a) * Math.PI / 180;
    const elevation = Number(button.dataset.b) * Math.PI / 180;
    const distance = radius * 1.19 / Math.tan(camera.fov * Math.PI / 360) / Math.min(1, camera.aspect / 0.85);
    controls.target.copy(center);
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - elevation, azimuth).add(center);
    controls.update();
  }
  function render() {
    renderer.render(scene, camera);
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (active) setView(active);
    render();
  }
  resize();
  status.textContent = '';
  new ResizeObserver(resize).observe(stage);
  for (const button of views) button.onclick = () => setView(button);
  spin.onclick = () => rotate(!controls.autoRotate);
  controls.addEventListener('change', render);
  controls.addEventListener('start', () => {
    select(null);
    rotate(false);
  });
}

showScanner().catch(error => {
  console.error(error);
  document.getElementById('msg').textContent =
    'The 3D model could not load. Try a recent browser with hardware acceleration enabled.';
});
