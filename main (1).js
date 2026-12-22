// JARVIS — Stage 3.2: place, tap to select, drag to move
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

const SIZE = 0.1; // cube size in metres

const overlay = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const enterBtn = document.getElementById('enter-ar');
const exitBtn = document.getElementById('exit-ar');

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera();
const light = new THREE.HemisphereLight(0xffffff, 0x444444, 2.5);
scene.add(light);

// Shared by all cubes: made once, reused
const cubeGeo = new THREE.BoxGeometry(SIZE, SIZE, SIZE);
const normalMat = new THREE.MeshLambertMaterial({ color: 0x3388ff });
const selectedMat = new THREE.MeshLambertMaterial({ color: 0xffaa00 });
const outline = new THREE.LineSegments(
  new THREE.EdgesGeometry(cubeGeo),
  new THREE.LineBasicMaterial({ color: 0xffffff })
);

const reticle = new THREE.Mesh(
  new THREE.RingGeometry(0.07, 0.09, 24).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x00ff88 })
);
reticle.matrixAutoUpdate = false;
reticle.visible = false;
scene.add(reticle);

const raycaster = new THREE.Raycaster();
const tapMatrix = new THREE.Matrix4();
const cubes = []; // meshes; each has a parent "holder" that follows the surface
let placeWaiting = false;
let anchorWaiting = null; // holder that needs a new anchor after a drag
let touch = null; // the finger now on the screen
let dragSource = null; // hit-test that follows the finger
const grab = new THREE.Vector3(); // finger-to-cube gap
const start = new THREE.Vector3(); // cube position before the drag
let selected = null;
let session = null;
let hitSource = null;

function select(cube) {
  if (selected) selected.material = normalMat;
  selected = cube;
  if (cube) {
    cube.material = selectedMat;
    cube.add(outline);
  } else {
    outline.removeFromParent();
  }
  statusEl.textContent = cube
    ? 'Cube selected. Drag it to move, or tap it to unselect.'
    : 'Tap a cube to select it, or tap elsewhere to place one at the ring.';
}

function placeCube(frame, refSpace, pose) {
  const holder = new THREE.Group();
  holder.position.copy(pose.transform.position);
  holder.quaternion.copy(pose.transform.orientation);
  const cube = new THREE.Mesh(cubeGeo, normalMat);
  cube.position.y = SIZE / 2; // sit on the surface, not half inside it
  holder.add(cube);
  scene.add(holder);
  cubes.push(cube);
  select(null);

  setAnchor(frame, refSpace, holder, pose.transform);
}

// Anchor = a real-world point that ARCore keeps tracking
function setAnchor(frame, refSpace, holder, transform) {
  if (!frame.createAnchor) return;
  const activeSession = session;
  const version = (holder.userData.version = (holder.userData.version || 0) + 1);
  frame.createAnchor(transform, refSpace).then(
    (anchor) => {
      // Ignore an old anchor if the cube was moved again meanwhile
      if (session === activeSession && holder.userData.version === version) holder.userData.anchor = anchor;
      else anchor.delete?.();
    },
    () => {} // no anchor: cube stays where it is
  );
}

// Finger down: one raycast to see whether it touched a cube
function onSelectStart(event) {
  if (touch) return; // ignore a second finger
  const pose = event.frame.getPose(event.inputSource.targetRaySpace, renderer.xr.getReferenceSpace());
  if (!pose) return;
  tapMatrix.fromArray(pose.transform.matrix);
  raycaster.ray.origin.setFromMatrixPosition(tapMatrix);
  raycaster.ray.direction.set(0, 0, -1).transformDirection(tapMatrix);
  const hit = raycaster.intersectObjects(cubes, false)[0];
  const cube = hit ? hit.object : null;
  touch = { source: event.inputSource, cube, canDrag: !!cube && cube === selected, started: false, moved: false };
}

// A quick tap (not a drag)
function onSelect(event) {
  if (!touch || event.inputSource !== touch.source || touch.moved) return;
  if (touch.cube) select(touch.cube === selected ? null : touch.cube);
  else if (selected) select(null); // never place while a cube is selected
  else placeWaiting = true;
}

// Finger up
function onSelectEnd(event) {
  if (!touch || event.inputSource !== touch.source) return;
  if (touch.moved) anchorWaiting = touch.cube.parent;
  touch = null;
}

