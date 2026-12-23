// Clean, zero-dependency 3MF & binary STL exporters using fflate (no <m:colorgroup> overrides!)
import { zipSync, strToU8 } from '../vendor/fflate/browser.js';

function uuidv4() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

function buildMeshXml(mesh) {
  // mesh: { vertProperties: Float32Array, triVerts: Uint32Array, numProp: number }
  const vp = mesh.vertProperties;
  const tv = mesh.triVerts;
  const np = mesh.numProp || 3;
  const nv = Math.floor(vp.length / np);
  const nt = Math.floor(tv.length / 3);

  const vLines = new Array(nv);
  for (let i = 0; i < nv; i++) {
    const x = vp[i * np].toFixed(4);
    const y = vp[i * np + 1].toFixed(4);
    const z = vp[i * np + 2].toFixed(4);
    vLines[i] = `<vertex x="${x}" y="${y}" z="${z}"/>`;
  }
  const tLines = new Array(nt);
  for (let i = 0; i < nt; i++) {
    tLines[i] = `<triangle v1="${tv[i * 3]}" v2="${tv[i * 3 + 1]}" v3="${tv[i * 3 + 2]}"/>`;
  }
  return `<mesh><vertices>${vLines.join('')}</vertices><triangles>${tLines.join('')}</triangles></mesh>`;
}

/**
 * Merge multiple manifold-style meshes ({ vertProperties, triVerts, numProp }) into one clean mesh.
 */
export function mergeMeshes(meshes) {
  const valid = meshes.filter(Boolean);
  if (valid.length === 1) return valid[0];
  let totalVerts = 0, totalTris = 0;
  for (const m of valid) {
    const np = m.numProp || 3;
    totalVerts += Math.floor(m.vertProperties.length / np);
    totalTris += m.triVerts.length;
  }
  const vertProperties = new Float32Array(totalVerts * 3);
  const triVerts = new Uint32Array(totalTris);
  let vOff = 0, tOff = 0;
  for (const m of valid) {
    const np = m.numProp || 3;
    const nv = Math.floor(m.vertProperties.length / np);
    for (let i = 0; i < nv; i++) {
      vertProperties[(vOff + i) * 3]     = m.vertProperties[i * np];
      vertProperties[(vOff + i) * 3 + 1] = m.vertProperties[i * np + 1];
      vertProperties[(vOff + i) * 3 + 2] = m.vertProperties[i * np + 2];
    }
    for (let i = 0; i < m.triVerts.length; i++) {
      triVerts[tOff + i] = m.triVerts[i] + vOff;
    }
    vOff += nv;
    tOff += m.triVerts.length;
  }
  return { vertProperties, triVerts, numProp: 3 };
}

/**
 * Build a clean Bambu-ready multi-part .3mf Uint8Array with NO colorgroups/pid/pindex.
 * Supports arbitrary named parts mapped to 1-based Bambu Studio extruder slots
 * via Metadata/model_settings.config (2 parts default, or 3–4 when crests use distinct colors!).
 * @param {string} title - Display name for the nameplate
 * @param {Array<{suffix: string, mesh: object, extruder: number}>} parts
 * @returns {Uint8Array} zipped .3mf binary
 */
export function buildMultiPart3MF(title, parts) {
  const safeTitle = String(title || 'Nameplate').replace(/[<>&"]/g, '');
  const baseSlug = safeTitle.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'NAMEPLATE';
  const asmName = `${baseSlug}_Nameplate`;
  const asmId = parts.length + 1;

  const objXmlParts = [];
  const compXmlParts = [];
  const cfgPartXml = [];

  parts.forEach((part, idx) => {
    const id = idx + 1;
    const partName = `${baseSlug}_${part.suffix}`;
    objXmlParts.push(`<object id="${id}" name="${partName}" type="model" p:UUID="${uuidv4()}">${buildMeshXml(part.mesh)}</object>`);
    compXmlParts.push(`<component objectid="${id}" p:UUID="${uuidv4()}"/>`);
    cfgPartXml.push(
      `<part id="${id}" subtype="normal_part">` +
      `<metadata key="name" value="${partName}"/>` +
      `<metadata key="extruder" value="${part.extruder}"/>` +
      `</part>`
    );
  });

  const modelXml =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" ` +
    `xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" ` +
    `unit="millimeter" xml:lang="en-US">` +
    `<metadata name="Title">${safeTitle} Nameplate (Face-Down)</metadata>` +
    `<resources>` +
    objXmlParts.join('') +
    `<object id="${asmId}" name="${asmName}" type="model" p:UUID="${uuidv4()}">` +
    `<components>${compXmlParts.join('')}</components>` +
    `</object>` +
    `</resources>` +
    `<build p:UUID="${uuidv4()}"><item objectid="${asmId}" p:UUID="${uuidv4()}"/></build>` +
    `</model>`;

  const modelSettingsXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<config>` +
    `<object id="${asmId}">` +
    `<metadata key="name" value="${asmName}"/>` +
    `<metadata key="extruder" value="1"/>` +
    cfgPartXml.join('') +
    `</object>` +
    `</config>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>` +
    `<Default Extension="config" ContentType="text/xml"/>` +
    `</Types>`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>` +
    `</Relationships>`;

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(modelXml),
    'Metadata/model_settings.config': strToU8(modelSettingsXml),
  }, { level: 6 });
}

/**
 * Convenience wrapper for classic 2-part export (<SLUG>_Back -> Slot 1, <SLUG>_First_Layer -> Slot 2).
 */
export function buildClean3MF(title, blackMesh, goldMesh) {
  return buildMultiPart3MF(title, [
    { suffix: 'Back', mesh: blackMesh, extruder: 1 },
    { suffix: 'First_Layer', mesh: goldMesh, extruder: 2 },
  ]);
}

export function buildBinarySTL(mesh, headerText = 'Nameplate') {
  const vp = mesh.vertProperties;
  const tv = mesh.triVerts;
  const np = mesh.numProp || 3;
  const nt = Math.floor(tv.length / 3);
  const buf = new ArrayBuffer(84 + nt * 50);
  const dv = new DataView(buf);
  const hdr = headerText.slice(0, 80);
  for (let i = 0; i < hdr.length; i++) dv.setUint8(i, hdr.charCodeAt(i) & 0x7f);
  dv.setUint32(80, nt, true);
  let off = 84;
  for (let i = 0; i < nt; i++) {
    const a = tv[i * 3] * np, b = tv[i * 3 + 1] * np, c = tv[i * 3 + 2] * np;
    const x1 = vp[a], y1 = vp[a + 1], z1 = vp[a + 2];
    const x2 = vp[b], y2 = vp[b + 1], z2 = vp[b + 2];
    const x3 = vp[c], y3 = vp[c + 1], z3 = vp[c + 2];
    const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
    const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    dv.setFloat32(off, nx, true); dv.setFloat32(off + 4, ny, true); dv.setFloat32(off + 8, nz, true);
    dv.setFloat32(off + 12, x1, true); dv.setFloat32(off + 16, y1, true); dv.setFloat32(off + 20, z1, true);
    dv.setFloat32(off + 24, x2, true); dv.setFloat32(off + 28, y2, true); dv.setFloat32(off + 32, z2, true);
    dv.setFloat32(off + 36, x3, true); dv.setFloat32(off + 40, y3, true); dv.setFloat32(off + 44, z3, true);
    dv.setUint16(off + 48, 0, true);
    off += 50;
  }
  return new Uint8Array(buf);
}

export function zipFiles(fileMap) {
  return zipSync(fileMap, { level: 6 });
}
