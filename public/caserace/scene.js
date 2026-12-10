// 3B Hastane Odası ve Anatomik Hasta Simülasyonu (Three.js + GLB 3D Modeller)
// Kullanıcının sağladığı gerçek 3D .glb modellerini (erkek, kadın, yaşlı erkek, yaşlı kadın,
// çocuk kız, erkek çocuk, hastane yatağı ve komidin) yükler, hastayı yatağa uygun Semi-Fowler
// pozisyonuna yerleştirir; pencere, komidin üstü su bardağı & çiçek, organik kıvrımlı 3B yorgan
// ve gerçekçi serum/monitör bağlantılarıyla canlandırır.

import * as THREE from './vendor/three.module.js';
import { Ecg, reducedMotion } from './ecg.js';

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0, ...o });
const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);

function add(parent, geo, mat, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function disposeTree(o) {
  if (!o) return;
  o.traverse(n => {
    if (n.geometry && !n.userData?.sharedGlbAsset) n.geometry.dispose();
    if (n.material && !n.userData?.sharedGlbAsset) {
      (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => m.dispose());
    }
  });
}

function tube(points, radius, mat, tubularSegments = 48) {
  const curve = new THREE.CatmullRomCurve3(points);
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, tubularSegments, radius, 10, false), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/* ------------------------------------------------------------------ Yatak Yarı-Oturur (Semi-Fowler) Pozisyon Eğrisi */
const POSTURE_MAPPER = (() => {
  const N = 400;
  const maxS = 2.0;
  const ds = maxS / N;
  const theta0 = 0.03; // Bacaklar yatak üzerinde yatay (~2°)
  const theta1 = 0.42; // Gövde ve baş yastık üzerinde eğimli (~24° Semi-Fowler)
  const yLow = 0.65;
  const yHigh = 1.02;

  const tableY = new Float32Array(N + 1);
  const tableZ = new Float32Array(N + 1);
  const tableTheta = new Float32Array(N + 1);

  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  for (let i = 0; i <= N; i++) {
    const s = i * ds;
    tableTheta[i] = theta0 + (theta1 - theta0) * smoothstep(yLow, yHigh, s);
  }
  tableY[0] = 0;
  tableZ[0] = 0;
  for (let i = 1; i <= N; i++) {
    const th = 0.5 * (tableTheta[i - 1] + tableTheta[i]);
    tableY[i] = tableY[i - 1] + Math.sin(th) * ds;
    tableZ[i] = tableZ[i - 1] - Math.cos(th) * ds;
  }

  // Kalça ekseninde (s = 0.88) merkezle
  const hipIdx = Math.round(0.88 / ds);
  const hipY = tableY[hipIdx];
  const hipZ = tableZ[hipIdx];
  for (let i = 0; i <= N; i++) {
    tableY[i] -= hipY;
    tableZ[i] -= hipZ;
  }

  function mapPoint(x, y, z) {
    const s = Math.max(0, Math.min(maxS, y));
    const gf = s / ds;
    const i0 = Math.min(N - 1, Math.floor(gf));
    const frac = gf - i0;
    const cy = tableY[i0] + (tableY[i0 + 1] - tableY[i0]) * frac;
    const cz = tableZ[i0] + (tableZ[i0 + 1] - tableZ[i0]) * frac;
    const th = tableTheta[i0] + (tableTheta[i0 + 1] - tableTheta[i0]) * frac;
    const ny = Math.cos(th);
    const nz = Math.sin(th);
    return {
      x,
      y: cy + z * ny,
      z: cz + z * nz,
      theta: th
    };
  }

  function deformGeometryToBed(geo) {
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return;
    const posArr = posAttr.array;
    const normAttr = geo.getAttribute('normal');
    const normArr = normAttr ? normAttr.array : null;
    const count = posAttr.count;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      const x = posArr[idx];
      const y = posArr[idx + 1];
      const z = posArr[idx + 2];

      const s = Math.max(0, Math.min(maxS, y));
      const gf = s / ds;
      const i0 = Math.min(N - 1, Math.floor(gf));
      const frac = gf - i0;
      const cy = tableY[i0] + (tableY[i0 + 1] - tableY[i0]) * frac;
      const cz = tableZ[i0] + (tableZ[i0 + 1] - tableZ[i0]) * frac;
      const th = tableTheta[i0] + (tableTheta[i0 + 1] - tableTheta[i0]) * frac;
      const sinT = Math.sin(th);
      const cosT = Math.cos(th);

      posArr[idx] = x;
      posArr[idx + 1] = cy + z * cosT;
      posArr[idx + 2] = cz + z * sinT;

      if (normArr) {
        const nx = normArr[idx];
        const ny = normArr[idx + 1];
        const nz = normArr[idx + 2];
        normArr[idx] = nx;
        normArr[idx + 1] = ny * sinT + nz * cosT;
        normArr[idx + 2] = -ny * cosT + nz * sinT;
      }
    }
    posAttr.needsUpdate = true;
    if (normAttr) normAttr.needsUpdate = true;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }

  // Yalnızca göğüs kafesi / üst batın ön duvarı (anterior toraks) için lokal nefes alma ağırlıkları
  function computeChestBreathProfile(geo) {
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return null;
    const posArr = posAttr.array;
    const normAttr = geo.getAttribute('normal');
    const normArr = normAttr ? normAttr.array : null;
    const count = posAttr.count;

    const weights = new Float32Array(count);
    const dirY = new Float32Array(count);
    const dirZ = new Float32Array(count);
    let hasActiveVertices = false;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      const x = posArr[idx];
      const y = posArr[idx + 1];
      const z = posArr[idx + 2];

      const s = Math.max(0, Math.min(maxS, y));
      // Göğüs kafesi ve diyafram bölgesi: s in [0.98, 1.46], zirve s ≈ 1.24 (sternum)
      // Baş, boyun (s > 1.46) ve kalça/bacaklar (s < 0.98) 0 ağırlık alır
      const wLong = smoothstep(0.98, 1.15, s) * (1 - smoothstep(1.34, 1.46, s));
      // Yan sınır: omuzlar ve kollar (|x| > 0.165) tamamen sabit kalır
      const ax = Math.abs(x);
      const wLat = 1 - smoothstep(0.095, 0.165, ax);
      // Yalnızca ön göğüs duvarı (sırt yatakta sabit kalır)
      const wFront = smoothstep(0.015, 0.085, z);

      let wNorm = 1.0;
      if (normArr) {
        const nz = normArr[idx + 2];
        wNorm = smoothstep(-0.05, 0.35, nz);
      }

      const w = wLong * wLat * wFront * wNorm;
      if (w > 0.001) {
        const gf = s / ds;
        const i0 = Math.min(N - 1, Math.floor(gf));
        const frac = gf - i0;
        const th = tableTheta[i0] + (tableTheta[i0 + 1] - tableTheta[i0]) * frac;
        weights[i] = w;
        dirY[i] = Math.cos(th);
        dirZ[i] = Math.sin(th);
        hasActiveVertices = true;
      }
    }

    return hasActiveVertices ? { weights, dirY, dirZ } : null;
  }

  return { mapPoint, deformGeometryToBed, computeChestBreathProfile };
})();

/* ------------------------------------------------------------------ Yerleşik Binary glTF 2.0 (.glb) Yükleyici & Önbellek */
const glbCache = new Map();

function selectPatientGlbUrl(c) {
  const p = (c && c.patient) || { age: 40, sex: 'E' };
  const age = Number(p.age) || 40;
  const female = p.sex === 'K';
  if (age < 16) {
    return female ? 'models/cocuk_kiz.glb' : 'models/erkek_cocuk.glb';
  }
  if (age >= 60) {
    return female ? 'models/yasli_kadin.glb' : 'models/yasli_erkek.glb';
  }
  return female ? 'models/kadin.glb' : 'models/erkek.glb';
}

