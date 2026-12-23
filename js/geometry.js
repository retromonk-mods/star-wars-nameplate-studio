// Parametric Concept A Nameplate Geometry Builder using manifold-3d WASM + opentype.js
// Builds watertight, 100% manifold face-down print geometry (Z = 0 front face -> +Z back & dovetail)
import { CRESTS } from '../assets/crests.js';

export const DEFAULT_PARAMS = {
  text: 'OBI-WAN KENOBI',
  leftCrest: 'jedi',
  rightCrest: 'republic',
  width: 118.0,
  height: 18.0,
  baseThickness: 3.2,
  inlayDepth: 0.6,
  cornerChamfer: 1.2,
  borderInset: 1.25,
  borderWidth: 1.15,
  fontSize: 6.2,          // target cap height in mm
  letterSpacing: 0.0,     // extra tracking in mm
  textOffsetY: 1.2,       // wall-up offset above center (above bottom rule)
  showRule: true,
  ruleY: -4.6,
  ruleHeight: 0.85,
  autoFitText: true,
  fitMode: 'shrink',      // 'shrink' = keep uniform width, shrink font | 'expand' = keep font size, grow width
  crestScale: 1.0,        // 1.0 = 11.4 mm OD
  includeDovetail: true,
  dovetailNeck: 6.4,      // verified perfect fit with Skadis_Arm_0deg / 15deg!
  dovetailDepth: 2.2,     // 45 deg flare -> 10.8 mm wide outer face
  dovetailMargin: 11.0,   // margin from each end of nameplate
};

function chamferedRectPoly(halfW, halfH, ch) {
  const c = Math.max(0, Math.min(ch, halfW * 0.4, halfH * 0.4));
  if (c < 0.05) {
    return [[-halfW, -halfH], [halfW, -halfH], [halfW, halfH], [-halfW, halfH]];
  }
  return [
    [-halfW + c, -halfH],
    [ halfW - c, -halfH],
    [ halfW,     -halfH + c],
    [ halfW,      halfH - c],
    [ halfW - c,  halfH],
    [-halfW + c,  halfH],
    [-halfW,      halfH - c],
    [-halfW,     -halfH + c],
  ];
}

// Convert opentype.js path commands into array of closed polygons (wall frame: +Y UP, mm)
function pathCommandsToPolygons(commands, curveSteps = 8) {
  const polys = [];
  let cur = null;
  let sx = 0, sy = 0;

  const pushPt = (x, y) => {
    const wy = -y; // opentype SVG Y is downward -> negate for +Y UP wall coords
    if (cur.length > 0) {
      const prev = cur[cur.length - 1];
      if (Math.hypot(x - prev[0], wy - prev[1]) < 1e-4) return;
    }
    cur.push([x, wy]);
  };

  for (const cmd of commands) {
    if (cmd.type === 'M') {
      if (cur && cur.length >= 3) polys.push(cur);
      cur = [];
      sx = cmd.x; sy = cmd.y;
      pushPt(cmd.x, cmd.y);
    } else if (cmd.type === 'L') {
      if (!cur) cur = [];
      pushPt(cmd.x, cmd.y);
    } else if (cmd.type === 'Q') {
      if (!cur) continue;
      const p0x = sx, p0y = sy;
      // Note: track last raw svg point
      const lp = cur[cur.length - 1];
      const lx = lp[0], ly = -lp[1];
      for (let i = 1; i <= curveSteps; i++) {
        const t = i / curveSteps, mt = 1 - t;
        const x = mt * mt * lx + 2 * mt * t * cmd.x1 + t * t * cmd.x;
        const y = mt * mt * ly + 2 * mt * t * cmd.y1 + t * t * cmd.y;
        pushPt(x, y);
      }
      void p0x; void p0y;
    } else if (cmd.type === 'C') {
      if (!cur) continue;
      const lp = cur[cur.length - 1];
      const lx = lp[0], ly = -lp[1];
      for (let i = 1; i <= curveSteps; i++) {
        const t = i / curveSteps, mt = 1 - t;
        const x = mt**3 * lx + 3 * mt**2 * t * cmd.x1 + 3 * mt * t**2 * cmd.x2 + t**3 * cmd.x;
        const y = mt**3 * ly + 3 * mt**2 * t * cmd.y1 + 3 * mt * t**2 * cmd.y2 + t**3 * cmd.y;
        pushPt(x, y);
      }
    } else if (cmd.type === 'Z') {
      if (cur && cur.length >= 3) {
        const f = cur[0], l = cur[cur.length - 1];
        if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-4) cur.pop();
        if (cur.length >= 3) polys.push(cur);
      }
      cur = null;
    }
  }
  if (cur && cur.length >= 3) polys.push(cur);
  return polys;
}

