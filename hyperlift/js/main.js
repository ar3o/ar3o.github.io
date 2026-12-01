// HyperLift project page: widgets over precomputed pipeline outputs (assets/) and lazy WebGL viewers.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const G = (f) => `assets/gallery/${f}`;
let MAN = { scenes: {}, paper3d: {} };

const SCENES = {
  dsad_stomach_25_32: { name: 'Stomach', sub: 'DSAD 25/32', kind: 'dsad' },
  xeno_P190_142543: { name: 'Open abdomen', sub: 'XenoLearning P190', kind: 'xeno' },
  xeno_P191_154649: { name: 'Open abdomen', sub: 'XenoLearning P191', kind: 'xeno' },
};
const PAPER = {
  stomach_25_32: { render: G('stomach/rtx_endo.jpg'), renderer: 'Omniverse RTX render', name: 'Stomach', sub: 'DSAD 25/32 · FEM pull' },
  small_intestine_16_03: { render: G('pairs/si1603_ours.jpg'), renderer: 'Omniverse RTX render (Fig. 2g)', name: 'Small intestine', sub: 'DSAD 16/03 · FEM pull' },
  small_intestine_05_15: { render: G('pairs/si0515_tools_smoke.jpg'), renderer: 'Omniverse RTX render with Flow smoke (Fig. 2c)', name: 'Small intestine', sub: 'DSAD 05/15 · instruments' },
  small_intestine_19_10: { render: G('pairs/si1910_ours.jpg'), renderer: 'Omniverse RTX render (Fig. 2i)', name: 'Small intestine', sub: 'DSAD 19/10 · instruments' },
};

// ------------------------------------------------------------------ basics
function setupTheme() {
  $('#themeBtn').addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('hl-theme', next); } catch (e) { /* private mode */ }
    document.dispatchEvent(new Event('themechange'));
  });
}

function seg(el, onChange) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    $$('button', el).forEach((x) => x.classList.toggle('on', x === b));
    onChange(b.dataset.v, b);
  });
}

function sceneTabs(el, ids, info, onPick, thumb) {
  el.innerHTML = '';
  ids.forEach((id, i) => {
    const s = info[id];
    const b = document.createElement('button');
    b.className = 'scene-tab' + (i === 0 ? ' on' : '');
    b.dataset.id = id;
    b.innerHTML = `<img alt="" loading="lazy" src="${thumb(id)}"><span>${s.name}<small>${s.sub}</small></span>`;
    b.addEventListener('click', () => { $$('.scene-tab', el).forEach((x) => x.classList.toggle('on', x === b)); onPick(id); });
    el.appendChild(b);
  });
}

// ------------------------------------------------------------------ explore viewer (lifted worlds)
async function setupExplore() {
  const ids = Object.keys(SCENES).filter((id) => MAN.scenes[id] && SCENES[id].kind === 'dsad');
  let viewer = null, cur = ids[0], meta = null;
  const el = $('#exploreViewer');
  const texNames = { photo: 'Input frame', clean: 'Cleaned', depth: 'Depth', labels: 'DSAD label', band: 'Single band' };
  const status = (t) => { $('#exploreStatus').textContent = t; };
  const buildTex = () => {
    const keys = Object.keys(meta.textures).concat(meta.bands ? ['band'] : []);
    $('#exTex').innerHTML = keys.map((k) => `<button data-v="${k}" class="${k === 'photo' ? 'on' : ''}">${texNames[k] || k}</button>`).join('');
  };
  const load = async (id) => {
    cur = id;
    meta = await viewer.load(`assets/scenes/${id}`);
    meta.kind = SCENES[id].kind;
    buildTex();
    $$('#exGeo button').forEach((b) => b.classList.toggle('on', b.dataset.v === '1'));
    $$('#exSurf button').forEach((b) => b.classList.toggle('on', b.dataset.v === 'mesh'));
  };
  sceneTabs($('#exploreTabs'), ids, SCENES, async (id) => { if (viewer) await load(id); else cur = id; }, (id) => `assets/scenes/${id}/photo.jpg`);
  const start = async () => {
    if (viewer) return;
    $('.placeholder', el).remove();
    status('Loading viewer…');
    const { TissueViewer } = await import('./viewer.js?v=20261118f');
    viewer = new TissueViewer(el, { onStatus: status });
    await load(cur);
  };
  $('#exploreLoad').addEventListener('click', start);
  new IntersectionObserver((es) => { if (es[0].isIntersecting && matchMedia('(min-width: 700px)').matches) start(); }, { rootMargin: '200px' }).observe(el);
  seg($('#exTex'), (v) => viewer?.setTexture(v));
  seg($('#exGeo'), (v) => viewer?.setRelief(+v));
  seg($('#exSurf'), (v) => viewer?.showInpainted(v === 'inp'));
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => viewer?.view(b.dataset.view)));
  $('#exRotate').addEventListener('click', (e) => { if (!viewer) return; viewer.autoRotate = !viewer.autoRotate; e.target.classList.toggle('on', viewer.autoRotate); });
}

