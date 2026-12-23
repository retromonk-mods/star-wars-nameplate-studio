import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import * as opentype from '../vendor/opentype/opentype.mjs';
import ManifoldModule from '../vendor/manifold/manifold.js';
import { buildNameplate, DEFAULT_PARAMS, CRESTS } from './geometry.js';
import { buildMultiPart3MF, mergeMeshes, zipFiles } from './export3mf.js';

// Quick Presets compiled from Lightsabers.jpg, Lightsabers2.jpg & unnamed.webp
// Standard rule: LEFT = Force Order / Core Identity, RIGHT = Faction / Era / Personal Sigil
const STAR_WARS_PRESETS = [
  ['AHSOKA TANO',      'jedi',          'fulcrum'],
  ['ANAKIN SKYWALKER', 'jedi',          'republic'],
  ['ASAJJ VENTRESS',   'nightsisters',  'cis'],
  ['BAYLAN SKOLL',     'jedi',          'seventhfleet'],
  ['BOONE KESTIS',     'jedi',          'republic'],
  ['CAL KESTIS',       'jedi',          'republic'],
  ['COUNT DOOKU',      'sith',          'cis'],
  ['DAGAN GERA',       'jedi',          'bedlam'],
  ['DARKSABER',        'mando',         'deathwatch'],
  ['DARTH MALGUS',     'sith',          'sithempire'],
  ['DARTH MAUL',       'sith',          'shadowcollective'],
  ['DARTH NIHILUS',    'sith',          'oldrepublic'],
  ['DARTH REVAN',      'sith',          'oldrepublic'],
  ['DARTH SIDIOUS',    'sith',          'sitheternal'],
  ['DARTH VADER',      'sith',          'empire'],
  ['EZRA BRIDGER',     'jedi',          'ezra'],
  ['KANAN JARRUS',     'jedi',          'kanan'],
  ['KI-ADI-MUNDI',     'jedi',          'republic'],
  ['KIT FISTO',        'jedi',          'republic'],
  ['KYLE KATARN',      'jedi',          'newrepublic'],
  ['KYLO REN',         'firstorder',    'firstorder'],
  ['LEIA ORGANA',      'rebel',         'newrepublic'],
  ['LUKE SKYWALKER',   'jedi',          'rebel'],
  ['MACE WINDU',       'jedi',          'republic'],
  ['MARA JADE',        'jedi',          'empire'],
  ['OBI-WAN KENOBI',   'jedi',          'republic'],
  ['PLO KOON',         'jedi',          'wolfpack'],
  ['QUI-GON JINN',     'jedi',          'republic'],
  ['REY SKYWALKER',    'jedi',          'rebel'],
  ['SABINE WREN',      'jedi',          'clanwren'],
  ['SAVAGE OPRESS',    'nightsisters',  'shadowcollective'],
  ['SECOND SISTER',    'inquisitorius', 'empire'],
  ['SHIN HATI',        'empire',        'seventhfleet'],
  ['SITH STALKER',     'sith',          'empire'],
  ['STARKILLER',       'sith',          'rebel'],
  ['THE STRANGER',     'sith',          'sith'],
  ['YODA',             'jedi',          'republic'],
];

const $ = (id) => document.getElementById(id);

let wasm = null;
let currentFont = null;
let customFontName = null;
let lastBuild = null; // { blackMesh, goldMesh, info }
let currentCamMode = 'default';
let buildTimer = null;

// --- Populate Grouped Dropdowns + Visual 120-Crest Picker ---
let modalTarget = 'left'; // 'left' | 'right'

function drawCrestToCanvas(canvas, key, fillColor = '#d9b148') {
  const ctx = canvas.getContext('2d');
  const s = canvas.width;
  ctx.clearRect(0, 0, s, s);
  if (key === 'none' || !CRESTS[key]) {
    ctx.strokeStyle = '#505664';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.36, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }
  const sc = (s * 0.84) / 11.4;
  const cx = s / 2, cy = s / 2;
  for (const [op, pts] of CRESTS[key].ops) {
    if (!pts.length) continue;
    ctx.beginPath();
    ctx.moveTo(cx + pts[0][0] * sc, cy - pts[0][1] * sc);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(cx + pts[i][0] * sc, cy - pts[i][1] * sc);
    }
    ctx.closePath();
    ctx.fillStyle = op === 'add' ? fillColor : '#121419';
    ctx.fill();
  }
}

function updateCrestMiniPreviews() {
  const lc = $('preview-crest-left');
  const rc = $('preview-crest-right');
  if (lc) drawCrestToCanvas(lc, $('sel-left').value, $('inp-color-left').value);
  if (rc) drawCrestToCanvas(rc, $('sel-right').value, $('inp-color-right').value);
}

