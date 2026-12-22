// JARVIS — Stage 1: AR surface detection + cube placement
// Requires: Chrome on an ARCore-capable Android phone, served over HTTPS or localhost.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

const statusEl = document.getElementById('status');
const enterBtn = document.getElementById('enter-ar');
const exitBtn = document.getElementById('exit-ar');

let renderer, scene, camera, reticle;
let hitTestSource = null;
let xrSession = null;

// --- Step 1: check if this device/browser can even do AR ---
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

// --- Step 2: set up the 3D scene (runs once, before entering AR) ---
function initThree() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera();

  // Lighting so the cube actually looks lit, not flat
  const ambient = new THREE.AmbientLight(0xffffff, 0.8);
  const directional = new THREE.DirectionalLight(0xffffff, 0.8);
  directional.position.set(0, 1, 0);
  scene.add(ambient, directional);

  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  document.body.appendChild(renderer.domElement);

  // Reticle = a ring that shows where the camera detects a real surface.
  // It moves to match whatever flat surface (floor, table) the hit-test finds.
  const ringGeo = new THREE.RingGeometry(0.07, 0.09, 32).rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x00ff88 });
  reticle = new THREE.Mesh(ringGeo, ringMat);
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);
}

// --- Step 3: place a cube where the reticle currently is ---
function placeCube() {
  if (!reticle.visible) return; // no detected surface yet, do nothing
  const geo = new THREE.BoxGeometry(0.1, 0.1, 0.1); // 10cm cube
  const mat = new THREE.MeshStandardMaterial({ color: 0x3388ff });
  const cube = new THREE.Mesh(geo, mat);
  cube.position.setFromMatrixPosition(reticle.matrix);
  cube.quaternion.setFromRotationMatrix(reticle.matrix);
  scene.add(cube);
}

function onSelect() {
  placeCube();
}

// --- Step 4: actually start the AR session ---
async function enterAR() {
  try {
    xrSession = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
    });
  } catch (e) {
    statusEl.textContent = 'Could not start AR session: ' + e.message;
    return;
  }

  enterBtn.style.display = 'none';
  exitBtn.style.display = 'block';
  statusEl.textContent = 'Point your phone at a flat surface (floor/table).';

  renderer.xr.setReferenceSpaceType('local');
  await renderer.xr.setSession(xrSession);

  // "viewer" space = tracks where the phone screen/camera is pointing,
  // used as the ray origin for hit-testing against real surfaces.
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
  renderer.setAnimationLoop(null);
  exitBtn.style.display = 'none';
  enterBtn.style.display = 'block';
  statusEl.textContent = 'AR session ended. Tap "Enter AR" to start again.';
}

// --- Step 5: every frame, update the reticle from hit-test results ---
function render(timestamp, frame) {
  if (frame && hitTestSource) {
    const refSpace = renderer.xr.getReferenceSpace();
    const hits = frame.getHitTestResults(hitTestSource);
    if (hits.length > 0) {
      const pose = hits[0].getPose(refSpace);
      reticle.visible = true;
      reticle.matrix.fromArray(pose.transform.matrix);
    } else {
      reticle.visible = false;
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