// ------------------------------------------------------------------ paper scenes
function setupPaper() {
  const ids = Object.keys(PAPER).filter((id) => MAN.paper3d[id]);
  let viewer = null, cur = ids[0];
  const el = $('#paperViewer');
  const status = (t) => { $('#paperStatus').textContent = t; };
  const show = (id) => {
    $('#paperRender').src = PAPER[id].render;
    $('#paperRenderTag').textContent = PAPER[id].renderer;
  };
  const load = async (id) => {
    const meta = await viewer.load(`assets/paper3d/${id}`);
    const fem = meta.max_displacement_mm > 0.01;
    $$('#paperState button').forEach((b) => {
      b.classList.toggle('on', b.dataset.v === (fem ? 'post' : 'post'));
      if (b.dataset.v === 'pre') b.disabled = !fem;
    });
    $('#paperState button[data-v="post"]').textContent = fem ? 'Pulled (FEM)' : 'Instruments';
    $('#paperCamBtn').disabled = !meta.paper_camera;
    $('#paperProv').textContent = `${meta.frame}${fem ? `, largest displacement ${meta.max_displacement_mm.toFixed(1)} mm (assumed scale)` : ''}.`;
  };
  sceneTabs($('#paperTabs'), ids, PAPER, async (id) => { cur = id; show(id); if (viewer) await load(id); }, (id) => PAPER[id].render);
  show(cur);
  const start = async () => {
    if (viewer) return;
    $('.placeholder', el).remove();
    status('Loading viewer…');
    const { PaperSceneViewer } = await import('./paperscene.js?v=20261118f');
    viewer = new PaperSceneViewer(el, { onStatus: status });
    window.hyperliftPaper = viewer;   // console access for debugging
    await load(cur);
  };
  $('#paperLoad').addEventListener('click', start);
  new IntersectionObserver((es) => { if (es[0].isIntersecting && matchMedia('(min-width: 700px)').matches) start(); }, { rootMargin: '100px' }).observe(el);
  seg($('#paperState'), (v) => viewer?.setState(v === 'post' && viewer.meta.max_displacement_mm <= 0.01 ? 'tools' : v));
  $$('[data-pview]').forEach((b) => b.addEventListener('click', () => viewer?.view(b.dataset.pview)));
}