function renderModalGrid() {
  const q = ($('modal-search').value || '').trim().toLowerCase();
  const cat = $('modal-cat').value;
  const activeKey = $(modalTarget === 'left' ? 'sel-left' : 'sel-right').value;
  const grid = $('modal-grid');
  grid.innerHTML = '';

  const entries = [['none', { label: 'None (Wider Text)', category: 'General', ops: [] }], ...Object.entries(CRESTS)];
  for (const [key, data] of entries) {
    if (cat !== 'ALL' && data.category !== cat && key !== 'none') continue;
    if (q && !key.toLowerCase().includes(q) && !data.label.toLowerCase().includes(q) && !(data.category || '').toLowerCase().includes(q)) continue;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'crest-card' + (key === activeKey ? ' selected' : '');
    card.title = `Batch key: ${key}`;
    const cv = document.createElement('canvas');
    cv.width = 76; cv.height = 76;
    drawCrestToCanvas(cv, key);
    const nm = document.createElement('div');
    nm.className = 'c-name'; nm.textContent = data.label;
    card.append(cv, nm);
    card.addEventListener('click', () => {
      $(modalTarget === 'left' ? 'sel-left' : 'sel-right').value = key;
      $('crest-modal').classList.add('hidden');
      updateCrestMiniPreviews();
      scheduleRebuild();
    });
    grid.appendChild(card);
  }
}

function openCrestModal(side) {
  modalTarget = side;
  $('modal-title').textContent = side === 'left' ? 'Pick Left Crest' : 'Pick Right Crest';
  $('modal-search').value = '';
  renderModalGrid();
  $('crest-modal').classList.remove('hidden');
  setTimeout(() => $('modal-search').focus(), 20);
}