function drag(frame, refSpace) {
  const match = frame.getHitTestResultsForTransientInput(dragSource)
    .find((r) => r.inputSource === touch.source);
  const pose = match?.results[0]?.getPose(refSpace);
  if (!pose) return; // finger is not over a detected surface
  const p = pose.transform.position;
  const holder = touch.cube.parent;
  if (!touch.started) {
    touch.started = true;
    start.copy(holder.position);
    grab.set(holder.position.x - p.x, 0, holder.position.z - p.z);
  }
  if (!touch.moved) {
    // Small shakes under 2 cm still count as a tap
    if (Math.hypot(p.x + grab.x - start.x, p.z + grab.z - start.z) < 0.02) return;
    touch.moved = true;
    holder.userData.version = (holder.userData.version || 0) + 1;
    holder.userData.anchor?.delete?.();
    holder.userData.anchor = null;
  }
  holder.position.set(p.x + grab.x, p.y, p.z + grab.z);
}

function render(time, frame) {
  if (!frame || !hitSource) return;
  const refSpace = renderer.xr.getReferenceSpace();

  const results = frame.getHitTestResults(hitSource);
  const hitPose = results.length ? results[0].getPose(refSpace) : null;
  reticle.visible = !!hitPose && !selected; // ring shows only when a tap can place
  if (hitPose) reticle.matrix.fromArray(hitPose.transform.matrix);

  for (const cube of cubes) {
    const holder = cube.parent;
    const anchor = holder.userData.anchor;
    if (!anchor) continue;
    const pose = frame.getPose(anchor.anchorSpace, refSpace);
    if (!pose) continue;
    // Only position and rotation, so a cube's size is never reset
    holder.position.copy(pose.transform.position);
    holder.quaternion.copy(pose.transform.orientation);
  }

  if (touch?.canDrag && dragSource) drag(frame, refSpace);
  if (anchorWaiting) {
    const { position: p, quaternion: q } = anchorWaiting;
    setAnchor(frame, refSpace, anchorWaiting, new XRRigidTransform(
      { x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w }));
    anchorWaiting = null;
  }
  if (placeWaiting) {
    placeWaiting = false;
    if (hitPose) placeCube(frame, refSpace, hitPose);
  }
  renderer.render(scene, camera);
}

async function enterAR() {
  enterBtn.hidden = true;
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['anchors', 'dom-overlay'],
      domOverlay: { root: overlay },
    });
    session.addEventListener('end', onEnd);
    session.addEventListener('selectstart', onSelectStart);
    session.addEventListener('select', onSelect);
    session.addEventListener('selectend', onSelectEnd);
    await renderer.xr.setSession(session);
    const viewerSpace = await session.requestReferenceSpace('viewer');
    hitSource = await session.requestHitTestSource({ space: viewerSpace });
  } catch (e) {
    if (session) session.end();
    enterBtn.hidden = false;
    statusEl.textContent = 'Could not start AR: ' + e.message;
    return;
  }
  exitBtn.hidden = false;
  select(null);
  try {
    dragSource = await session.requestHitTestSourceForTransientInput({ profile: 'generic-touchscreen' });
  } catch (e) {
    statusEl.textContent = 'Dragging not available: ' + e.message;
  }
  renderer.setAnimationLoop(render);
}

function onEnd() {
  renderer.setAnimationLoop(null);
  select(null);
  for (const cube of cubes) scene.remove(cube.parent);
  cubes.length = 0;
  session = null;
  hitSource = null;
  placeWaiting = false;
  anchorWaiting = null;
  touch = null;
  dragSource = null;
  reticle.visible = false;
  exitBtn.hidden = true;
  enterBtn.hidden = false;
  statusEl.textContent = 'AR ended. Tap "Enter AR" to start again.';
}

enterBtn.addEventListener('click', enterAR);
exitBtn.addEventListener('click', () => session && session.end());
// Stop button taps from also counting as AR taps
exitBtn.addEventListener('beforexrselect', (e) => e.preventDefault());

const supported = navigator.xr
  ? await navigator.xr.isSessionSupported('immersive-ar').catch(() => false)
  : false;
enterBtn.hidden = !supported;
statusEl.textContent = supported
  ? 'AR ready. Tap "Enter AR".'
  : 'AR not available. Use Chrome on your phone over HTTPS or localhost.';
