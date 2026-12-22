// JARVIS — Stage 2: Persistent anchors
// Builds on Stage 1. Adds real WebXR anchors so placed cubes stay accurately
// locked to the real-world surface during a session.
// Honest limit: session-to-session persistence (cube survives closing the app)
// needs a browser feature most phones don't support yet. We detect this and
// tell the user plainly instead of pretending it works.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

const statusEl = document.getElementById('status');
const anchorNoteEl = document.getElementById('anchor-note');
const enterBtn = document.getElementById('enter-ar');
const exitBtn = document.getElementById('exit-ar');

let renderer, scene, camera, reticle;
let hitTestSource = null;
let xrSession = null;
let anchorsSupported = false; // this session actually got the 'anchors' feature
let persistentAnchorsSupported = false; // the rarer save-across-sessions feature

// placedObjects holds { mesh, anchor } so we can update each mesh's
// position/rotation every frame from its anchor's live tracked pose.
const placedObjects = [];

// --- Step 1: check AR support (same as Stage 1) ---
async function checkSupport() {
  if (!('xr' in navigator)) {
    statusEl.textContent =
      'WebXR not available in this browser. Use Chrome on an ARCore Android phone, served over HTTPS.';
    return false;
  }
  let supported = false;
  try {
    supported = await navigator.xr.isSessionSupported('immersive-ar');
  } catch (e) {
    statusEl.textContent = 'Could not check AR support: ' + e.message;
    return false;
  }
  if (!supported) {
    statusEl.textContent = 'AR not supported on this device/browser.';
    return false;
  }
  statusEl.textContent = 'AR supported — tap "Enter AR".';
  enterBtn.style.display = 'block';
  return true;
}

function initThree() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera();

  const ambient = new THREE.AmbientLight(0xffffff, 0.8);
  const directional = new THREE.DirectionalLight(0xffffff, 0.8);
  directional.position.set(0, 1, 0);
  scene.add(ambient, directional);

  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  document.body.appendChild(renderer.domElement);

  const ringGeo = new THREE.RingGeometry(0.07, 0.09, 32).rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x00ff88 });
  reticle = new THREE.Mesh(ringGeo, ringMat);
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);
}

// --- Step 2: place a cube and anchor it (real anchor, not just a one-time matrix read) ---
async function placeCube(frame, refSpace, hitPose) {
  const geo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const mat = new THREE.MeshStandardMaterial({ color: 0x3388ff });
  const cube = new THREE.Mesh(geo, mat);
  cube.position.setFromMatrixPosition(reticle.matrix);
  cube.quaternion.setFromRotationMatrix(reticle.matrix);
  scene.add(cube);

  if (anchorsSupported && frame.createAnchor) {
    try {
      // Real WebXR anchor: the browser/ARCore now tracks this exact point
      // in the real world and keeps correcting the pose as it refines its
      // understanding of the space — this is what makes placement "stick"
      // far better than just remembering one matrix.
      const anchor = await frame.createAnchor(hitPose.transform, refSpace);
      placedObjects.push({ mesh: cube, anchor });
    } catch (e) {
      // Anchor creation can fail even when the feature is enabled (e.g. tracking
      // lost for a moment). Fall back to the plain, unanchored cube rather than
      // losing the placement entirely.
      placedObjects.push({ mesh: cube, anchor: null });
    }
  } else {
    placedObjects.push({ mesh: cube, anchor: null });
  }
}

function onSelect() {
  if (!reticle.visible || !xrSession) return;
  const frame = lastFrame;
  const refSpace = renderer.xr.getReferenceSpace();
  if (!frame) return;
  const hits = frame.getHitTestResults(hitTestSource);
  if (hits.length === 0) return;
  const hitPose = hits[0].getPose(refSpace);
  placeCube(frame, refSpace, hitPose);
}

let lastFrame = null;

async function enterAR() {
  try {
    xrSession = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['anchors'],
    });
  } catch (e) {
    statusEl.textContent = 'Could not start AR session: ' + e.message;
    return;
  }

  // Check which features actually got enabled — never assume.
  const enabled = xrSession.enabledFeatures || [];
  anchorsSupported = enabled.includes('anchors');

  // Persistent (save-across-sessions) anchors are a separate, much rarer
  // capability. As of this writing there's no reliable cross-browser way to
  // feature-detect this ahead of time, so we treat it as unsupported unless
  // proven otherwise, and say so honestly rather than overselling it.
  persistentAnchorsSupported = false;

  enterBtn.style.display = 'none';
  exitBtn.style.display = 'block';
  statusEl.textContent = anchorsSupported
    ? 'Anchors active — point at a surface and tap to place.'
    : 'Anchors NOT supported on this device — using basic placement (Stage 1 behavior).';

  anchorNoteEl.style.display = 'block';
  anchorNoteEl.textContent = persistentAnchorsSupported
    ? 'Cubes will be remembered after you close this app.'
    : 'Note: cubes stay locked in place during this session, but will NOT be remembered if you close the app. Full save-and-reload persistence isn\'t supported on most phones yet (planned for a later stage if a device supports it).';

  renderer.xr.setReferenceSpaceType('local');
  await renderer.xr.setSession(xrSession);

  const viewerSpace = await xrSession.requestReferenceSpace('viewer');
  hitTestSource = await xrSession.requestHitTestSource({ space: viewerSpace });

  xrSession.addEventListener('select', onSelect);
  xrSession.addEventListener('end', onSessionEnd);

  renderer.setAnimationLoop(render);
}

function onSessionEnd() {
  hitTestSource = null;
  xrSession = null;
  reticle.visible = false;
  lastFrame = null;
  // Clear placed objects — this is the honest behavior given no persistence.
  for (const obj of placedObjects) scene.remove(obj.mesh);
  placedObjects.length = 0;
  renderer.setAnimationLoop(null);
  exitBtn.style.display = 'none';
  enterBtn.style.display = 'block';
  anchorNoteEl.style.display = 'none';
  statusEl.textContent = 'AR session ended. Tap "Enter AR" to start again.';
}

function render(timestamp, frame) {
  lastFrame = frame || null;
  const refSpace = renderer.xr.getReferenceSpace();

  if (frame && hitTestSource) {
    const hits = frame.getHitTestResults(hitTestSource);
    if (hits.length > 0) {
      const pose = hits[0].getPose(refSpace);
      reticle.visible = true;
      reticle.matrix.fromArray(pose.transform.matrix);
    } else {
      reticle.visible = false;
    }
  }

  // Every frame, re-read each anchored object's live tracked pose.
  // This is what keeps anchored cubes rock-solid as the phone moves,
  // versus Stage 1 where the cube's position was only ever set once.
  if (frame) {
    for (const obj of placedObjects) {
      if (obj.anchor) {
        const anchorPose = frame.getPose(obj.anchor.anchorSpace, refSpace);
        if (anchorPose) {
          obj.mesh.matrix.fromArray(anchorPose.transform.matrix);
          obj.mesh.matrix.decompose(obj.mesh.position, obj.mesh.quaternion, obj.mesh.scale);
        }
      }
    }
  }

  renderer.render(scene, camera);
}

enterBtn.addEventListener('click', enterAR);
exitBtn.addEventListener('click', () => {
  if (xrSession) xrSession.end();
});

initThree();
checkSupport();