function initUI() {
  // Group all 120 crests by category inside <optgroup>
  const byCat = new Map();
  for (const [k, v] of Object.entries(CRESTS)) {
    const c = v.category || 'Other';
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push([k, v.label]);
  }
  const catSel = $('modal-cat');
  catSel.innerHTML = '<option value="ALL">All Categories (120)</option>';
  for (const c of byCat.keys()) {
    const opt = document.createElement('option');
    opt.value = c; opt.textContent = `${c} (${byCat.get(c).length})`;
    catSel.appendChild(opt);
  }

  for (const id of ['sel-left', 'sel-right']) {
    const sel = $(id);
    sel.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = 'none'; noneOpt.textContent = 'None (Wider Text)';
    sel.appendChild(noneOpt);
    for (const [cat, items] of byCat.entries()) {
      const grp = document.createElement('optgroup');
      grp.label = cat;
      for (const [k, label] of items) {
        const opt = document.createElement('option');
        opt.value = k; opt.textContent = label;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }
  }
  $('sel-left').value = DEFAULT_PARAMS.leftCrest;
  $('sel-right').value = DEFAULT_PARAMS.rightCrest;

  document.querySelectorAll('[data-pick]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.preventDefault(); openCrestModal(btn.dataset.pick); });
  });
  $('modal-close').addEventListener('click', () => $('crest-modal').classList.add('hidden'));
  $('crest-modal').addEventListener('click', (e) => { if (e.target === $('crest-modal')) $('crest-modal').classList.add('hidden'); });
  $('modal-search').addEventListener('input', renderModalGrid);
  $('modal-cat').addEventListener('change', renderModalGrid);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('crest-modal').classList.add('hidden'); });

  const pSel = $('sel-preset');
  for (const [name, lc, rc] of STAR_WARS_PRESETS) {
    const opt = document.createElement('option');
    opt.value = JSON.stringify({ name, lc, rc });
    opt.textContent = name;
    pSel.appendChild(opt);
  }
  pSel.addEventListener('change', () => {
    if (!pSel.value) return;
    const { name, lc, rc } = JSON.parse(pSel.value);
    $('inp-text').value = name;
    $('sel-left').value = lc;
    $('sel-right').value = rc;
    updateCrestMiniPreviews();
    scheduleRebuild();
  });

  // Tabs
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const mode = btn.dataset.tab;
      $('panel-single').classList.toggle('hidden', mode !== 'single');
      $('panel-batch').classList.toggle('hidden', mode !== 'batch');
    });
  });

  // Camera buttons
  document.querySelectorAll('.cam-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.cam-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      setCameraMode(btn.dataset.cam);
    });
  });

  // Reactive inputs
  const reactiveIds = [
    'inp-text', 'chk-upper', 'sel-left', 'sel-right', 'chk-rule', 'chk-dovetail', 'sel-fitmode',
    'num-width', 'num-height', 'num-base', 'num-inlay', 'num-fontsize', 'num-tracking',
    'num-offsety', 'num-crestscale', 'num-chamfer', 'num-borderw', 'num-dtneck', 'num-dtdepth',
  ];
  for (const id of reactiveIds) {
    $(id).addEventListener('input', scheduleRebuild);
    $(id).addEventListener('change', scheduleRebuild);
  }
  $('sel-left').addEventListener('change', updateCrestMiniPreviews);
  $('sel-right').addEventListener('change', updateCrestMiniPreviews);
  $('inp-color-base').addEventListener('input', updateColors);
  $('inp-color-inlay').addEventListener('input', () => {
    // Sync crests if they were previously matching the text color
    updateColors();
    updatePartCountLabel();
  });
  $('inp-color-left').addEventListener('input', () => { updateColors(); updateCrestMiniPreviews(); updatePartCountLabel(); });
  $('inp-color-right').addEventListener('input', () => { updateColors(); updateCrestMiniPreviews(); updatePartCountLabel(); });
  $('btn-match-left').addEventListener('click', () => {
    $('inp-color-left').value = $('inp-color-inlay').value;
    updateColors(); updateCrestMiniPreviews(); updatePartCountLabel();
  });
  $('btn-match-right').addEventListener('click', () => {
    $('inp-color-right').value = $('inp-color-inlay').value;
    updateColors(); updateCrestMiniPreviews(); updatePartCountLabel();
  });
  $('btn-reset-colors').addEventListener('click', () => {
    $('inp-color-base').value = '#17171a';
    $('inp-color-inlay').value = '#d9b148';
    $('inp-color-left').value = '#d9b148';
    $('inp-color-right').value = '#d9b148';
    updateColors(); updateCrestMiniPreviews(); updatePartCountLabel();
  });

  $('sel-font').addEventListener('change', async () => {
    customFontName = null;
    await loadFontUrl($('sel-font').value);
    scheduleRebuild();
  });

  $('inp-font-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      currentFont = opentype.parse(buf);
      customFontName = file.name;
      $('font-status').textContent = `Loaded custom font: ${file.name}`;
      scheduleRebuild();
    } catch (err) {
      $('font-status').textContent = `Failed to load font: ${err.message}`;
    }
  });

  $('btn-reset').addEventListener('click', () => {
    $('num-width').value = DEFAULT_PARAMS.width;
    $('num-height').value = DEFAULT_PARAMS.height;
    $('num-base').value = DEFAULT_PARAMS.baseThickness;
    $('num-inlay').value = DEFAULT_PARAMS.inlayDepth;
    $('num-fontsize').value = DEFAULT_PARAMS.fontSize;
    $('num-tracking').value = DEFAULT_PARAMS.letterSpacing;
    $('num-offsety').value = DEFAULT_PARAMS.textOffsetY;
    $('num-crestscale').value = DEFAULT_PARAMS.crestScale;
    $('num-chamfer').value = DEFAULT_PARAMS.cornerChamfer;
    $('num-borderw').value = DEFAULT_PARAMS.borderWidth;
    $('num-dtneck').value = DEFAULT_PARAMS.dovetailNeck;
    $('num-dtdepth').value = DEFAULT_PARAMS.dovetailDepth;
    $('chk-rule').checked = true;
    $('chk-dovetail').checked = true;
    $('sel-fitmode').value = 'shrink';
    scheduleRebuild();
  });

  $('btn-export-3mf').addEventListener('click', exportSingle3MF);
  $('btn-load-wall').addEventListener('click', () => {
    $('txt-batch').value = STAR_WARS_PRESETS.map(([n, l, r]) => `${n}, ${l}, ${r}`).join('\n');
  });
  $('btn-batch-zip').addEventListener('click', exportBatchZIP);
}

