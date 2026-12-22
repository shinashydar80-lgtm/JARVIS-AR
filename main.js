// JARVIS — Stage 3.1: place cubes (anchored) and tap to select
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
let tapWaiting = false;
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
    ? 'Cube selected. Tap it again to unselect.'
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

  // Anchor = a real-world point that ARCore keeps tracking
  if (frame.createAnchor) {
    const activeSession = session;
    frame.createAnchor(pose.transform, refSpace).then(
      (anchor) => {
        if (session === activeSession) holder.userData.anchor = anchor;
      },
      () => {} // no anchor: cube stays at its first position
    );
  }
}

// A tap only records its direction; the work happens in the next camera frame
function onSelect(event) {
  const pose = event.frame.getPose(
    event.inputSource.targetRaySpace,
    renderer.xr.getReferenceSpace()
  );
  if (!pose) return;
  tapMatrix.fromArray(pose.transform.matrix);
  tapWaiting = true;
}

function handleTap(frame, refSpace, hitPose) {
  raycaster.ray.origin.setFromMatrixPosition(tapMatrix);
  raycaster.ray.direction.set(0, 0, -1).transformDirection(tapMatrix);
  const hit = raycaster.intersectObjects(cubes, false)[0];
  if (hit) select(hit.object === selected ? null : hit.object);
  else if (hitPose) placeCube(frame, refSpace, hitPose);
}

function render(time, frame) {
  if (!frame || !hitSource) return;
  const refSpace = renderer.xr.getReferenceSpace();

  const results = frame.getHitTestResults(hitSource);
  const hitPose = results.length ? results[0].getPose(refSpace) : null;
  reticle.visible = !!hitPose;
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

  if (tapWaiting) {
    tapWaiting = false;
    handleTap(frame, refSpace, hitPose);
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
    session.addEventListener('select', onSelect);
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
  renderer.setAnimationLoop(render);
}

function onEnd() {
  renderer.setAnimationLoop(null);
  select(null);
  for (const cube of cubes) scene.remove(cube.parent);
  cubes.length = 0;
  session = null;
  hitSource = null;
  tapWaiting = false;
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
