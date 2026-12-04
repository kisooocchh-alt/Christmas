import * as THREE from './vendor/three.module.js';
import { CONFIG, TAROT } from './config.js';

/* =================================================================
   Backend (Supabase RPC)
   ================================================================= */
const connected = Boolean(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_KEY);
const demo = !connected && new URLSearchParams(location.search).has('demo');

async function rpc(fn, args = {}) {
  if (demo) return demoRpc(fn, args);
  const headers = { apikey: CONFIG.SUPABASE_KEY, 'Content-Type': 'application/json' };
  if (CONFIG.SUPABASE_KEY.startsWith('eyJ')) headers.Authorization = `Bearer ${CONFIG.SUPABASE_KEY}`;
  const res = await fetch(`${CONFIG.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers, body: JSON.stringify(args),
  });
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).message; } catch { /* ignore */ }
    throw new Error(msg || `Server error (${res.status})`);
  }
  return res.json();
}

// Local preview only (?demo with no Supabase configured). Password is "demo".
const demoState = {
  confirmed: new URLSearchParams(location.search).has('all') ? TAROT.slice(0, 28) : ['The Star', 'The Sun', 'Ace of Cups'],
  views: [],
  invitation: {
    enabled: true,
    title: 'Christmas Party Invitation 🎄',
    body: 'Come celebrate Christmas with us! Drinks, snacks, and good vibes.',
    event_date: 'Dec 25, 7:00 PM',
    event_location: "Kinson's Place",
    accept_label: "I'll be there! 🎄",
    decline_label: "Sorry, can't make it",
  },
  rsvps: {},
  people: TAROT.slice(0, 28).map((t, i) => ({
    name: `Person ${i + 1}`,
    tarot: t,
    letter: `Dear Person ${i + 1},\n\nThis is a preview letter. The real one comes from the database.\n\nMerry Christmas!`,
    sort_order: i + 1,
  })),
};
function demoRpc(fn, a) {
  const ok = a.p_pass === 'demo';
  const isAdmin = (a.p_name || '').trim().toLowerCase() === 'kinson';
  const name = (a.p_name || '').trim();
  const found = demoState.people.find(p => p.name.toLowerCase() === name.toLowerCase());
  const tarot = found?.tarot || TAROT[Math.abs([...name].reduce((h, c) => h * 31 + c.charCodeAt(0), 7)) % TAROT.length];
  if (fn === 'confirmed_snowmen') return [...demoState.confirmed];
  if (fn === 'scene_snowmen') return { confirmed: [...demoState.confirmed], total: demoState.people.length };
  if (!ok) return { ok: false };
  if (fn === 'open_letter') {
    if (isAdmin) return { ok: true, admin: true, name: 'Kinson' };
    demoState.views.push({ name: found?.name || name, ip: '203.0.113.7', user_agent: navigator.userAgent, viewed_at: new Date().toISOString() });
    return {
      ok: true, admin: false, name: found?.name || name, tarot, confirmed: demoState.confirmed.includes(tarot),
      letter: found?.letter || `Dear ${name},\n\nThis is a preview letter. The real one comes from the database.\n\nMerry Christmas!`,
      invitation: { ...demoState.invitation },
      rsvp: demoState.rsvps[found?.name || name] || null,
    };
  }
  if (fn === 'confirm_letter') { if (!demoState.confirmed.includes(tarot)) demoState.confirmed.push(tarot); return { ok: true, tarot }; }
  if (fn === 'respond_invitation') {
    const key = found?.name || name;
    demoState.rsvps[key] = { status: a.p_status, note: a.p_note || null, responded_at: new Date().toISOString() };
    return { ok: true, ...demoState.rsvps[key] };
  }
  if (fn === 'admin_save_invitation') {
    if (!isAdmin) return { ok: false };
    Object.assign(demoState.invitation, {
      enabled: a.p_enabled, title: a.p_title, body: a.p_body,
      event_date: a.p_event_date, event_location: a.p_event_location,
      accept_label: a.p_accept_label, decline_label: a.p_decline_label,
    });
    return { ok: true, invitation: { ...demoState.invitation } };
  }
  if (fn === 'admin_upsert_recipient') {
    if (!isAdmin) return { ok: false };
    if (a.p_original_name) {
      const p = demoState.people.find(x => x.name === a.p_original_name);
      if (p) { p.name = a.p_recipient_name; p.tarot = a.p_tarot; p.letter = a.p_letter; }
    } else {
      demoState.people.push({ name: a.p_recipient_name, tarot: a.p_tarot, letter: a.p_letter, sort_order: demoState.people.length + 1 });
    }
    return { ok: true, name: a.p_recipient_name };
  }
  if (fn === 'admin_delete_recipient') {
    if (!isAdmin) return { ok: false };
    demoState.people = demoState.people.filter(x => x.name !== a.p_recipient_name);
    return { ok: true };
  }
  if (fn === 'admin_report') {
    return {
      ok: isAdmin, failed_logins_7d: 2, log: [...demoState.views].reverse(),
      invitation: { ...demoState.invitation },
      people: demoState.people.map((p, i) => ({
        name: p.name, tarot: p.tarot, letter: p.letter, views: i % 3 ? 0 : 2,
        first_viewed: i % 3 ? null : new Date(Date.now() - 864e5).toISOString(),
        last_viewed: i % 3 ? null : new Date().toISOString(),
        last_ip: i % 3 ? null : '203.0.113.' + i, ips: i % 3 ? [] : ['203.0.113.' + i],
        confirmed_at: demoState.confirmed.includes(p.tarot) ? new Date().toISOString() : null,
        rsvp_status: demoState.rsvps[p.name]?.status || null,
        rsvp_note: demoState.rsvps[p.name]?.note || null,
        rsvp_at: demoState.rsvps[p.name]?.responded_at || null,
      })),
    };
  }
}

/* =================================================================
   Three.js scene
   ================================================================= */
const canvas = document.getElementById('scene');
const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const minSide = Math.min(window.innerWidth, window.innerHeight);
const isPhone = isTouch && minSide < 600;
const lowPower = isPhone || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) || (navigator.deviceMemory && navigator.deviceMemory <= 4);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !isPhone,
  powerPreference: lowPower ? 'default' : 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = lowPower ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); }, false);
canvas.addEventListener('webglcontextrestored', () => { layoutCamera(); }, false);

const scene = new THREE.Scene();
scene.background = makeSkyTexture();
scene.fog = new THREE.FogExp2(0x101c3d, 0.024);

const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 140);
const LOOK = new THREE.Vector3(0, 2.6, 0);
function layoutCamera() {
  const vw = window.visualViewport?.width || window.innerWidth;
  const vh = window.visualViewport?.height || window.innerHeight;
  const w = Math.max(1, Math.round(vw)), h = Math.max(1, Math.round(vh)), a = w / h;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2));
  renderer.setSize(w, h, false);
  camera.aspect = a;

  let fov, dist, camY, lookY, lookZ;
  if (a < 0.72) {
    // iPhone / Android portrait
    fov = 52; dist = 16.0; camY = 8.4; lookY = 1.5; lookZ = -1.6;
  } else if (a < 1.05) {
    // iPad portrait / square tablet
    fov = 50; dist = 15.2; camY = 6.2; lookY = 2.0; lookZ = -0.8;
  } else if (a < 1.45) {
    // iPad landscape / 13" laptop / MacBook
    fov = 48; dist = 14.8; camY = 4.9; lookY = 2.5; lookZ = 0;
  } else {
    // Wide laptop / desktop / ultrawide
    fov = 46; dist = 13.8; camY = 4.5; lookY = 2.6; lookZ = 0;
  }
  camera.fov = fov;
  LOOK.set(0, lookY, lookZ);
  camera.position.set(0, camY, dist + LOOK.z);
  camera.lookAt(LOOK);
  camera.updateProjectionMatrix();

  const halfW = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * a;
  layoutFit = THREE.MathUtils.clamp((halfW - 1) / 8.6, 0.42, 1);
  if (a < 0.72) {
    mailbox.position.set(1.65, 0, 3.3);
    mailbox.rotation.y = -0.22;
  } else if (a < 1.05) {
    mailbox.position.set(2.85, 0, 2.4);
    mailbox.rotation.y = -0.32;
  } else {
    mailbox.position.set(layoutFit < 0.85 ? 3.5 : 3.95, 0, 1.65);
    mailbox.rotation.y = -0.45;
  }
  snowmen.forEach(s => {
    clampSnowmanPos(s.group.position);
    clampSnowmanPos(s.target);
    s.label.scale.set(2.4 * labelK(), 0.52 * labelK(), 1);
  });
}
const labelK = () => (layoutFit < 0.7 ? 0.68 : layoutFit < 0.9 ? 0.85 : 1);

function makeSkyTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, '#030714');
  grd.addColorStop(0.38, '#0a1533');
  grd.addColorStop(0.72, '#162752');
  grd.addColorStop(1, '#263a6c');
  g.fillStyle = grd; g.fillRect(0, 0, 512, 512);

  // Subtle aurora veil across upper sky
  const aur = g.createRadialGradient(340, 125, 10, 340, 125, 220);
  aur.addColorStop(0, 'rgba(92, 230, 195, 0.14)');
  aur.addColorStop(0.45, 'rgba(90, 155, 255, 0.08)');
  aur.addColorStop(1, 'rgba(10, 20, 50, 0)');
  g.fillStyle = aur; g.fillRect(0, 0, 512, 320);

  // Crisp starry night sky
  const r = mulberry32(909);
  for (let i = 0; i < 320; i++) {
    const x = r() * 512, y = r() * 320;
    const sz = r() < 0.12 ? 2.1 : 1.1;
    const a = 0.25 + r() * 0.7;
    g.fillStyle = r() < 0.2 ? `rgba(210,232,255,${a})` : `rgba(255,250,235,${a})`;
    g.beginPath(); g.arc(x, y, sz * 0.6, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// Soft radial light texture (shared by moon, lanterns, tree lights & sparkles)
const softGlowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.28, 'rgba(255,246,220,0.82)');
  grd.addColorStop(0.6, 'rgba(210,230,255,0.22)');
  grd.addColorStop(1, 'rgba(210,230,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();

// Glowing full moon in the winter sky
{
  const moonGroup = new THREE.Group();
  moonGroup.position.set(-16, 15.5, -36);
  const moonDisc = new THREE.Mesh(
    new THREE.SphereGeometry(2.1, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0xf7f9ff, fog: false })
  );
  moonGroup.add(moonDisc);
  const moonHalo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: softGlowTex, color: 0xb9d6ff, transparent: true, opacity: 0.65,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  moonHalo.scale.setScalar(13);
  moonGroup.add(moonHalo);
  scene.add(moonGroup);
}

// ---------- Lights ----------
scene.add(new THREE.HemisphereLight(0x9bb8f5, 0x22263d, 0.78));
const moon = new THREE.DirectionalLight(0xcfe0ff, 1.35);
moon.position.set(-9, 15, 7);
moon.castShadow = true;
moon.shadow.mapSize.set(lowPower ? 1024 : 2048, lowPower ? 1024 : 2048);
Object.assign(moon.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 48 });
moon.shadow.bias = -0.0004;
scene.add(moon);
const warm = new THREE.PointLight(0xffb574, 34, 16, 2);
warm.position.set(0.5, 2.5, 3.6);
scene.add(warm);

// ---------- Realistic sparkling snow ground & rolling drifts ----------
const snowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#edf3ff'; g.fillRect(0, 0, 256, 256);
  const r = mulberry32(313);
  for (let i = 0; i < 2400; i++) {
    const x = r() * 256, y = r() * 256, sz = 1 + r() * 2.5;
    const v = r();
    g.fillStyle = v > 0.85 ? 'rgba(255,255,255,0.9)' : v > 0.4 ? 'rgba(218,230,252,0.35)' : 'rgba(188,205,235,0.28)';
    g.fillRect(x, y, sz, sz);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(18, 18); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const snowMat = new THREE.MeshStandardMaterial({
  color: 0xf1f6ff, map: snowTex, bumpMap: snowTex, bumpScale: 0.04, roughness: 0.88, metalness: 0.04,
});

// Sculpted snowy terrain: flat in the walkable clearing (r <= 7.2), softly rolling snowdrifts outside
{
  const segs = lowPower ? 52 : 88;
  const gGeo = new THREE.PlaneGeometry(110, 110, segs, segs);
  gGeo.rotateX(-Math.PI / 2);
  const pos = gGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const d = Math.hypot(x, z);
    const blend = THREE.MathUtils.smoothstep(d, 7.2, 16.5);
    const hill =
      (Math.sin(x * 0.14 + 0.5) * Math.cos(z * 0.12 - 0.3) * 1.15 +
       Math.sin(x * 0.31 - z * 0.24) * 0.38 +
       0.45) * blend;
    pos.setY(i, Math.max(0, hill));
  }
  gGeo.computeVertexNormals();
  const ground = new THREE.Mesh(gGeo, snowMat);
  ground.receiveShadow = true;
  scene.add(ground);
}

// Distant snow-capped mountain range along the night horizon
{
  const mtnMat = new THREE.MeshStandardMaterial({ color: 0x1b294a, roughness: 0.96, metalness: 0.02 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x8ea8d4, roughness: 0.9 });
  const mRand = mulberry32(555);
  for (let i = 0; i < 16; i++) {
    const a = -Math.PI * 0.46 + (i / 15) * Math.PI * 0.92;
    const dist = 42 + (i % 3) * 5;
    const h = 11 + mRand() * 11;
    const r = h * (0.85 + mRand() * 0.35);
    const x = Math.sin(a) * dist, z = -Math.cos(a) * dist - 4;
    const mtn = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mtnMat);
    mtn.position.set(x, h * 0.42, z); mtn.rotation.y = mRand() * Math.PI;
    scene.add(mtn);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.38, h * 0.36, 7), capMat);
    cap.position.set(x, h * 0.74, z); cap.rotation.y = mtn.rotation.y;
    scene.add(cap);
  }
}

// Realistic multi-tiered snowy pine forest (InstancedMesh for smooth 60fps)
{
  const fRand = mulberry32(808);
  const spots = [];
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 1.48 - Math.PI * 0.74;
    const r = 13.5 + (i % 5) * 2.6 + fRand() * 1.8;
    const x = Math.sin(a) * r;
    const z = -Math.cos(a) * r - 1.5;
    if (z > 3.5) continue;
    // Leave clear sightline for the cozy cabin at (-11.5, -11.5)
    if (Math.hypot(x + 11.5, z + 11.5) < 4.0) continue;
    const scale = 0.75 + fRand() * 0.95;
    spots.push({ x, z, scale, rot: fRand() * Math.PI * 2 });
  }
  const fTrunkGeo = new THREE.CylinderGeometry(0.11, 0.18, 1.0, 7);
  const fTrunkMat = new THREE.MeshStandardMaterial({ color: 0x2e1c10, roughness: 0.95 });
  const fConeGeo = new THREE.ConeGeometry(1.0, 2.0, 9);
  const fConeMat = new THREE.MeshStandardMaterial({ color: 0x123624, roughness: 0.92 });
  const fCapGeo = new THREE.ConeGeometry(0.62, 0.9, 9);
  const fCapMat = new THREE.MeshStandardMaterial({ color: 0xdbe7fa, roughness: 0.92 });

  const trunks = new THREE.InstancedMesh(fTrunkGeo, fTrunkMat, spots.length);
  const tiers = new THREE.InstancedMesh(fConeGeo, fConeMat, spots.length * 3);
  const caps = new THREE.InstancedMesh(fCapGeo, fCapMat, spots.length);
  const d = new THREE.Object3D();

  spots.forEach((p, idx) => {
    const s = p.scale;
    d.position.set(p.x, 0.5 * s, p.z); d.rotation.set(0, p.rot, 0); d.scale.set(s, s, s);
    d.updateMatrix(); trunks.setMatrixAt(idx, d.matrix);
    for (let t = 0; t < 3; t++) {
      const tr = (1.15 - t * 0.28) * s, th = (1.25 - t * 0.12) * s;
      d.position.set(p.x, (1.45 + t * 1.15) * s, p.z);
      d.rotation.set(0, p.rot + t * 0.7, 0); d.scale.set(tr, th, tr);
      d.updateMatrix(); tiers.setMatrixAt(idx * 3 + t, d.matrix);
    }
    d.position.set(p.x, 4.45 * s, p.z); d.rotation.set(0, p.rot, 0); d.scale.set(s, s, s);
    d.updateMatrix(); caps.setMatrixAt(idx, d.matrix);
  });
  scene.add(trunks, tiers, caps);
}

// Cozy glowing winter cabin nestled in the left pine woods
const chimneySmoke = [];
{
  const cabin = new THREE.Group();
  cabin.position.set(-11.5, 0.2, -11.5);
  cabin.rotation.y = 0.58;
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x563520, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xeaf2ff, roughness: 0.9 });
  const winMat = new THREE.MeshStandardMaterial({ color: 0xffd78a, emissive: 0xffaa33, emissiveIntensity: 2.2, roughness: 0.2 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.9, 2.5), wallMat);
  body.position.y = 0.95; body.castShadow = true; body.receiveShadow = true; cabin.add(body);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.55, 1.45, 4), roofMat);
  roof.rotation.y = Math.PI / 4; roof.scale.set(1.08, 1, 0.88); roof.position.y = 2.55; cabin.add(roof);
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.2, 0.42), new THREE.MeshStandardMaterial({ color: 0x6b3a2e, roughness: 0.9 }));
  chimney.position.set(0.8, 2.7, -0.3); cabin.add(chimney);

  // Warm glowing cabin windows
  [[-0.85, 1.0, 1.27], [0.85, 1.0, 1.27], [1.62, 1.0, 0]].forEach(([wx, wy, wz], idx) => {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.65), winMat);
    w.position.set(wx, wy, wz);
    if (idx === 2) w.rotation.y = Math.PI / 2;
    cabin.add(w);
  });
  const cabinLight = new THREE.PointLight(0xffb454, 14, 11, 2);
  cabinLight.position.set(0, 1.3, 2.4);
  cabin.add(cabinLight);
  scene.add(cabin);

  // Gentle chimney smoke puffs
  const smokeMat = new THREE.SpriteMaterial({ map: softGlowTex, color: 0xcbd8f0, transparent: true, opacity: 0.22, depthWrite: false });
  const chimWorld = new THREE.Vector3(0.8, 3.35, -0.3).applyAxisAngle(new THREE.Vector3(0, 1, 0), cabin.rotation.y).add(cabin.position);
  for (let i = 0; i < 6; i++) {
    const sp = new THREE.Sprite(smokeMat.clone());
    sp.position.copy(chimWorld);
    scene.add(sp);
    chimneySmoke.push({ sprite: sp, origin: chimWorld.clone(), phase: i / 6 });
  }
}

// Two vintage wrought-iron Victorian streetlamps framing the clearing
const lampLights = [];
[[-6.9, -2.0], [6.8, -1.8]].forEach(([lx, lz], idx) => {
  const lamp = new THREE.Group();
  lamp.position.set(lx, 0, lz);
  const iron = new THREE.MeshStandardMaterial({ color: 0x1a202c, metalness: 0.7, roughness: 0.45 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.45, 10), iron);
  base.position.y = 0.225; lamp.add(base);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.08, 3.3, 10), iron);
  pole.position.y = 1.9; pole.castShadow = true; lamp.add(pole);
  const glass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.14, 0.46, 6),
    new THREE.MeshStandardMaterial({ color: 0xfff0c2, emissive: 0xffb84d, emissiveIntensity: 2.5, roughness: 0.15 })
  );
  glass.position.y = 3.72; lamp.add(glass);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.25, 6), iron);
  cap.position.y = 4.08; lamp.add(cap);
  const snowCap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.14, 6), snowMat);
  snowCap.position.y = 4.18; lamp.add(snowCap);

  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: softGlowTex, color: 0xffcf7a, transparent: true, opacity: 0.72, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  halo.position.y = 3.72; halo.scale.setScalar(2.4); lamp.add(halo);

  const pl = new THREE.PointLight(0xffc36b, 16, 12, 2);
  pl.position.set(0, 3.6, 0); lamp.add(pl);
  lampLights.push({ light: pl, halo, phase: idx * 2.4 });
  scene.add(lamp);
});

// Rustic snow-capped wooden fence curving behind the clearing with warm string lights
{
  const fenceGroup = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x4b311e, roughness: 0.92 });
  const posts = [];
  const NPOST = 11;
  for (let i = 0; i < NPOST; i++) {
    const a = -0.78 + (i / (NPOST - 1)) * 1.56;
    const r = 9.0;
    const x = Math.sin(a) * r, z = -Math.cos(a) * r + 0.6;
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 1.15, 8), woodMat);
    p.position.set(x, 0.575, z); p.castShadow = true; fenceGroup.add(p);
    const sc = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), snowMat);
    sc.scale.y = 0.45; sc.position.set(x, 1.17, z); fenceGroup.add(sc);
    posts.push(new THREE.Vector3(x, 0.95, z));
  }
  const fBulbMat = new THREE.MeshStandardMaterial({ color: 0xffe4a0, emissive: 0xffc45c, emissiveIntensity: 2.0 });
  const fBulbGeo = new THREE.SphereGeometry(0.045, 6, 5);
  for (let i = 0; i < posts.length - 1; i++) {
    const a = posts[i], b = posts[i + 1];
    const mid = a.clone().lerp(b, 0.5);
    const len = a.distanceTo(b);
    [0.82, 0.44].forEach(ry => {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, len, 6), woodMat);
      rail.position.set(mid.x, ry, mid.z);
      rail.rotation.z = Math.PI / 2;
      rail.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
      fenceGroup.add(rail);
    });
    // Draped warm fairy lights between fence posts
    for (let k = 1; k <= 3; k++) {
      const u = k / 4;
      const pt = a.clone().lerp(b, u);
      pt.y = 0.96 - Math.sin(u * Math.PI) * 0.22;
      const fb = new THREE.Mesh(fBulbGeo, fBulbMat);
      fb.position.copy(pt);
      fenceGroup.add(fb);
    }
  }
  scene.add(fenceGroup);
}

// ---------- Christmas tree (realistic layered evergreen) ----------
const tree = new THREE.Group();
scene.add(tree);

// Procedural pine bark texture
const barkTex = (() => {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#3d2514'; g.fillRect(0, 0, 128, 128);
  const r = mulberry32(101);
  for (let i = 0; i < 240; i++) {
    const x = r() * 128, y = r() * 128, w = 2 + r() * 5, h = 14 + r() * 34;
    g.fillStyle = r() > 0.45 ? 'rgba(26,14,7,0.55)' : 'rgba(96,62,36,0.45)';
    g.fillRect(x, y, w, h);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

// Procedural pine needle foliage texture
const pineTex = (() => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#123d23'; g.fillRect(0, 0, 256, 256);
  const r = mulberry32(404);
  const palette = ['#0d301b', '#144728', '#1b5c34', '#226f3e', '#2a7d47', '#164d2c'];
  for (let i = 0; i < 1400; i++) {
    const x = r() * 256, y = r() * 256, len = 6 + r() * 14, ang = Math.PI * 0.5 + (r() - 0.5) * 1.1;
    g.strokeStyle = palette[Math.floor(r() * palette.length)];
    g.lineWidth = 1 + r() * 1.8;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); g.stroke();
  }
  // Subtle frosty needle tips
  for (let i = 0; i < 160; i++) {
    g.fillStyle = 'rgba(225,240,255,0.22)';
    g.fillRect(r() * 256, r() * 256, 2 + r() * 3, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 3); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const trunk = new THREE.Mesh(
  new THREE.CylinderGeometry(0.24, 0.42, 1.35, 20),
  new THREE.MeshStandardMaterial({ map: barkTex, bumpMap: barkTex, bumpScale: 0.05, roughness: 0.94 })
);
trunk.position.y = 0.675; trunk.castShadow = true; trunk.receiveShadow = true; tree.add(trunk);

// 8 overlapping sculpted evergreen bough tiers
const layers = [];
const TIER_N = 8;
const tierColors = [0x144527, 0x174d2c, 0x1a5631, 0x1d5f36, 0x20683b, 0x247140, 0x287a46, 0x2d844c];
for (let i = 0; i < TIER_N; i++) {
  const u = i / (TIER_N - 1);
  const r = 2.25 * (1 - u * 0.77);
  const h = 1.55 - u * 0.52;
  const base = 0.94 + i * 0.57;
  const geo = new THREE.ConeGeometry(r, h, 56, 6, false);
  const pos = geo.attributes.position;
  const lobes = 9 + (i % 3) * 2;
  const phase = i * 1.37;
  for (let vi = 0; vi < pos.count; vi++) {
    let x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
    const rad = Math.hypot(x, z);
    if (rad > 0.01) {
      const yNorm = THREE.MathUtils.clamp((y + h / 2) / h, 0, 1); // 0 bottom, 1 top
      const edge = Math.pow(1 - yNorm, 1.3);
      const ang = Math.atan2(z, x);
      const scallop = Math.sin(ang * lobes + phase) * 0.13 + Math.sin(ang * (lobes * 2 + 1) - phase * 1.7) * 0.045;
      const radialScale = 1 + scallop * edge;
      x *= radialScale;
      z *= radialScale;
      // Organic drooping bough tips
      y -= (0.14 * edge) * (0.55 + 0.45 * Math.sin(ang * lobes + phase));
      pos.setXYZ(vi, x, y, z);
    }
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: tierColors[i], map: pineTex, bumpMap: pineTex, bumpScale: 0.06, roughness: 0.84, metalness: 0.04,
  });
  const cone = new THREE.Mesh(geo, mat);
  cone.position.y = base + h / 2; cone.castShadow = true; cone.receiveShadow = true;
  tree.add(cone);
  layers.push({ r, h, base });
}
const treeTop = layers[layers.length - 1].base + layers[layers.length - 1].h;
function surfaceR(y) {
  let r = 0;
  for (const L of layers) { const t = (y - L.base) / L.h; if (t >= 0 && t <= 1) r = Math.max(r, L.r * (1 - t)); }
  return r;
}

// Bushy 3D pine branch tufts + soft organic snow-dusted tips (InstancedMesh for 60fps)
{
  const tuftRand = mulberry32(777);
  const tuftGeo = new THREE.ConeGeometry(0.18, 0.52, 6);
  tuftGeo.rotateX(Math.PI / 2);
  const tuftMat = new THREE.MeshStandardMaterial({
    color: 0x1e6639, map: pineTex, roughness: 0.85,
  });
  const snowTipGeo = new THREE.SphereGeometry(0.11, 8, 6);
  const snowTipMat = new THREE.MeshStandardMaterial({ color: 0xf0f6ff, roughness: 0.92, emissive: 0x182844, emissiveIntensity: 0.12 });

  const tuftMatrices = [];
  const snowMatrices = [];
  const dummy = new THREE.Object3D();

  layers.forEach((L, li) => {
    const count = Math.max(10, 26 - li * 2);
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + li * 0.55 + (tuftRand() - 0.5) * 0.14;
      const rr = L.r * (0.86 + tuftRand() * 0.14);
      const y = L.base + 0.04 + tuftRand() * 0.16;
      const sx = 0.75 + (1 - li / TIER_N) * 0.45 + tuftRand() * 0.25;
      dummy.position.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
      dummy.rotation.set(0.32 + tuftRand() * 0.18, -a + Math.PI / 2, (tuftRand() - 0.5) * 0.2);
      dummy.scale.set(sx, sx * 0.72, sx * 1.05);
      dummy.updateMatrix();
      tuftMatrices.push(dummy.matrix.clone());

      // Soft frosted snow cushion resting on top of outer boughs
      if ((k + li) % 2 === 0) {
        const sr = rr + 0.08;
        dummy.position.set(Math.cos(a) * sr, y + 0.04, Math.sin(a) * sr);
        dummy.rotation.set(0, -a, 0);
        dummy.scale.set(1.25 * sx * 0.7, 0.36, 1.45 * sx * 0.7);
        dummy.updateMatrix();
        snowMatrices.push(dummy.matrix.clone());
      }
    }
  });

  const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftMatrices.length);
  tuftMatrices.forEach((m, idx) => tufts.setMatrixAt(idx, m));
  tufts.castShadow = true; tufts.receiveShadow = true;
  tree.add(tufts);

  const snowTips = new THREE.InstancedMesh(snowTipGeo, snowTipMat, snowMatrices.length);
  snowMatrices.forEach((m, idx) => snowTips.setMatrixAt(idx, m));
  snowTips.receiveShadow = true;
  tree.add(snowTips);
}

// Glow texture for additive light halos & sparkles
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,244,210,0.85)');
  grd.addColorStop(0.55, 'rgba(255,215,120,0.28)');
  grd.addColorStop(1, 'rgba(255,215,120,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();

// Ornaments (glossy baubles with gold caps)
const ornColors = [0xd7263d, 0xf2c14e, 0xe8eef8, 0x2e86de, 0xc8102e, 0xb388eb, 0xff8fab];
const ornMats = ornColors.map(c => new THREE.MeshStandardMaterial({ color: c, metalness: 0.78, roughness: 0.16, emissive: c, emissiveIntensity: 0.14 }));
const goldMat = new THREE.MeshStandardMaterial({ color: 0xf7cf68, metalness: 0.9, roughness: 0.2, emissive: 0x4a3200, emissiveIntensity: 0.25 });
const capGeo = new THREE.CylinderGeometry(0.028, 0.032, 0.035, 10);
const rand = mulberry32(2026);
for (let i = 0; i < 84; i++) {
  const y = 1.2 + rand() * (treeTop - 1.85);
  const a = rand() * Math.PI * 2;
  const r = surfaceR(y) + 0.075;
  const s = 0.08 + rand() * 0.06;
  const orn = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(s, 18, 14), ornMats[i % ornMats.length]);
  ball.castShadow = true;
  orn.add(ball);
  const cap = new THREE.Mesh(capGeo, goldMat);
  cap.position.y = s * 0.92;
  orn.add(cap);
  orn.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
  tree.add(orn);
}

// Sparkling crystal icicles hanging beneath the snow-dusted tier rims
const icicleMat = new THREE.MeshStandardMaterial({
  color: 0xdff4ff, emissive: 0x7ad3ff, emissiveIntensity: 0.32,
  metalness: 0.35, roughness: 0.08, transparent: true, opacity: 0.85,
});
layers.forEach((L, li) => {
  const count = 18 - li * 2;
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + li * 0.4;
    const len = 0.16 + ((k * 7 + li * 3) % 5) * 0.04;
    const ic = new THREE.Mesh(new THREE.ConeGeometry(0.022, len, 6), icicleMat);
    ic.rotation.x = Math.PI;
    ic.position.set(Math.cos(a) * (L.r * 0.95), L.base - len * 0.45, Math.sin(a) * (L.r * 0.95));
    tree.add(ic);
  }
});

// Crimson velvet ribbon bows & swaying golden bells
const bowMat = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.45, metalness: 0.15, emissive: 0x2a0006, emissiveIntensity: 0.2 });
const bells = [];
for (let i = 0; i < 14; i++) {
  const y = 1.45 + (i / 14) * (treeTop - 2.35);
  const a = i * 2.15 + 0.9;
  const r = surfaceR(y) + 0.08;
  if (i % 2 === 0) {
    // Festive ribbon bow
    const bow = new THREE.Group();
    const loopGeo = new THREE.TorusGeometry(0.085, 0.026, 8, 16);
    const l1 = new THREE.Mesh(loopGeo, bowMat); l1.position.set(-0.075, 0.02, 0); l1.scale.set(1.15, 0.75, 0.6); bow.add(l1);
    const l2 = new THREE.Mesh(loopGeo, bowMat); l2.position.set(0.075, 0.02, 0); l2.scale.set(1.15, 0.75, 0.6); bow.add(l2);
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), bowMat); bow.add(knot);
    const tailGeo = new THREE.BoxGeometry(0.036, 0.16, 0.014);
    const t1 = new THREE.Mesh(tailGeo, bowMat); t1.position.set(-0.045, -0.09, 0); t1.rotation.z = 0.25; bow.add(t1);
    const t2 = new THREE.Mesh(tailGeo, bowMat); t2.position.set(0.045, -0.09, 0); t2.rotation.z = -0.25; bow.add(t2);
    bow.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    bow.lookAt(Math.cos(a) * (r + 2), y, Math.sin(a) * (r + 2));
    tree.add(bow);
  } else {
    // Swaying golden bell
    const bellPivot = new THREE.Group();
    const cup = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.16, 14, 1, true), goldMat);
    cup.position.y = -0.08; bellPivot.add(cup);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.015, 8, 16), goldMat);
    rim.rotation.x = Math.PI / 2; rim.position.y = -0.16; bellPivot.add(rim);
    const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), goldMat);
    clapper.position.y = -0.17; bellPivot.add(clapper);
    bellPivot.position.set(Math.cos(a) * (r + 0.03), y + 0.06, Math.sin(a) * (r + 0.03));
    bellPivot.rotation.y = -a;
    tree.add(bellPivot);
    bells.push({ pivot: bellPivot, phase: i * 1.3 });
  }
}

// Candy canes
const caneMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, map: stripeTexture() });
for (let i = 0; i < 12; i++) {
  const y = 1.55 + (i / 12) * 3.3, a = i * 2.4 + 0.5, r = surfaceR(y) + 0.065;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(0.05, 0.2, 0), new THREE.Vector3(0.12, 0.17, 0)]);
  const cane = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.025, 8), caneMat);
  cane.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
  cane.rotation.y = -a;
  tree.add(cane);
}
function stripeTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#d0142c'; for (let i = -64; i < 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 8, 0); g.lineTo(i + 8 - 64, 64); g.lineTo(i - 64, 64); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 1); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// Dynamic chasing fairy lights + soft additive glow halos
const bulbPalette = [0xffd87a, 0xff5e6c, 0x7ad7ff, 0x7eff9e, 0xfff2cc];
const BULB_GROUPS = 12;
const bulbMats = Array.from({ length: BULB_GROUPS }, (_, i) => {
  const c = bulbPalette[i % bulbPalette.length];
  return new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 1.8 });
});
const bulbHaloMats = Array.from({ length: BULB_GROUPS }, (_, i) => new THREE.SpriteMaterial({
  map: glowTex, color: bulbPalette[i % bulbPalette.length], transparent: true,
  opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending,
}));
const bulbGeo = new THREE.SphereGeometry(0.048, 8, 6);
const NB = 210;
for (let k = 0; k < NB; k++) {
  const s = k / NB, y = 1.16 + s * (treeTop - 1.5), a = s * Math.PI * 2 * 8.5;
  const r = surfaceR(y) + 0.05;
  const gi = k % BULB_GROUPS;
  const x = Math.cos(a) * r, z = Math.sin(a) * r;
  const b = new THREE.Mesh(bulbGeo, bulbMats[gi]);
  b.position.set(x, y, z);
  tree.add(b);
  if (k % 3 === 0) {
    const halo = new THREE.Sprite(bulbHaloMats[gi]);
    halo.position.set(x, y, z);
    halo.scale.setScalar(0.38);
    tree.add(halo);
  }
}

// Gold garland + counter-spiraling luminous pearl garland
{
  const pts = [];
  for (let k = 0; k <= 300; k++) {
    const s = k / 300, y = 1.15 + s * (treeTop - 1.7), a = s * Math.PI * 2 * 4.5 + 1.3;
    const r = surfaceR(y) + 0.055; pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
  }
  const garland = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 600, 0.028, 6), goldMat);
  tree.add(garland);

  const pearlMat = new THREE.MeshStandardMaterial({ color: 0xfff8eb, metalness: 0.5, roughness: 0.18, emissive: 0xffe4b5, emissiveIntensity: 0.25 });
  const pearlGeo = new THREE.SphereGeometry(0.032, 8, 6);
  for (let k = 0; k <= 135; k++) {
    const s = k / 135, y = 1.2 + s * (treeTop - 1.75), a = -s * Math.PI * 2 * 4.0 + 0.4;
    const r = surfaceR(y) + 0.06;
    const p = new THREE.Mesh(pearlGeo, pearlMat);
    p.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    tree.add(p);
  }
}

// Dynamic colored holiday lights orbiting & pulsing around the tree
const treeLights = (lowPower
  ? [{ light: new THREE.PointLight(0xffcf66, 12, 10, 2), r: 2.5, y: 2.8, speed: 0.55, phase: 0, base: 12 }]
  : [
      { light: new THREE.PointLight(0xffcf66, 10, 9, 2), r: 2.6, y: 2.2, speed: 0.55, phase: 0, base: 10 },
      { light: new THREE.PointLight(0xff6b7a, 8, 8, 2), r: 2.2, y: 3.6, speed: -0.45, phase: 2.1, base: 8 },
      { light: new THREE.PointLight(0x88d4ff, 7, 8, 2), r: 1.7, y: 4.8, speed: 0.65, phase: 4.2, base: 7 },
    ]);
treeLights.forEach(tl => scene.add(tl.light));
const baseGlow = new THREE.PointLight(0xffc978, 12, 8, 2);
baseGlow.position.set(0, 0.7, 0.6);
scene.add(baseGlow);

// Radiant Star Topper with pulsing glow halo
let starHalo = null, starGlow = null;
const star = (() => {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.2 : 0.48, a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    i ? shape.lineTo(x, y) : shape.moveTo(x, y);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.11, bevelEnabled: true, bevelThickness: 0.045, bevelSize: 0.032, bevelSegments: 2 });
  geo.center();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xffe066, emissive: 0xffb700, emissiveIntensity: 1.8, metalness: 0.6, roughness: 0.2 }));
  m.position.y = treeTop + 0.32;
  tree.add(m);
  starHalo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: 0xffd97d, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  starHalo.position.y = treeTop + 0.32;
  starHalo.scale.setScalar(2.1);
  tree.add(starHalo);
  starGlow = new THREE.PointLight(0xffd266, 12, 9, 2);
  starGlow.position.y = treeTop + 0.32;
  tree.add(starGlow);
  return m;
})();

// Dynamic swirling golden magic sparkles rising around the tree
const SPARKLE_N = lowPower ? 40 : 65;
const sparkleGeo = new THREE.BufferGeometry();
const sparklePos = new Float32Array(SPARKLE_N * 3);
const sparkleData = Array.from({ length: SPARKLE_N }, (_, i) => ({
  h: (i / SPARKLE_N) * (treeTop + 0.6),
  angle: (i / SPARKLE_N) * Math.PI * 2 * 3,
  speed: 0.35 + (i % 5) * 0.09,
  rise: 0.22 + (i % 4) * 0.07,
  offset: 0.28 + (i % 6) * 0.12,
}));
sparkleGeo.setAttribute('position', new THREE.BufferAttribute(sparklePos, 3));
const sparkleMat = new THREE.PointsMaterial({
  size: 0.24, map: glowTex, color: 0xffe699, transparent: true, opacity: 0.9,
  depthWrite: false, blending: THREE.AdditiveBlending,
});
const treeSparkles = new THREE.Points(sparkleGeo, sparkleMat);
scene.add(treeSparkles);

// Gifts under the tree (don't spin)
const gifts = new THREE.Group(); scene.add(gifts);
[[1.5, 1.2, 0xc8102e, 0xf2c14e, 0.55], [-1.6, 1.0, 0x2e86de, 0xffffff, 0.5], [0.3, 2.0, 0x1f9d55, 0xc8102e, 0.45],
 [-0.9, 1.9, 0xf2c14e, 0xc8102e, 0.38], [2.1, -0.4, 0x8e44ad, 0xf2c14e, 0.42], [-2.2, -0.6, 0xc8102e, 0xffffff, 0.4]]
  .forEach(([x, z, c, rc, s], i) => {
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.85, s), new THREE.MeshStandardMaterial({ color: c, roughness: 0.55 }));
    box.position.y = s * 0.425; box.castShadow = true; g.add(box);
    const rm = new THREE.MeshStandardMaterial({ color: rc, roughness: 0.4, metalness: 0.3 });
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(s + 0.01, s * 0.86, s * 0.14), rm); r1.position.y = s * 0.425; g.add(r1);
    const r2 = new THREE.Mesh(new THREE.BoxGeometry(s * 0.14, s * 0.86, s + 0.01), rm); r2.position.y = s * 0.425; g.add(r2);
    const bow = new THREE.Mesh(new THREE.TorusKnotGeometry(s * 0.1, s * 0.035, 40, 6, 2, 3), rm); bow.position.y = s * 0.9; g.add(bow);
    g.position.set(x, 0, z); g.rotation.y = i * 0.7; gifts.add(g);
  });

// ---------- Mailbox ----------
const mailbox = new THREE.Group();
mailbox.position.set(3.9, 0, 1.6);
mailbox.rotation.y = -0.45;
mailbox.userData.base = 1.3;
scene.add(mailbox);
{
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.85 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.4, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x8f0b20, roughness: 0.5, metalness: 0.2 });
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.17, 1.15, 0.17), wood); post.position.y = 0.575; post.castShadow = true; mailbox.add(post);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.42, 0.95), red); body.position.y = 1.36; body.castShadow = true; mailbox.add(body);
  const topGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.95, 28, 1, false, 0, Math.PI);
  topGeo.rotateX(Math.PI / 2); topGeo.rotateZ(Math.PI / 2);
  const top = new THREE.Mesh(topGeo, red); top.position.y = 1.57; top.castShadow = true; mailbox.add(top);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.44, 0.03), dark); door.position.set(0, 1.36, 0.485); mailbox.add(door);
  const doorTop = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.03, 28, 1, false, -Math.PI / 2, Math.PI), dark);
  doorTop.rotation.x = Math.PI / 2; doorTop.position.set(0, 1.57, 0.485); mailbox.add(doorTop);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.015, 8, 16, Math.PI), new THREE.MeshStandardMaterial({ color: 0xf2c14e, metalness: 0.9, roughness: 0.2 }));
  handle.position.set(0, 1.62, 0.51); mailbox.add(handle);
  // letter peeking out
  const env = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.26, 0.01), new THREE.MeshStandardMaterial({ color: 0xfdf6e3, roughness: 0.8 }));
  env.position.set(0, 1.42, 0.52); env.rotation.z = 0.08; mailbox.add(env);
  const seal = new THREE.Mesh(new THREE.CircleGeometry(0.035, 16), new THREE.MeshStandardMaterial({ color: 0xc8102e }));
  seal.position.set(0, 1.42, 0.527); mailbox.add(seal);
  // flag
  const flagPole = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.03), new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.6 }));
  flagPole.position.set(0.33, 1.6, -0.15); mailbox.add(flagPole);
  const flag = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.24), new THREE.MeshStandardMaterial({ color: 0xf2c14e, metalness: 0.3, roughness: 0.4 }));
  flag.position.set(0.335, 1.77, -0.03); mailbox.add(flag);
  // snow cap
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 12), snowMat);
  cap.scale.set(1, 0.32, 1.5); cap.position.y = 1.86; mailbox.add(cap);
  // bow
  const bow = new THREE.Mesh(new THREE.TorusKnotGeometry(0.07, 0.022, 40, 6, 2, 3), new THREE.MeshStandardMaterial({ color: 0x1f9d55 }));
  bow.position.set(0, 1.1, 0.5); mailbox.add(bow);
}
// generous invisible hit-box so it's easy to tap
const mailHit = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.3, 1.4), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
mailHit.position.y = 1.15; mailbox.add(mailHit);
// floating "click me" label
const mailLabel = makeLabel('✉  Click me!', { bg: 'rgba(200,16,46,0.92)', w: 420, h: 120, font: 'bold 54px Nunito, sans-serif' });
mailLabel.scale.set(1.3, 0.37, 1);
mailLabel.position.set(0, 2.45, 0);
mailbox.add(mailLabel);

// ---------- Falling snow ----------
const SNOW_N = isPhone ? 1200 : lowPower ? 2000 : 3000;
const snowGeo = new THREE.BufferGeometry();
const snowPos = new Float32Array(SNOW_N * 3), snowSpd = new Float32Array(SNOW_N), snowPhase = new Float32Array(SNOW_N);
for (let i = 0; i < SNOW_N; i++) {
  snowPos[i * 3] = (Math.random() - 0.5) * 44;
  snowPos[i * 3 + 1] = Math.random() * 20;
  snowPos[i * 3 + 2] = (Math.random() - 0.5) * 34 - 3;
  snowSpd[i] = 0.5 + Math.random() * 0.9;
  snowPhase[i] = Math.random() * Math.PI * 2;
}
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const flake = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.4, 'rgba(255,255,255,.8)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
})();
const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.16, map: flake, transparent: true, depthWrite: false, opacity: 0.95 }));
scene.add(snow);

// ---------- Snowmen ----------
const snowmen = new Map(); // tarot -> {group, body, label, born, slotIndex, target, speed, pause, walkTime, waddlePhase}
const customSlots = new Map(); // custom tarot -> assigned slot index
let nextCustomSlot = TAROT.length;
let totalRecipients = 28;
const scarfColors = [0xc8102e, 0x2e86de, 0x1f9d55, 0xf2c14e, 0x8e44ad, 0xe67e22];
let layoutFit = 1; // < 1 on narrow (portrait) screens so everything stays in view

const TREE_MIN_R = 3.2;
const TREE_MAX_R = 6.5;
const MAILBOX_CLEAR = 1.55;

function walkBounds() {
  const portrait = layoutFit < 0.7;
  return {
    maxX: portrait ? 3.4 : Math.max(4.4, 6.4 * layoutFit),
    minZ: portrait ? -6.2 : -5.4,
    maxZ: portrait ? 2.6 : 2.8,
  };
}

function clampSnowmanPos(v) {
  const { maxX, minZ, maxZ } = walkBounds();
  v.y = 0;
  v.x = THREE.MathUtils.clamp(v.x, -maxX, maxX);
  v.z = THREE.MathUtils.clamp(v.z, minZ, maxZ);
  // Keep outside the tree + gifts ring and within a cozy distance from the tree
  let d = Math.hypot(v.x, v.z);
  if (d < 0.01) { v.x = TREE_MIN_R; d = TREE_MIN_R; }
  if (d < TREE_MIN_R) { const s = TREE_MIN_R / d; v.x *= s; v.z *= s; }
  else if (d > TREE_MAX_R) { const s = TREE_MAX_R / d; v.x *= s; v.z *= s; }
  // Keep politely clear of the mailbox
  const mx = v.x - mailbox.position.x, mz = v.z - mailbox.position.z;
  const md = Math.hypot(mx, mz);
  if (md < MAILBOX_CLEAR) {
    const s = MAILBOX_CLEAR / Math.max(0.01, md);
    v.x = mailbox.position.x + mx * s;
    v.z = mailbox.position.z + mz * s;
  }
  v.x = THREE.MathUtils.clamp(v.x, -maxX, maxX);
  v.z = THREE.MathUtils.clamp(v.z, minZ, maxZ);
  return v;
}

function slot(i) {
  // Golden-angle spiral inside the cozy ring beside the tree
  const a = i * 2.3999632 + 0.6;
  const r = 3.7 + ((i * 7) % 11) / 10 * 2.3;
  return clampSnowmanPos(new THREE.Vector3(Math.sin(a) * r, 0, -Math.cos(a) * r - 0.5));
}

function pickWalkTarget(fromPos, selfTarot = null) {
  const { maxX, minZ, maxZ } = walkBounds();
  let best = null, bestScore = -Infinity;
  for (let tries = 0; tries < 12; tries++) {
    const stepA = Math.random() * Math.PI * 2;
    const stepD = 1.4 + Math.random() * 2.4;
    const cand = new THREE.Vector3(fromPos.x + Math.cos(stepA) * stepD, 0, fromPos.z + Math.sin(stepA) * stepD);
    if (tries >= 8) {
      cand.set((Math.random() * 2 - 1) * maxX, 0, minZ + Math.random() * (maxZ - minZ));
    }
    clampSnowmanPos(cand);
    const treeD = Math.hypot(cand.x, cand.z);
    if (treeD < TREE_MIN_R - 0.05 || treeD > TREE_MAX_R + 0.05) continue;
    if (Math.hypot(cand.x - mailbox.position.x, cand.z - mailbox.position.z) < MAILBOX_CLEAR - 0.05) continue;
    let nearest = 99;
    snowmen.forEach((other, key) => {
      if (key === selfTarot) return;
      nearest = Math.min(nearest, Math.hypot(cand.x - other.group.position.x, cand.z - other.group.position.z));
    });
    const score = Math.min(nearest, 2.5) - Math.abs(treeD - 4.7) * 0.25;
    if (score > bestScore) { bestScore = score; best = cand; }
  }
  return best || clampSnowmanPos(fromPos.clone());
}

function makeSnowman(name, i) {
  const g = new THREE.Group();
  const bodyGroup = new THREE.Group();
  g.add(bodyGroup);
  const body = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const coal = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6 });
  const add = (m, x, y, z) => { m.position.set(x, y, z); m.castShadow = true; bodyGroup.add(m); return m; };
  add(new THREE.Mesh(new THREE.SphereGeometry(0.52, 24, 18), body), 0, 0.46, 0);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.37, 24, 18), body), 0, 1.08, 0);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.27, 24, 18), body), 0, 1.56, 0);
  [-0.09, 0.09].forEach(x => add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), coal), x, 1.62, 0.24));
  [0.92, 1.08, 1.24].forEach(y => add(new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), coal), 0, y, 0.36));
  for (let k = -2; k <= 2; k++) add(new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 4), coal), k * 0.045, 1.45 + k * k * 0.008, 0.25);
  const nose = add(new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.24, 10), new THREE.MeshStandardMaterial({ color: 0xff7f1f })), 0, 1.55, 0.36);
  nose.rotation.x = Math.PI / 2;
  const sc = scarfColors[i % scarfColors.length];
  const scarf = add(new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.06, 8, 24), new THREE.MeshStandardMaterial({ color: sc, roughness: 0.8 })), 0, 1.34, 0);
  scarf.rotation.x = Math.PI / 2;
  const tail = add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.04), scarf.material), 0.14, 1.2, 0.27); tail.rotation.z = 0.25;
  const hatMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5 });
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 24), hatMat), 0, 1.78, 0);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.32, 24), hatMat), 0, 1.95, 0);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.06, 24), new THREE.MeshStandardMaterial({ color: sc })), 0, 1.83, 0);
  const armMat = new THREE.MeshStandardMaterial({ color: 0x5b3a22 });
  [-1, 1].forEach(s => { const arm = add(new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.65, 6), armMat), s * 0.55, 1.18, 0); arm.rotation.z = s * -1.0; });
  const label = makeLabel(name, { bg: 'rgba(10,20,50,0.72)', w: 560, h: 120, font: 'bold 52px Nunito, sans-serif' });
  label.scale.set(2.4 * labelK(), 0.52 * labelK(), 1); label.position.y = 2.6; g.add(label);
  g.userData.label = label;
  g.userData.body = bodyGroup;
  return g;
}
function spawnSnowman(tarot, { celebrate = false } = {}) {
  if (!tarot || snowmen.has(tarot)) return;
  let i = TAROT.indexOf(tarot);
  if (i < 0) {
    if (!customSlots.has(tarot)) customSlots.set(tarot, nextCustomSlot++);
    i = customSlots.get(tarot);
  }
  const g = makeSnowman(tarot, i);
  const start = slot(i);
  g.position.copy(start);
  g.lookAt(camera.position.x, 0, camera.position.z);
  g.scale.setScalar(0.001);
  scene.add(g);
  snowmen.set(tarot, {
    group: g,
    body: g.userData.body,
    label: g.userData.label,
    slotIndex: i,
    born: performance.now() + (celebrate ? 300 : Math.random() * 900),
    target: pickWalkTarget(start, tarot),
    speed: 1.05 + Math.random() * 0.4,
    pause: 0,
    walkTime: 0,
    waddlePhase: Math.random() * Math.PI * 2,
  });
  if (celebrate) burst(g.position);
  updateCount();
}
function updateCount() { document.querySelector('#snowCount span').textContent = `${snowmen.size} of ${Math.max(totalRecipients, snowmen.size)}`; }

// sparkle burst when a snowman arrives
const bursts = [];
function burst(at) {
  const n = 120, geo = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), vel = [];
  for (let i = 0; i < n; i++) {
    pos[i * 3] = at.x; pos[i * 3 + 1] = 1; pos[i * 3 + 2] = at.z;
    vel.push(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 3.5 + 1, (Math.random() - 0.5) * 3));
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ size: 0.14, map: flake, color: 0xffe28a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const p = new THREE.Points(geo, mat); scene.add(p);
  bursts.push({ p, vel, t: 0 });
}

function makeLabel(text, { bg, w, h, font }) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const draw = () => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = bg; roundRect(g, 4, 4, w - 8, h - 8, (h - 8) / 2); g.fill();
    g.font = font; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = parseInt(font.match(/(\d+)px/)[1], 10);
    while (g.measureText(text).width > w - 50 && size > 20) { size -= 2; g.font = font.replace(/\d+px/, size + 'px'); }
    g.fillText(text, w / 2, h / 2 + 3);
    tex.needsUpdate = true;
  };
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  draw();
  document.fonts?.ready.then(draw);
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* =================================================================
   Interaction: drag to spin, click the mailbox
   ================================================================= */
const AUTO_SPIN = 0.35; // rad/s
let spinVel = AUTO_SPIN, dragging = false, lastX = 0, lastT = 0, hoverMail = false;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function hitsMailbox(e) {
  ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObject(mailbox, true).length > 0;
}
canvas.addEventListener('pointerdown', e => {
  if (hitsMailbox(e)) { openMailbox(); return; }
  dragging = true; lastX = e.clientX; lastT = performance.now();
  canvas.setPointerCapture(e.pointerId); canvas.classList.add('dragging');
});
canvas.addEventListener('pointermove', e => {
  if (dragging) {
    const now = performance.now(), dx = e.clientX - lastX, dt = Math.max(1, now - lastT) / 1000;
    tree.rotation.y += dx * 0.012;
    spinVel = THREE.MathUtils.clamp((dx * 0.012) / dt, -12, 12);
    lastX = e.clientX; lastT = now;
  } else if (e.pointerType === 'mouse') {
    hoverMail = hitsMailbox(e); canvas.classList.toggle('hover', hoverMail);
  }
});
const endDrag = () => { if (!dragging) return; dragging = false; canvas.classList.remove('dragging'); if (performance.now() - lastT > 120) spinVel *= 0.2; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
window.addEventListener('resize', layoutCamera);
window.addEventListener('orientationchange', () => setTimeout(layoutCamera, 120));
window.visualViewport?.addEventListener('resize', layoutCamera);

/* =================================================================
   Animation loop
   ================================================================= */
const clock = new THREE.Clock();
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function tick() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  if (!dragging) { spinVel += (AUTO_SPIN - spinVel) * Math.min(1, dt * 0.9); tree.rotation.y += spinVel * dt; }
  // Chasing fairy lights + additive glow halos
  bulbMats.forEach((m, i) => {
    const wave = 0.5 + 0.5 * Math.sin(t * 3.4 - i * 0.65);
    const sparkle = 0.5 + 0.5 * Math.sin(t * 7.2 + i * 2.3);
    const p = 0.7 * wave + 0.3 * sparkle;
    m.emissiveIntensity = 0.55 + 2.35 * p;
    bulbHaloMats[i].opacity = 0.2 + 0.78 * p;
  });
  // Radiant star topper breathing glow
  const starY = treeTop + 0.32 + Math.sin(t * 1.6) * 0.04;
  star.rotation.y = Math.sin(t * 0.8) * 0.45;
  star.position.y = starY;
  if (starHalo) {
    const sp = 1 + 0.14 * Math.sin(t * 2.8);
    starHalo.position.y = starY;
    starHalo.scale.setScalar(2.15 * sp);
    starHalo.material.opacity = 0.72 + 0.25 * Math.sin(t * 2.8);
  }
  if (starGlow) {
    starGlow.position.y = starY;
    starGlow.intensity = 10 + 4 * Math.sin(t * 2.8);
  }
  // Orbiting dynamic holiday lights + warm base glow
  treeLights.forEach(tl => {
    const a = t * tl.speed + tl.phase;
    tl.light.position.set(Math.cos(a) * tl.r, tl.y + Math.sin(t * 1.3 + tl.phase) * 0.25, Math.sin(a) * tl.r);
    tl.light.intensity = tl.base * (0.75 + 0.35 * Math.sin(t * 2.4 + tl.phase));
  });
  baseGlow.intensity = 10 + 2.5 * Math.sin(t * 1.8);
  // Gently swaying golden bells
  bells.forEach(b => {
    b.pivot.rotation.z = Math.sin(t * 2.3 + b.phase) * 0.12;
  });
  // Swirling golden magic sparkles rising around the tree
  for (let i = 0; i < SPARKLE_N; i++) {
    const sd = sparkleData[i];
    sd.h += sd.rise * dt;
    if (sd.h > treeTop + 0.85) sd.h = 0.7;
    sd.angle += sd.speed * dt;
    const r = Math.max(0.45, surfaceR(sd.h) + sd.offset + Math.sin(t * 1.8 + i) * 0.12);
    const j = i * 3;
    sparklePos[j] = Math.cos(sd.angle) * r;
    sparklePos[j + 1] = sd.h;
    sparklePos[j + 2] = Math.sin(sd.angle) * r;
  }
  sparkleGeo.attributes.position.needsUpdate = true;
  sparkleMat.opacity = 0.72 + 0.22 * Math.sin(t * 3.1);
  // Warm streetlamp lantern flicker
  lampLights.forEach(L => {
    const f = 1 + 0.08 * Math.sin(t * 5.2 + L.phase) + 0.04 * Math.sin(t * 11.7 + L.phase);
    L.light.intensity = 16 * f;
    L.halo.material.opacity = 0.68 * f;
  });
  // Rising winter cabin chimney smoke
  chimneySmoke.forEach(cs => {
    const p = (t * 0.14 + cs.phase) % 1;
    cs.sprite.position.set(
      cs.origin.x + Math.sin(t * 0.6 + cs.phase * 6) * 0.35 + p * 0.9,
      cs.origin.y + p * 3.4,
      cs.origin.z + Math.cos(t * 0.5 + cs.phase * 4) * 0.25
    );
    const sz = 0.55 + p * 1.9;
    cs.sprite.scale.setScalar(sz);
    cs.sprite.material.opacity = Math.sin(p * Math.PI) * 0.24;
  });
  // snow
  const wind = Math.sin(t * 0.25) * 0.35;
  for (let i = 0; i < SNOW_N; i++) {
    const j = i * 3;
    snowPos[j + 1] -= snowSpd[i] * dt * (reduceMotion ? 0.4 : 1);
    snowPos[j] += (Math.sin(t + snowPhase[i]) * 0.25 + wind) * dt;
    if (snowPos[j + 1] < 0) { snowPos[j + 1] = 20; snowPos[j] = (Math.random() - 0.5) * 44; }
  }
  snowGeo.attributes.position.needsUpdate = true;
  // mailbox label bob + hover pulse
  mailLabel.position.y = 2.45 + Math.sin(t * 2.4) * 0.08;
  const ms = mailbox.userData.base * (hoverMail ? 1.06 : 1); mailbox.scale.lerp(new THREE.Vector3(ms, ms, ms), 0.15);
  // snowmen pop-in + gentle walk around beside the tree
  const now = performance.now();
  const lerpAngle = (a, b, alpha) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * alpha;
  snowmen.forEach((s, key) => {
    const k = THREE.MathUtils.clamp((now - s.born) / 900, 0, 1);
    const e = k === 0 ? 0.001 : 1 + 2.7 * Math.pow(k - 1, 3) + 1.7 * Math.pow(k - 1, 2); // easeOutBack
    s.group.scale.setScalar(Math.max(0.001, e * 0.82));
    if (k < 1) return;

    const pos = s.group.position;
    if (s.pause > 0) {
      s.pause -= dt;
      s.body.position.y *= Math.max(0, 1 - dt * 10);
      s.body.rotation.z *= Math.max(0, 1 - dt * 10);
      const faceCam = Math.atan2(camera.position.x - pos.x, camera.position.z - pos.z);
      s.group.rotation.y = lerpAngle(s.group.rotation.y, faceCam, Math.min(1, dt * 3.5));
      return;
    }

    s.walkTime += dt;
    const dx = s.target.x - pos.x, dz = s.target.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.22 || s.walkTime > 7) {
      s.pause = 0.5 + Math.random() * 1.2;
      s.walkTime = 0;
      s.target = pickWalkTarget(pos, key);
      return;
    }

    let vx = (dx / dist) * s.speed;
    let vz = (dz / dist) * s.speed;

    // Gentle separation from nearby snowmen
    snowmen.forEach((other, okey) => {
      if (okey === key) return;
      const ox = pos.x - other.group.position.x, oz = pos.z - other.group.position.z;
      const od = Math.hypot(ox, oz);
      if (od > 0.001 && od < 1.35) {
        const push = (1.35 - od) * 1.1;
        vx += (ox / od) * push;
        vz += (oz / od) * push;
      }
    });

    // Steer around tree & mailbox
    const td = Math.hypot(pos.x, pos.z);
    if (td > 0.001 && td < TREE_MIN_R + 0.35) {
      const push = (TREE_MIN_R + 0.35 - td) * 1.8;
      vx += (pos.x / td) * push;
      vz += (pos.z / td) * push;
    }
    const mx = pos.x - mailbox.position.x, mz = pos.z - mailbox.position.z;
    const md = Math.hypot(mx, mz);
    if (md > 0.001 && md < MAILBOX_CLEAR + 0.25) {
      const push = (MAILBOX_CLEAR + 0.25 - md) * 1.8;
      vx += (mx / md) * push;
      vz += (mz / md) * push;
    }

    const spd = Math.hypot(vx, vz);
    if (spd > s.speed) { vx = (vx / spd) * s.speed; vz = (vz / spd) * s.speed; }
    pos.x += vx * dt;
    pos.z += vz * dt;
    clampSnowmanPos(pos);

    if (spd > 0.05) {
      const heading = Math.atan2(vx, vz);
      s.group.rotation.y = lerpAngle(s.group.rotation.y, heading, Math.min(1, dt * 7));
      s.waddlePhase += dt * (7.5 + s.speed * 2);
      s.body.position.y = Math.abs(Math.sin(s.waddlePhase)) * 0.12;
      s.body.rotation.z = Math.sin(s.waddlePhase) * 0.11;
    }
  });
  // bursts
  for (let b = bursts.length - 1; b >= 0; b--) {
    const B = bursts[b]; B.t += dt; const arr = B.p.geometry.attributes.position.array;
    B.vel.forEach((v, i) => { v.y -= 4 * dt; arr[i * 3] += v.x * dt; arr[i * 3 + 1] += v.y * dt; arr[i * 3 + 2] += v.z * dt; });
    B.p.geometry.attributes.position.needsUpdate = true; B.p.material.opacity = 1 - B.t / 1.6;
    if (B.t > 1.6) { scene.remove(B.p); B.p.geometry.dispose(); B.p.material.dispose(); bursts.splice(b, 1); }
  }
  renderer.render(scene, camera);
  rafId = requestAnimationFrame(tick);
}
let rafId = 0;
function startLoop() { if (!rafId) { clock.getDelta(); rafId = requestAnimationFrame(tick); } }
function stopLoop() { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }
document.addEventListener('visibilitychange', () => { document.hidden ? stopLoop() : startLoop(); });
layoutCamera();
startLoop();
if (demo) window.__xmas = { camera, mailbox, THREE };

/* =================================================================
   Mailbox UI & Invitation Popup
   ================================================================= */
const $ = s => document.querySelector(s);
const modal = $('#modal'), loginCard = $('#loginCard'), letterCard = $('#letterCard'), adminCard = $('#adminCard');
const inviteOverlay = $('#inviteOverlay');
const pityOverlay = $('#pityOverlay'), pityCard = $('#pityCard');
let session = null; // {name, pass}
let currentInvite = null;
let currentRsvp = null;
let pityStep = 0;

const PITY_STEPS = [
  {
    emoji: '🥺',
    title: 'Wait… are you really sure?',
    msg: "Kinson will be so sad if you don't come! Christmas just won't feel the same without you.",
    accept: "Okay fine, I'll come! 🎄",
    reject: "Sorry, still can't",
  },
  {
    emoji: '⛄💔',
    title: 'Even your snowman is crying…',
    msg: 'Your little snowman put on its best scarf just hoping to see you there. Pretty please?',
    accept: "Alright, I'm in! ☃",
    reject: 'No, really!',
  },
  {
    emoji: '🎄😢',
    title: 'Think about the Christmas vibes!',
    msg: 'Good food, warm laughs, holiday music, and Kinson waiting by the door… you sure you want to miss that?',
    accept: 'You convinced me, count me in! 🎉',
    reject: 'Still saying no',
  },
  {
    emoji: '🎅🙏',
    title: 'Santa checked his list twice…',
    msg: 'He said declining a Christmas invite puts you straight onto the Naughty List. Better reconsider!',
    accept: 'Save me from the Naughty List! 🎅',
    reject: 'I risk the Naughty List',
  },
  {
    emoji: '❄️😭',
    title: 'My heart just froze over…',
    msg: "It's literally snowing indoors now. Only one green button can melt this winter sadness.",
    accept: "Fine! I'll be there! 💚",
    reject: 'Let it snow',
  },
  {
    emoji: '🎁🥺',
    title: 'What if there are surprises waiting?',
    msg: "You'll never know what memories we're going to make unless you show up! Come on, say yes!",
    accept: "Okay okay, I'll go! 🎁",
    reject: 'Still declining',
  },
  {
    emoji: '🥹✨',
    title: 'Just drop by for a little while?',
    msg: "Even a short visit would make Kinson's whole Christmas! Please don't break this tiny holiday heart.",
    accept: 'Alright, see you there! ✨',
    reject: 'Nope, still no',
  },
  {
    emoji: '🦌😢',
    title: 'Rudolph lost his glow…',
    msg: 'Every time you click reject, a reindeer loses its sparkle. Click the green button to save Christmas!',
    accept: 'Save Rudolph — I accept! 🦌',
    reject: 'Sorry Rudolph',
  },
  {
    emoji: '🍪💔',
    title: 'Who is going to eat all the treats?',
    msg: 'We saved the best seat and the best snacks just for you. Surely you cannot say no to that?',
    accept: 'Did someone say snacks? Yes! 🍪',
    reject: 'Still no snacks for me',
  },
  {
    emoji: '🕯️🥺',
    title: 'Are you 1000% sure about this?',
    msg: "I can keep asking all night… because we genuinely really, really want you there with us!",
    accept: "Haha okay, I give in — I'm coming! 🎄",
    reject: 'Try me',
  },
  {
    emoji: '☃️🙏',
    title: 'Plot twist: the Reject button is broken!',
    msg: 'Looks like the only button that actually works is the big green one. Destiny says you must come!',
    accept: 'Accept my destiny! 🎄',
    reject: 'Click reject anyway',
  },
  {
    emoji: '❤️🎄',
    title: 'One last (not really last) plea!',
    msg: "Kinson put so much love into this Christmas invite for you. Press green and make everyone's day!",
    accept: "Yes!! I'll be there! ❤️🎄",
    reject: 'Ask me again…',
  },
];

function show(card) {
  modal.hidden = false;
  [loginCard, letterCard, adminCard].forEach(c => { c.hidden = c !== card; });
}
const canCloseInvite = () => currentRsvp?.status === 'accepted';
function closePityPopup() { pityOverlay.hidden = true; }
function closeInvitePopup() { closePityPopup(); inviteOverlay.hidden = true; }
function closeModal() { closeInvitePopup(); modal.hidden = true; }
modal.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
inviteOverlay.addEventListener('click', e => {
  if (e.target.closest('[data-close-invite]') && canCloseInvite()) closeInvitePopup();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!pityOverlay.hidden) return; // Keep pity prompt open until user accepts
  if (!inviteOverlay.hidden) { if (canCloseInvite()) closeInvitePopup(); return; }
  if (!modal.hidden) closeModal();
});

function openMailbox() {
  if (!connected && !demo) { toast('The mailbox isn\'t connected yet. Check back soon! ✉'); return; }
  if (session) { reopen(); return; }
  $('#loginError').textContent = '';
  show(loginCard);
  setTimeout(() => $('#user').focus(), 50);
}
async function reopen() {
  try { await login(session.name, session.pass); } catch { session = null; openMailbox(); }
}

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#user').value.trim(), pass = $('#pass').value;
  const btn = $('#loginBtn'); btn.disabled = true; $('#loginError').textContent = '';
  try {
    const ok = await login(name, pass);
    if (!ok) $('#loginError').textContent = 'That name and password don\'t match. Check for typos.';
  } catch (err) {
    $('#loginError').textContent = err.message || 'Something went wrong. Please try again.';
  } finally { btn.disabled = false; }
});

function updateLetterRsvpUI() {
  const bar = $('#letterInviteBar');
  const b = $('#letterRsvpBadge');
  if (!currentInvite?.enabled) { bar.hidden = true; return; }
  bar.hidden = false;
  if (currentRsvp?.status === 'accepted') {
    b.className = 'badge yes'; b.textContent = 'RSVP: Accepted ✓';
  } else if (currentRsvp?.status === 'declined') {
    b.className = 'badge no'; b.textContent = 'RSVP: Declined';
  } else {
    b.className = 'badge wait'; b.textContent = 'RSVP: Pending';
  }
}

function openInvitePopup() {
  if (!currentInvite?.enabled) return;
  $('#invitePopupTitle').textContent = currentInvite.title || "You're Invited! 🎄";
  const meta = $('#inviteMeta');
  meta.replaceChildren();
  if (currentInvite.event_date) meta.append(el('span', 'invite-chip', `📅 ${currentInvite.event_date}`));
  if (currentInvite.event_location) meta.append(el('span', 'invite-chip', `📍 ${currentInvite.event_location}`));
  meta.hidden = !meta.childElementCount;
  $('#invitePopupBody').textContent = currentInvite.body || '';
  $('#invitePopupBody').hidden = !currentInvite.body;
  $('#rsvpAcceptBtn').textContent = currentInvite.accept_label || "I'll be there! 🎄";
  $('#rsvpDeclineBtn').textContent = currentInvite.decline_label || "Sorry, can't make it";
  $('#inviteNote').value = currentRsvp?.note || '';
  const accepted = canCloseInvite();
  $('#inviteCloseX').hidden = !accepted;
  $('#inviteCloseLink').hidden = !accepted;
  const st = $('#invitePopupStatus');
  if (currentRsvp?.status) {
    st.hidden = false;
    st.textContent = currentRsvp.status === 'accepted'
      ? 'You previously responded: Going! You can update your response below.'
      : 'You previously responded: Can\'t make it. You can update your response below.';
  } else {
    st.hidden = true;
  }
  inviteOverlay.hidden = false;
}

function showPityPopup(step = 0) {
  pityStep = step;
  const s = PITY_STEPS[step % PITY_STEPS.length];
  $('#pityEmoji').textContent = s.emoji;
  $('#pityTitle').textContent = s.title;
  $('#pityMsg').textContent = s.msg;
  const acc = $('#pityAcceptBtn'), rej = $('#pityRejectBtn');
  acc.textContent = s.accept;
  rej.textContent = s.reject;
  const grow = Math.min(1.12, 1 + step * 0.02);
  const shrink = Math.max(0.84, 1 - step * 0.02);
  acc.style.transform = `scale(${grow})`;
  rej.style.transform = `scale(${shrink})`;
  rej.style.opacity = String(Math.max(0.65, 1 - step * 0.03));
  pityOverlay.hidden = false;
  pityCard.classList.remove('repop');
  void pityCard.offsetWidth;
  pityCard.classList.add('repop');
}

async function submitRsvp(status) {
  const btns = [$('#rsvpAcceptBtn'), $('#rsvpDeclineBtn'), $('#pityAcceptBtn'), $('#pityRejectBtn')];
  btns.forEach(b => { if (b) b.disabled = true; });
  try {
    const note = $('#inviteNote').value.trim();
    const res = await rpc('respond_invitation', {
      p_name: session.name, p_pass: session.pass, p_status: status, p_note: note,
    });
    if (res?.ok) {
      currentRsvp = { status: res.status, note: res.note, responded_at: res.responded_at };
      updateLetterRsvpUI();
      closeInvitePopup();
      toast(status === 'accepted' ? '🎉 RSVP saved — see you there!' : 'RSVP saved — thanks for letting Kinson know!');
    }
  } catch (err) {
    toast(err.message || 'Could not save RSVP. Please try again.');
  } finally {
    btns.forEach(b => { if (b) b.disabled = false; });
  }
}

$('#openInviteBtn').addEventListener('click', openInvitePopup);
$('#rsvpAcceptBtn').addEventListener('click', () => submitRsvp('accepted'));
$('#rsvpDeclineBtn').addEventListener('click', () => showPityPopup(0));
$('#pityAcceptBtn').addEventListener('click', () => submitRsvp('accepted'));
$('#pityRejectBtn').addEventListener('click', () => showPityPopup(pityStep + 1));

async function login(name, pass) {
  const res = await rpc('open_letter', { p_name: name, p_pass: pass });
  if (!res?.ok) return false;
  session = { name, pass };
  $('#pass').value = '';
  if (res.admin) { await loadAdmin(); return true; }
  const startsWithDear = /^\s*(dear|hi|hey|to)\b/i.test(res.letter || '');
  $('#letterTitle').textContent = `To ${res.name},`;
  $('#letterTitle').hidden = startsWithDear;
  $('#letterBody').textContent = res.letter || '';
  $('#signature').textContent = CONFIG.SIGNATURE;
  $('#tarotName').textContent = res.tarot;
  $('#confirmBtn').hidden = !!res.confirmed;
  $('#confirmedMsg').hidden = !res.confirmed;
  currentInvite = res.invitation || null;
  currentRsvp = res.rsvp || null;
  updateLetterRsvpUI();
  show(letterCard);
  letterCard.scrollTop = 0;
  if (currentInvite?.enabled) openInvitePopup();
  return true;
}

$('#confirmBtn').addEventListener('click', async () => {
  const btn = $('#confirmBtn'); btn.disabled = true;
  try {
    const res = await rpc('confirm_letter', { p_name: session.name, p_pass: session.pass });
    if (res?.ok) {
      closeModal();
      spawnSnowman(res.tarot, { celebrate: true });
      toast(`☃ ${res.tarot} has joined the snow!`);
    }
  } catch (err) { toast(err.message || 'Could not send your snowman. Try again.'); }
  finally { btn.disabled = false; }
});

/* ---------- Admin ---------- */
let report = null, filter = 'all', editingName = null;
const fmt = iso => iso ? new Date(iso).toLocaleString('en-HK', { timeZone: 'Asia/Hong_Kong', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

async function loadAdmin() {
  report = await rpc('admin_report', { p_name: session.name, p_pass: session.pass });
  if (!report?.ok) throw new Error('Not allowed');
  const people = Array.isArray(report.people) ? report.people : [];
  totalRecipients = people.length;
  people.forEach(p => { if (p.confirmed_at) spawnSnowman(p.tarot); });
  updateCount();
  populateTarotSuggestions();
  fillInviteForm();
  renderAdmin();
  show(adminCard);
}

function populateTarotSuggestions() {
  const dl = $('#tarotList');
  if (!dl) return;
  const used = new Set((report?.people || []).map(p => p.tarot));
  dl.replaceChildren();
  TAROT.forEach(t => {
    const opt = document.createElement('option');
    opt.value = t;
    if (used.has(t)) opt.label = `${t} (in use)`;
    dl.append(opt);
  });
}

function nextUnusedTarot() {
  const used = new Set((report?.people || []).map(p => p.tarot));
  return TAROT.find(t => !used.has(t)) || '';
}

function setAdminView(mode) {
  $('#adminTableWrap').hidden = mode !== 'table';
  $('#recipientForm').hidden = mode !== 'editor';
  $('#adminInvitePanel').hidden = mode !== 'invite';
}

function openRecipientEditor(person = null) {
  editingName = person ? person.name : null;
  $('#recipientError').textContent = '';
  $('#recipientFormTitle').textContent = person ? `Edit ${person.name}` : 'Add new receiver';
  $('#recName').value = person ? person.name : '';
  $('#recTarot').value = person ? (person.tarot || '') : nextUnusedTarot();
  $('#recPass').value = '';
  $('#recPass').required = !person;
  $('#recPass').placeholder = person ? 'Leave blank to keep current password' : 'Set login password';
  $('#recPassHint').textContent = person ? '(leave blank to keep unchanged)' : '(required)';
  $('#recLetter').value = person ? (person.letter || '') : '';
  $('#deleteRecipientBtn').hidden = !person;
  setAdminView('editor');
  setTimeout(() => $('#recName').focus(), 30);
}

$('#addPersonBtn').addEventListener('click', () => openRecipientEditor(null));
$('#cancelRecipientBtn').addEventListener('click', () => {
  editingName = null;
  setAdminView(filter === 'invite' ? 'invite' : 'table');
});

$('#recipientForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#saveRecipientBtn'); btn.disabled = true; $('#recipientError').textContent = '';
  try {
    const res = await rpc('admin_upsert_recipient', {
      p_name: session.name,
      p_pass: session.pass,
      p_original_name: editingName || '',
      p_recipient_name: $('#recName').value.trim(),
      p_recipient_pass: $('#recPass').value,
      p_tarot: $('#recTarot').value.trim(),
      p_letter: $('#recLetter').value,
    });
    if (!res?.ok) throw new Error('Could not save receiver.');
    toast(editingName ? `Updated ${res.name} ✓` : `Added ${res.name} ✓`);
    editingName = null;
    await loadAdmin();
  } catch (err) {
    $('#recipientError').textContent = err.message || 'Could not save receiver.';
  } finally { btn.disabled = false; }
});

$('#deleteRecipientBtn').addEventListener('click', async () => {
  if (!editingName) return;
  if (!window.confirm(`Delete "${editingName}" and their letter/views? This cannot be undone.`)) return;
  const btn = $('#deleteRecipientBtn'); btn.disabled = true;
  try {
    const res = await rpc('admin_delete_recipient', {
      p_name: session.name, p_pass: session.pass, p_recipient_name: editingName,
    });
    if (!res?.ok) throw new Error('Could not delete receiver.');
    toast(`Deleted ${editingName}`);
    editingName = null;
    await loadAdmin();
  } catch (err) {
    $('#recipientError').textContent = err.message || 'Could not delete receiver.';
  } finally { btn.disabled = false; }
});

function fillInviteForm() {
  const inv = report?.invitation || {};
  $('#invEnabled').checked = inv.enabled !== false;
  $('#invTitle').value = inv.title || "You're Invited! 🎄";
  $('#invDate').value = inv.event_date || '';
  $('#invLocation').value = inv.event_location || '';
  $('#invBody').value = inv.body || '';
  $('#invAcceptLabel').value = inv.accept_label || "I'll be there! 🎄";
  $('#invDeclineLabel').value = inv.decline_label || "Sorry, can't make it";
  $('#inviteAdminError').textContent = '';
}

$('#inviteAdminForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#saveInviteBtn'); btn.disabled = true; $('#inviteAdminError').textContent = '';
  try {
    const res = await rpc('admin_save_invitation', {
      p_name: session.name,
      p_pass: session.pass,
      p_enabled: $('#invEnabled').checked,
      p_title: $('#invTitle').value.trim(),
      p_body: $('#invBody').value,
      p_event_date: $('#invDate').value.trim(),
      p_event_location: $('#invLocation').value.trim(),
      p_accept_label: $('#invAcceptLabel').value.trim(),
      p_decline_label: $('#invDeclineLabel').value.trim(),
    });
    if (!res?.ok) throw new Error('Could not save invitation.');
    report.invitation = res.invitation;
    toast('Invitation updated ✓');
  } catch (err) {
    $('#inviteAdminError').textContent = err.message || 'Could not save invitation.';
  } finally { btn.disabled = false; }
});

$('#refreshBtn').addEventListener('click', () => loadAdmin().catch(e => toast(e.message)));
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  filter = t.dataset.filter;
  editingName = null;
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  renderAdmin();
}));

function renderAdmin() {
  const people = report.people || [];
  const opened = people.filter(p => p.views > 0).length, conf = people.filter(p => p.confirmed_at).length;
  const accepted = people.filter(p => p.rsvp_status === 'accepted').length;
  const views = people.reduce((s, p) => s + Number(p.views || 0), 0);
  const stats = $('#adminStats'); stats.replaceChildren();
  [
    [`${opened}/${people.length}`, 'Letters opened'],
    [`${people.length - opened}`, 'Not opened'],
    [`${conf}`, 'Snowmen sent'],
    [`${accepted}`, 'RSVP Going'],
    [`${views}`, 'Total views'],
  ].forEach(([b, s]) => { const d = el('div', 'stat'); d.append(el('b', '', b), el('span', '', s)); stats.append(d); });

  if (filter === 'invite') {
    setAdminView('invite');
    const rt = $('#rsvpTable'); rt.replaceChildren();
    rt.append(row('th', ['Name', 'RSVP', 'Note', 'Responded (HKT)']));
    const responded = people.filter(p => p.rsvp_status);
    if (!responded.length) {
      rt.append(row('td', ['No RSVP responses yet.', '', '', '']));
    } else {
      responded.forEach(p => {
        const r = row('td', [p.name, '', p.rsvp_note || '—', fmt(p.rsvp_at)]);
        r.children[1].append(badge(p.rsvp_status === 'accepted' ? 'Going' : 'Declined', p.rsvp_status === 'accepted' ? 'yes' : 'no'));
        r.children[2].className = 'ua';
        rt.append(r);
      });
    }
    return;
  }

  setAdminView('table');
  const table = $('#adminTable'); table.replaceChildren();
  if (filter === 'log') {
    table.append(row('th', ['When (HKT)', 'Who', 'IP address', 'Device']));
    const log = report.log || [];
    if (!log.length) table.append(row('td', ['No letters opened yet.', '', '', '']));
    log.forEach(l => { const r = row('td', [fmt(l.viewed_at), l.name, l.ip || '—', l.user_agent || '—']); r.children[2].className = 'ips'; r.children[3].className = 'ua'; table.append(r); });
    return;
  }
  table.append(row('th', ['Name', 'Snowman', 'Status', 'RSVP', 'Views', 'First opened', 'Last opened', 'IP addresses', 'Confirmed', 'Mail']));
  people.filter(p => filter === 'all' || (filter === 'opened' ? p.views > 0 : !(p.views > 0))).forEach(p => {
    const r = row('td', [p.name, p.tarot, '', '', String(p.views || 0), fmt(p.first_viewed), fmt(p.last_viewed), (p.ips || []).join('\n') || '—', '', '']);
    r.children[2].append(badge(p.views > 0 ? 'Opened' : 'Not opened', p.views > 0 ? 'yes' : 'no'));
    if (p.rsvp_status === 'accepted') r.children[3].append(badge('Going', 'yes'));
    else if (p.rsvp_status === 'declined') r.children[3].append(badge('Declined', 'no'));
    else r.children[3].append(badge('Pending', 'wait'));
    if (p.rsvp_note) r.children[3].append(el('span', 'rsvp-note', p.rsvp_note));
    r.children[7].className = 'ips'; r.children[7].style.whiteSpace = 'pre-line';
    r.children[8].append(p.confirmed_at ? badge(fmt(p.confirmed_at), 'yes') : badge('Not yet', 'wait'));
    const editBtn = el('button', 'ghost edit-btn', '✎ Edit');
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => openRecipientEditor(p));
    r.children[9].append(editBtn);
    table.append(r);
  });
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function row(cell, vals) { const tr = document.createElement('tr'); vals.forEach(v => tr.append(el(cell, '', v))); return tr; }
function badge(text, kind) { return el('span', `badge ${kind}`, text); }

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3600);
}

/* =================================================================
   Snowmen from the database (everyone sees them), refreshed every 30 s
   ================================================================= */
let firstLoad = true;
async function syncSnowmen() {
  if (!connected && !demo) return;
  try {
    const data = await rpc('scene_snowmen');
    const list = Array.isArray(data) ? data : (data?.confirmed || []);
    if (typeof data?.total === 'number' && data.total > 0) totalRecipients = data.total;
    list.forEach(t => spawnSnowman(t, { celebrate: !firstLoad }));
    updateCount();
    firstLoad = false;
  } catch { /* offline — try again later */ }
}
syncSnowmen();
setInterval(syncSnowmen, 30000);
updateCount();

/* =================================================================
   Music: "Last Christmas" via the YouTube player (starts on first tap)
   ================================================================= */
const music = { player: null, ready: false, audio: null, on: false, pending: false };
const musicBtn = $('#musicBtn');
function setMusicUI() { musicBtn.querySelector('span').textContent = music.on ? 'Music on' : 'Music off'; musicBtn.style.opacity = music.on ? 1 : 0.85; }
function useFallbackAudio() {
  if (music.audio) return;
  music.audio = new Audio(CONFIG.MUSIC_FILE); music.audio.loop = true; music.audio.volume = 0.55;
  music.audio.addEventListener('error', () => { music.on = false; setMusicUI(); }, { once: true });
  if (music.on) music.audio.play().catch(() => {});
}
function playMusic() {
  music.on = true; setMusicUI();
  if (music.audio) { music.audio.play().catch(() => {}); return; }
  if (music.ready) { music.player.unMute(); music.player.setVolume(55); music.player.playVideo(); } else music.pending = true;
}
function pauseMusic() {
  music.on = false; setMusicUI();
  music.audio?.pause();
  if (music.ready && !music.audio) music.player.pauseVideo();
}
window.onYouTubeIframeAPIReady = () => {
  music.player = new YT.Player('yt-player', {
    width: 200, height: 113, videoId: CONFIG.YOUTUBE_VIDEO_ID,
    playerVars: { autoplay: 0, controls: 0, loop: 1, playlist: CONFIG.YOUTUBE_VIDEO_ID, playsinline: 1, rel: 0, modestbranding: 1 },
    events: {
      onReady: () => { music.ready = true; if (music.pending) playMusic(); },
      onError: () => useFallbackAudio(),
    },
  });
};
if (CONFIG.YOUTUBE_VIDEO_ID) {
  const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = useFallbackAudio; document.head.append(s);
} else useFallbackAudio();

musicBtn.addEventListener('click', e => { e.stopPropagation(); music.on ? pauseMusic() : playMusic(); hideHint(); });
function hideHint() { $('#tapHint').classList.add('gone'); }
function firstGesture(e) {
  if (e.target === musicBtn || musicBtn.contains(e.target)) return;
  window.removeEventListener('pointerdown', firstGesture, true);
  window.removeEventListener('keydown', firstGesture, true);
  hideHint(); playMusic();
}
window.addEventListener('pointerdown', firstGesture, true);
window.addEventListener('keydown', firstGesture, true);
setMusicUI();