function readParams() {
  let raw = $('inp-text').value || '';
  if ($('chk-upper').checked) raw = raw.toUpperCase();
  return {
    text: raw,
    leftCrest: $('sel-left').value,
    rightCrest: $('sel-right').value,
    width: parseFloat($('num-width').value) || DEFAULT_PARAMS.width,
    height: parseFloat($('num-height').value) || DEFAULT_PARAMS.height,
    baseThickness: parseFloat($('num-base').value) || DEFAULT_PARAMS.baseThickness,
    inlayDepth: parseFloat($('num-inlay').value) || DEFAULT_PARAMS.inlayDepth,
    fontSize: parseFloat($('num-fontsize').value) || DEFAULT_PARAMS.fontSize,
    letterSpacing: parseFloat($('num-tracking').value) || 0,
    textOffsetY: parseFloat($('num-offsety').value) || 0,
    crestScale: parseFloat($('num-crestscale').value) || 1.0,
    cornerChamfer: parseFloat($('num-chamfer').value) || 0,
    borderWidth: parseFloat($('num-borderw').value) || DEFAULT_PARAMS.borderWidth,
    dovetailNeck: parseFloat($('num-dtneck').value) || DEFAULT_PARAMS.dovetailNeck,
    dovetailDepth: parseFloat($('num-dtdepth').value) || DEFAULT_PARAMS.dovetailDepth,
    showRule: $('chk-rule').checked,
    includeDovetail: $('chk-dovetail').checked,
    autoFitText: $('sel-fitmode').value !== 'off',
    fitMode: $('sel-fitmode').value === 'expand' ? 'expand' : 'shrink',
  };
}

function slug(s) {
  return (s || 'NAMEPLATE').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'NAMEPLATE';
}