// ------------------------------------------------------------------ hyperspectral
function setupHSI() {
  const ids = ['xeno_P190_142543', 'xeno_P191_154649'].filter((id) => MAN.scenes[id]);
  let viewer = null, meta = null, spectra = null, labels = null, cur = ids[0], playing = null;
  const el = $('#hsiViewer');
  const COLS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)'];
  const HEX = () => ['--series-1', '--series-2', '--series-3'].map((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim());
  let pins = [];
  const status = (t) => { $('#hsiStatus').textContent = t; };
  const band = () => +$('#hsiBand').value;
  const wl = () => (meta ? meta.bands.wavelengths_nm[band()] : 0);
  const drawChart = () => {
    const svg = $('#specSvg');
    if (!meta) return;
    const W = 420, H = 300, L = 44, B = 30, T = 10, Rr = 10;
    const wls = meta.bands.wavelengths_nm;
    const x = (w) => L + (W - L - Rr) * (w - 500) / (940 - 500);
    let ymax = 0.1;
    pins.forEach((p) => p.meas.concat(p.clean).forEach((v) => { ymax = Math.max(ymax, v); }));
    ymax = Math.ceil(ymax * 10 + 0.5) / 10;
    const y = (v) => T + (H - T - B) * (1 - v / ymax);
    let s = '';
    for (let t = 0; t <= ymax + 1e-6; t += ymax > 0.6 ? 0.2 : 0.1) s += `<line x1="${L}" x2="${W - Rr}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${L - 7}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--muted)" font-family="JetBrains Mono">${t.toFixed(1)}</text>`;
    for (const w of [500, 600, 700, 800, 900]) s += `<text x="${x(w)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--muted)" font-family="JetBrains Mono">${w}</text>`;
    s += `<text x="${W - Rr}" y="${H - 10}" text-anchor="end" font-size="11" fill="var(--muted)">nm</text>`;
    s += `<text x="12" y="${(H - B) / 2}" transform="rotate(-90 12 ${(H - B) / 2})" text-anchor="middle" font-size="11" fill="var(--muted)">reflectance</text>`;
    s += `<rect x="${x(wl()) - 1}" y="${T}" width="2" height="${H - T - B}" fill="var(--accent)" opacity=".55"/>`;
    pins.forEach((p, i) => {
      const line = (arr, dash) => `<polyline fill="none" stroke="${COLS[i]}" stroke-width="2" ${dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" points="${arr.map((v, k) => `${x(wls[k]).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>`;
      s += line(p.clean, true) + line(p.meas, false);
      p.meas.forEach((v, k) => { s += `<circle cx="${x(wls[k])}" cy="${y(v)}" r="2.6" fill="${COLS[i]}" stroke="var(--surface)" stroke-width="1"/>`; });
    });
    if (!pins.length) s += `<text x="${(W + L) / 2}" y="${H / 2}" text-anchor="middle" font-size="13" fill="var(--muted)">no points selected</text>`;
    s += `<rect id="specHit" x="${L}" y="${T}" width="${W - L - Rr}" height="${H - T - B}" fill="transparent" style="cursor:crosshair"/>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
    const hit = $('#specHit', svg), tip = $('#specTip');
    const idxAt = (e) => {
      const r = svg.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width * W;
      const w = 500 + (px - L) / (W - L - Rr) * 440;
      return wls.reduce((bi, v, k) => (Math.abs(v - w) < Math.abs(wls[bi] - w) ? k : bi), 0);
    };
    hit.addEventListener('pointermove', (e) => {
      const k = idxAt(e);
      if (!pins.length) { tip.style.display = 'none'; return; }
      tip.innerHTML = `<b>${wls[k]} nm</b><br>` + pins.map((p, i) => `<span style="color:${COLS[i]}">●</span> ${p.meas[k].toFixed(3)} / ${p.clean[k].toFixed(3)}`).join('<br>');
      const r = $('#specWrap').getBoundingClientRect();
      tip.style.display = 'block';
      tip.style.left = `${Math.min(e.clientX - r.left + 12, r.width - 150)}px`;
      tip.style.top = `${e.clientY - r.top + 10}px`;
    });
    hit.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
    hit.addEventListener('click', (e) => { $('#hsiBand').value = idxAt(e); updBand(); });
  };
  const drawPins = () => {
    $('#pinList').innerHTML = pins.length ? pins.map((p, i) => `<div class="pin"><span class="dot" style="background:${COLS[i]};color:${COLS[i]}"></span>${i + 1}. ${p.label}${p.hl ? ' <span class="note">(contains a specular highlight)</span>' : ''}<button class="iconbtn" style="margin-left:auto;padding:2px 9px" data-rm="${i}">×</button></div>`).join('') + ''
      : '<div class="note" style="margin:0">Click the surface to add up to three points.</div>';
    $$('[data-rm]', $('#pinList')).forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.rm; viewer.removePin(pins[i].obj); pins.splice(i, 1); recolor(); drawPins(); drawChart(); }));
  };
  const recolor = () => { const hx = HEX(); pins.forEach((p, i) => p.obj.children[1].material.color.set(hx[i])); };
  const updBand = () => {
    const b = band();
    $('#hsiWl').textContent = `${wl()} nm`;
    if (viewer && viewer.texKey === 'band') viewer.setBand(b, 'band');
    drawChart();
  };
  const onPick = ({ uv, point }) => {
    if (!spectra) return;
    const sp = meta.spectra, nb = meta.bands.wavelengths_nm.length;
    const bx = Math.min(sp.w - 1, Math.floor(uv.x * meta.width / sp.block)), by = Math.min(sp.h - 1, Math.floor(uv.y * meta.height / sp.block));
    const off = (by * sp.w + bx) * nb, plane = sp.h * sp.w * nb;
    const meas = [], clean = [];
    for (let k = 0; k < nb; k++) { meas.push(spectra[off + k] / 1e4); clean.push(spectra[plane + off + k] / 1e4); }
    if (meas.every((v) => v === 0)) return;
    const lab = labels ? meta.label_names[String(labels[by * sp.w + bx])] || 'unlabelled' : '';
    const hlb = meta.hlBits ? (meta.hlBits[(by * sp.w + bx) >> 3] >> (7 - ((by * sp.w + bx) & 7))) & 1 : 0;
    if (pins.length >= 3) { viewer.removePin(pins[0].obj); pins.shift(); }
    pins.push({ meas, clean, label: lab || 'tissue', hl: !!hlb, obj: viewer.addPin(point, 0xffffff) });
    recolor(); drawPins(); drawChart();
  };
  const load = async (id) => {
    cur = id;
    pins = []; drawPins();
    meta = await viewer.load(`assets/scenes/${id}`);
    const [a, b, c] = await Promise.all([
      fetch(`assets/scenes/${id}/${meta.spectra.file}`).then((r) => r.arrayBuffer()),
      fetch(`assets/scenes/${id}/${meta.label_file}`).then((r) => r.arrayBuffer()),
      fetch(`assets/scenes/${id}/${meta.spectra.highlight_file}`).then((r) => r.arrayBuffer()),
    ]);
    spectra = new Uint16Array(a); labels = new Uint8Array(b); meta.hlBits = new Uint8Array(c);
    viewer.setFrustum(false);
    const t = $('#hsiTex .on').dataset.v;
    await viewer.setTexture(t);
    if (t === 'band') await viewer.setBand(band(), 'band');
    viewer.setColormap($('#hsiCmap .on').dataset.v);
    updBand();
  };
  sceneTabs($('#hsiTabs'), ids, SCENES, async (id) => { if (viewer) await load(id); else cur = id; }, (id) => `assets/scenes/${id}/photo.jpg`);
  const start = async () => {
    if (viewer) return;
    $('.placeholder', el).remove();
    status('Loading viewer…');
    const { TissueViewer } = await import('./viewer.js?v=20261118f');
    viewer = new TissueViewer(el, { onStatus: status, onPick });
    await load(cur);
  };
  $('#hsiLoad').addEventListener('click', start);
  new IntersectionObserver((es) => { if (es[0].isIntersecting && matchMedia('(min-width: 700px)').matches) start(); }, { rootMargin: '200px' }).observe(el);
  $('#hsiBand').addEventListener('input', updBand);
  seg($('#hsiTex'), async (v) => { if (!viewer) return; await viewer.setTexture(v); if (v === 'band') viewer.setBand(band(), 'band'); });
  seg($('#hsiCmap'), (v) => viewer?.setColormap(v));
  $('#hsiPlay').addEventListener('click', (e) => {
    if (playing) { clearInterval(playing); playing = null; e.target.textContent = 'Play'; return; }
    e.target.textContent = 'Stop';
    playing = setInterval(() => { $('#hsiBand').value = (band() + 1) % 20; updBand(); }, 420);
  });
  document.addEventListener('themechange', () => { if (viewer) recolor(); drawChart(); });
  drawChart();
}

// ------------------------------------------------------------------ boot
async function boot() {
  setupTheme();
  try { MAN = await (await fetch('assets/manifest.json')).json(); } catch (e) { /* page still works without it */ }
  setupExplore();
  setupPaper();
  setupHSI();
  $('#copyBib').addEventListener('click', (e) => {
    const t = $('#bib').firstChild.textContent;
    navigator.clipboard?.writeText(t).then(() => { e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy'; }, 1500); });
  });
}
boot();
