// The offline export stores three contiguous arrays: float XYZ, byte RGB and spacing.
async function unpackOffice() {
  const packed = document.getElementById('packed');
  const encoded = packed.textContent.replace(/\s/g, '');
  packed.remove();
  const chunks = [];
  for (let i = 0; i < encoded.length; i += 262144) {
    const chunk = encoded.slice(i, i + 262144);
    if (Uint8Array.fromBase64) {
      chunks.push(Uint8Array.fromBase64(chunk));
    } else {
      const decoded = atob(chunk);
      const bytes = new Uint8Array(decoded.length);
      for (let j = 0; j < decoded.length; j++) bytes[j] = decoded.charCodeAt(j);
      chunks.push(bytes);
    }
  }
  const stream = new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = await new Response(stream).arrayBuffer();
  const count = data.byteLength / 16;
  if (!Number.isInteger(count) || count < 1) throw new Error('Invalid point data');
  return {
    xyz: new Float32Array(data, 0, count * 3),
    rgb: new Uint8Array(data, count * 12, count * 3),
    spacing: new Uint8Array(data, count * 15, count)
  };
}

async function showOffice() {
  const byId = id => document.getElementById(id);
  const stage = byId('stage');
  const spin = byId('spin');
  const views = document.querySelectorAll('[data-view]');
  const size = byId('size');
  const near = byId('near');
  const lid = byId('lid');
  const rad = value => value * Math.PI / 180;
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  const vec = (...args) => new Scanner3D.Vector3(...args);
  const renderer = new Scanner3D.WebGLRenderer({ alpha: true, antialias: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.85));
  const canvas = renderer.domElement;
  stage.prepend(canvas);
  const scene = new Scanner3D.Scene();
  const camera = new Scanner3D.PerspectiveCamera(32, 1, 0.018, 320);
  camera.up.set(0, 0, 1);
  camera.position.set(4, -4, 5);
  const orbit = new Scanner3D.OrbitControls(camera, canvas);
  Object.assign(orbit, { zoomSpeed: 0.92, rotateSpeed: 0.72, minDistance: 0.08,
    maxDistance: 170, autoRotateSpeed: 1.26, maxPolarAngle: rad(158) });
  const { xyz, rgb, spacing } = await unpackOffice();
  const geometry = new Scanner3D.BufferGeometry();
  geometry.setAttribute('position', new Scanner3D.BufferAttribute(xyz, 3));
  geometry.setAttribute('rgb', new Scanner3D.BufferAttribute(rgb, 3, true));
  geometry.setAttribute('spacing', new Scanner3D.BufferAttribute(spacing, 1));
  const wall = new Scanner3D.Vector4();
  const uniforms = {
    focal: { value: 500 }, ratio: { value: renderer.getPixelRatio() }, scale: { value: 1 },
    roof: { value: 2.26 }, wall: { value: wall }
  };
  // The scan's wall planes are slightly tilted relative to its coordinate axes.
  const shader = new Scanner3D.ShaderMaterial({
    uniforms,
    vertexShader: `
      attribute vec3 rgb;
      attribute float spacing;
      uniform float focal, scale, ratio, roof;
      uniform vec4 wall;
      varying vec3 shade;
      void main() {
        vec3 q = vec3(position.x + .037*position.y - .014*position.z,
                      position.y - .037*position.x - .032*position.z,
                      position.z + .014*position.x + .037*position.y);
        if (q.z > roof || q.x < wall.x || q.x > wall.y || q.y < wall.z || q.y > wall.w) {
          gl_Position = vec4(2., 2., 2., 1.);
          gl_PointSize = 0.;
          return;
        }
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * eye;
        float d = clamp(spacing * .000102, .001, .014);
        gl_PointSize = clamp((ratio * 1.12 + d * focal / max(.06, -eye.z)) * scale, .85, 5.1 * ratio * scale);
        shade = rgb;
      }`,
    fragmentShader: `
      varying vec3 shade;
      void main() {
        vec2 c = gl_PointCoord - .5;
        if (dot(c,c) > .25) discard;
        gl_FragColor = vec4(shade, 1.);
      }`
  });
  const cloud = new Scanner3D.Points(geometry, shader);
  cloud.frustumCulled = false;
  scene.add(cloud);
  const lines = [];
  for (let x = -5.5; x <= 1; x += 0.5) lines.push(x, -3, -0.537, x, 1.5, -0.537);
  for (let y = -3; y <= 1.5; y += 0.5) lines.push(-5.5, y, -0.537, 1, y, -0.537);
  const gridGeometry = new Scanner3D.BufferGeometry();
  gridGeometry.setAttribute('position', new Scanner3D.BufferAttribute(new Float32Array(lines), 3));
  const grid = new Scanner3D.LineSegments(gridGeometry,
    new Scanner3D.LineBasicMaterial({ color: 0x5c6b73, transparent: true, opacity: 0.24, depthWrite: false }));
  scene.add(grid);

  let mode = 'all', yaw = 0, pitch = 0, drag = null, rotating = false;
  let frame = 0, previous = 0, pending = false;
  const keys = new Set();
  const center = vec(-2.175, -0.806, 0.903);
  const direction = vec();
  function render() {
    pending = false;
    wall.set(-10, 10, -10, 10);
    if (near.checked && mode !== 'walk') {
      direction.subVectors(camera.position, orbit.target).normalize();
      const { x, y } = camera.position;
      if (direction.x < -0.14 && x < -4.58) wall.x = -4.6;
      if (direction.x > 0.14 && x > 0.295) wall.y = 0.047;
      if (direction.y < -0.14 && y < -2.18) wall.z = -2.16;
      if (direction.y > 0.14 && y > 0.58) wall.w = 0.577;
    }
    uniforms.roof.value = lid.checked ? 2.26 : 10;
    uniforms.focal.value = canvas.height * camera.projectionMatrix.elements[5] / 2;
    grid.visible = byId('grid').checked;
    renderer.render(scene, camera);
  }
  function redraw() {
    if (!pending) requestAnimationFrame(render);
    pending = true;
  }
  // Estimate the screen-space bounds of the room, ignoring outlying scan points.
  function fit() {
    const normal = vec().subVectors(camera.position, orbit.target).normalize();
    const right = vec().crossVectors(camera.up, normal).normalize();
    const up = vec().crossVectors(normal, right);
    const halfHeight = Math.tan(rad(camera.fov / 2)) / 1.12;
    const halfWidth = halfHeight * camera.aspect;
    const point = vec();
    let left = Infinity, bottom = Infinity, rightEdge = -Infinity, top = -Infinity;
    for (let i = 0; i < xyz.length; i += 102) {
      point.fromArray(xyz, i);
      if (point.z < -0.68 || point.z > 2.65 || point.y < -2.52) continue;
      point.sub(center);
      const x = point.dot(right), y = point.dot(up), z = point.dot(normal);
      left = Math.min(left, x - z * halfWidth);
      rightEdge = Math.max(rightEdge, x + z * halfWidth);
      bottom = Math.min(bottom, y - z * halfHeight);
      top = Math.max(top, y + z * halfHeight);
    }
    const distance = Math.max((rightEdge - left) / halfWidth, (top - bottom) / halfHeight) / 2;
    orbit.target.copy(center).addScaledVector(up, (top + bottom) / 2).addScaledVector(right, (rightEdge + left) / 2);
    camera.position.copy(orbit.target).addScaledVector(normal, distance);
    orbit.update();
    redraw();
  }
  function look() {
    camera.lookAt(direction.set(Math.cos(pitch)*Math.sin(yaw), Math.cos(pitch)*Math.cos(yaw), Math.sin(pitch)).add(camera.position));
    redraw();
  }
  function move(forward, right, up) {
    const p = camera.position;
    p.x = clamp(p.x + Math.sin(yaw)*forward + Math.cos(yaw)*right, -4.59, 0.015);
    p.y = clamp(p.y + Math.cos(yaw)*forward - Math.sin(yaw)*right, -2.062, 0.44);
    p.z = clamp(p.z + up, -0.135, 2.15);
    look();
  }
  function step(time) {
    const dt = previous ? Math.min(0.075, (time - previous) / 1000) : 0.016;
    previous = time;
    if (mode === 'walk') {
      const held = (key, arrow) => Number(keys.has(key) || keys.has(arrow));
      const speed = vec(held('KeyW','ArrowUp') - held('KeyS','ArrowDown'),
        held('KeyD','ArrowRight') - held('KeyA','ArrowLeft'), held('KeyE') - held('KeyQ')).normalize().multiplyScalar(dt);
      if (rotating) yaw += dt * 0.205;
      move(speed.x, speed.y, speed.z);
    } else if (rotating) orbit.update(dt);
    frame = rotating || keys.size ? requestAnimationFrame(step) : 0;
    if (!frame) previous = 0;
  }
  function animate() {
    if (!frame) frame = requestAnimationFrame(step);
  }
  function rotate(active) {
    rotating = active;
    orbit.autoRotate = active && mode !== 'walk';
    spin.setAttribute('aria-pressed', String(active));
    spin.textContent = active ? 'Pause' : 'Auto-rotate';
    if (active) animate();
  }
  function stop() {
    keys.clear();
    drag = null;
    rotate(false);
    cancelAnimationFrame(frame);
    frame = previous = 0;
  }
  function updateTip() {
    const touch = matchMedia('(pointer: coarse)').matches;
    byId('tip').textContent = mode === 'walk'
      ? (touch ? 'Drag to look around · Hold the arrows to move' : 'Drag to look around · WASD to move · Q / E to lower or raise the view')
      : (touch ? 'Drag to rotate · Pinch to zoom · Use two fingers to pan' : 'Drag to rotate · Scroll to zoom · Right-drag to pan · Double-click to focus');
  }
  function setView(next) {
    stop();
    mode = next;
    const walk = mode === 'walk';
    orbit.enabled = !walk;
    byId('pad').hidden = !walk;
    near.disabled = walk;
    lid.checked = !walk;
    near.checked = mode === 'all';
    for (const button of views) button.setAttribute('aria-pressed', String(button.dataset.view === mode));
    camera.fov = walk ? (camera.aspect < 1 ? 78 : 57) : mode === 'top' ? 8 : 32;
    camera.updateProjectionMatrix();
    updateTip();
    if (walk) {
      camera.position.set(-1.58, 0.135, 1.06);
      yaw = rad(177);
      pitch = rad(-23);
      look();
    } else {
      const a = rad(mode === 'top' ? 0 : 123), b = rad(mode === 'top' ? 89.998 : 21);
      orbit.target.copy(center);
      camera.position.set(Math.sin(a)*Math.cos(b), -Math.cos(a)*Math.cos(b), Math.sin(b)).add(center);
      fit();
    }
  }
  function resize() {
    const {clientWidth: width, clientHeight: height} = stage;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    if (mode === 'walk') camera.fov = width < height ? 78 : 57;
    camera.updateProjectionMatrix();
    updateTip();
    if (mode === 'walk') redraw();
    else fit();
  }
  function focus(event) {
    if (mode === 'walk') return;
    const box = canvas.getBoundingClientRect();
    const mouseX = event.clientX - box.left - box.width / 2;
    const mouseY = box.height / 2 - (event.clientY - box.top);
    const m = new Scanner3D.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    let best = Infinity, index = -1;
    for (let i = 0; i < xyz.length; i += 3) {
      const x = xyz[i], y = xyz[i+1], z = xyz[i+2];
      const depth = m[3]*x + m[7]*y + m[11]*z + m[15];
      if (depth <= 0) continue;
      const dx = (m[0]*x + m[4]*y + m[8]*z + m[12]) / depth * box.width / 2 - mouseX;
      if (Math.abs(dx) > 14) continue;
      const dy = (m[1]*x + m[5]*y + m[9]*z + m[13]) / depth * box.height / 2 - mouseY;
      if (Math.abs(dy) > 14) continue;
      const qx = x + .037*y - .014*z, qy = y - .037*x - .032*z;
      if (qx < wall.x || qx > wall.y || qy < wall.z || qy > wall.w || z + .014*x + .037*y > uniforms.roof.value) continue;
      const score = dx*dx + dy*dy + depth*1.8;
      if (score < best) { best = score; index = i; }
    }
    if (index < 0) return;
    rotate(false);
    const offset = vec().subVectors(camera.position, orbit.target);
    orbit.target.fromArray(xyz, index);
    camera.position.copy(orbit.target).addScaledVector(offset, 0.59);
    orbit.update();
    redraw();
  }
  function zoom(factor) {
    rotate(false);
    if (mode === 'walk') return move(factor < 1 ? 0.22 : -0.22, 0, 0);
    const offset = vec().subVectors(camera.position, orbit.target);
    camera.position.copy(orbit.target).addScaledVector(offset, factor);
    orbit.update();
  }
  function showOptions(open) {
    byId('options').hidden = !open;
    byId('display').setAttribute('aria-expanded', String(open));
  }
  function reset() {
    size.value = 100;
    size.oninput();
    byId('grid').checked = false;
    setView('all');
  }
  orbit.addEventListener('change', redraw);
  orbit.addEventListener('start', () => rotate(false));
  canvas.addEventListener('dblclick', focus);
  canvas.addEventListener('pointerdown', event => {
    if (mode !== 'walk' || drag) return;
    rotate(false);
    canvas.setPointerCapture(event.pointerId);
    drag = event;
  });
  canvas.addEventListener('pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    const sensitivity = 2.1 / canvas.clientHeight;
    yaw += (event.clientX - drag.clientX) * sensitivity;
    pitch = clamp(pitch - (event.clientY - drag.clientY) * sensitivity, -1.48, 1.48);
    drag = event;
    look();
  });
  canvas.addEventListener('lostpointercapture', event => {
    if (drag?.pointerId === event.pointerId) drag = null;
  });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    if (mode !== 'walk') return;
    event.preventDefault();
    rotate(false);
    move(-clamp(event.deltaY * (event.deltaMode ? 0.04 : 0.0014), -0.35, 0.35), 0, 0);
  }, {passive: false});
  function startMove(key) {
    rotate(false);
    keys.add(key);
    animate();
  }
  const walkingKeys = new Set(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ArrowUp','ArrowRight','ArrowDown','ArrowLeft']);
  window.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape' && !byId('options').hidden) {
      showOptions(false);
      byId('display').focus();
    } else if (event.code === 'KeyR' || event.key === 'Escape') reset();
    else if (event.code === 'KeyF') byId('fit').click();
    else if (event.target !== size && mode === 'walk' && walkingKeys.has(event.code)) {
      event.preventDefault();
      startMove(event.code);
    }
  });
  window.addEventListener('keyup', event => keys.delete(event.code));
  window.addEventListener('blur', stop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  for (const button of document.querySelectorAll('[data-key]')) {
    const key = button.dataset.key;
    button.onpointerdown = event => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      startMove(key);
    };
    button.onlostpointercapture = () => keys.delete(key);
    button.onclick = event => {
      if (event.detail !== 0) return;
      startMove(key);
      setTimeout(() => keys.delete(key), 170);
    };
  }
  byId('display').onclick = () => showOptions(byId('options').hidden);
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('#display, #options')) showOptions(false);
  });
  for (const view of views) view.onclick = () => setView(view.dataset.view);
  spin.onclick = () => rotate(!rotating);
  byId('reset').onclick = reset;
  byId('fit').onclick = () => {
    stop();
    if (mode === 'walk') setView('walk');
    else fit();
    showOptions(false);
  };
  byId('in').onclick = () => zoom(0.77);
  byId('out').onclick = () => zoom(1.3);
  for (const choice of [lid, near, byId('grid')]) choice.onchange = redraw;
  size.oninput = () => {
    uniforms.scale.value = Number(size.value) / 100;
    byId('value').textContent = uniforms.scale.value.toFixed(2).replace(/0$/, '') + '×';
    redraw();
  };
  resize();
  reset();
  new ResizeObserver(resize).observe(stage);
  render();
  byId('msg').textContent = '';
}

showOffice().catch(error => {
  console.error(error);
  document.getElementById('msg').textContent =
    'Office Room could not load. Try a recent browser with hardware acceleration enabled.';
});