function downloadBytes(bytes, filename, mime = 'application/octet-stream') {
  const blob = new Blob([bytes], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// --- Three.js Scene ---
const wrap = $('canvas-wrap');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(wrap.clientWidth, wrap.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
wrap.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, wrap.clientWidth / wrap.clientHeight, 0.5, 1200);
camera.position.set(0, -18, 165);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 28;
controls.maxDistance = 420;

// Studio lights (tuned for satin silk gold on matte black PLA!)
scene.add(new THREE.HemisphereLight(0xf6f8ff, 0x2a2c35, 1.05));
const key = new THREE.DirectionalLight(0xfff4da, 2.2);
key.position.set(70, 90, 140);
scene.add(key);
const rim = new THREE.DirectionalLight(0xd9e6ff, 1.15);
rim.position.set(-100, -40, 80);
scene.add(rim);
const backL = new THREE.DirectionalLight(0xffe9b5, 1.35);
backL.position.set(40, 60, -140);
scene.add(backL);

// Translucent build-plate guide (only shown in Print Bed Face-Down mode)
const bedGroup = new THREE.Group();
const bedGrid = new THREE.GridHelper(180, 18, 0xd9b148, 0x323640);
bedGrid.rotation.x = Math.PI / 2;
bedGrid.position.z = -0.05;
bedGroup.add(bedGrid);
const bedPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(180, 120),
  new THREE.MeshBasicMaterial({ color: 0x22252d, transparent: true, opacity: 0.45, side: THREE.DoubleSide })
);
bedPlane.position.z = -0.08;
bedGroup.add(bedPlane);
bedGroup.visible = false;
scene.add(bedGroup);

const plaqueGroup = new THREE.Group();
scene.add(plaqueGroup);

// --- Dimensionally Accurate "On Wall" Context Diorama (IKEA Skådis + 905.699.31 Hooks + Generic Hilt + 2 Real STL Arms) ---
const wallGroup = new THREE.Group();
wallGroup.visible = false;
scene.add(wallGroup);

function makeSkadisSlotPath(cx, cy, w = 5.0, h = 15.0) {
  const r = w * 0.5;
  const hh = h * 0.5 - r;
  const p = new THREE.Path();
  p.moveTo(cx - r, cy - hh);
  p.lineTo(cx - r, cy + hh);
  p.absarc(cx, cy + hh, r, Math.PI, 0, true);
  p.lineTo(cx + r, cy - hh);
  p.absarc(cx, cy - hh, r, 0, Math.PI, true);
  return p;
}

function buildWallContext() {
  const BOARD_Z_FRONT = -88.9; // 3.50" behind nameplate front face (Z = 0)
  const BOARD_THICK = 5.0;
  const BOARD_W = 320, BOARD_H = 160;
  const BOARD_X0 = -160, BOARD_Y0 = -48; // spans X=[-160,160], Y=[-48,112]

  // 1) IKEA Skådis pegboard panel with real 5x15mm staggered oblong slots (40x40mm pitch, 20mm offset)
  const boardShape = new THREE.Shape();
  const cr = 5;
  boardShape.moveTo(BOARD_X0 + cr, BOARD_Y0);
  boardShape.lineTo(BOARD_X0 + BOARD_W - cr, BOARD_Y0);
  boardShape.quadraticCurveTo(BOARD_X0 + BOARD_W, BOARD_Y0, BOARD_X0 + BOARD_W, BOARD_Y0 + cr);
  boardShape.lineTo(BOARD_X0 + BOARD_W, BOARD_Y0 + BOARD_H - cr);
  boardShape.quadraticCurveTo(BOARD_X0 + BOARD_W, BOARD_Y0 + BOARD_H, BOARD_X0 + BOARD_W - cr, BOARD_Y0 + BOARD_H);
  boardShape.lineTo(BOARD_X0 + cr, BOARD_Y0 + BOARD_H);
  boardShape.quadraticCurveTo(BOARD_X0, BOARD_Y0 + BOARD_H, BOARD_X0, BOARD_Y0 + BOARD_H - cr);
  boardShape.lineTo(BOARD_X0, BOARD_Y0 + cr);
  boardShape.quadraticCurveTo(BOARD_X0, BOARD_Y0, BOARD_X0 + cr, BOARD_Y0);

  // Align even rows so slot center Y = 12.2 (bottom lip Y = +4.7 catches nameplate arm tongue bottom exactly!)
  for (let row = -1; row <= 2; row++) {
    const ye = 12.2 + row * 40;
    if (ye - 10 > BOARD_Y0 && ye + 10 < BOARD_Y0 + BOARD_H) {
      for (let x = -120; x <= 120; x += 40) boardShape.holes.push(makeSkadisSlotPath(x, ye));
    }
    const yo = ye + 20;
    if (yo - 10 > BOARD_Y0 && yo + 10 < BOARD_Y0 + BOARD_H) {
      for (let x = -140; x <= 140; x += 40) boardShape.holes.push(makeSkadisSlotPath(x, yo));
    }
  }

  const boardGeo = new THREE.ExtrudeGeometry(boardShape, { depth: BOARD_THICK, bevelEnabled: false, curveSegments: 10 });
  const boardMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.78, metalness: 0.12 });
  const boardMesh = new THREE.Mesh(boardGeo, boardMat);
  boardMesh.position.z = BOARD_Z_FRONT - BOARD_THICK; // front face at -88.9, back face at -93.9
  wallGroup.add(boardMesh);

  // Subtle edge rim trim so the pegboard stands out sharply from dark backdrop
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(boardGeo, 35),
    new THREE.LineBasicMaterial({ color: 0x353b46, transparent: true, opacity: 0.55 })
  );
  edges.position.copy(boardMesh.position);
  wallGroup.add(edges);

  // 2) Two IKEA SKÅDIS Hooks (503.356.18 / 905.699.31 — 95 mm deep x 60 mm tall, Black)
  // Real profile drops ~44 mm from slot bottom lip before bending forward 95 mm horizontally!
  // Mounted on staggered row Y_slot = 72.2 (bottom lip Y = 64.7) at X = -100 and +100 mm
  const hookMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.42, metalness: 0.65 });
  const makeIkeaHook = (hx) => {
    const grp = new THREE.Group();
    // Side profile (u = forward from board front face, v = Y relative to slot bottom lip Y=64.7)
    // Total vertical height: v = +12.0 down to -48.0 = 60.0 mm exact!
    // Total forward depth:   u = 0.0 to 95.0 mm exact!
    const hs = new THREE.Shape();
    hs.moveTo(0.0, 7.6);
    hs.lineTo(0.0, -41.5);
    hs.quadraticCurveTo(0.0, -48.0, 6.5, -48.0);
    hs.lineTo(88.5, -48.0);
    hs.quadraticCurveTo(95.0, -48.0, 95.0, -41.5);
    hs.lineTo(95.0, -30.5);
    hs.lineTo(90.8, -30.5);
    hs.lineTo(90.8, -40.5);
    hs.quadraticCurveTo(90.8, -43.8, 87.5, -43.8);
    hs.lineTo(7.5, -43.8);
    hs.quadraticCurveTo(4.2, -43.8, 4.2, -40.5);
    hs.lineTo(4.2, 12.0);
    hs.lineTo(-8.8, 12.0);
    hs.lineTo(-8.8, 1.8);
    hs.lineTo(-5.2, 1.8);
    hs.lineTo(-5.2, 7.6);
    hs.closePath();

    const hGeo = new THREE.ExtrudeGeometry(hs, { depth: 4.4, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.35, bevelSegments: 1 });
    hGeo.translate(0, 0, -2.2);
    const mesh = new THREE.Mesh(hGeo, hookMat);
    // Rotate +Y up, +X (u forward) -> +Z (forward): rotateY(-PI/2)
    mesh.rotation.y = -Math.PI / 2;
    mesh.position.set(hx, 64.7, BOARD_Z_FRONT);
    grp.add(mesh);
    return grp;
  };
  wallGroup.add(makeIkeaHook(-100));
  wallGroup.add(makeIkeaHook(100));

  // 3) Generic Sleek Lightsaber Hilt (~270 mm long, 34 mm main OD) resting inside the two 905.699.31 hooks!
  const saber = new THREE.Group();
  const matChrome = new THREE.MeshStandardMaterial({ color: 0xbec5cf, roughness: 0.24, metalness: 0.88 });
  const matDarkGrip = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.72, metalness: 0.2 });
  const matBrass = new THREE.MeshStandardMaterial({ color: 0xc59a42, roughness: 0.32, metalness: 0.85 });

  // Main barrel (aligned along X-axis via rotateZ(-PI/2))
  const addCyl = (xCenter, len, r1, r2, mat, segs = 32) => {
    const g = new THREE.CylinderGeometry(r1, r2, len, segs);
    g.rotateZ(-Math.PI / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.x = xCenter;
    saber.add(m);
  };
  addCyl(-122, 16, 15.5, 17.5, matDarkGrip);   // Pommel cap
  addCyl(-104, 20, 17.5, 17.5, matChrome);     // Pommel body
  addCyl(-48,  92, 16.5, 16.5, matChrome);     // Grip section
  // 7 black grip ribs along lower barrel
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(82, 3.2, 4.2), matDarkGrip);
    rib.position.set(-48, Math.cos(ang) * 16.5, Math.sin(ang) * 16.5);
    rib.rotation.x = ang;
    saber.add(rib);
  }
  addCyl(14,   32, 18.2, 18.2, matChrome);     // Clamp collar
  const clampBox = new THREE.Mesh(new THREE.BoxGeometry(26, 7.5, 12), matBrass);
  clampBox.position.set(14, 18.0, 4.0);
  saber.add(clampBox);
  addCyl(46,   32, 16.8, 16.8, matDarkGrip);   // Choke neck section
  addCyl(70,   16, 12.2, 12.2, matBrass);      // Thin copper/gold neck
  addCyl(86,   16, 14.5, 14.5, matChrome);     // Neck collar
  addCyl(105,  22, 19.5, 14.5, matChrome);     // Flared emitter bell
  addCyl(119,   6, 18.0, 19.5, matDarkGrip);   // Emitter recessed lip
  // Angled emitter shroud
  const shroud = new THREE.Mesh(new THREE.CylinderGeometry(20.6, 20.6, 18, 28, 1, true, -0.9, 1.8), matChrome);
  shroud.rotation.z = -Math.PI / 2;
  shroud.position.x = 123;
  saber.add(shroud);

  // Rest hilt bottom (radius ~16.5mm) on top of 503.356.18 hook shelf (Y = 64.7 - 43.8 = 20.9) -> center Y = 37.4!
  // Sit hilt comfortably inside hook cradle centered around Z = -39 mm
  saber.position.set(0, 37.4, -39.0);
  wallGroup.add(saber);

  // 4) Load TWO real printed Skadis_Arm_0deg_3.5in.stl arms and lock them into slots X = -40 & +40!
  const stlLoader = new STLLoader();
  const armMat = new THREE.MeshStandardMaterial({ color: 0x343942, roughness: 0.62, metalness: 0.25 });
  stlLoader.load('./assets/Skadis_Arm_0deg_3.5in.stl', (geo) => {
    geo.computeVertexNormals();
    // Normalize STL export coords: board front face u=0 is at X=-35, arm vertical center v=0 is at Y=40, thickness center is at Z=2.3
    geo.translate(35.0, -40.0, -2.3);
    for (const ax of [-40, 40]) {
      const m = new THREE.Mesh(geo, armMat);
      // Map +X (u forward) -> +Z (forward toward viewer)
      m.rotation.y = -Math.PI / 2;
      m.position.set(ax, 0, BOARD_Z_FRONT);
      wallGroup.add(m);
    }
  });
}
buildWallContext();