function decodeGlbTexture(binChunk, bv, mimeType, isSrgb) {
  return new Promise(resolve => {
    try {
      const slice = new Uint8Array(binChunk, bv.byteOffset || 0, bv.byteLength);
      const blob = new Blob([slice], { type: mimeType || 'image/png' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const tex = new THREE.Texture(img);
        tex.flipY = false; // glTF 2.0 standardı
        tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        resolve(tex);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    } catch {
      resolve(null);
    }
  });
}

function readAccessorArray(gltf, binChunk, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const numComps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type] || 1;
  const totalLen = acc.count * numComps;
  const TypedArr = {
    5120: Int8Array,
    5121: Uint8Array,
    5122: Int16Array,
    5123: Uint16Array,
    5125: Uint32Array,
    5126: Float32Array
  }[acc.componentType] || Float32Array;

  const bpe = TypedArr.BYTES_PER_ELEMENT;
  const stride = bv.byteStride || (numComps * bpe);

  if (stride === numComps * bpe && byteOffset % bpe === 0) {
    const copyBuf = binChunk.slice(byteOffset, byteOffset + totalLen * bpe);
    return { array: new TypedArr(copyBuf), numComps, normalized: !!acc.normalized };
  }

  const out = new TypedArr(totalLen);
  const dv = new DataView(binChunk);
  for (let i = 0; i < acc.count; i++) {
    const base = byteOffset + i * stride;
    for (let c = 0; c < numComps; c++) {
      const o = base + c * bpe;
      if (acc.componentType === 5126) out[i * numComps + c] = dv.getFloat32(o, true);
      else if (acc.componentType === 5125) out[i * numComps + c] = dv.getUint32(o, true);
      else if (acc.componentType === 5123) out[i * numComps + c] = dv.getUint16(o, true);
      else if (acc.componentType === 5122) out[i * numComps + c] = dv.getInt16(o, true);
      else if (acc.componentType === 5121) out[i * numComps + c] = dv.getUint8(o);
      else out[i * numComps + c] = dv.getInt8(o);
    }
  }
  return { array: out, numComps, normalized: !!acc.normalized };
}

async function parseGlbArrayBuffer(arrayBuffer, options = {}) {
  const dv = new DataView(arrayBuffer);
  const magic =
    String.fromCharCode(dv.getUint8(0)) +
    String.fromCharCode(dv.getUint8(1)) +
    String.fromCharCode(dv.getUint8(2)) +
    String.fromCharCode(dv.getUint8(3));
  if (magic !== 'glTF') throw new Error('Geçersiz GLB başlığı');

  const jsonLen = dv.getUint32(12, true);
  const jsonBytes = new Uint8Array(arrayBuffer, 20, jsonLen);
  const gltf = JSON.parse(new TextDecoder('utf-8').decode(jsonBytes));

  const binHeaderOffset = 20 + jsonLen;
  const binLen = dv.getUint32(binHeaderOffset, true);
  const binChunk = arrayBuffer.slice(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);

  const srgbTexSet = new Set();
  for (const mat of (gltf.materials || [])) {
    if (mat.pbrMetallicRoughness?.baseColorTexture) {
      srgbTexSet.add(mat.pbrMetallicRoughness.baseColorTexture.index);
    }
    if (mat.emissiveTexture) {
      srgbTexSet.add(mat.emissiveTexture.index);
    }
  }

  const textures = [];
  if (gltf.textures && gltf.images) {
    const texPromises = gltf.textures.map((tDef, tIdx) => {
      const imgDef = gltf.images[tDef.source];
      if (!imgDef || imgDef.bufferView === undefined) return Promise.resolve(null);
      const bv = gltf.bufferViews[imgDef.bufferView];
      return decodeGlbTexture(binChunk, bv, imgDef.mimeType, srgbTexSet.has(tIdx));
    });
    const resolved = await Promise.all(texPromises);
    textures.push(...resolved);
  }

  const materials = (gltf.materials || []).map(mDef => {
    const pbr = mDef.pbrMetallicRoughness || {};
    const params = {
      roughness: pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 0.78,
      metalness: pbr.metallicFactor !== undefined ? pbr.metallicFactor : 0.05,
      side: mDef.doubleSided ? THREE.DoubleSide : THREE.FrontSide
    };
    if (Array.isArray(pbr.baseColorFactor)) {
      params.color = new THREE.Color(pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2]);
      if (pbr.baseColorFactor[3] !== undefined && pbr.baseColorFactor[3] < 1) {
        params.transparent = true;
        params.opacity = pbr.baseColorFactor[3];
      }
    }
    if (pbr.baseColorTexture && textures[pbr.baseColorTexture.index]) {
      params.map = textures[pbr.baseColorTexture.index];
    }
    if (pbr.metallicRoughnessTexture && textures[pbr.metallicRoughnessTexture.index]) {
      const mrTex = textures[pbr.metallicRoughnessTexture.index];
      params.roughnessMap = mrTex;
      params.metalnessMap = mrTex;
      if (pbr.roughnessFactor === undefined) params.roughness = 1.0;
      if (pbr.metallicFactor === undefined) params.metalness = 0.25;
    }
    if (mDef.normalTexture && textures[mDef.normalTexture.index]) {
      params.normalMap = textures[mDef.normalTexture.index];
      params.normalScale = new THREE.Vector2(0.85, 0.85);
    }
    const mat = new THREE.MeshStandardMaterial(params);
    mat.userData.sharedGlbAsset = true;
    return mat;
  });
  const defaultMat = std('#D8E2E6');
  defaultMat.userData.sharedGlbAsset = true;

  const builtMeshes = (gltf.meshes || []).map(meshDef => {
    const group = new THREE.Group();
    group.name = meshDef.name || 'mesh';
    for (const prim of (meshDef.primitives || [])) {
      const geo = new THREE.BufferGeometry();
      const attrs = prim.attributes || {};
      if (attrs.POSITION !== undefined) {
        const pos = readAccessorArray(gltf, binChunk, attrs.POSITION);
        geo.setAttribute('position', new THREE.BufferAttribute(pos.array, pos.numComps, pos.normalized));
      }
      if (attrs.NORMAL !== undefined) {
        const norm = readAccessorArray(gltf, binChunk, attrs.NORMAL);
        geo.setAttribute('normal', new THREE.BufferAttribute(norm.array, norm.numComps, norm.normalized));
      }
      if (attrs.TEXCOORD_0 !== undefined) {
        const uv = readAccessorArray(gltf, binChunk, attrs.TEXCOORD_0);
        geo.setAttribute('uv', new THREE.BufferAttribute(uv.array, uv.numComps, uv.normalized));
      }
      if (prim.indices !== undefined) {
        const idx = readAccessorArray(gltf, binChunk, prim.indices);
        geo.setIndex(new THREE.BufferAttribute(idx.array, 1));
      }
      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }
      if (options.deformToBed) {
        const breathProfile = POSTURE_MAPPER.computeChestBreathProfile(geo);
        POSTURE_MAPPER.deformGeometryToBed(geo);
        if (breathProfile) {
          geo.userData.breathProfile = {
            basePos: new Float32Array(geo.getAttribute('position').array),
            weights: breathProfile.weights,
            dirY: breathProfile.dirY,
            dirZ: breathProfile.dirZ
          };
        }
      } else {
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
      }
      geo.userData.sharedGlbAsset = true;
      const mat = (prim.material !== undefined && materials[prim.material]) ? materials[prim.material] : defaultMat;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.sharedGlbAsset = true;
      group.add(mesh);
    }
    return group;
  });

  const nodeObjs = (gltf.nodes || []).map((nDef, idx) => {
    const obj = (nDef.mesh !== undefined && builtMeshes[nDef.mesh])
      ? builtMeshes[nDef.mesh].clone(true)
      : new THREE.Group();
    obj.name = nDef.name || `node_${idx}`;
    if (Array.isArray(nDef.matrix) && nDef.matrix.length === 16) {
      const m4 = new THREE.Matrix4().fromArray(nDef.matrix);
      m4.decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (Array.isArray(nDef.translation)) obj.position.fromArray(nDef.translation);
      if (Array.isArray(nDef.rotation)) obj.quaternion.fromArray(nDef.rotation);
      if (Array.isArray(nDef.scale)) obj.scale.fromArray(nDef.scale);
    }
    obj.traverse(ch => {
      if (ch.isMesh) {
        ch.castShadow = true;
        ch.receiveShadow = true;
        ch.userData.sharedGlbAsset = true;
      }
    });
    return obj;
  });

  (gltf.nodes || []).forEach((nDef, idx) => {
    if (Array.isArray(nDef.children)) {
      for (const chIdx of nDef.children) {
        if (nodeObjs[chIdx]) nodeObjs[idx].add(nodeObjs[chIdx]);
      }
    }
  });

  const root = new THREE.Group();
  const sceneDef = (gltf.scenes && gltf.scenes[gltf.scene || 0]) || { nodes: nodeObjs.map((_, i) => i) };
  for (const nIdx of (sceneDef.nodes || [])) {
    if (nodeObjs[nIdx]) root.add(nodeObjs[nIdx]);
  }
  return root;
}

function loadGlbModel(url, options = {}) {
  return loadGlbTemplate(url, options).then(template => template.clone(true));
}

// Giriş ekranı açıldıktan sonra kalan hasta modellerini arka planda, sırayla indirir;
// böylece maç başladığında hasta hazır olur. Veri tasarrufu açıksa hiçbir şey indirmez.
const PATIENT_GLB_URLS = [
  'models/erkek.glb', 'models/kadin.glb', 'models/yasli_erkek.glb',
  'models/yasli_kadin.glb', 'models/erkek_cocuk.glb', 'models/cocuk_kiz.glb',
];
let warmStarted = false;
export function warmPatientModels() {
  if (warmStarted) return;
  warmStarted = true;
  const conn = navigator.connection;
  if (conn && conn.saveData) return;
  const idle = window.requestIdleCallback
    ? fn => window.requestIdleCallback(fn, { timeout: 2000 })
    : fn => setTimeout(fn, 400);
  const next = (i) => {
    if (i >= PATIENT_GLB_URLS.length) return;
    idle(() => {
      const url = PATIENT_GLB_URLS[i];
      const ready = glbCache.has(`${url}::bed`) ? Promise.resolve() : fetchGlbBuffer(url);
      ready.catch(() => undefined)
        .then(() => next(i + 1));
    });
  };
  next(0);
}

