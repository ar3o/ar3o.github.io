// HyperLift tissue viewer: a lifted world (pipeline mesh + textures) in WebGL.
// Everything shown comes from assets/scenes/<id>/ (made by pipeline/export_meshes.py and collect_existing.py).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const VERT = /* glsl */`
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vP;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vP = mv.xyz;
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mv;
  }`;

const FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D map;
  uniform sampler2D bandMap;
  uniform int mode;          // 0 rgb texture, 1 single band
  uniform int chan;          // channel of bandMap holding the band
  uniform float lo, hi;      // band display window (0..1 of the packed reflectance)
  uniform int cmap;          // 0 grey, 1 viridis
  uniform float shade;       // 0 unlit (texture as is), 1 headlight at the camera
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vP;
  vec3 viridis(float t) {
    const vec3 c0 = vec3(0.2777, 0.0054, 0.3341), c1 = vec3(0.1050, 1.4046, 1.3846),
               c2 = vec3(-0.3309, 0.2148, 0.0951), c3 = vec3(-4.6342, -5.7991, -19.3324),
               c4 = vec3(6.2283, 14.1799, 56.6906), c5 = vec3(4.7764, -13.7451, -65.3530),
               c6 = vec3(-5.4355, 4.6459, 26.3124);
    return c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * (c5 + t * c6)))));
  }
  void main() {
    vec3 col;
    if (mode == 1) {
      vec3 s = texture2D(bandMap, vUv).rgb;
      float v = chan == 0 ? s.r : (chan == 1 ? s.g : s.b);
      float t = clamp((v - lo) / max(hi - lo, 1e-4), 0.0, 1.0);
      col = cmap == 1 ? clamp(viridis(t), 0.0, 1.0) : vec3(pow(t, 1.0 / 1.6));
    } else {
      col = texture2D(map, vUv).rgb;
    }
    if (shade > 0.0) {
      vec3 n = normalize(vN);
      vec3 l = normalize(-vP);
      float lam = abs(dot(n, l));
      vec3 lin = pow(col, vec3(2.2)) * (0.18 + 1.05 * lam);
      col = mix(col, pow(lin, vec3(1.0 / 2.2)), shade);
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

function loadTex(url) {
  return new Promise((res, rej) => new THREE.TextureLoader().load(url, (t) => {
    t.flipY = false;
    t.colorSpace = THREE.NoColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    res(t);
  }, undefined, rej));
}

export class TissueViewer {
  constructor(el, { onPick = null, onStatus = null } = {}) {
    this.el = el;
    this.onPick = onPick;
    this.onStatus = onStatus || (() => {});
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    el.appendChild(this.renderer.domElement);
    this.scene3 = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.7;
    this.controls.zoomSpeed = 0.8;
    this.controls.screenSpacePanning = true;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
      uniforms: {
        map: { value: null }, bandMap: { value: null }, mode: { value: 0 }, chan: { value: 0 },
        lo: { value: 0 }, hi: { value: 1 }, cmap: { value: 1 }, shade: { value: 0 },
      },
    });
    this.inpMaterial = this.material.clone();
    this.textures = {};
    this.relief = 1;
    this.pins = [];
    this.group = new THREE.Group();
    this.scene3.add(this.group);
    this.cache = new Map();
    this._resize = () => this.resize();
    new ResizeObserver(this._resize).observe(el);
    this.resize();
    this._installPick();
    this.running = true;
    this.autoRotate = false;
    this.visible = true;
    new IntersectionObserver((e) => { this.visible = e[0].isIntersecting; }).observe(el);
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.visible) return;
      if (this._tween) this._tween();
      this.controls.autoRotate = this.autoRotate;
      this.controls.update();
      this.renderer.render(this.scene3, this.camera);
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
    this.onStatus('Loading scene…');
    const meta = await (await fetch(`${base}/scene.json`)).json();
    this.meta = meta;
    this.base = base;
    const gltf = await new GLTFLoader().loadAsync(`${base}/mesh.glb`);
    let src = null;
    gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
    const g = src.geometry;
    this.P0 = g.attributes.position.array.slice();
    this.D = g.morphAttributes.position ? g.morphAttributes.position[0].array.slice() : null;
    g.morphAttributes = {};
    g.computeVertexNormals();
    g.computeBoundingSphere();
    if (this.mesh) { this.group.remove(this.mesh); this.mesh.geometry.dispose(); }
    this.mesh = new THREE.Mesh(g, this.material);
    this.group.add(this.mesh);
    if (this.inpainted) { this.group.remove(this.inpainted); this.inpainted = null; }
    this.clearPins();
    this.textures = {};
    // camera = the source camera's field of view
    const K = meta.intrinsics, H = meta.height;
    this.camera.fov = 2 * Math.atan((H / 2) / K[1][1]) * 180 / Math.PI;
    this.md = meta.median_depth;
    this.camera.near = this.md * 0.02;
    this.camera.far = this.md * 30;
    this.camera.updateProjectionMatrix();
    this.target = new THREE.Vector3(0, 0, -this.md);
    this.controls.target.copy(this.target);
    this.controls.minDistance = this.md * 0.15;
    this.controls.maxDistance = this.md * 5;
    this._makeFrustum();
    this.setRelief(1, false);
    await this.setTexture(meta.textures.photo ? 'photo' : Object.keys(meta.textures)[0]);
    this.view('oblique', false);
    this.onStatus('');
    return meta;
  }

  _makeFrustum() {
    if (this.frustum) this.group.remove(this.frustum);
    const K = this.meta.intrinsics, W = this.meta.width, H = this.meta.height;
    const z = this.md * 0.22;
    const x0 = (-K[0][2]) / K[0][0] * z, x1 = (W - K[0][2]) / K[0][0] * z;
    const y0 = (-K[1][2]) / K[1][1] * z, y1 = (H - K[1][2]) / K[1][1] * z;
    // OpenCV -> viewer (y, z flipped)
    const c = [[x0, -y0, -z], [x1, -y0, -z], [x1, -y1, -z], [x0, -y1, -z]];
    const pts = [];
    for (const p of c) pts.push(0, 0, 0, ...p);
    for (let i = 0; i < 4; i++) pts.push(...c[i], ...c[(i + 1) % 4]);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffb070, transparent: true, opacity: 0.9 }));
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute([...c[0], ...c[1], ...c[2], ...c[3]], 3));
    pg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    pg.setIndex([0, 2, 1, 0, 3, 2]);
    this.framePlane = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.92 }));
    this.frustum = new THREE.Group();
    this.frustum.add(lines, this.framePlane);
    this.frustum.visible = this.showFrustum ?? true;
    this.group.add(this.frustum);
    loadTex(`${this.base}/${this.meta.textures.photo}`).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;   // MeshBasicMaterial converts; keep the photo's look
      this.framePlane.material.map = t; this.framePlane.material.needsUpdate = true;
    });
  }

  setFrustum(on) { this.showFrustum = on; if (this.frustum) this.frustum.visible = on; }

  async _tex(name) {
    const url = `${this.base}/${name}`;
    if (!this.cache.has(url)) this.cache.set(url, loadTex(url));
    return this.cache.get(url);
  }

  async setTexture(key) {
    const u = this.material.uniforms;
    this.texKey = key;
    if (key === 'band') { u.mode.value = 1; return this.setBand(this.band ?? 9); }
    u.mode.value = 0;
    u.map.value = await this._tex(this.meta.textures[key]);
  }

  async setBand(b, contrast = this.contrast || 'band') {
    const bands = this.meta.bands;
    if (!bands) return;
    this.band = b;
    this.contrast = contrast;
    const u = this.material.uniforms;
    u.bandMap.value = await this._tex(bands.files[Math.floor(b / 3)]);
    u.chan.value = b % 3;
    if (contrast === 'band') {
      const [p1, p99] = bands.per_band_p1_p99[b];
      u.lo.value = p1 / bands.reflectance_max; u.hi.value = p99 / bands.reflectance_max;
    } else { u.lo.value = 0; u.hi.value = 1; }
    if (this.texKey !== 'band') { this.texKey = 'band'; u.mode.value = 1; }
  }

  setColormap(name) { this.material.uniforms.cmap.value = name === 'viridis' ? 1 : 0; }

  setShade(v) { this.material.uniforms.shade.value = v; this.inpMaterial.uniforms.shade.value = v; }

  setRelief(t, animate = true) {
    if (!this.D) return;
    const apply = (v) => {
      const p = this.mesh.geometry.attributes.position;
      const a = p.array, P0 = this.P0, D = this.D, k = 1 - v;
      for (let i = 0; i < a.length; i++) a[i] = P0[i] + k * D[i];
      p.needsUpdate = true;
      this.mesh.geometry.computeVertexNormals();
      this.mesh.geometry.computeBoundingSphere();
      this.relief = v;
    };
    if (!animate) { apply(t); return; }
    const from = this.relief, t0 = performance.now(), dur = 700;
    this._tween = () => {
      const s = Math.min(1, (performance.now() - t0) / dur);
      const e = s < 0.5 ? 2 * s * s : 1 - Math.pow(-2 * s + 2, 2) / 2;
      apply(from + (t - from) * e);
      if (s >= 1) this._tween = null;
    };
  }

  async showInpainted(on) {
    if (on && !this.inpainted) {
      this.onStatus('Loading inpainted surface…');
      const gltf = await new GLTFLoader().loadAsync(`${this.base}/inpainted.glb`);
      const root = gltf.scene;
      root.scale.set(1, -1, -1);   // OpenCV camera frame -> viewer frame (same as mesh.glb)
      root.traverse((o) => {
        if (o.isMesh) {
          const m = this.inpMaterial;
          const t = o.material.map;
          if (t) { t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; }
          m.uniforms.map.value = t; m.uniforms.mode.value = 0;
          o.material = m;
          if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
        }
      });
      this.inpainted = root;
      this.group.add(root);
      this.onStatus('');
    }
    if (this.inpainted) this.inpainted.visible = on;
    this.mesh.visible = !on;
  }

  view(kind, animate = true) {
    const T = this.target;
    let pos;
    if (kind === 'source') pos = new THREE.Vector3(0, 0, 0);
    else {
      const yaw = THREE.MathUtils.degToRad(kind === 'side' ? 62 : 30), pitch = THREE.MathUtils.degToRad(kind === 'side' ? 10 : 18);
      const r = this.md * (kind === 'side' ? 1.9 : 1.6);
      pos = new THREE.Vector3(T.x + r * Math.sin(yaw) * Math.cos(pitch), T.y + r * Math.sin(pitch), T.z + r * Math.cos(yaw) * Math.cos(pitch));
    }
    if (!animate) { this.camera.position.copy(pos); this.camera.up.set(0, 1, 0); this.camera.lookAt(T); this.controls.update(); return; }
    const from = this.camera.position.clone(), t0 = performance.now(), dur = 900;
    const prev = this._tween;
    this._tween = () => {
      if (prev) prev();
      const s = Math.min(1, (performance.now() - t0) / dur);
      const e = 1 - Math.pow(1 - s, 3);
      this.camera.position.lerpVectors(from, pos, e);
      this.controls.target.copy(T);
      if (s >= 1) this._tween = null;
    };
  }

  _installPick() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', (e) => {
      if (!down || !this.onPick || !this.mesh || !this.mesh.visible) return;
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const rc = new THREE.Raycaster();
      rc.setFromCamera(ndc, this.camera);
      const hit = rc.intersectObject(this.mesh, false)[0];
      if (hit && hit.uv) this.onPick({ uv: hit.uv, point: hit.point });
    });
  }

  addPin(point, color) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(this.md * 0.012, 20, 14),
      new THREE.MeshBasicMaterial({ color, depthTest: false }));
    s.renderOrder = 10;
    s.position.copy(point);
    const ring = new THREE.Mesh(new THREE.SphereGeometry(this.md * 0.017, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
    ring.renderOrder = 9;
    ring.position.copy(point);
    const g = new THREE.Group(); g.add(ring, s);
    this.group.add(g);
    this.pins.push(g);
    return g;
  }

  removePin(g) { this.group.remove(g); this.pins = this.pins.filter((p) => p !== g); }

  clearPins() { for (const p of this.pins) this.group.remove(p); this.pins = []; }
}