const matBlack = new THREE.MeshStandardMaterial({
  color: 0x17171a, roughness: 0.72, metalness: 0.08,
});
const matGold = new THREE.MeshStandardMaterial({
  color: 0xd9b148, roughness: 0.28, metalness: 0.85,
});
const matLeftCrest = new THREE.MeshStandardMaterial({
  color: 0xd9b148, roughness: 0.28, metalness: 0.85,
});
const matRightCrest = new THREE.MeshStandardMaterial({
  color: 0xd9b148, roughness: 0.28, metalness: 0.85,
});

function updateColors() {
  matBlack.color.set($('inp-color-base').value);
  matGold.color.set($('inp-color-inlay').value);
  matLeftCrest.color.set($('inp-color-left').value);
  matRightCrest.color.set($('inp-color-right').value);
}

function normHex(v) { return String(v || '').trim().toLowerCase(); }

// Smart 3MF part grouping: 2 parts when all inlays share one color, 3-4 parts when crests differ!
function buildExportParts(res) {
  const cInlay = normHex($('inp-color-inlay').value);
  const cLeft  = normHex($('inp-color-left').value);
  const cRight = normHex($('inp-color-right').value);
  const hasL = !!res.leftCrestMesh;
  const hasR = !!res.rightCrestMesh;

  const firstLayerMeshes = [res.inlayMesh];
  const extraParts = [];

  const leftSeparate  = hasL && cLeft !== cInlay;
  const rightSeparate = hasR && cRight !== cInlay;

  if (hasL && !leftSeparate) firstLayerMeshes.push(res.leftCrestMesh);
  if (hasR && !rightSeparate) firstLayerMeshes.push(res.rightCrestMesh);

  const parts = [
    { suffix: 'Back', mesh: res.blackMesh, extruder: 1 },
    { suffix: 'First_Layer', mesh: mergeMeshes(firstLayerMeshes), extruder: 2 },
  ];

  if (leftSeparate && rightSeparate && cLeft === cRight) {
    extraParts.push({ suffix: 'Crests', mesh: mergeMeshes([res.leftCrestMesh, res.rightCrestMesh]), extruder: 3 });
  } else {
    let nextSlot = 3;
    if (leftSeparate) {
      extraParts.push({ suffix: 'Left_Crest', mesh: res.leftCrestMesh, extruder: nextSlot++ });
    }
    if (rightSeparate) {
      extraParts.push({ suffix: 'Right_Crest', mesh: res.rightCrestMesh, extruder: nextSlot++ });
    }
  }
  return parts.concat(extraParts);
}