// Compute signed area (shoelace): positive = CCW, negative = CW
function signedArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i], p2 = poly[(i + 1) % poly.length];
    a += p1[0] * p2[1] - p2[0] * p1[1];
  }
  return a * 0.5;
}

// Point-in-polygon raycast for font-agnostic contour nesting (handles BOTH TTF & OTF winding!)
function pointInPoly(pt, poly) {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

// Convert a single glyph's closed polygons into a guaranteed CCW manifold CrossSection
// using nesting depth (even = outer solid ADD, odd = counter hole SUBTRACT).
function glyphPolysToCS(wasm, polys) {
  if (!polys || !polys.length) return null;
  const clean = polys.filter(p => p.length >= 3 && Math.abs(signedArea(p)) > 1e-5);
  if (!clean.length) return null;

  // Compute nesting depth for each contour
  const entries = clean.map((poly, idx) => {
    const area = Math.abs(signedArea(poly));
    const sample = poly[0];
    let depth = 0;
    for (let j = 0; j < clean.length; j++) {
      if (j === idx) continue;
      if (Math.abs(signedArea(clean[j])) > area && pointInPoly(sample, clean[j])) depth++;
    }
    const ccw = signedArea(poly) < 0 ? [...poly].reverse() : poly;
    return { poly: ccw, depth, area };
  });

  // Apply outers first (depth 0), then holes (depth 1), then islands (depth 2), etc.
  entries.sort((a, b) => a.depth - b.depth);
  let cs = null;
  for (const e of entries) {
    const part = new wasm.CrossSection([e.poly], 'EvenOdd');
    if (e.depth % 2 === 0) {
      if (!cs) { cs = part; }
      else { const next = cs.add(part); cs.delete(); part.delete(); cs = next; }
    } else {
      if (cs) { const next = cs.subtract(part); cs.delete(); part.delete(); cs = next; }
      else { part.delete(); }
    }
  }
  return cs;
}

function buildTextPolygons(font, text, capHeightMm, trackingMm = 0) {
  if (!font || !text || !text.trim()) return { glyphs: [], width: 0, height: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };
  const unitsPerEm = font.unitsPerEm || 1000;
  const hGlyph = font.charToGlyph('H');
  const hPath = hGlyph.getPath(0, 0, unitsPerEm);
  let hMinY = Infinity, hMaxY = -Infinity;
  for (const c of hPath.commands) {
    if (c.y !== undefined) {
      if (c.y < hMinY) hMinY = c.y;
      if (c.y > hMaxY) hMaxY = c.y;
    }
  }
  const hUnits = (isFinite(hMaxY - hMinY) && (hMaxY - hMinY) > 0) ? (hMaxY - hMinY) : (font.ascender || unitsPerEm * 0.72);
  const scale = capHeightMm / hUnits;
  const fontPx = unitsPerEm * scale;

  let cursorX = 0;
  const glyphPolyGroups = [];
  const chars = [...text];
  let prevGlyph = null;
  for (const ch of chars) {
    const glyph = font.charToGlyph(ch);
    if (prevGlyph) {
      cursorX += font.getKerningValue(prevGlyph, glyph) * scale;
    }
    const gPath = glyph.getPath(cursorX, 0, fontPx);
    const gPolys = pathCommandsToPolygons(gPath.commands, 8);
    if (gPolys.length) glyphPolyGroups.push(gPolys);
    cursorX += (glyph.advanceWidth || 0) * scale + trackingMm;
    prevGlyph = glyph;
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const grp of glyphPolyGroups) {
    for (const p of grp) {
      for (const [x, y] of p) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (!isFinite(minX)) return { glyphs: [], width: 0, height: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const centeredGlyphs = glyphPolyGroups.map(grp => grp.map(p => p.map(([x, y]) => [x - cx, y - cy])));
  return {
    glyphs: centeredGlyphs,
    width: maxX - minX,
    height: maxY - minY,
    minX: -(maxX - minX) * 0.5,
    maxX:  (maxX - minX) * 0.5,
    minY: -(maxY - minY) * 0.5,
    maxY:  (maxY - minY) * 0.5,
  };
}

function buildCrestCS(wasm, crestKey, cx, cy, scale = 1.0) {
  if (!crestKey || crestKey === 'none' || !CRESTS[crestKey]) return null;
  let cs = null;
  for (const [op, pts] of CRESTS[crestKey].ops) {
    const transformed = pts.map(([x, y]) => [cx + x * scale, cy + y * scale]);
    // Ensure CCW winding for clean CrossSection even-odd/positive construction
    const poly = signedArea(transformed) < 0 ? [...transformed].reverse() : transformed;
    const part = new wasm.CrossSection([poly], 'EvenOdd');
    if (op === 'add') {
      if (!cs) { cs = part; } else { const next = cs.add(part); cs.delete(); part.delete(); cs = next; }
    } else {
      if (cs) { const next = cs.subtract(part); cs.delete(); part.delete(); cs = next; } else { part.delete(); }
    }
  }
  return cs;
}

/**
 * Build manifold-3d watertight Black & Gold parts for the faceplate (print-bed face-down orientation: Z=0..totalZ).
 * Caller MUST call .dispose() on returned object or delete manifolds when done!
 */
export function buildNameplate(wasm, font, rawParams) {
  const p = { ...DEFAULT_PARAMS, ...rawParams };
  let W = Number(p.width);
  const H = Number(p.height);
  const T_BASE = Number(p.baseThickness);
  const T_INLAY = Math.min(Number(p.inlayDepth), T_BASE - 0.8);
  const ch = Number(p.cornerChamfer);
  const bIn = Number(p.borderInset);
  const bW = Number(p.borderWidth);

  const crestRadius = 5.7 * Number(p.crestScale);
  const hasLeft = p.leftCrest && p.leftCrest !== 'none' && !!CRESTS[p.leftCrest];
  const hasRight = p.rightCrest && p.rightCrest !== 'none' && !!CRESTS[p.rightCrest];
  const crestPad = 2.0;
  const textSidePad = 2.8;

  // Build text at requested size first
  let capH = Number(p.fontSize);
  let tInfo = buildTextPolygons(font, p.text, capH, Number(p.letterSpacing));
  let autoScaled = false;
  let autoExpanded = false;

  const computeBounds = (plateW) => {
    const hw = plateW * 0.5;
    const ihw = hw - bIn - bW;
    const lcx = -ihw + crestPad + crestRadius;
    const rcx =  ihw - crestPad - crestRadius;
    const tlb = hasLeft ? (lcx + crestRadius + textSidePad) : (-ihw + 3.0);
    const trb = hasRight ? (rcx - crestRadius - textSidePad) : (ihw - 3.0);
    return { halfW: hw, innerHalfW: ihw, leftCrestX: lcx, rightCrestX: rcx, textCenterX: (tlb + trb) * 0.5, maxTextW: Math.max(10, trb - tlb) };
  };

  let bnd = computeBounds(W);

  if (p.autoFitText && tInfo.width > bnd.maxTextW && tInfo.width > 0) {
    if (p.fitMode === 'expand') {
      // Keep full font height, widen plate neatly to fit text + balanced margins!
      const extra = tInfo.width - bnd.maxTextW + 6.0;
      W = Math.ceil(W + extra);
      bnd = computeBounds(W);
      autoExpanded = true;
    } else {
      // Default: keep uniform plate width, shrink font size to fit!
      const factor = bnd.maxTextW / tInfo.width;
      capH = Math.max(2.6, capH * factor);
      tInfo = buildTextPolygons(font, p.text, capH, Number(p.letterSpacing) * factor);
      autoScaled = true;
    }
  }

  const { halfW, innerHalfW, leftCrestX, rightCrestX, textCenterX, maxTextW } = bnd;
  const halfH = H * 0.5;
  const innerHalfH = halfH - bIn - bW;

  // Ensure vertical placement respects border & rule
  const ruleY = Number(p.ruleY);
  const ruleH = Number(p.ruleHeight);
  const textY = p.showRule ? Number(p.textOffsetY) : 0.0;

  // Helper: flip Y for face-down print bed (wall frame +Y UP -> bed frame y_bed = -y_wall, x_bed = +x_wall, z_bed = -z_wall!)
  // Reversing winding keeps CCW outward normals positive!
  const flipYPoly = (poly) => [...poly].reverse().map(([x, y]) => [x, -y]);
  const toWallCS = (polys, dx = 0, dy = 0) => {
    if (!polys.length) return null;
    const translated = polys.map(poly => poly.map(([x, y]) => [x + dx, y + dy]));
    // Use EvenOdd so letter counters (O, B, A, R, D, etc.) automatically punch crisp holes!
    return new wasm.CrossSection(translated, 'EvenOdd');
  };

  // --- Assemble ALL Gold 2D features in wall coords first (+Y UP) ---
  const baseOuter = chamferedRectPoly(halfW, halfH, ch);
  const baseCS_wall = new wasm.CrossSection([baseOuter], 'EvenOdd');

  // Keep separate 2D CrossSections for text/border/rule vs left crest vs right crest
  // so users can color each crest independently in BOTH preview and exported .3MF!
  const bOuter = chamferedRectPoly(halfW - bIn, halfH - bIn, Math.max(0.3, ch - 0.3));
  const bInner = chamferedRectPoly(innerHalfW, innerHalfH, Math.max(0.2, ch - 0.5));
  let inlayOnlyCS_wall = new wasm.CrossSection([bOuter], 'EvenOdd');
  const bInnerCS = new wasm.CrossSection([bInner], 'EvenOdd');
  let tmp = inlayOnlyCS_wall.subtract(bInnerCS);
  inlayOnlyCS_wall.delete(); bInnerCS.delete(); inlayOnlyCS_wall = tmp;

  const unionInto = (target, partCS) => {
    if (!partCS) return target;
    const next = target.add(partCS);
    target.delete();
    partCS.delete();
    return next;
  };

  // Bottom accent rule + center diamond
  if (p.showRule) {
    const ruleHalfSpan = Math.min(maxTextW * 0.49, innerHalfW - 4.0);
    const gapD = 2.6;
    const dR = 1.25;
    if (ruleHalfSpan > gapD + 2.0) {
      const lBar = [
        [textCenterX - ruleHalfSpan, ruleY - ruleH / 2],
        [textCenterX - gapD,         ruleY - ruleH / 2],
        [textCenterX - gapD,         ruleY + ruleH / 2],
        [textCenterX - ruleHalfSpan, ruleY + ruleH / 2],
      ];
      const rBar = [
        [textCenterX + gapD,         ruleY - ruleH / 2],
        [textCenterX + ruleHalfSpan, ruleY - ruleH / 2],
        [textCenterX + ruleHalfSpan, ruleY + ruleH / 2],
        [textCenterX + gapD,         ruleY + ruleH / 2],
      ];
      const diam = [
        [textCenterX,      ruleY - dR],
        [textCenterX + dR, ruleY],
        [textCenterX,      ruleY + dR],
        [textCenterX - dR, ruleY],
      ];
      inlayOnlyCS_wall = unionInto(inlayOnlyCS_wall, new wasm.CrossSection([lBar], 'EvenOdd'));
      inlayOnlyCS_wall = unionInto(inlayOnlyCS_wall, new wasm.CrossSection([rBar], 'EvenOdd'));
      inlayOnlyCS_wall = unionInto(inlayOnlyCS_wall, new wasm.CrossSection([diam], 'EvenOdd'));
    }
  }

  // Text (font-agnostic per-glyph nesting -> handles BOTH TTF & OTF winding reliably!)
  if (tInfo.glyphs.length > 0) {
    let textCS = null;
    for (const grp of tInfo.glyphs) {
      const shifted = grp.map(poly => poly.map(([x, y]) => [x + textCenterX, y + textY]));
      const gCS = glyphPolysToCS(wasm, shifted);
      if (!gCS) continue;
      if (!textCS) { textCS = gCS; }
      else { const next = textCS.add(gCS); textCS.delete(); gCS.delete(); textCS = next; }
    }
    inlayOnlyCS_wall = unionInto(inlayOnlyCS_wall, textCS);
  }

  // Left & Right crests (kept independent!)
  let leftCS_wall = hasLeft ? buildCrestCS(wasm, p.leftCrest, leftCrestX, 0.0, Number(p.crestScale)) : null;
  let rightCS_wall = hasRight ? buildCrestCS(wasm, p.rightCrest, rightCrestX, 0.0, Number(p.crestScale)) : null;

  // Clamp every inlay strictly inside outer base contour
  const clampToBase = (cs) => {
    if (!cs) return null;
    const c = cs.intersect(baseCS_wall);
    cs.delete();
    return c;
  };
  inlayOnlyCS_wall = clampToBase(inlayOnlyCS_wall);
  leftCS_wall = clampToBase(leftCS_wall);
  rightCS_wall = clampToBase(rightCS_wall);

  // Build combined union for Black pocket cut + backwards-compatible goldMesh
  let goldCS_wall = null;
  for (const part of [inlayOnlyCS_wall, leftCS_wall, rightCS_wall]) {
    if (!part) continue;
    if (!goldCS_wall) {
      const empty = new wasm.CrossSection([], 'EvenOdd');
      goldCS_wall = part.add(empty);
      empty.delete();
    } else {
      const n = goldCS_wall.add(part);
      goldCS_wall.delete();
      goldCS_wall = n;
    }
  }

  // Convert 2D profiles into face-down print bed frame (flip Y: x_bed = x_wall, y_bed = -y_wall)
  const mirrorY_CS = (cs) => cs.mirror([0, 1]);
  const goldCS_bed = mirrorY_CS(goldCS_wall);
  const inlayOnlyCS_bed = mirrorY_CS(inlayOnlyCS_wall);
  const leftCS_bed = leftCS_wall ? mirrorY_CS(leftCS_wall) : null;
  const rightCS_bed = rightCS_wall ? mirrorY_CS(rightCS_wall) : null;
  const baseCS_bed = mirrorY_CS(baseCS_wall);

  goldCS_wall.delete();
  inlayOnlyCS_wall.delete();
  if (leftCS_wall) leftCS_wall.delete();
  if (rightCS_wall) rightCS_wall.delete();
  baseCS_wall.delete();

  // Build watertight 3D manifolds in print-bed face-down coordinates (Z = 0 -> +Z)
  const goldManifold = goldCS_bed.extrude(T_INLAY);
  const inlayManifold = inlayOnlyCS_bed.extrude(T_INLAY);
  const leftManifold = leftCS_bed ? leftCS_bed.extrude(T_INLAY) : null;
  const rightManifold = rightCS_bed ? rightCS_bed.extrude(T_INLAY) : null;

  const blackFrontCS = baseCS_bed.subtract(goldCS_bed);
  const blackFront = blackFrontCS.extrude(T_INLAY);
  const blackBack = baseCS_bed.extrude(T_BASE - T_INLAY).translate([0, 0, T_INLAY]);
  let blackManifold = blackFront.add(blackBack);
  blackFront.delete();
  blackBack.delete();
  blackFrontCS.delete();
  goldCS_bed.delete();
  inlayOnlyCS_bed.delete();
  if (leftCS_bed) leftCS_bed.delete();
  if (rightCS_bed) rightCS_bed.delete();
  baseCS_bed.delete();

  // Optional Rear Male Dovetail Rail (Z = T_BASE -> T_BASE + dtDepth, 45° outward flare = zero overhang!)
  if (p.includeDovetail) {
    const dtNeck = Number(p.dovetailNeck);
    const dtDepth = Number(p.dovetailDepth);
    const dtLen = Math.max(20, W - 2 * Number(p.dovetailMargin));
    // Profile in YZ plane: Y = [-neck/2..neck/2] at Z=0, [-outer/2..outer/2] at Z=dtDepth
    // Extrude a 2D trapezoid in (u = Z, v = Y), then rotate so +u -> +Z and extrude axis -> +X!
    const trap = [
      [0, -dtNeck / 2],
      [dtDepth, -(dtNeck / 2 + dtDepth)],
      [dtDepth,  (dtNeck / 2 + dtDepth)],
      [0,  dtNeck / 2],
    ];
    const dtCS = new wasm.CrossSection([trap], 'EvenOdd');
    // Extrude along +Z by dtLen, center on Z, then map (x_local -> z_bed, y_local -> y_bed, z_local -> x_bed)!
    // Rotation around Y by -90° maps (+X -> +Z, +Z -> -X, +Y -> +Y)!
    const dtRaw = dtCS.extrude(dtLen).translate([0, 0, -dtLen / 2]);
    const dtRot = dtRaw.rotate([0, -90, 0]).translate([0, 0, T_BASE]);
    const nextBlack = blackManifold.add(dtRot);
    blackManifold.delete();
    dtRot.delete();
    dtRaw.delete();
    dtCS.delete();
    blackManifold = nextBlack;
  }

  const blackMesh = blackManifold.getMesh();
  const goldMesh = goldManifold.getMesh();
  const inlayMesh = inlayManifold.getMesh();
  const leftCrestMesh = leftManifold ? leftManifold.getMesh() : null;
  const rightCrestMesh = rightManifold ? rightManifold.getMesh() : null;
  const totalZ = T_BASE + (p.includeDovetail ? Number(p.dovetailDepth) : 0);

  const info = {
    width: W,
    height: H,
    totalZ,
    baseThickness: T_BASE,
    inlayDepth: T_INLAY,
    textWidth: tInfo.width,
    maxTextWidth: maxTextW,
    actualCapHeight: capH,
    autoScaled,
    autoExpanded,
    textOverflow: tInfo.width > maxTextW + 0.05,
    sideMargin: (maxTextW - tInfo.width) * 0.5,
    blackStatus: blackManifold.status(),
    goldStatus: goldManifold.status(),
    blackTris: Math.floor(blackMesh.triVerts.length / 3),
    goldTris: Math.floor(goldMesh.triVerts.length / 3),
    blackVolMm3: blackManifold.volume(),
    goldVolMm3: goldManifold.volume(),
  };

  blackManifold.delete();
  goldManifold.delete();
  inlayManifold.delete();
  if (leftManifold) leftManifold.delete();
  if (rightManifold) rightManifold.delete();

  return { blackMesh, goldMesh, inlayMesh, leftCrestMesh, rightCrestMesh, info };
}

export { CRESTS };
