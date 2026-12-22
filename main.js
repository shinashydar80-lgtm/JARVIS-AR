// JARVIS — Stage 1: mobile-focused WebXR AR
// Requires HTTPS, a compatible Android browser, and an ARCore-supported device.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

const statusEl = document.getElementById('status');
const enterBtn = document.getElementById('enter-ar');
const exitBtn = document.getElementById('exit-ar');
const hintEl = document.getElementById('hint');

let renderer, scene, camera, reticle;
let xrSession = null, hitTestSource = null;
let localReferenceSpace = null, viewerSpace = null, isStarting = false;
let cubeGeometry, cubeMaterial;

async function checkSupport() {
  if (!navigator.xr) {
    statusEl.textContent = 'WebXR is unavailable. Open this HTTPS page in a compatible Android browser.';
    return;
  }
  try {
    const supported = await navigator.xr.isSessionSupported('immersive-ar');
    if (!supported) {
      statusEl.textContent = 'Immersive AR is not supported by this browser/device.';
      return;
    }
    statusEl.textContent = 'AR supported. Tap Enter AR.';
    enterBtn.style.display = 'block';
  } catch (error) {
    statusEl.textContent = `AR support check failed: ${error.message}`;
  }
}

function initThree() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera();

  cubeGeometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  cubeMaterial = new THREE.MeshBasicMaterial({ color: 0x3388ff });

  const ringGeometry = new THREE.RingGeometry(0.07, 0.09, 24);
  ringGeometry.rotateX(-Math.PI / 2);
  reticle = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
    color: 0x00ff88, side: THREE.DoubleSide, depthWrite: false
  }));
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  renderer = new THREE.WebGLRenderer({
    alpha: true, antialias: false, powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  // Lower the WebXR render target resolution to reduce mobile GPU load.
  renderer.xr.setFramebufferScaleFactor(0.8);
  document.body.appendChild(renderer.domElement);
}

function placeCube() {
  if (!reticle.visible) return;
  const cube = new THREE.Mesh(cubeGeometry, cubeMaterial);
  cube.position.setFromMatrixPosition(reticle.matrix);
  cube.quaternion.setFromRotationMatrix(reticle.matrix);
  scene.add(cube);
}

async function enterAR() {
  if (isStarting || xrSession) return;
  isStarting = true;
  enterBtn.disabled = true;
  statusEl.textContent = 'Starting AR…';
  try {
    xrSession = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test']
    });
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(xrSession);

    localReferenceSpace = renderer.xr.getReferenceSpace();
    viewerSpace = await xrSession.requestReferenceSpace('viewer');
    hitTestSource = await xrSession.requestHitTestSource({ space: viewerSpace });

    xrSession.addEventListener('select', placeCube);
    xrSession.addEventListener('end', onSessionEnd, { once: true });
    enterBtn.style.display = 'none';
    exitBtn.style.display = 'block';
    hintEl.textContent = 'Move slowly to find a surface. Tap to place a cube.';
    statusEl.textContent = 'Looking for a flat surface…';
    renderer.setAnimationLoop(render);
  } catch (error) {
    statusEl.textContent = `Could not start AR: ${error.message}`;
    if (xrSession) { try { await xrSession.end(); } catch (_) {} }
    xrSession = null;
    enterBtn.style.display = 'block';
    enterBtn.disabled = false;
  } finally {
    isStarting = false;
  }
}

function render(_timestamp, frame) {
  if (frame && hitTestSource && localReferenceSpace) {
    const hits = frame.getHitTestResults(hitTestSource);
    if (hits.length) {
      const pose = hits[0].getPose(localReferenceSpace);
      if (pose) {
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
      } else reticle.visible = false;
    } else reticle.visible = false;
  }
  renderer.render(scene, camera);
}

function onSessionEnd() {
  if (hitTestSource) { try { hitTestSource.cancel(); } catch (_) {} }
  hitTestSource = null;
  viewerSpace = localReferenceSpace = null;
  xrSession = null;
  if (renderer) renderer.setAnimationLoop(null);
  if (reticle) reticle.visible = false;
  exitBtn.style.display = 'none';
  enterBtn.style.display = 'block';
  enterBtn.disabled = false;
  statusEl.textContent = 'AR session ended. Tap Enter AR to start again.';
  hintEl.textContent = 'Move your phone slowly to find a floor or table.';
}

enterBtn.addEventListener('click', enterAR);
exitBtn.addEventListener('click', () => { if (xrSession) xrSession.end(); });
window.addEventListener('resize', () => {
  if (renderer && !renderer.xr.isPresenting) renderer.setSize(window.innerWidth, window.innerHeight);
});

initThree();
checkSupport();