function updatePartCountLabel() {
  if (!lastBuild) return;
  renderMetrics(lastBuild.info);
}

function renderMetrics(info) {
  const layers = Math.round(info.inlayDepth / 0.2 * 10) / 10;
  const okStatus = info.blackStatus === 'NoError' && info.goldStatus === 'NoError';
  const scaleNote = info.autoScaled
    ? ` <span class="warn">(font shrunk to ${info.actualCapHeight.toFixed(1)} mm)</span>`
    : (info.autoExpanded ? ` <span class="warn">(plate widened to ${info.width.toFixed(0)} mm)</span>` : '');
  const fitBadge = info.textOverflow
    ? `<span class="err">OVERFLOW</span>`
    : `<span class="ok">${info.sideMargin.toFixed(1)} mm margin</span>`;
  const parts = buildExportParts(lastBuild);
  const slotLabel = parts.length === 2 ? '2 parts (Slots 1–2)' : `${parts.length} parts (Slots 1–${parts.length})`;

  $('metrics').innerHTML =
    `<div><strong>${info.width.toFixed(1)} × ${info.height.toFixed(1)} × ${info.totalZ.toFixed(1)} mm</strong> · ${layers} inlay layers · <strong>${slotLabel}</strong></div>` +
    `<div>Text: <strong>${info.textWidth.toFixed(1)} / ${info.maxTextWidth.toFixed(1)} mm</strong> · ${fitBadge}${scaleNote}</div>` +
    `<div>Mesh: <span class="${okStatus ? 'ok' : 'err'}">${okStatus ? 'Watertight Manifold' : info.blackStatus + ' / ' + info.goldStatus}</span> · ${(info.blackTris + info.goldTris).toLocaleString()} tris</div>`;
}

function manifoldMeshToThreeGeo(m) {
  const geo = new THREE.BufferGeometry();
  const vp = m.vertProperties;
  const tv = m.triVerts;
  const np = m.numProp || 3;
  // Convert indexed mesh with slight flat-shading friendly normal calc
  let pos;
  if (np === 3) {
    pos = new Float32Array(vp);
  } else {
    const nv = Math.floor(vp.length / np);
    pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      pos[i * 3] = vp[i * np];
      pos[i * 3 + 1] = vp[i * np + 1];
      pos[i * 3 + 2] = vp[i * np + 2];
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(tv), 1));
  // Non-indexed normals keep crisp CAD creases razor sharp!
  const nonIdx = geo.toNonIndexed();
  nonIdx.computeVertexNormals();
  geo.dispose();
  return nonIdx;
}

function setCameraMode(mode) {
  currentCamMode = mode;
  // In print-bed mode, mesh stays in exact exported orientation (Z=0 front on bed, Z=+5.4 dovetail up).
  // In wall mode, rotate 180° around X so front faces viewer (+Z) reading normally!
  wallGroup.visible = (mode === 'wall');
  if (mode === 'bed') {
    plaqueGroup.rotation.set(0, 0, 0);
    bedGroup.visible = true;
    camera.position.set(0, -105, 130);
    controls.target.set(0, 0, 2.5);
  } else {
    plaqueGroup.rotation.set(Math.PI, 0, 0);
    bedGroup.visible = false;
    if (mode === 'wall') {
      camera.position.set(185, 76, 330);
      controls.target.set(0, 22, -45);
    } else {
      camera.position.set(0, 0, 175);
      controls.target.set(0, 0, -2.5);
    }
  }
  controls.update();
}

