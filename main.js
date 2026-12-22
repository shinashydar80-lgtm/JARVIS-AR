// JARVIS — Stage 2: optimized WebXR anchors
// Real anchors keep placed objects aligned during the current AR session.
// This does NOT claim to save anchors after the app/browser is closed.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

const statusEl = document.getElementById('status');
const anchorNoteEl = document.getElementById('anchor-note');
const enterBtn = document.getElementById('enter-ar');
const exitBtn = document.getElementById('exit-ar');

let renderer, scene, camera, reticle;
let hitTestSource = null;
let xrSession = null;
let anchorsSupported = false;
let startingAR = false;

const placedObjects = [];

// Reuse geometry/material instead of allocating GPU resources for every cube.
const cubeGeometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
const cubeMaterial = new THREE.MeshBasicMaterial({ color: 0x3388ff });

async function checkSupport() {
  if (!navigator.xr) {
    statusEl.textContent = 'WebXR unavailable. Use Chrome on an ARCore Android phone over HTTPS.';
    return;
  }
  try {
    const supported = await navigator.xr.isSessionSupported('immersive-ar');
    if (!supported) {
      statusEl.textContent = 'AR is not supported in this browser/device.';
      return;
    }
    statusEl.textContent = 'AR supported — tap Enter AR.';
    enterBtn.style.display = 'block';
  } catch (error) {
    statusEl.textContent = 'Could not check AR support: ' + error.message;
  }
}

function initThree() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera();

  // Unlit materials keep the simple prototype cheaper to render.
  renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setFramebufferScaleFactor(0.8);
  document.body.appendChild(renderer.domElement);

  const ringGeometry = new THREE.RingGeometry(0.07, 0.09, 24);
  ringGeometry.rotateX(-Math.PI / 2);
  reticle = new THREE.Mesh(
    ringGeometry,
    new THREE.MeshBasicMaterial({ color: 0x00ff88, side: THREE.DoubleSide })
  );
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);
}

async function placeCube(frame, refSpace, hitPose) {
  if (!hitPose) return;

  const cube = new THREE.Mesh(cubeGeometry, cubeMaterial);
  cube.matrixAutoUpdate = false;
  cube.matrix.fromArray(hitPose.transform.matrix);
  cube.matrixWorldNeedsUpdate = true;
  scene.add(cube);

  // Keep the cube even if the optional anchor API fails.
  const record = { mesh: cube, anchor: null };
  placedObjects.push(record);

  if (anchorsSupported && typeof frame.createAnchor === 'function') {
    try {
      record.anchor = await frame.createAnchor(hitPose.transform, refSpace);
    } catch (error) {
      console.warn('Anchor creation failed; using fixed placement for this session.', error);
    }
  }
}

function onSelect(event) {
  if (!reticle.visible || !xrSession || !hitTestSource) return;

  // Use the frame attached to this select event, not a stale frame saved
  // from a previous render callback.
  const frame = event.frame;
  if (!frame) return;

  const refSpace = renderer.xr.getReferenceSpace();
  const hits = frame.getHitTestResults(hitTestSource);
  if (!hits.length) return;

  const hitPose = hits[0].getPose(refSpace);
  if (hitPose) void placeCube(frame, refSpace, hitPose);
}

async function enterAR() {
  if (startingAR || xrSession) return;
  startingAR = true;
  enterBtn.disabled = true;

  try {
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['anchors']
    });
    xrSession = session;
    anchorsSupported = (session.enabledFeatures || []).includes('anchors');

    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);

    const viewerSpace = await session.requestReferenceSpace('viewer');
    hitTestSource = await session.requestHitTestSource({ space: viewerSpace });

    session.addEventListener('select', onSelect);
    session.addEventListener('end', onSessionEnd, { once: true });

    enterBtn.style.display = 'none';
    exitBtn.style.display = 'block';
    statusEl.textContent = anchorsSupported
      ? 'Session anchors active — point at a surface and tap.'
      : 'Anchors unavailable — basic placement is active.';
    anchorNoteEl.textContent =
      'Objects can stay aligned during this AR session. They are not saved after closing the app.';
    anchorNoteEl.style.display = 'block';

    renderer.setAnimationLoop(render);
  } catch (error) {
    statusEl.textContent = 'Could not start AR: ' + error.message;
    if (xrSession) {
      try { await xrSession.end(); } catch (_) {}
    }
    xrSession = null;
    hitTestSource = null;
  } finally {
    startingAR = false;
    enterBtn.disabled = false;
  }
}

function onSessionEnd() {
  hitTestSource = null;
  xrSession = null;
  anchorsSupported = false;
  reticle.visible = false;

  for (const item of placedObjects) {
    if (item.anchor && typeof item.anchor.delete === 'function') {
      try { item.anchor.delete(); } catch (_) {}
    }
    scene.remove(item.mesh);
  }
  placedObjects.length = 0;

  renderer.setAnimationLoop(null);
  exitBtn.style.display = 'none';
  enterBtn.style.display = 'block';
  anchorNoteEl.style.display = 'none';
  statusEl.textContent = 'AR session ended. Tap Enter AR to start again.';
}

function render(_timestamp, frame) {
  if (frame && hitTestSource) {
    const refSpace = renderer.xr.getReferenceSpace();
    const hits = frame.getHitTestResults(hitTestSource);

    if (hits.length) {
      const pose = hits[0].getPose(refSpace);
      if (pose) {
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
        reticle.matrixWorldNeedsUpdate = true;
      } else {
        reticle.visible = false;
      }
    } else {
      reticle.visible = false;
    }

    // Only update objects that have a real anchor.
    for (const item of placedObjects) {
      if (!item.anchor) continue;
      const pose = frame.getPose(item.anchor.anchorSpace, refSpace);
      if (pose) {
        item.mesh.matrix.fromArray(pose.transform.matrix);
        item.mesh.matrixWorldNeedsUpdate = true;
      }
    }
  }

  renderer.render(scene, camera);
}

enterBtn.addEventListener('click', enterAR);
exitBtn.addEventListener('click', () => {
  if (xrSession) void xrSession.end();
});

initThree();
void checkSupport();