// İndirilen ham dosyalar: arka plan indirmesi yalnızca bunu doldurur, model ancak
// gerektiğinde işlenir (işleme ana iş parçacığını meşgul ettiği için önden yapılmaz).
const glbBufCache = new Map();
function fetchGlbBuffer(url) {
  if (glbBufCache.has(url)) return glbBufCache.get(url);
  // Lovable migration: the 3D models are served from the app's asset storage.
  const src = (window.parent.CaseRaceBridge && window.parent.CaseRaceBridge.models[url]) || url;
  // Zayıf bağlantıda indirme yarıda kesilebilir: birkaç kez yeniden dene, yine olmazsa
  // önbellekten sil ki bir sonraki oda tekrar denesin (başarısız sonuç kalıcı olmasın).
  const fetchBuf = (attempt) => fetch(src)
    .then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`);
      return r.arrayBuffer();
    })
    .catch(err => {
      if (attempt >= 3) throw err;
      return new Promise(res => setTimeout(res, 1500 * attempt)).then(() => fetchBuf(attempt + 1));
    });
  const promise = fetchBuf(1);
  glbBufCache.set(url, promise);
  promise.catch(() => { if (glbBufCache.get(url) === promise) glbBufCache.delete(url); });
  return promise;
}

function loadGlbTemplate(url, options = {}) {
  const cacheKey = `${url}::${options.deformToBed ? 'bed' : 'raw'}`;
  if (glbCache.has(cacheKey)) return glbCache.get(cacheKey);
  const promise = fetchGlbBuffer(url).then(buf => parseGlbArrayBuffer(buf, options));
  glbCache.set(cacheKey, promise);
  promise.then(() => glbBufCache.delete(url), () => { if (glbCache.get(cacheKey) === promise) glbCache.delete(cacheKey); });
  return promise;
}

/* ------------------------------------------------------------------ Arka Duvar Sol Pencere (Dış Manzara + Çift Kanat + Jaluzi) */
function buildBackWindow() {
  const win = new THREE.Group();
  // Arka duvar sol üst bölge: sedye çarpma bandının (y=1.15) üzerinde, komidinin sol üstünde
  win.position.set(-1.72, 1.82, -1.585);

  const frameWhite = std('#F4F8F9', { roughness: 0.34, metalness: 0.12 });
  const frameInner = std('#E2ECEF', { roughness: 0.40, metalness: 0.18 });
  const frameAlum = std('#CFDADE', { roughness: 0.28, metalness: 0.62 });
  const gasketMat = std('#2C3B42', { roughness: 0.65 });
  const sillMarble = std('#E6EFF1', { roughness: 0.22, metalness: 0.08 });

  // Dış mekan yüksek çözünürlüklü gündüz manzarası (gökyüzü, güneş, bulutlar, kampüs binaları ve ağaçlar)
  const viewTex = canvasTex(1024, 1024, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    sky.addColorStop(0, '#3898EC');
    sky.addColorStop(0.38, '#6EC1F8');
    sky.addColorStop(0.75, '#B7E4FC');
    sky.addColorStop(1, '#EAF8FF');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Sıcak güneş ve ışık halesi
    const sunX = w * 0.27;
    const sunY = h * 0.23;
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 270);
    sunGrad.addColorStop(0, 'rgba(255, 254, 240, 0.98)');
    sunGrad.addColorStop(0.22, 'rgba(255, 249, 212, 0.75)');
    sunGrad.addColorStop(0.55, 'rgba(255, 244, 195, 0.24)');
    sunGrad.addColorStop(1, 'rgba(255, 244, 195, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, w, h);

    // Katmanlı kabarık bulutlar
    const drawCloud = (cx, cy, r, alpha = 0.88) => {
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.78, cy + r * 0.08, r * 0.82, 0, Math.PI * 2);
      ctx.arc(cx - r * 0.74, cy + r * 0.14, r * 0.72, 0, Math.PI * 2);
      ctx.arc(cx + r * 1.42, cy + r * 0.22, r * 0.58, 0, Math.PI * 2);
      ctx.fill();
    };
    drawCloud(250, 210, 62, 0.90);
    drawCloud(720, 175, 76, 0.92);
    drawCloud(510, 320, 52, 0.80);
    drawCloud(160, 360, 44, 0.74);

    // Uzak ufuk sıradağları ve tepeler
    const hillGrad = ctx.createLinearGradient(0, h * 0.54, 0, h * 0.78);
    hillGrad.addColorStop(0, '#8ABBD1');
    hillGrad.addColorStop(1, '#6C9FB6');
    ctx.fillStyle = hillGrad;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.68);
    ctx.quadraticCurveTo(w * 0.24, h * 0.55, w * 0.52, h * 0.63);
    ctx.quadraticCurveTo(w * 0.78, h * 0.70, w, h * 0.57);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.fill();

    // Orta plan yeşil tepe kuşağı
    ctx.fillStyle = '#5D9B7E';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.73);
    ctx.quadraticCurveTo(w * 0.35, h * 0.65, w * 0.68, h * 0.72);
    ctx.quadraticCurveTo(w * 0.86, h * 0.75, w, h * 0.69);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.fill();

    // Karşı hastane kampüsü / modern şehir binaları
    const buildings = [
      { bx: 84, by: 540, bw: 96, bh: 210, col: '#D2E5EC', roof: '#9BB9C5' },
      { bx: 196, by: 585, bw: 118, bh: 175, col: '#C3DCE6', roof: '#8AAAB8' },
      { bx: 645, by: 555, bw: 112, bh: 205, col: '#CEE2EA', roof: '#95B4C1' },
      { bx: 775, by: 515, bw: 94, bh: 240, col: '#DCECF2', roof: '#A4C1CD' }
    ];
    buildings.forEach(({ bx, by, bw, bh, col, roof }) => {
      ctx.fillStyle = col;
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = roof;
      ctx.fillRect(bx - 4, by - 8, bw + 8, 8);
      // Bina yan gölgesi
      ctx.fillStyle = 'rgba(30, 65, 82, 0.14)';
      ctx.fillRect(bx + bw * 0.74, by, bw * 0.26, bh);
      // Pencereler
      for (let wy = by + 18; wy < by + bh - 24; wy += 24) {
        for (let wx = bx + 12; wx < bx + bw - 20; wx += 22) {
          ctx.fillStyle = 'rgba(120, 190, 230, 0.72)';
          ctx.fillRect(wx, wy, 13, 15);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
          ctx.fillRect(wx, wy, 5, 15);
        }
      }
    });

    // Ön planda canlı hastane bahçesi ağaçları ve çam/çınar taçları
    const treeLayers = [
      { yBase: h * 0.77, rBase: 76, col: '#2E6B4E', light: '#438967' },
      { yBase: h * 0.83, rBase: 86, col: '#3B845F', light: '#57A77D' },
      { yBase: h * 0.90, rBase: 92, col: '#4D9E73', light: '#74C395' }
    ];
    treeLayers.forEach((layer, lIdx) => {
      for (let i = 0; i < 11; i++) {
        const tx = ((i * 108 + lIdx * 43) % (w + 120)) - 60;
        const ty = layer.yBase + ((i * 29 + lIdx * 17) % 68);
        const tr = layer.rBase + ((i * 13) % 28);
        ctx.fillStyle = layer.col;
        ctx.beginPath();
        ctx.arc(tx, ty, tr, 0, Math.PI * 2);
        ctx.fill();
        // Güneş alan üst yaprak kümesi
        ctx.fillStyle = layer.light;
        ctx.beginPath();
        ctx.arc(tx - tr * 0.22, ty - tr * 0.24, tr * 0.68, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  });

  const W = 1.34;
  const H = 1.18;
  const ft = 0.064;
  const fd = 0.082;

  // 0. Pencere kasası arka fonu (duvar gömme derinliği)
  add(win, B(W - 0.04, H - 0.04, 0.012), gasketMat, 0, 0, -0.018, false);

  // 1. Dış manzara düzlemi (gölgeden etkilenmeyen parlak gündüz görünümü, contaların önünde!)
  const skyPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(W - ft * 1.7, H - ft * 1.7),
    new THREE.MeshBasicMaterial({ map: viewTex })
  );
  skyPlane.position.set(0, 0, 0.004);
  win.add(skyPlane);

  // 2. İnce cam yansıma ve diyagonal gün ışığı parlama katmanı
  const glassReflectionTex = canvasTex(512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.04)');
    grad.addColorStop(0.46, 'rgba(255, 255, 255, 0.18)');
    grad.addColorStop(0.54, 'rgba(255, 255, 255, 0.02)');
    grad.addColorStop(1, 'rgba(220, 245, 255, 0.12)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
  const glassPane = new THREE.Mesh(
    new THREE.PlaneGeometry(W - ft * 1.7, H - ft * 1.7),
    new THREE.MeshBasicMaterial({
      map: glassReflectionTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false
    })
  );
  glassPane.position.set(0, 0, 0.012);
  win.add(glassPane);

  // 3. Dış PVC/Alüminyum kasa çerçevesi (4 kenar)
  add(win, B(W, ft, fd), frameWhite, 0, H / 2 - ft / 2, 0.018);
  add(win, B(W, ft, fd), frameWhite, 0, -H / 2 + ft / 2, 0.018);
  add(win, B(ft, H, fd), frameWhite, -W / 2 + ft / 2, 0, 0.018);
  add(win, B(ft, H, fd), frameWhite, W / 2 - ft / 2, 0, 0.018);

  // 4. İç kanat profilleri (manzarayı kapatmayan 4 ince kenar çıtası)
  const innerW = W - ft * 2;
  const innerH = H - ft * 2;
  const sashT = 0.022;
  add(win, B(innerW, sashT, 0.036), frameInner, 0, innerH / 2 - sashT / 2, 0.016, false);
  add(win, B(innerW, sashT, 0.036), frameInner, 0, -innerH / 2 + sashT / 2, 0.016, false);
  add(win, B(sashT, innerH, 0.036), frameInner, -innerW / 2 + sashT / 2, 0, 0.016, false);
  add(win, B(sashT, innerH, 0.036), frameInner, innerW / 2 - sashT / 2, 0, 0.016, false);

  // Orta dikey kayıt (çift kanat ayrımı) ve üst vasistas kaydı
  add(win, B(0.046, innerH, fd * 0.86), frameWhite, 0, 0, 0.020);
  add(win, B(innerW, 0.032, fd * 0.78), frameWhite, 0, H * 0.23, 0.019);

  // Pencere açma kolu (metalik)
  const handle = new THREE.Group();
  handle.position.set(0.030, -0.05, 0.062);
  add(handle, B(0.018, 0.052, 0.014), frameAlum, 0, 0, 0);
  add(handle, B(0.014, 0.095, 0.014), frameAlum, 0, -0.035, 0.018);
  win.add(handle);

  // Alt mermer denizlik (çıkıntılı)
  add(win, B(W + 0.12, 0.044, 0.145), sillMarble, 0, -H / 2 - 0.020, 0.036);

  // Üst kısımda yarı toplu hastane jaluzisi (manzarayı kapatmadan derinlik katar)
  const blindW = W - ft * 2.2;
  add(win, B(blindW, 0.036, 0.045), frameAlum, 0, H / 2 - ft - 0.02, 0.036);
  for (let i = 0; i < 5; i++) {
    const by = H / 2 - ft - 0.052 - i * 0.034;
    const slat = add(win, B(blindW - 0.02, 0.005, 0.026), frameWhite, 0, by, 0.035, false);
    slat.rotation.x = 0.25;
  }
  // Jaluzi ipleri
  [-blindW * 0.36, blindW * 0.36].forEach(cx => {
    add(win, new THREE.CylinderGeometry(0.0018, 0.0018, 0.22, 6), frameAlum, cx, H / 2 - ft - 0.12, 0.038, false);
  });

  return win;
}

/* ------------------------------------------------------------------ Komidin Üstü Su Bardağı ve Çiçek Vazosu */
function buildNightstandItems() {
  const items = new THREE.Group();

  // 1. SU BARDAĞI (Sağ-ön köşede: şeffaf cam + içme suyu + menisküs + bardak altlığı)
  const glassGroup = new THREE.Group();
  glassGroup.position.set(0.088, 0, 0.048);

  // Bardak altlığı
  const coasterMat = std('#D8C3A5', { roughness: 0.72 });
  add(glassGroup, new THREE.CylinderGeometry(0.046, 0.048, 0.005, 24), coasterMat, 0, 0.0025, 0);

  // Kalın cam taban
  const clearGlassMat = new THREE.MeshStandardMaterial({
    color: '#EAF8FF',
    transparent: true,
    opacity: 0.34,
    roughness: 0.06,
    metalness: 0.18,
    depthWrite: false
  });
  add(glassGroup, new THREE.CylinderGeometry(0.034, 0.032, 0.014, 28), clearGlassMat, 0, 0.012, 0);

  // Bardak içindeki berrak su
  const waterMat = new THREE.MeshStandardMaterial({
    color: '#67D1FA',
    transparent: true,
    opacity: 0.70,
    roughness: 0.05,
    metalness: 0.08
  });
  add(glassGroup, new THREE.CylinderGeometry(0.0365, 0.0315, 0.082, 28), waterMat, 0, 0.058, 0, false);

  // Su üst yüzeyi parlak menisküs halkası
  const meniscusMat = new THREE.MeshBasicMaterial({ color: '#DCF6FF', transparent: true, opacity: 0.85 });
  const meniscus = new THREE.Mesh(new THREE.RingGeometry(0.028, 0.0368, 28), meniscusMat);
  meniscus.rotation.x = -Math.PI / 2;
  meniscus.position.set(0, 0.0995, 0);
  glassGroup.add(meniscus);

  // Şeffaf bardak gövdesi ve ağız halkası
  add(glassGroup, new THREE.CylinderGeometry(0.040, 0.032, 0.118, 28, 1, true), clearGlassMat, 0, 0.064, 0);
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.040, 0.0024, 10, 28),
    std('#F4FBFF', { transparent: true, opacity: 0.65, roughness: 0.08 })
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.set(0, 0.123, 0);
  glassGroup.add(rim);

  items.add(glassGroup);

  // 2. ÇİÇEK VAZOSU VE CANLI BUKET (Sol-arka köşede)
  const vaseGroup = new THREE.Group();
  vaseGroup.position.set(-0.082, 0, -0.032);

  // Torna profilli porselen/seramik vazo (LatheGeometry)
  const vasePts = [
    new THREE.Vector2(0.000, 0.000),
    new THREE.Vector2(0.036, 0.000),
    new THREE.Vector2(0.052, 0.045),
    new THREE.Vector2(0.050, 0.085),
    new THREE.Vector2(0.026, 0.125),
    new THREE.Vector2(0.034, 0.155),
    new THREE.Vector2(0.030, 0.155)
  ];
  const vaseGeo = new THREE.LatheGeometry(vasePts, 28);
  const vaseMat = std('#EFF7F6', { roughness: 0.22, metalness: 0.08 });
  add(vaseGroup, vaseGeo, vaseMat, 0, 0, 0);

  // Vazo belinde turkuaz seramik şerit
  const band = new THREE.Mesh(
    new THREE.TorusGeometry(0.051, 0.0035, 10, 28),
    std('#2A9D8F', { roughness: 0.3 })
  );
  band.rotation.x = Math.PI / 2;
  band.position.set(0, 0.062, 0);
  vaseGroup.add(band);

  // Yeşil yapraklar (vazo ağzı çevresinde)
  const stemMat = std('#2E7D32', { roughness: 0.55 });
  const leafMat = std('#388E3C', { roughness: 0.48 });
  const leafGeo = new THREE.SphereGeometry(0.022, 12, 10);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6 + 0.3;
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.scale.set(1.75, 0.18, 0.82);
    leaf.position.set(Math.cos(a) * 0.042, 0.162 + (i % 2) * 0.012, Math.sin(a) * 0.042);
    leaf.rotation.y = -a;
    leaf.rotation.z = -0.42;
    leaf.castShadow = true;
    vaseGroup.add(leaf);
  }

  // 3B Çiçek başı oluşturucu (merkez tomurcuk + 7 taç yaprak)
  const petalGeo = new THREE.SphereGeometry(0.016, 10, 10);
  const centerGeo = new THREE.SphereGeometry(0.011, 10, 10);
  const centerGoldMat = std('#F59E0B', { roughness: 0.4 });

  function addFlower(tipPos, tiltX, tiltZ, petalColor) {
    const stem = tube(
      [
        new THREE.Vector3(0, 0.11, 0),
        new THREE.Vector3(tipPos.x * 0.48, 0.165, tipPos.z * 0.48),
        tipPos
      ],
      0.0042,
      stemMat,
      16
    );
    vaseGroup.add(stem);

    const head = new THREE.Group();
    head.position.copy(tipPos);
    head.rotation.set(tiltX, 0, tiltZ);

    const pMat = std(petalColor, { roughness: 0.42 });
    add(head, centerGeo, centerGoldMat, 0, 0.003, 0);
    const numPetals = 7;
    for (let i = 0; i < numPetals; i++) {
      const a = (i * Math.PI * 2) / numPetals;
      const p = new THREE.Mesh(petalGeo, pMat);
      p.scale.set(1.35, 0.32, 0.88);
      p.position.set(Math.cos(a) * 0.019, 0, Math.sin(a) * 0.019);
      p.rotation.y = -a;
      p.rotation.z = 0.25;
      p.castShadow = true;
      head.add(p);
    }
    vaseGroup.add(head);
  }

  // 5 renkli hastane geçmiş olsun çiçeği
  addFlower(new THREE.Vector3(0.00, 0.255, 0.00), 0.10, 0.05, '#F43F5E');   // Mercan pembe
  addFlower(new THREE.Vector3(-0.048, 0.232, 0.032), 0.35, 0.38, '#FACC15'); // Güneş sarısı
  addFlower(new THREE.Vector3(0.046, 0.236, 0.028), 0.32, -0.36, '#FB7185'); // Açık gül
  addFlower(new THREE.Vector3(-0.036, 0.228, -0.040), -0.32, 0.30, '#C084FC'); // Lavanta moru
  addFlower(new THREE.Vector3(0.038, 0.224, -0.036), -0.28, -0.32, '#FFFFFF'); // Beyaz papatya

  items.add(vaseGroup);
  return items;
}

/* ------------------------------------------------------------------ Organik Kıvrımlı 3B Hastane Yorganı & Çarşaf Katlaması */
let cachedDuvetAssets = null;

function getDuvetAssets() {
  if (cachedDuvetAssets) return cachedDuvetAssets;

  // Dokuma kumaş ve kapitone dikiş dokusu
  const quiltTex = canvasTex(512, 512, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#3D919E');
    grad.addColorStop(0.5, '#317D89');
    grad.addColorStop(1, '#286A75');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // İnce pamuklu dokuma lifleri
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
    for (let x = 0; x < w; x += 4) ctx.fillRect(x, 0, 1, h);

    // Yumuşak kapitone dikiş kanalları
    ctx.strokeStyle = 'rgba(12, 42, 48, 0.22)';
    ctx.lineWidth = 3;
    for (let i = 1; i < 6; i++) {
      const py = (i * h) / 6;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
    }
    for (let i = 1; i < 4; i++) {
      const px = (i * w) / 4;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
  });

  const sheetTex = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#F3F8FA';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(18, 52, 60, 0.04)';
    for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
    ctx.strokeStyle = '#BFD4D8';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, h - 18, w, 6);
  });

  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  // Yorgan üst yüzey yüksekliği: iki bacak kabartısı, bacak arası doğal çukur, yanlardan yatağa sarkan kıvrımlar
  function evalDuvetSurface(u, v) {
    // u in [-1, 1] -> x in [-0.47, 0.47]
    // v in [0, 1]  -> z in [0.00, 0.87]
    const x = u * 0.47;
    const z = 0.00 + v * 0.87;
    const ax = Math.abs(x);

    // Yanlardan şilteye doğru yumuşak sarkma (|u| > 0.46 sonrası aşağı kıvrılır)
    const sideDrape = 1 - smoothstep(0.42, 1.0, Math.abs(u));
    // Ayak ucunda parmakların üzerinden şilteye doğru yuvarlak kapanış
    const footDrape = 1 - 0.72 * smoothstep(0.84, 1.0, v);
    // Bel kısmında yumuşak giriş
    const waistEase = 0.88 + 0.12 * smoothstep(0.0, 0.15, v);

    // Sağ ve sol bacak anatomik kabartısı + ayak parmakları çadırı (v ~ 0.80)
    const legCenter = 0.115;
    const legRidge = Math.exp(-Math.pow((ax - legCenter) / 0.105, 2));
    const centerValley = -0.018 * Math.exp(-Math.pow(x / 0.065, 2)) * (1 - 0.4 * v);
    const kneeProfile = 0.022 * Math.exp(-Math.pow((v - 0.42) / 0.26, 2));
    const toeTent = 0.034 * Math.exp(-Math.pow((v - 0.80) / 0.11, 2)) * Math.exp(-Math.pow((ax - 0.105) / 0.095, 2));

    // Doğal kumaş kırışıklıkları ve kapitone boğumları
    const quiltPuff = 0.0045 * Math.abs(Math.sin(v * Math.PI * 5)) * sideDrape;
    const foldWave =
      (0.0055 * Math.sin(x * 19 + z * 11) +
       0.0040 * Math.cos(z * 21 - x * 9) +
       0.0030 * Math.sin((x + z) * 27)) * sideDrape * (1 - 0.3 * smoothstep(0.88, 1.0, v));

    // Taban şilte seviyesi (-0.055) ile bacak üstü seviye (+0.115) arasında organik geçiş
    const baseHeight = -0.052 + 0.145 * Math.pow(sideDrape, 0.78) * footDrape * waistEase;
    const y = baseHeight + (0.032 * legRidge + kneeProfile * legRidge + toeTent + centerValley) * sideDrape + quiltPuff + foldWave;

    // Yan kenarların hafifçe içe kıvrılması (hacimli yorgan kenarı)
    const edgeRollX = x + Math.sign(x) * 0.012 * Math.sin(smoothstep(0.65, 1.0, Math.abs(u)) * Math.PI);
    return { x: edgeRollX, y, z };
  }

  function buildThickClothGeometry(segU, segV, vMin, vMax, thickness, yOffset) {
    const cols = segU + 1;
    const rows = segV + 1;
    const topCount = cols * rows;
    const totalVerts = topCount * 2;
    const positions = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);

    for (let j = 0; j < rows; j++) {
      const tv = j / segV;
      const v = vMin + tv * (vMax - vMin);
      for (let i = 0; i < cols; i++) {
        const tu = i / segU;
        const u = -1 + tu * 2;
        const p = evalDuvetSurface(u, v);

        const topIdx = j * cols + i;
        positions[topIdx * 3] = p.x;
        positions[topIdx * 3 + 1] = p.y + yOffset;
        positions[topIdx * 3 + 2] = p.z;
        uvs[topIdx * 2] = tu;
        uvs[topIdx * 2 + 1] = tv;

        const botIdx = topCount + topIdx;
        positions[botIdx * 3] = p.x * 0.985;
        positions[botIdx * 3 + 1] = p.y + yOffset - thickness;
        positions[botIdx * 3 + 2] = p.z;
        uvs[botIdx * 2] = tu;
        uvs[botIdx * 2 + 1] = tv;
      }
    }

    const indices = [];
    // Üst yüzey
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    // Alt yüzey
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = topCount + j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    // Ön ve arka kenar dikiş kapamaları
    for (let i = 0; i < segU; i++) {
      // v = vMin kenarı
      const t0 = i, t1 = i + 1, b0 = topCount + i, b1 = topCount + i + 1;
      indices.push(t0, t1, b0, t1, b1, b0);
      // v = vMax kenarı
      const rOff = segV * cols;
      const t2 = rOff + i, t3 = rOff + i + 1, b2 = topCount + rOff + i, b3 = topCount + rOff + i + 1;
      indices.push(t2, b2, t3, t3, b2, b3);
    }
    // Sol ve sağ yan kenar dikiş kapamaları
    for (let j = 0; j < segV; j++) {
      // Sol kenar (i = 0)
      const t0 = j * cols, t1 = (j + 1) * cols, b0 = topCount + t0, b1 = topCount + t1;
      indices.push(t0, b0, t1, t1, b0, b1);
      // Sağ kenar (i = segU)
      const t2 = j * cols + segU, t3 = (j + 1) * cols + segU, b2 = topCount + t2, b3 = topCount + t3;
      indices.push(t2, t3, b2, t3, b3, b2);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.userData.sharedGlbAsset = true;
    return geo;
  }

  const duvetGeo = buildThickClothGeometry(52, 44, 0.04, 1.0, 0.026, 0.0);
  const collarGeo = buildThickClothGeometry(44, 12, 0.00, 0.19, 0.018, 0.009);

  const duvetMat = new THREE.MeshStandardMaterial({
    map: quiltTex,
    roughness: 0.72,
    metalness: 0.03
  });
  duvetMat.userData.sharedGlbAsset = true;

  const collarMat = new THREE.MeshStandardMaterial({
    map: sheetTex,
    roughness: 0.68,
    metalness: 0.02
  });
  collarMat.userData.sharedGlbAsset = true;

  cachedDuvetAssets = { duvetGeo, collarGeo, duvetMat, collarMat };
  return cachedDuvetAssets;
}

function buildSculptedDuvet() {
  const { duvetGeo, collarGeo, duvetMat, collarMat } = getDuvetAssets();
  const group = new THREE.Group();

  const duvetMesh = new THREE.Mesh(duvetGeo, duvetMat);
  duvetMesh.castShadow = true;
  duvetMesh.receiveShadow = true;
  duvetMesh.userData.sharedGlbAsset = true;
  group.add(duvetMesh);

  const collarMesh = new THREE.Mesh(collarGeo, collarMat);
  collarMesh.castShadow = true;
  collarMesh.receiveShadow = true;
  collarMesh.userData.sharedGlbAsset = true;
  group.add(collarMesh);

  return group;
}

/* ------------------------------------------------------------------ Oda ve Medikal Duvar Ünitesi */
function buildRoom(scene, monitorTex) {
  const wallM = std('#D8E5E7', { roughness: 0.85 });
  const wainM = std('#B2C9CC', { roughness: 0.75 });
  const darkMetal = std('#263238', { roughness: 0.4, metalness: 0.45 });
  const chrome = std('#C8D2D6', { roughness: 0.25, metalness: 0.75 });

  // Hastane PVC karo zemin (hafif yansımalı derzli)
  const floorTex = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = '#CAD6D5';
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < 220; i++) {
      x.fillStyle = i % 2 ? 'rgba(255,255,255,0.06)' : 'rgba(15,40,45,0.035)';
      x.beginPath();
      x.arc((i * 73) % w, (i * 137) % h, 2 + (i % 5), 0, Math.PI * 2);
      x.fill();
    }
    x.strokeStyle = '#B2C0BF';
    x.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      const p = (i * w) / 4;
      x.beginPath();
      x.moveTo(p, 0); x.lineTo(p, h);
      x.moveTo(0, p); x.lineTo(w, p);
      x.stroke();
    }
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(5, 5);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 9),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.62, metalness: 0.05 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Arka duvar + sedye çarpma bandı + süpürgelik
  add(scene, B(10, 4.4, 0.12), wallM, 0, 2.2, -1.7, false);
  add(scene, B(10, 1.15, 0.13), wainM, 0, 0.575, -1.69, false);
  add(scene, B(10, 0.14, 0.15), std('#84A2A7', { roughness: 0.55 }), 0, 1.15, -1.67, false);
  add(scene, B(10, 0.10, 0.15), std('#6A8085', { roughness: 0.6 }), 0, 0.05, -1.67, false);

  // Yan duvarlar
  add(scene, B(0.12, 4.4, 9), wallM, -3.5, 2.2, 1.5, false);
  add(scene, B(0.13, 1.15, 9), wainM, -3.49, 0.575, 1.5, false);
  add(scene, B(0.12, 4.4, 9), wallM, 3.5, 2.2, 1.5, false);

  // Kullanıcının işaretlediği arka duvar sol bölgeye gerçekçi hastane penceresi
  scene.add(buildBackWindow());

  // Hasta başı medikal gaz & elektrik konsolu (Headwall Unit)
  add(scene, B(1.88, 0.34, 0.10), std('#E3ECEE', { roughness: 0.45, metalness: 0.15 }), 0.04, 1.44, -1.61);
  add(scene, B(1.88, 0.04, 0.11), chrome, 0.04, 1.60, -1.605);
  add(scene, B(1.88, 0.04, 0.11), chrome, 0.04, 1.28, -1.605);

  // Monitör ile duvar konsolu arasındaki gizli metal kablo kanalı
  add(scene, B(0.065, 0.34, 0.045), chrome, 0.14, 1.74, -1.60);

  const portGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.05, 20);
  portGeo.rotateX(Math.PI / 2);
  add(scene, portGeo, std('#1B8A5A', { roughness: 0.35 }), -0.42, 1.44, -1.55); // O2
  add(scene, portGeo, std('#D99B16', { roughness: 0.35 }), -0.26, 1.44, -1.55); // Vakum
  add(scene, portGeo, std('#2866C4', { roughness: 0.35 }), -0.10, 1.44, -1.55); // Medikal Hava

  // Oksijen flowmetresi ve nemlendirici su kabı (humidifier bottle)
  add(scene, new THREE.CylinderGeometry(0.018, 0.018, 0.14, 14), std('#DDF4FA', { transparent: true, opacity: 0.7, roughness: 0.2 }), -0.42, 1.54, -1.52);
  add(scene, new THREE.CylinderGeometry(0.032, 0.028, 0.11, 16), std('#2A9D8F', { transparent: true, opacity: 0.78, roughness: 0.25 }), -0.42, 1.35, -1.52);

  // Kırmızı acil durum prizleri (UPS)
  add(scene, B(0.09, 0.09, 0.03), std('#B8322A', { roughness: 0.4 }), 0.52, 1.44, -1.555);
  add(scene, B(0.09, 0.09, 0.03), std('#B8322A', { roughness: 0.4 }), 0.66, 1.44, -1.555);

  // Hasta başı çok parametreli monitör ve hareketli duvar kolu
  const monGroup = new THREE.Group();
  monGroup.position.set(0.0, 2.22, -1.52);
  add(monGroup, B(0.12, 0.12, 0.16), darkMetal, 0, 0, -0.06);
  add(monGroup, B(1.16, 0.72, 0.09), std('#142228', { roughness: 0.38, metalness: 0.28 }), 0, 0, 0);
  add(monGroup, B(1.18, 0.74, 0.02), std('#263840', { roughness: 0.3, metalness: 0.35 }), 0, 0, -0.04);

  const alarmLed = new THREE.Mesh(
    B(0.18, 0.028, 0.025),
    new THREE.MeshBasicMaterial({ color: '#22C55E' })
  );
  alarmLed.position.set(0, 0.365, 0.03);
  monGroup.add(alarmLed);

  const scrMat = new THREE.MeshBasicMaterial({ map: monitorTex });
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.62), scrMat);
  scr.position.set(0, 0, 0.047);
  monGroup.add(scr);
  scene.add(monGroup);

  // Sağ tarafta muayene taburesi
  const chair = new THREE.Group();
  chair.position.set(1.58, 0, 0.42);
  chair.rotation.y = -0.5;
  add(chair, new THREE.CylinderGeometry(0.24, 0.24, 0.07, 24), std('#2E6F76', { roughness: 0.65 }), 0, 0.48, 0);
  add(chair, new THREE.CylinderGeometry(0.03, 0.03, 0.46, 14), chrome, 0, 0.24, 0);
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5;
    const leg = new THREE.Mesh(B(0.26, 0.025, 0.03), chrome);
    leg.position.set(Math.cos(a) * 0.13, 0.03, Math.sin(a) * 0.13);
    leg.rotation.y = -a;
    chair.add(leg);
  }
  scene.add(chair);

  // Komidin (komidin.glb) + Üzerindeki Su Bardağı ve Çiçek Vazosu
  const nightstandAnchor = new THREE.Group();
  nightstandAnchor.position.set(-1.14, 0, -0.68);
  nightstandAnchor.rotation.y = 0.20;
  scene.add(nightstandAnchor);

  const topItems = buildNightstandItems();
  topItems.position.set(0, 0.79, 0);
  nightstandAnchor.add(topItems);

  loadGlbModel('models/komidin.glb').then(komObj => {
    komObj.scale.setScalar(1.18);
    // Komidin üst tablasının tam yüksekliğini ve merkezini hesapla
    komObj.updateMatrixWorld(true);
    const localBox = new THREE.Box3().setFromObject(komObj);
    if (isFinite(localBox.max.y) && localBox.max.y > 0.2) {
      const cx = (localBox.min.x + localBox.max.x) * 0.5;
      const cz = (localBox.min.z + localBox.max.z) * 0.5;
      topItems.position.set(cx, localBox.max.y, cz);
    }
    nightstandAnchor.add(komObj);
    if (scene.userData.requestRender) scene.userData.requestRender();
  }).catch(() => {});

  return monGroup;
}

/* ------------------------------------------------------------------ Yatak (yatak.glb + Sağ Askıdaki İkincil Flakon) */
function buildBed(scene) {
  const bedAnchor = new THREE.Group();
  scene.add(bedAnchor);

  const fallbackBed = new THREE.Group();
  const frameM = std('#DCE5E7', { roughness: 0.42, metalness: 0.22 });
  const sheetM = std('#F7FAFB', { roughness: 0.82 });
  add(fallbackBed, B(1.20, 0.12, 2.08), frameM, 0, 0.42, 0);
  add(fallbackBed, B(1.10, 0.16, 1.96), sheetM, 0, 0.56, 0.02);
  bedAnchor.add(fallbackBed);

  loadGlbModel('models/yatak.glb').then(glbBed => {
    bedAnchor.remove(fallbackBed);
    disposeTree(fallbackBed);
    glbBed.scale.set(1.14, 1.12, 1.12);
    glbBed.position.set(0, 0, -0.02);
    bedAnchor.add(glbBed);

    // yatak.glb'nin sağ-arka köşesindeki entegre serum askısına 100 mL Parasetamol/Antibiyotik flakonu as
    const rightBagGroup = new THREE.Group();
    rightBagGroup.position.set(0.315, 1.55, -0.90);
    const bottleMat = std('#E6F5FA', { transparent: true, opacity: 0.78, roughness: 0.14 });
    const bottle = add(rightBagGroup, new THREE.CapsuleGeometry(0.036, 0.075, 10, 16), bottleMat, 0, 0, 0);
    bottle.scale.set(1.0, 1.0, 0.58);
    add(rightBagGroup, B(0.052, 0.042, 0.044), std('#FFFFFF', { roughness: 0.4 }), 0, 0.005, 0);
    add(rightBagGroup, B(0.053, 0.012, 0.045), std('#0284C7', { roughness: 0.4 }), 0, 0.020, 0);
    add(rightBagGroup, new THREE.CylinderGeometry(0.009, 0.009, 0.045, 12), bottleMat, 0, -0.075, 0);
    bedAnchor.add(rightBagGroup);

    if (scene.userData.requestRender) scene.userData.requestRender();
  }).catch(() => {});
}

/* ------------------------------------------------------------------ Sol Serum Askısı, Etiketli Serum Torbası, Damla Odası & İnfüzyon Pompası */
function buildIvPole(scene) {
  const g = new THREE.Group();
  // Komidinin önünü kapatmayacak şekilde yatağın sol yanına hizalı
  g.position.set(-0.74, 0, -0.06);

  const chrome = std('#CEDADF', { roughness: 0.22, metalness: 0.82 });
  const darkWheel = std('#1E293B', { roughness: 0.55, metalness: 0.2 });
  const collarBlue = std('#0284C7', { roughness: 0.35, metalness: 0.15 });
  const clearBagMat = new THREE.MeshStandardMaterial({
    color: '#DDF3FC',
    transparent: true,
    opacity: 0.68,
    roughness: 0.12,
    metalness: 0.05
  });

  // 5 kollu yıldız ayak + tekerlekler
  add(g, new THREE.CylinderGeometry(0.036, 0.042, 0.055, 18), darkWheel, 0, 0.045, 0);
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5;
    const arm = new THREE.Mesh(B(0.24, 0.020, 0.026), chrome);
    arm.position.set(Math.cos(a) * 0.12, 0.042, Math.sin(a) * 0.12);
    arm.rotation.y = -a;
    arm.castShadow = true;
    g.add(arm);

    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.016, 14), darkWheel);
    wheel.rotation.z = Math.PI / 2;
    wheel.rotation.y = -a;
    wheel.position.set(Math.cos(a) * 0.225, 0.018, Math.sin(a) * 0.225);
    g.add(wheel);
  }

  // Teleskopik paslanmaz çelik gövde + yükseklik ayar bileziği
  add(g, new THREE.CylinderGeometry(0.019, 0.021, 1.08, 18), chrome, 0, 0.56, 0);
  add(g, new THREE.CylinderGeometry(0.024, 0.024, 0.042, 18), collarBlue, 0, 1.10, 0);
  add(g, new THREE.CylinderGeometry(0.013, 0.013, 0.78, 16), chrome, 0, 1.49, 0);

  // Koç boynuzu çiftli serum kancası (sağ ve sol kıvrımlı kanca)
  const hookR = tube(
    [
      new THREE.Vector3(0, 1.86, 0),
      new THREE.Vector3(0.08, 1.91, 0),
      new THREE.Vector3(0.16, 1.89, 0),
      new THREE.Vector3(0.17, 1.84, 0)
    ],
    0.0055,
    chrome,
    20
  );
  const hookL = tube(
    [
      new THREE.Vector3(0, 1.86, 0),
      new THREE.Vector3(-0.08, 1.91, 0),
      new THREE.Vector3(-0.15, 1.89, 0),
      new THREE.Vector3(-0.16, 1.84, 0)
    ],
    0.0055,
    chrome,
    20
  );
  g.add(hookR, hookL);

  // 1000 mL %0.9 NaCl İzotonik Serum Torbası (baskılı medikal etiketli)
  const bagGroup = new THREE.Group();
  bagGroup.position.set(0.16, 1.70, 0);

  // Askı halkası
  const eyeRing = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.003, 8, 16), clearBagMat);
  eyeRing.position.set(0, 0.145, 0);
  bagGroup.add(eyeRing);

  // Yastık formlu şeffaf serum torbası
  const pouch = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.115, 12, 22), clearBagMat);
  pouch.scale.set(1.05, 1.0, 0.46);
  pouch.castShadow = true;
  bagGroup.add(pouch);

  // Torba içindeki sıvı seviyesi
  const fluidInside = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.051, 0.095, 10, 18),
    std('#9BE2FC', { transparent: true, opacity: 0.48, roughness: 0.1 })
  );
  fluidInside.scale.set(1.02, 0.88, 0.42);
  fluidInside.position.set(0, -0.01, 0);
  bagGroup.add(fluidInside);

  // Medikal serum etiketi (%0.9 NaCl 1000 mL + ml çizgileri)
  const labelTex = canvasTex(256, 320, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#0284C7';
    ctx.fillRect(14, 14, w - 28, 46);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.fillText('%0.9 NaCl İZOTONİK', 26, 44);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 28px system-ui, sans-serif';
    ctx.fillText('1000 mL', 28, 92);
    ctx.fillStyle = '#DC2626';
    ctx.font = '600 16px system-ui, sans-serif';
    ctx.fillText('STERİL · İ.V. İNFÜZYON', 28, 118);

    ctx.strokeStyle = '#64748B';
    ctx.fillStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.font = '600 15px system-ui, sans-serif';
    [200, 400, 600, 800].forEach((ml, idx) => {
      const y = 148 + idx * 36;
      ctx.beginPath();
      ctx.moveTo(28, y);
      ctx.lineTo(95, y);
      ctx.stroke();
      ctx.fillText(`${ml} ml`, 104, y + 5);
    });
  });
  const labelPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.078, 0.105),
    new THREE.MeshBasicMaterial({ map: labelTex, transparent: true })
  );
  labelPlane.position.set(0, 0.005, 0.027);
  bagGroup.add(labelPlane);

  // Torba alt çıkış portları (ana set portu + mavi ilaç enjeksiyon portu)
  add(bagGroup, new THREE.CylinderGeometry(0.006, 0.006, 0.028, 10), clearBagMat, 0, -0.122, 0);
  add(bagGroup, new THREE.CylinderGeometry(0.005, 0.005, 0.024, 10), collarBlue, -0.022, -0.118, 0);

  // Şeffaf Damla Odası (Drip Chamber - yarısı sıvı dolu + canlı damlayan serum damlası)
  add(bagGroup, new THREE.CylinderGeometry(0.011, 0.011, 0.062, 16), clearBagMat, 0, -0.165, 0);
  add(
    bagGroup,
    new THREE.CylinderGeometry(0.0095, 0.0095, 0.028, 14),
    std('#67D1FA', { transparent: true, opacity: 0.78, roughness: 0.1 }),
    0,
    -0.180,
    0,
    false
  );
  const dripDrop = add(
    bagGroup,
    new THREE.SphereGeometry(0.0032, 8, 8),
    std('#BAE6FD', { transparent: true, opacity: 0.9, roughness: 0.08 }),
    0,
    -0.148,
    0,
    false
  );
  dripDrop.scale.set(0.8, 1.4, 0.8);
  scene.userData.dripDrop = dripDrop;
  // Yeşil tekerlekli akış ayar klempi (roller clamp)
  add(bagGroup, B(0.016, 0.028, 0.014), std('#10B981', { roughness: 0.35 }), 0, -0.228, 0);

  g.add(bagGroup);

  // Volümetrik İnfüzyon Pompası (dijital ekranlı)
  const pump = new THREE.Group();
  pump.position.set(0.03, 1.18, 0.03);
  add(pump, B(0.155, 0.22, 0.125), std('#F1F6F8', { roughness: 0.38 }), 0, 0, 0);
  add(pump, B(0.145, 0.20, 0.015), std('#334155', { roughness: 0.3, metalness: 0.2 }), 0, 0, 0.060);

  const pumpScreenTex = canvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = '#071E26';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#38BDF8';
    ctx.font = '700 18px system-ui, sans-serif';
    ctx.fillText('İNFÜZYON HIZI', 16, 28);
    ctx.fillStyle = '#4ADE80';
    ctx.font = '700 46px system-ui, sans-serif';
    ctx.fillText('125', 16, 82);
    ctx.font = '600 20px system-ui, sans-serif';
    ctx.fillText('mL/sa', 112, 80);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 16px system-ui, sans-serif';
    ctx.fillText('VTBI: 850 mL · %0.9 NaCl', 16, 128);
  });
  const pumpScr = new THREE.Mesh(
    new THREE.PlaneGeometry(0.122, 0.078),
    new THREE.MeshBasicMaterial({ map: pumpScreenTex })
  );
  pumpScr.position.set(0, 0.036, 0.069);
  pump.add(pumpScr);

  // Çalışıyor LED'i ve tuş takımı
  add(pump, B(0.028, 0.010, 0.01), new THREE.MeshBasicMaterial({ color: '#4ADE80' }), 0.042, 0.088, 0.068, false);
  [-0.038, -0.012, 0.014, 0.040].forEach(bx => {
    add(pump, B(0.018, 0.016, 0.008), collarBlue, bx, -0.036, 0.068, false);
  });
  g.add(pump);

  scene.add(g);
}

/* ------------------------------------------------------------------ Şeffaf Oksijen Maskesi (Hudson / Venturi Tipi) */
function buildMask() {
  const g = new THREE.Group();
  const clearVinyl = new THREE.MeshStandardMaterial({
    color: '#D8F5EC',
    transparent: true,
    opacity: 0.38,
    roughness: 0.15,
    metalness: 0.05,
    depthWrite: false
  });
  const greenRim = std('#269B78', { transparent: true, opacity: 0.78, roughness: 0.35 });

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.068, 22, 1, true), clearVinyl);
  cone.rotation.x = Math.PI / 2;
  cone.scale.set(0.88, 1.0, 1.12);
  g.add(cone);

  const seal = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0055, 10, 24), greenRim);
  seal.scale.set(0.86, 1.08, 1);
  seal.position.set(0, 0, -0.025);
  g.add(seal);

  const port = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.010, 0.036, 14), greenRim);
  port.position.set(0, -0.024, 0.030);
  port.rotation.x = 0.65;
  g.add(port);

  return g;
}

/* ------------------------------------------------------------------ 3D GLB Hasta Modeli + Organik Yorgan + Klinik Bağlantılar */
function buildPatient(c, rr = 16, onGlbReady = null) {
  const p = c.patient || { age: 40, sex: 'E' };
  const look = c.look || {};
  const child = p.age < 16;

  const root = new THREE.Group();
  const patientScale = child ? 0.76 : 0.90;
  root.position.set(0, child ? 0.84 : 0.86, child ? -0.08 : -0.04);
  root.scale.setScalar(patientScale);

  // Nefes alma hareketi için gövde/model taşıyıcı grup
  const modelHolder = new THREE.Group();
  root.add(modelHolder);

  // Hastanın bacaklarının ve ayaklarının üzerini doğal kumaş kıvrımlarıyla örten 3B yorgan
  const sculptedDuvet = buildSculptedDuvet();
  root.add(sculptedDuvet);

  // Klinik bağlantı noktaları (POSTURE_MAPPER ile milimetrik hizalı)
  const chestPos = POSTURE_MAPPER.mapPoint(0.06, 1.34, 0.135);
  const handLPos = POSTURE_MAPPER.mapPoint(-0.29, 0.86, 0.045);
  const handRPos = POSTURE_MAPPER.mapPoint(0.29, 0.86, 0.045);
  const nosePos = POSTURE_MAPPER.mapPoint(0, 1.70, 0.13);
  const browPos = POSTURE_MAPPER.mapPoint(0, 1.79, 0.12);

  const chest = new THREE.Group();
  chest.position.set(chestPos.x, chestPos.y, chestPos.z);
  modelHolder.add(chest);

  const handL = new THREE.Group();
  handL.position.set(handLPos.x, handLPos.y, handLPos.z);
  modelHolder.add(handL);

  // Sol el sırtında pembe 20G IV branül + şeffaf Tegaderm + kelebek kanatlar + 3 yollu musluk
  const ivHub = new THREE.Group();
  add(ivHub, B(0.036, 0.0025, 0.040), std('#FFFFFF', { transparent: true, opacity: 0.48, roughness: 0.2 }), 0, 0.007, 0, false);
  add(ivHub, B(0.026, 0.004, 0.010), std('#F472B6', { roughness: 0.35 }), 0, 0.009, 0.002);
  const cannulaBody = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0042, 0.024, 12), std('#EC4899', { roughness: 0.32 }));
  cannulaBody.rotation.x = Math.PI / 2;
  cannulaBody.position.set(0, 0.010, -0.004);
  ivHub.add(cannulaBody);
  add(ivHub, new THREE.CylinderGeometry(0.005, 0.005, 0.012, 10), std('#F8FAFC', { roughness: 0.3 }), 0, 0.014, -0.014);
  handL.add(ivHub);

  const handR = new THREE.Group();
  handR.position.set(handRPos.x, handRPos.y, handRPos.z);
  modelHolder.add(handR);

  // Sağ el üzerinde kırmızı LED'li SpO₂ pulse oksimetre parmak probu
  const spoClip = new THREE.Group();
  add(spoClip, B(0.022, 0.016, 0.034), std('#E2E8F0', { roughness: 0.35 }), 0, 0.006, 0);
  const redGlow = new THREE.Mesh(
    new THREE.SphereGeometry(0.006, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#FF2E2E' })
  );
  redGlow.position.set(0, 0.014, 0.006);
  spoClip.add(redGlow);
  handR.add(spoClip);

  // Oksijen maskesi
  let mask = null;
  if (look.mask) {
    mask = buildMask();
    mask.position.set(nosePos.x, nosePos.y, nosePos.z);
    mask.rotation.x = -(Math.PI / 2 - nosePos.theta);
    modelHolder.add(mask);
  }

  // Diaforez / ter damlaları
  const drops = [];
  if (look.sweat) {
    const dropMat = std('#9CE0F8', { roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.86 });
    const dropGeo = new THREE.SphereGeometry(0.0085, 10, 10);
    [-0.045, 0.0, 0.045].forEach((dx, i) => {
      const d = add(modelHolder, dropGeo, dropMat, browPos.x + dx, browPos.y - i * 0.008, browPos.z + 0.01, false);
      d.scale.set(0.85, 1.35, 0.7);
      drops.push({ mesh: d, baseY: d.position.y, phase: i * 1.9 });
    });
  }

  // Demografiye (yaş ve cinsiyete) uygun gerçek 3D .glb hasta modelini yükle
  const glbUrl = selectPatientGlbUrl(c);
  let disposed = false;
  const breathDeformTargets = [];
  loadGlbModel(glbUrl, { deformToBed: true }).then(glbPatient => {
    if (disposed) return;
    // Her hasta örneği için göğüs kafesi nefes deformasyonuna uygun klonlanmış geometri hazırla
    glbPatient.traverse(ch => {
      if (ch.isMesh && ch.geometry && ch.geometry.userData.breathProfile) {
        const bp = ch.geometry.userData.breathProfile;
        const clonedGeo = ch.geometry.clone();
        delete clonedGeo.userData.sharedGlbAsset;
        ch.geometry = clonedGeo;
        breathDeformTargets.push({
          posAttr: clonedGeo.getAttribute('position'),
          basePos: bp.basePos,
          weights: bp.weights,
          dirY: bp.dirY,
          dirZ: bp.dirZ
        });
      }
    });
    modelHolder.add(glbPatient);
    if (typeof onGlbReady === 'function') onGlbReady();
  }).catch(err => {
    console.warn('GLB hasta modeli yüklenemedi:', glbUrl, err);
  });

  const omega = (Math.max(8, Math.min(40, rr)) / 60) * Math.PI * 2;
  const amp = rr > 22 ? 0.022 : 0.014;
  const chestCos = Math.cos(chestPos.theta);
  const chestSin = Math.sin(chestPos.theta);
  function update(t) {
    // Fizyolojik solunum eğrisi (yumuşak inspiryum + ekspiryum)
    const rawSin = (Math.sin(t * omega) + 1) * 0.5;
    const b = rawSin * rawSin * (3 - 2 * rawSin);
    const disp = b * amp;

    // Tüm vücudu (baş, kollar, bacaklar) hareket ettirmek yerine SADECE göğüs kafesi ön duvarını yükselt/indir
    for (const tgt of breathDeformTargets) {
      const arr = tgt.posAttr.array;
      const base = tgt.basePos;
      const wArr = tgt.weights;
      const dY = tgt.dirY;
      const dZ = tgt.dirZ;
      for (let i = 0, n = wArr.length; i < n; i++) {
        const w = wArr[i];
        if (w > 0) {
          const idx = i * 3;
          const d = disp * w;
          arr[idx + 1] = base[idx + 1] + d * dY[i];
          arr[idx + 2] = base[idx + 2] + d * dZ[i];
        }
      }
      tgt.posAttr.needsUpdate = true;
    }

    // Göğüs üzerindeki EKG elektrotları da göğüs kafesiyle birlikte doğal yükselir
    chest.position.set(
      chestPos.x,
      chestPos.y + disp * 0.72 * chestCos,
      chestPos.z + disp * 0.72 * chestSin
    );

    for (const d of drops) {
      const cyc = (t * 0.65 + d.phase) % 1;
      d.mesh.position.y = d.baseY - cyc * 0.032;
    }
  }

  function dispose() {
    disposed = true;
  }

  return { root, chest, handL, handR, mask, update, dispose };
}

/* ------------------------------------------------------------------ Sahne Kurulumu */
export function createScene(host) {
  const container = host;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  // Telefonda 1.5 kat çözünürlük yeter: 3 katlık ekranlarda çizim yükünü yarıdan fazla azaltır.
  const phone = window.matchMedia('(max-width: 860px)').matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#BFD2D4');
  scene.fog = new THREE.Fog('#BFD2D4', 7.0, 14.5);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
  const target = new THREE.Vector3(0, 1.05, -0.2);

  // Klinik aydınlatma (pencere gün ışığı + tavan dolgu + yatak başı sıcak okuma ışığı)
  scene.add(new THREE.HemisphereLight('#F4FBFF', '#B6C4C4', 1.38));
  const sun = new THREE.DirectionalLight('#FFFFFF', 2.2);
  sun.position.set(-3.5, 4.5, 3.5);
  sun.target.position.set(0, 0.8, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -3.4, right: 3.4, top: 3.4, bottom: -3.4, near: 1, far: 14 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  const fill = new THREE.DirectionalLight('#DCEBFF', 0.85);
  fill.position.set(3.5, 2.6, 4);
  scene.add(fill);

  const headLight = new THREE.PointLight('#FFF6E5', 0.6, 3.4);
  headLight.position.set(0, 1.75, -1.25);
  scene.add(headLight);

  // Monitör: odadaki ekran gerçekçi 2 kanallı (EKG Lead II + SpO2 Pleth) multiparametre monitörü gösterir
  const TEX_W = 768;
  const TEX_H = 480;
  const monCanvas = document.createElement('canvas');
  monCanvas.width = TEX_W;
  monCanvas.height = TEX_H;
  const monTex = new THREE.CanvasTexture(monCanvas);
  monTex.colorSpace = THREE.SRGBColorSpace;
  monTex.anisotropy = 4;
  let tiles = [];
  const ecg = new Ecg(monCanvas, {
    rate: 72,
    theme: 'green',
    grid: true,
    pleth: true,
    showCal: true,
    active: false,
    scale: 1.85,
    speed: 78,
    waveWidth: 155,
    flowSpeed: 0,
    region: () => ({ x: 16, y: 14, w: TEX_W - 32, h: TEX_H * 0.60 }),
    onFrame: () => { monTex.needsUpdate = true; },
    overlay: (ctx, W, H, self) => {
      const isRed = self.theme === 'red';
      const isYellow = self.theme === 'yellow';
      const leadCol = isRed ? '#FF3B4E' : isYellow ? '#FBBF24' : '#4ADE80';
      ctx.font = '700 20px system-ui, sans-serif';
      ctx.fillStyle = leadCol;
      ctx.fillText('II', 24, 36);
      ctx.font = '500 15px system-ui, sans-serif';
      ctx.fillStyle = isRed
        ? 'rgba(255, 165, 175, 0.78)'
        : isYellow
          ? 'rgba(253, 224, 71, 0.78)'
          : 'rgba(134, 244, 216, 0.72)';
      ctx.fillText('10 mm/mV · 25 mm/s', 48, 35);
      ctx.fillStyle = isRed ? '#FF5263' : isYellow ? '#FBBF24' : '#4ADE80';
      ctx.font = '700 15px system-ui, sans-serif';
      const rhythmText = self.st
        ? '⚠ ST ELEVASYONU'
        : isRed
          ? (self.rate < 50 ? '⚠ CİDDİ BRADİKARDİ' : self.rate >= 130 ? '⚠ CİDDİ TAŞİKARDİ' : '⚠ KRİTİK ALARM')
          : isYellow
            ? (self.rate < 60 ? '⚡ SİNÜS BRADİKARDİSİ' : self.rate > 100 ? '⚡ SİNÜS TAŞİKARDİSİ' : '⚡ VİTAL UYARI')
            : 'NORMAL SİNÜS RİTMİ';
      ctx.textAlign = 'right';
      ctx.fillText(rhythmText, TEX_W - 22, 35);
      ctx.textAlign = 'left';

      ctx.font = '700 16px system-ui, sans-serif';
      ctx.fillStyle = '#38BDF8';
      ctx.fillText('PLETH (SpO₂)', 24, TEX_H * 0.45);

      const y0 = TEX_H * 0.64;
      const gap = 10;
      const w = (TEX_W - 32 - gap * 3) / 4;
      tiles.forEach((tl, i) => {
        const x = 16 + i * (w + gap);
        const isHrTile = i === 0;
        const sev = isHrTile ? (isRed ? 'red' : isYellow ? 'yellow' : (tl.sev || 'normal')) : (tl.sev || (tl.alert ? 'yellow' : 'normal'));
        ctx.fillStyle = sev === 'red'
          ? 'rgba(239, 68, 68, 0.16)'
          : sev === 'yellow'
            ? 'rgba(245, 158, 11, 0.14)'
            : 'rgba(255, 255, 255, 0.06)';
        ctx.fillRect(x, y0, w, TEX_H - y0 - 14);
        ctx.strokeStyle = sev === 'red'
          ? 'rgba(248, 113, 113, 0.60)'
          : sev === 'yellow'
            ? 'rgba(251, 191, 36, 0.52)'
            : 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x, y0, w, TEX_H - y0 - 14);

        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = '600 19px system-ui, sans-serif';
        ctx.fillText(tl.label, x + 12, y0 + 28);

        ctx.fillStyle = isHrTile ? leadCol : (sev === 'red' ? '#FF6B78' : sev === 'yellow' ? '#FBBF24' : tl.color);
        let fs = 54;
        ctx.font = '700 ' + fs + 'px system-ui, sans-serif';
        while (fs > 24 && ctx.measureText(tl.value).width > w - 24) {
          fs -= 2;
          ctx.font = '700 ' + fs + 'px system-ui, sans-serif';
        }
        ctx.fillText(tl.value, x + 12, y0 + 96);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.font = '500 17px system-ui, sans-serif';
        ctx.fillText(tl.unit, x + 12, y0 + 126);
      });
    }
  });

  let patient = null;
  let extras = [];
  const cableM = std('#243038', { roughness: 0.48, metalness: 0.12 });
  const spoCableM = std('#2563EB', { roughness: 0.42 });
  const ivM = new THREE.MeshStandardMaterial({
    color: '#D8F1FA',
    transparent: true,
    opacity: 0.84,
    roughness: 0.14,
    metalness: 0.05
  });

  let baseCamPos = new THREE.Vector3(0, 1.85, 5.4);
  const curCamPos = new THREE.Vector3(0, 1.85, 5.4);
  const curLookAt = new THREE.Vector3(0, 1.16, 0);
  const focusCamPos = new THREE.Vector3();
  const focusLookAt = new THREE.Vector3();
  let examFocusUntil = 0;
  let examPainfulUntil = 0;

  // Fizik muayene sırasında hastanın ilgili anatomik bölgesinde parlayan 3B klinik odak halkası
  const examRingGroup = new THREE.Group();
  examRingGroup.visible = false;
  const ringMatOuter = new THREE.MeshBasicMaterial({ color: '#38BDF8', transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthTest: false });
  const ringMatInner = new THREE.MeshBasicMaterial({ color: '#5EEAC4', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthTest: false });
  const ringOuter = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.145, 36), ringMatOuter);
  const ringInner = new THREE.Mesh(new THREE.CircleGeometry(0.105, 36), ringMatInner);
  ringOuter.rotation.x = -Math.PI / 2;
  ringInner.rotation.x = -Math.PI / 2;
  ringOuter.renderOrder = 20;
  ringInner.renderOrder = 19;
  examRingGroup.add(ringOuter, ringInner);
  scene.add(examRingGroup);

  // Sadece gerçekten hastanın yakınına gelmeyi gerektiren fizik muayenelerde (stetoskop, yakın palpasyon, göz/ağız/ense) kamera yaklaşır.
  // Her satırın odak noktası ayakta duran model uzayında [x, boy, ön] olarak verilir (+x hastanın solu) ve
  // POSTURE_MAPPER ile yataktaki gerçek konumuna çevrilir; böylece çocuk/yetişkin ölçeğinde de doğru yere düşer.
  const EXAM_LANDMARKS = {
    bb_konjonktiva: [0, 1.715, 0.10], bb_pupil: [0, 1.715, 0.10],
    bb_agiz: [0, 1.655, 0.10], bb_orofarenks: [0, 1.655, 0.10],
    bb_boyun: [0, 1.55, 0.05], sn_meninks: [0, 1.55, 0.05],
    td_palp: [0, 1.535, 0.06], td_osk: [0, 1.535, 0.06],
    kl_karotis: [0.045, 1.555, 0.05],
    kl_aort: [-0.04, 1.415, 0.14], kl_pulmoner: [0.04, 1.415, 0.14],
    kl_trikuspit: [0.015, 1.29, 0.15], kl_mitral: [0.085, 1.285, 0.14], kl_palp: [0.085, 1.285, 0.14],
    gg_perk: [0, 1.36, 0.15], gg_osk: [0, 1.36, 0.15],
    bt_osk: [0, 1.07, 0.15], bt_perk_asit: [0, 1.07, 0.15], bt_yuzeyel: [0, 1.07, 0.15], bt_derin: [0, 1.07, 0.15],
    bt_perk_kc: [-0.09, 1.25, 0.14], bt_murphy: [-0.08, 1.19, 0.14],
    bt_mcburney: [-0.085, 0.99, 0.13],
    bt_kva: [-0.15, 1.17, 0.02],
    ug_ureter: [0, 0.93, 0.12],
    ki_homans: [0.17, 0.33, 0.04]
  };
  const CLOSE_EXAM_ROWS = new Set(Object.keys(EXAM_LANDMARKS));
  const examRay = new THREE.Raycaster();
  const examRayOrigin = new THREE.Vector3();
  const examRayDir = new THREE.Vector3();

  function focusExamRegion(rowId = '', isPainful = false) {
    if (mode !== 'game') return;
    const id = String(rowId || '');
    const now = performance.now();

    // Hassasiyet varsa hafif tepki ver, hassasiyet yoksa hasta kesinlikle sağa sola oynamasın
    if (isPainful) {
      examPainfulUntil = now + 1400;
    } else {
      examPainfulUntil = 0;
      if (patient && patient.root) patient.root.rotation.z = 0;
    }

    // Kameranın hastaya yaklaşması gerekmiyorsa olduğu yerde kalsın
    const lm = EXAM_LANDMARKS[id];
    if (!lm || !patient || !patient.root) {
      return;
    }

    const mp = POSTURE_MAPPER.mapPoint(lm[0], lm[1], lm[2]);
    const sc = patient.root.scale.x;
    let fx = patient.root.position.x + mp.x * sc;
    let fy = patient.root.position.y + mp.y * sc;
    let fz = patient.root.position.z + mp.z * sc;
    const ny = Math.cos(mp.theta);
    const nz = Math.sin(mp.theta);

    // Halkayı tahmini noktaya değil, o noktanın tam üstündeki gerçek vücut (ya da yorgan) yüzeyine oturt
    patient.root.rotation.z = 0;
    patient.root.updateMatrixWorld(true);
    examRayOrigin.set(fx, fy + ny * 0.5, fz + nz * 0.5);
    examRayDir.set(0, -ny, -nz);
    examRay.set(examRayOrigin, examRayDir);
    examRay.far = 0.9;
    const hits = examRay.intersectObject(patient.root, true);
    if (hits.length) {
      fx = hits[0].point.x; fy = hits[0].point.y; fz = hits[0].point.z;
    }

    focusLookAt.set(fx, fy, fz);
    focusCamPos.set(fx * 0.6 + 0.15, fy + 0.85, fz + 2.0);
    examRingGroup.position.set(fx, fy + ny * 0.02, fz + nz * 0.02);
    examRingGroup.rotation.set(mp.theta, 0, 0);
    ringMatOuter.color.set(isPainful ? '#FB7185' : '#38BDF8');
    ringMatInner.color.set(isPainful ? '#F43F5E' : '#5EEAC4');
    examRingGroup.visible = true;
    examFocusUntil = now + 2400;
  }

  function renderOnce() {
    const now = performance.now();
    const elapsed = (now - t0) / 1000;
    if (patient) {
      patient.update(elapsed);
      if (now < examPainfulUntil) {
        const wince = Math.sin((examPainfulUntil - now) * 0.024) * 0.026;
        patient.root.rotation.z = wince;
      } else if (patient.root.rotation.z !== 0) {
        patient.root.rotation.z = 0;
      }
    }
    if (scene.userData.dripDrop) {
      const dPhase = (elapsed * 1.15) % 1;
      scene.userData.dripDrop.position.y = -0.145 - (dPhase * dPhase) * 0.028;
    }
    if (now < examFocusUntil && mode === 'game') {
      curCamPos.lerp(focusCamPos, 0.09);
      curLookAt.lerp(focusLookAt, 0.11);
      const pulse = 1 + Math.sin(elapsed * 8.5) * 0.14;
      examRingGroup.scale.set(pulse * 0.6, 1, pulse * 0.6);
      ringMatOuter.opacity = 0.72;
      ringMatInner.opacity = 0.30;
    } else {
      examRingGroup.visible = false;
      curCamPos.lerp(baseCamPos, 0.10);
      curLookAt.lerp(target, 0.12);
    }
    camera.position.copy(curCamPos);
    camera.lookAt(curLookAt);
    monTex.needsUpdate = true;
    renderer.render(scene, camera);
  }
  scene.userData.requestRender = renderOnce;

  const monitorMount = buildRoom(scene, monTex);
  buildBed(scene);
  buildIvPole(scene);

  function clearPatient() {
    if (patient) {
      if (patient.dispose) patient.dispose();
      scene.remove(patient.root);
      disposeTree(patient.root);
    }
    extras.forEach(e => { scene.remove(e); disposeTree(e); });
    extras = [];
    patient = null;
  }

  let curHr = 72;
  let themeOverride = '';
  let lastCase = null;
  let bpMeasured = false;
  function inferClinicalTheme(c, stFlag) {
    if (mode === 'lobby') return 'green';
    const hrVal = Number(c ? c.hr : curHr) || 72;
    if (stFlag || hrVal >= 130 || hrVal < 50) return 'red';
    const spoV = c && (c.vitals || []).find(v => v.label === 'SpO₂');
    const spoNum = spoV ? Number(String(spoV.value).replace(',', '.')) : 98;
    if (spoNum < 90) return 'red';
    if (hrVal > 100 || hrVal < 60 || spoNum <= 94) return 'yellow';
    return 'green';
  }
  function setTheme(theme) {
    themeOverride = (theme === 'red' || theme === 'yellow' || theme === 'green') ? theme : '';
    const effective = themeOverride || inferClinicalTheme(lastCase, ecg.st);
    ecg.setTheme(effective);
    monTex.needsUpdate = true;
  }
  function setSt(on) {
    ecg.set(curHr, !!on);
    const effective = themeOverride || inferClinicalTheme(lastCase, !!on);
    ecg.setTheme(effective);
    monTex.needsUpdate = true;
  }
  function updateMonitorTiles(c, showBp) {
    if (!c) return;
    const find = l => (c.vitals || []).find(v => v.label === l) || { value: '–', unit: '', flag: 'normal' };
    const spo = find('SpO₂');
    const bp = find('Tansiyon');
    const rrV = find('Solunum');
    const spoNum = Number(String(spo.value).replace(',', '.')) || 98;
    const rrNum = Number(String(rrV.value).replace(',', '.')) || 16;
    const bpParts = String(bp.value || '').split('/').map(Number);
    const sys = bpParts[0] || 120;
    const hrSev = (c.hr >= 130 || c.hr < 50) ? 'red' : (c.hr > 100 || c.hr < 60) ? 'yellow' : 'normal';
    const spoSev = spoNum < 90 ? 'red' : spoNum <= 94 ? 'yellow' : 'normal';
    const bpSev = !showBp ? 'normal' : (sys < 90 || sys >= 180) ? 'red' : (bp.flag !== 'normal' ? 'yellow' : 'normal');
    const rrSev = (rrNum >= 30 || rrNum <= 8) ? 'red' : (rrV.flag !== 'normal' ? 'yellow' : 'normal');
    tiles = [
      { label: 'Nabız', value: String(c.hr), unit: '/dk', color: '#4ADE80', sev: hrSev, alert: hrSev !== 'normal' },
      { label: 'SpO₂', value: String(spo.value), unit: '%', color: '#38BDF8', sev: spoSev, alert: spoSev !== 'normal' },
      {
        label: 'Tansiyon',
        value: showBp ? String(bp.value) : '— / —',
        unit: showBp ? 'mmHg' : 'Ölçülmedi',
        color: '#FFE17A',
        sev: bpSev,
        alert: bpSev !== 'normal'
      },
      { label: 'Solunum', value: String(rrV.value), unit: '/dk', color: '#FFB36B', sev: rrSev, alert: rrSev !== 'normal' }
    ];
    monTex.needsUpdate = true;
  }
  function setBpMeasured(measured = true) {
    bpMeasured = !!measured;
    if (lastCase) updateMonitorTiles(lastCase, bpMeasured || mode === 'lobby');
  }

  function setCase(c) {
    clearPatient();
    lastCase = c;
    bpMeasured = (mode === 'lobby');
    const find = l => (c.vitals || []).find(v => v.label === l) || { value: '–', unit: '', flag: 'normal' };
    const rrV = find('Solunum');
    updateMonitorTiles(c, bpMeasured);
    curHr = c.hr;
    ecg.set(c.hr, false);
    const effective = themeOverride || inferClinicalTheme(c, false);
    ecg.setTheme(effective);

    const rr = parseFloat(String(rrV.value).replace(',', '.')) || 16;
    patient = buildPatient(c, rr, () => renderOnce());
    scene.add(patient.root);
    scene.updateMatrixWorld(true);

    // Serum İnfüzyon Hattı (askıdaki damla odası -> pompa -> hastanın sol el sırtındaki branül)
    const ivUpper = tube(
      [
        new THREE.Vector3(-0.58, 1.47, -0.06),
        new THREE.Vector3(-0.62, 1.38, -0.05),
        new THREE.Vector3(-0.71, 1.28, -0.03)
      ],
      0.0038,
      ivM,
      24
    );
    scene.add(ivUpper);
    extras.push(ivUpper);

    const vL = new THREE.Vector3();
    patient.handL.getWorldPosition(vL);
    const ivLower = tube(
      [
        new THREE.Vector3(-0.71, 1.07, -0.03),
        new THREE.Vector3(-0.66, 0.86, 0.06),
        new THREE.Vector3(-0.50, 0.89, 0.15),
        new THREE.Vector3(vL.x - 0.06, vL.y + 0.015, vL.z - 0.04),
        new THREE.Vector3(vL.x, vL.y + 0.012, vL.z - 0.014)
      ],
      0.0038,
      ivM,
      44
    );
    scene.add(ivLower);
    extras.push(ivLower);

    renderOnce();
  }

  let mode = 'game';
  function fit() {
    const a = camera.aspect;
    const base = mode === 'lobby' ? 4.7 : 5.4;
    const dist = a >= 1.5 ? base : base * (1 + (1.5 - a) * 0.5);
    const shift = mode === 'lobby' && a >= 1.2 ? 0.13 * a * 0.5735 * dist : 0;
    target.set(-shift, mode === 'lobby' ? 1.12 : 1.16, 0);
    baseCamPos.set(-shift + 0.9 * (dist / base), mode === 'lobby' ? 1.75 : 1.85, dist);
    if (performance.now() >= examFocusUntil) {
      curCamPos.copy(baseCamPos);
      curLookAt.copy(target);
    }
    camera.position.copy(curCamPos);
    camera.lookAt(curLookAt);
    camera.updateProjectionMatrix();
  }
  function setMode(m) {
    if (mode === m) return;
    mode = m;
    fit();
    renderOnce();
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    fit();
    renderOnce();
  }

  let raf = 0;
  let running = false;
  // Oda ekrandan kaydırılıp çıkınca (telefonda maç ekranı) çizimi durdur.
  let onScreen = true;
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen && running) renderOnce();
    }).observe(container);
  }
  const t0 = performance.now();
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!onScreen) return;
    if (mode === 'lobby' && performance.now() >= examFocusUntil) {
      const elapsed = (performance.now() - t0) * 0.001;
      camera.position.set(
        baseCamPos.x + Math.sin(elapsed * 0.34) * 0.16,
        baseCamPos.y + Math.cos(elapsed * 0.24) * 0.035,
        baseCamPos.z + Math.sin(elapsed * 0.19) * 0.06
      );
      camera.lookAt(curLookAt);
    }
    renderOnce();
  }
  function start() {
    if (running) return;
    running = true;
    ecg.active = true;
    resize();
    if (!reducedMotion) raf = requestAnimationFrame(frame);
    else renderOnce();
  }
  function stop() {
    running = false;
    ecg.active = false;
    cancelAnimationFrame(raf);
  }

  new ResizeObserver(resize).observe(container);
  resize();

  return { setCase, setSt, setTheme, setBpMeasured, focusExamRegion, setMode, start, stop, resize, monitorMount };
}
