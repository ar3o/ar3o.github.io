// The paper's Omniverse simulation scenes in WebGL (assets/paper3d/<id>/scene.glb, pipeline/export_paper_scenes.py).
// Same geometry, textures, FEM states and instrument poses as the paper renders; the wet material and the lights are a
// real-time approximation of the path-traced OmniSurface scene, not the paper's renderer.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export class PaperSceneViewer {
  constructor(el, { onStatus = () => {} } = {}) {
    this.el = el;
    this.onStatus = onStatus;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = 0.85;
    el.appendChild(r.domElement);
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(r), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 200);
    this.scene.add(this.camera);
    // scope light: two light-guide spots at the endoscope tip, moving with the camera (as in the paper scenes)
    this.scope = new THREE.Group();
    for (const dx of [-0.06, 0.06]) {
      const s = new THREE.SpotLight(0xfff4e8, 1, 0, THREE.MathUtils.degToRad(55), 0.55, 2);
      s.position.set(dx, 0, 0);
      s.target.position.set(dx * 0.3, 0, -1);
      this.scope.add(s, s.target);
    }
    this.camera.add(this.scope);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x302018, 0.18);
    this.scene.add(this.hemi);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.weights = [0, 0];
    this.state = 'post';
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.visible = true;
    new IntersectionObserver((e) => { this.visible = e[0].isIntersecting; }).observe(el);
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.visible) return;
      if (this._tw) this._tw();
      if (this._cw) this._cw();
      this.controls.update();
      r.render(this.scene, this.camera);
    };
    loop();
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  async load(base) {
    this.onStatus('Loading the paper scene…');
    const meta = this.meta = await (await fetch(`${base}/scene.json`)).json();
    const gltf = await new GLTFLoader().loadAsync(`${base}/scene.glb`);
    if (this.root) this.scene.remove(this.root);
    this.root = gltf.scene;
    this.tools = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.name === 'Tissue') {
        this.tissue = o;
        const map = o.material.map;
        if (map) { map.anisotropy = this.renderer.capabilities.getMaxAnisotropy(); map.colorSpace = THREE.SRGBColorSpace; }
        o.material = new THREE.MeshPhysicalMaterial({
          map, side: THREE.DoubleSide, roughness: 0.62, metalness: 0,
          clearcoat: 0.45, clearcoatRoughness: 0.14, envMapIntensity: 0.05,
        });
      } else {
        o.material.envMapIntensity = 1.4;
        this.tools.push(o);
      }
    });
    this.scene.add(this.root);
    const piv = new THREE.Vector3(...meta.pivot), src = new THREE.Vector3(...meta.src_centre);
    this.pivot = piv; this.src = src;
    this.dist = src.distanceTo(piv);
    // light-guide power scaled to the scene size (inverse-square fall-off over the working distance)
    this.scope.children.forEach((c) => { if (c.isSpotLight) { c.intensity = 1.1 * this.dist * this.dist; c.position.x = Math.sign(c.position.x) * 0.03 * this.dist; } });
    this.controls.target.copy(piv);
    this.controls.minDistance = this.dist * 0.12;
    this.controls.maxDistance = this.dist * 4;
    this.camera.near = this.dist * 0.01; this.camera.far = this.dist * 40;
    this.camera.updateProjectionMatrix();
    this.setState(meta.max_displacement_mm > 0.01 ? 'post' : 'tools', false);
    this.view(meta.paper_camera ? 'paper' : 'oblique', false);
    this.onStatus('');
    return meta;
  }

  setWet(v) { if (this.tissue) this.tissue.material.clearcoat = v; }
  setScopeLight(on) { this.scope.visible = on; this.hemi.intensity = on ? 0.18 : 1.1; this.scene.environmentIntensity = on ? 0.35 : 0.9; }

  setState(s, animate = true) {
    // rest: lifted surface, no instruments | pre: jaws closed on the tissue | post: after the FEM pull | tools: posed tools
    this.state = s;
    const target = s === 'pre' ? [1, 0] : s === 'post' ? [0, 1] : [0, 0];
    for (const t of this.tools) {
      const st = t.parent && t.parent.userData && t.parent.userData.state ? t.parent.userData.state : (t.userData.state || '');
      const tag = t.name.includes('_post_') ? 'post' : t.name.includes('_pre_') ? 'pre' : 'both';
      let vis = s !== 'rest';
      if (tag === 'post') vis = s === 'post' || s === 'tools';
      if (tag === 'pre') vis = s === 'pre';
      t.visible = vis;
      void st;
    }
    if (!this.tissue) return;
    const inf = this.tissue.morphTargetInfluences;
    const from = inf.slice();
    if (!animate) { inf[0] = target[0]; inf[1] = target[1]; return; }
    const t0 = performance.now(), dur = 1200;
    this._tw = () => {
      const k = Math.min(1, (performance.now() - t0) / dur), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      inf[0] = from[0] + (target[0] - from[0]) * e;
      inf[1] = from[1] + (target[1] - from[1]) * e;
      if (k >= 1) this._tw = null;
    };
  }

  view(kind, animate = true) {
    let pos, tgt = this.pivot.clone(), fov = 42;
    if (kind === 'paper' && this.meta.paper_camera) {
      pos = new THREE.Vector3(...this.meta.paper_camera.eye);
      tgt = new THREE.Vector3(...this.meta.paper_camera.target);
      fov = this.meta.paper_camera.vfov_deg;
    } else if (kind === 'source') {
      pos = this.src.clone();
    } else {
      const d = this.src.clone().sub(this.pivot);
      const up = new THREE.Vector3(0, 1, 0);
      const q = new THREE.Quaternion().setFromAxisAngle(up, THREE.MathUtils.degToRad(kind === 'side' ? 70 : 32));
      d.applyQuaternion(q);
      const side = new THREE.Vector3().crossVectors(d, up).normalize();
      d.applyQuaternion(new THREE.Quaternion().setFromAxisAngle(side, THREE.MathUtils.degToRad(kind === 'side' ? -8 : -14)));
      pos = this.pivot.clone().add(d.multiplyScalar(kind === 'side' ? 1.35 : 1.15));
    }
    const go = (s) => {
      this.camera.position.lerpVectors(from, pos, s);
      this.controls.target.lerpVectors(fromT, tgt, s);
      this.camera.fov = fromF + (fov - fromF) * s;
      this.camera.updateProjectionMatrix();
    };
    const from = this.camera.position.clone(), fromT = this.controls.target.clone(), fromF = this.camera.fov;
    if (!animate) { go(1); return; }
    const t0 = performance.now(), dur = 1000;
    this._cw = () => {
      const k = Math.min(1, (performance.now() - t0) / dur);
      go(1 - Math.pow(1 - k, 3));
      if (k >= 1) this._cw = null;
    };
  }
}