function scheduleRebuild() {
  clearTimeout(buildTimer);
  buildTimer = setTimeout(rebuild, 80);
}

function rebuild() {
  if (!wasm || !currentFont) return;
  try {
    const p = readParams();
    const res = buildNameplate(wasm, currentFont, p);
    lastBuild = res;

    // Clear old meshes
    while (plaqueGroup.children.length) {
      const ch = plaqueGroup.children.pop();
      ch.geometry.dispose();
    }
    const bGeo = manifoldMeshToThreeGeo(res.blackMesh);
    const iGeo = manifoldMeshToThreeGeo(res.inlayMesh);
    plaqueGroup.add(new THREE.Mesh(bGeo, matBlack));
    plaqueGroup.add(new THREE.Mesh(iGeo, matGold));
    if (res.leftCrestMesh) {
      plaqueGroup.add(new THREE.Mesh(manifoldMeshToThreeGeo(res.leftCrestMesh), matLeftCrest));
    }
    if (res.rightCrestMesh) {
      plaqueGroup.add(new THREE.Mesh(manifoldMeshToThreeGeo(res.rightCrestMesh), matRightCrest));
    }

    const { info } = res;
    const okStatus = info.blackStatus === 'NoError' && info.goldStatus === 'NoError';
    renderMetrics(info);

    $('btn-export-3mf').disabled = !okStatus;
  } catch (err) {
    console.error(err);
    $('metrics').innerHTML = `<span class="err">Build error: ${err.message}</span>`;
    $('btn-export-3mf').disabled = true;
  }
}

function exportSingle3MF() {
  if (!lastBuild) return;
  const p = readParams();
  const bytes = buildMultiPart3MF(p.text || 'Nameplate', buildExportParts(lastBuild));
  downloadBytes(bytes, `${slug(p.text)}_Nameplate_FaceDown.3mf`, 'model/3mf');
}

function exportBatchZIP() {
  if (!wasm || !currentFont) return;
  const lines = $('txt-batch').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) {
    $('batch-status').innerHTML = `<span class="warn">Add at least one saber name first.</span>`;
    return;
  }
  const baseP = readParams();
  const files = {};
  const errs = [];
  for (const line of lines) {
    const parts = line.split(',').map(s => s.trim());
    let name = parts[0];
    if ($('chk-upper').checked) name = name.toUpperCase();
    const lc = (parts[1] || baseP.leftCrest).toLowerCase();
    const rc = (parts[2] || baseP.rightCrest).toLowerCase();
    try {
      const res = buildNameplate(wasm, currentFont, { ...baseP, text: name, leftCrest: lc, rightCrest: rc });
      const fn = `${slug(name)}_Nameplate_FaceDown.3mf`;
      files[fn] = buildMultiPart3MF(name, buildExportParts(res));
    } catch (e) {
      errs.push(`${name}: ${e.message}`);
    }
  }
  const count = Object.keys(files).length;
  if (count > 0) {
    const zipBytes = zipFiles(files);
    downloadBytes(zipBytes, `Lightsaber_Nameplates_${count}.zip`, 'application/zip');
  }
  $('batch-status').innerHTML = errs.length
    ? `<span class="ok">Exported ${count} .3mf files</span> · <span class="err">${errs.length} failed (${errs[0]})</span>`
    : `<span class="ok">Exported ${count} clean Bambu-ready .3mf files!</span>`;
}

async function loadFontUrl(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${url}`);
  const buf = await resp.arrayBuffer();
  currentFont = opentype.parse(buf);
  $('font-status').textContent = customFontName ? '' : `Loaded: ${url.split('/').pop()}`;
}

window.addEventListener('resize', () => {
  camera.aspect = wrap.clientWidth / wrap.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(wrap.clientWidth, wrap.clientHeight);
});

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

// --- Boot ---
initUI();
updateCrestMiniPreviews();
animate();

(async () => {
  try {
    wasm = await ManifoldModule();
    wasm.setup();
    await loadFontUrl($('sel-font').value);
    setCameraMode('default');
    rebuild();
    $('btn-batch-zip').disabled = false;
  } catch (err) {
    console.error(err);
    $('metrics').innerHTML = `<span class="err">Startup error: ${err.message}. Launch via Start_Nameplate_Studio.bat.</span>`;
  }
})();
