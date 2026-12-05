import { Ecg } from './ecg.js';
import { createScene } from './scene.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VIEWS = ['lobby', 'room', 'queue', 'intro', 'game', 'result', 'end', 'left'];

let curLang = 'tr';
let curTheme = 'dark';
try {
  if (localStorage.getItem('vd-lang') === 'en') curLang = 'en';
  if (localStorage.getItem('vd-theme') === 'light') curTheme = 'light';
} catch { /* yoksay */ }

const isEn = () => curLang === 'en';
const tr = (trStr, enStr) => (curLang === 'en' ? enStr : trStr);
let lastOnlineCount = null;
let lastResultMsg = null;
let lastEndMsg = null;
let lastLbList = null;

const INFORMANT = { hasta: 'Hasta', anne: 'Hastanın annesi', yakin: 'Hasta yakını' };
const INFORMANT_EN = { hasta: 'Patient', anne: "Patient's mother", yakin: "Patient's relative" };
const informantLabel = key => (isEn() ? (INFORMANT_EN[key] || INFORMANT[key] || 'Patient') : (INFORMANT[key] || 'Hasta'));

const DAY_NAMES = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
const DAY_NAMES_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayNameOf = idx => (isEn() ? DAY_NAMES_EN[idx] : DAY_NAMES[idx]);

const FUNNEL_STEP_TITLES = [
  '1. Genel Kategori / Sendromik Sınıflandırma',
  '2. Patofizyolojik / Mekanizma Temelli Sınıflandırma',
  '3. Organ / Sistem Temelli Sınıflandırma',
  '4. Etiyolojik Sınıflandırma',
  '5. Spesifik Hastalık / Tanı'
];
const FUNNEL_STEP_TITLES_EN = [
  '1. General / Syndromic Category',
  '2. Pathophysiological / Mechanism Classification',
  '3. Organ / System Classification',
  '4. Etiological Classification',
  '5. Specific Disease / Diagnosis'
];
const getFunnelStepTitle = idx => (isEn() ? (FUNNEL_STEP_TITLES_EN[idx] || FUNNEL_STEP_TITLES_EN[4]) : (FUNNEL_STEP_TITLES[idx] || FUNNEL_STEP_TITLES[4]));

const VITAL_LABELS_EN = {
  'Tansiyon': 'Blood Pressure',
  'Nabız': 'Heart Rate',
  'Solunum': 'Resp. Rate',
  'Ateş': 'Temperature',
  'SpO₂': 'SpO₂',
  'Kan Şekeri': 'Blood Glucose'
};
const vitalLabel = lbl => (isEn() ? (VITAL_LABELS_EN[lbl] || lbl) : lbl);

let ws;
let oppIsBot = false;
let cfg = { google: '', rounds: 2, roundMs: 300000, freeUnits: 10, penaltyPerUnit: 2 };
let token = '';
let user = null;
let userStats = null;
let tree = [];
let funnelTree = [];
let nodes = new Map();      // düğüm id -> { node, path:[...], leaves:[...] }

// Tanı seçimi durumu (1A: Klavye ile Direkt Yazım, 2A: Genelden Özele 5 Basamaklı Huni)
let diagMode = '2A';        // '2A' | '1A'
let sel = new Set();        // 2A'da seçilen yaprak id'ler
let typedDiags = [];        // 1A'da klavyeyle yazılıp kilitlenen tanı metinleri
let completedChains = [];   // 2A'da tamamlanan 5 basamaklı zincirler: [{ steps:[...], leafId, leafLabel, step4Node, nodeStack }]
let activeChain = [];       // 2A'da şu an ilerlenen basamakların etiketleri
let activeFunnelNode = null;// 2A'da şu anki düğüm (null = Basamak 1 kök)
let funnelNodeStack = [];   // 2A'da önceki basamak düğümleri (1 kez geri dönme hakkı için)
let addingExtraChain = false;// 2A'da eşlik eden ek tanı için yeni 5 adımlı zincir açık mı
let funnelDir = 0;          // 2A adım geçiş yönü: 1 (ileri), -1 (geri/undo), 0 (başlangıç)
let undoLeft = 1;           // Vaka başına 1 kez herhangi bir yerden geri dönme hakkı

let submitted = false;
let deadline = 0;
let roundMs = 300000;
let timerId = 0;
let labTimerId = 0;
let nextId = 0;
let queueId = 0;
let myName = '';
let oppName = '';
let hadHello = false;
let authMode = 'login';
let botLevel = 'asistan';
let currentRoomPin = '';

// tur durumu
let demoCase = null;        // lobideki 3B hasta ve EKG senkronizasyonu için
let cs = null;              // hasta (temel bilgiler)
let cat = null;             // soru/muayene/tetkik listeleri
let tab = 'anamnez';
let asked = new Map();      // soru id -> { ask, text, cost }
let askOrder = [];
let findings = new Map();   // muayene satırı id -> metin
let labRes = [];            // sonucu çıkmış tetkikler
let pendingLabs = new Map();// çalışmakta olan kan/idrar tetkikleri: id -> { id, label, waitSec, waitMs, readyAt, startedAt }
let labPick = new Set();
let openGroups = new Set();
let budget = { used: 0, free: 10, penalty: 0, perUnit: 2 };
let firstTx = null;         // { prompt, options }
let selectedTxIdx = null;   // Seçilen İlk Acil Müdahale şıkkı (0..3)
let seniorHintText = '';    // Kıdemli asistan konsültasyon ipucu
let seniorMenuOpen = false; // 3 soruluk kıdemli asistan menüsü açık mı
let redZoneTriggered = false; // Son 30 sn kritik alarmı çaldı mı

let scene = null;
let sceneTried = false;
let heroEcg = null;
let cardEcg = null;
const ro = new ResizeObserver(() => {
  if (heroEcg) heroEcg.resize();
  if (cardEcg) cardEcg.resize();
});

const fmtNum = n => Number(n || 0).toLocaleString(curLang === 'en' ? 'en-US' : 'tr-TR', { maximumFractionDigits: 2 });

/* ---------- Klinik & Arayüz Ses Efektleri Motoru (Stüdyo Kalitesi Web Audio Sentezleyici) ---------- */
const sfx = (() => {
  let ctx = null;
  let bus = null;
  let enabled = true;
  let lastClickAt = 0;
  try {
    const saved = localStorage.getItem('vd-sound');
    if (saved === '0') enabled = false;
  } catch { /* yoksay */ }

  function buildRoomImpulse(c, seconds = 0.26, decay = 3.2) {
    const len = Math.max(1, Math.floor(c.sampleRate * seconds));
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * 0.55;
      }
    }
    return buf;
  }

  function getCtx() {
    if (!enabled || typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      try {
        ctx = new AC();
        const inNode = ctx.createGain();
        const dry = ctx.createGain();
        const wet = ctx.createGain();
        dry.gain.setValueAtTime(0.84, ctx.currentTime);
        wet.gain.setValueAtTime(0.18, ctx.currentTime);

        const conv = ctx.createConvolver();
        conv.buffer = buildRoomImpulse(ctx, 0.26, 3.4);

        const warmth = ctx.createBiquadFilter();
        warmth.type = 'lowpass';
        warmth.frequency.setValueAtTime(4800, ctx.currentTime);
        warmth.Q.setValueAtTime(0.55, ctx.currentTime);

        const comp = ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-16, ctx.currentTime);
        comp.knee.setValueAtTime(18, ctx.currentTime);
        comp.ratio.setValueAtTime(3.2, ctx.currentTime);
        comp.attack.setValueAtTime(0.004, ctx.currentTime);
        comp.release.setValueAtTime(0.20, ctx.currentTime);

        inNode.connect(dry);
        inNode.connect(conv);
        conv.connect(wet);
        dry.connect(warmth);
        wet.connect(warmth);
        warmth.connect(comp);
        comp.connect(ctx.destination);
        bus = inNode;
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  // Zengin akustik çan / Rhodes / tıbbi monitör tınısı (temel + oktav + yumuşak üçgen gövde)
  function bell(freq, dur = 0.16, vol = 0.09, delay = 0, slideTo = 0) {
    const c = getCtx();
    if (!c) return;
    try {
      const now = c.currentTime + delay;
      const fund = c.createOscillator();
      const body = c.createOscillator();
      const over = c.createOscillator();
      const gMain = c.createGain();
      const gBody = c.createGain();
      const gOver = c.createGain();

      fund.type = 'sine';
      body.type = 'triangle';
      over.type = 'sine';

      fund.frequency.setValueAtTime(freq, now);
      body.frequency.setValueAtTime(freq * 1.002, now);
      over.frequency.setValueAtTime(freq * 2.0, now);
      if (slideTo > 0) {
        fund.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
        body.frequency.exponentialRampToValueAtTime(slideTo * 1.002, now + dur);
        over.frequency.exponentialRampToValueAtTime(slideTo * 2.0, now + dur);
      }

      gBody.gain.setValueAtTime(0.26, now);
      gOver.gain.setValueAtTime(0.14, now);
      gOver.gain.exponentialRampToValueAtTime(0.001, now + Math.min(0.06, dur * 0.5));

      const peak = Math.min(0.16, vol);
      gMain.gain.setValueAtTime(0.0001, now);
      gMain.gain.linearRampToValueAtTime(peak, now + 0.006);
      gMain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 1.25);

      fund.connect(gMain);
      body.connect(gBody);
      gBody.connect(gMain);
      over.connect(gOver);
      gOver.connect(gMain);
      gMain.connect(bus || c.destination);

      const stopAt = now + dur * 1.25 + 0.02;
      fund.start(now); body.start(now); over.start(now);
      fund.stop(stopAt); body.stop(stopAt); over.stop(stopAt);
    } catch { /* yoksay */ }
  }

  // Tok ve temiz dokunsal arayüz tıklama sesi (cam/ahşap mikro darbe)
  function tap(freq = 1020, dur = 0.024, vol = 0.075, delay = 0) {
    const c = getCtx();
    if (!c) return;
    try {
      const now = c.currentTime + delay;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 0.38), now + dur);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(bus || c.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } catch { /* yoksay */ }
  }

  // Derin göğüs duvarı / kalp S1-S2 lub-dub bas vuruşu
  function thump(freq = 105, dur = 0.085, vol = 0.16, delay = 0) {
    const c = getCtx();
    if (!c) return;
    try {
      const now = c.currentTime + delay;
      const osc = c.createOscillator();
      const flt = c.createBiquadFilter();
      const g = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(36, freq * 0.52), now + dur);
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(240, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur * 1.15);
      osc.connect(flt);
      flt.connect(g);
      g.connect(bus || c.destination);
      osc.start(now);
      osc.stop(now + dur * 1.15 + 0.02);
    } catch { /* yoksay */ }
  }

  // Oskültasyon (wheezing / frotman vb.) ile geriye dönük uyumlu yumuşatılmış ton üreteci
  function tone(freq, dur = 0.09, type = 'sine', vol = 0.09, delay = 0, slideTo = 0) {
    const c = getCtx();
    if (!c) return;
    try {
      const now = c.currentTime + delay;
      const osc = c.createOscillator();
      const flt = c.createBiquadFilter();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo > 0) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(type === 'sawtooth' ? 950 : 3200, now);
      const peak = Math.min(0.22, vol);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + Math.min(0.015, dur * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 1.12);
      osc.connect(flt);
      flt.connect(gain);
      gain.connect(bus || c.destination);
      osc.start(now);
      osc.stop(now + dur * 1.12 + 0.02);
    } catch { /* yoksay */ }
  }

  function noiseBurst(dur = 0.08, vol = 0.035, delay = 0, bandFreq = 1100) {
    const c = getCtx();
    if (!c) return;
    try {
      const now = c.currentTime + delay;
      const len = Math.max(1, Math.floor(c.sampleRate * dur));
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource();
      src.buffer = buf;
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(bandFreq, now);
      filter.Q.setValueAtTime(2.0, now);
      const gain = c.createGain();
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(bus || c.destination);
      src.start(now);
      src.stop(now + dur + 0.01);
    } catch { /* yoksay */ }
  }

  function breathFlow(dur = 0.65, vol = 0.32, delay = 0, bandFreq = 520, q = 0.9) {
    const c = getCtx();
    if (!c) return;
    try {
      const now = c.currentTime + delay;
      const len = Math.max(1, Math.floor(c.sampleRate * dur));
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < len; i++) {
        const u = i / len;
        const env = Math.sin(Math.PI * u);
        const white = Math.random() * 2 - 1;
        prev = 0.72 * prev + 0.28 * white;
        data[i] = prev * env * 1.8;
      }
      const src = c.createBufferSource();
      src.buffer = buf;
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(bandFreq, now);
      filter.Q.setValueAtTime(q, now);
      const gain = c.createGain();
      gain.gain.setValueAtTime(vol, now);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(bus || c.destination);
      src.start(now);
      src.stop(now + dur + 0.02);
    } catch { /* yoksay */ }
  }

  return {
    isEnabled: () => enabled,
    toggle() {
      enabled = !enabled;
      try { localStorage.setItem('vd-sound', enabled ? '1' : '0'); } catch { /* yoksay */ }
      if (enabled) this.click();
      return enabled;
    },
    click() {
      const nowMs = Date.now();
      if (nowMs - lastClickAt < 35) return;
      lastClickAt = nowMs;
      tap(1080, 0.020, 0.072, 0);
      bell(1960, 0.032, 0.024, 0.004);
    },
    ask() {
      // Anamnez sorusu: sıcak Rhodes diyalog akoru (F4 -> A4 -> C5)
      tap(740, 0.018, 0.045, 0);
      bell(349.23, 0.14, 0.075, 0.01);
      bell(440.00, 0.16, 0.080, 0.055);
      bell(523.25, 0.22, 0.085, 0.105);
    },
    exam() {
      // Fizik muayene: gerçekçi S1-S2 kalp lub-dub + kristal onay tınısı
      thump(108, 0.085, 0.16, 0);
      thump(86, 0.090, 0.13, 0.12);
      bell(659.25, 0.14, 0.075, 0.23);
      bell(880.00, 0.20, 0.085, 0.29);
    },
    cuffMeasure() {
      // Otomatik tansiyon manşonu: 3 kademeli hava pompası + Korotkoff nabız + dijital ölçüm çanı
      noiseBurst(0.075, 0.042, 0.00, 950);
      noiseBurst(0.075, 0.040, 0.10, 1200);
      noiseBurst(0.070, 0.036, 0.20, 1450);
      thump(112, 0.075, 0.13, 0.29);
      bell(880.00, 0.12, 0.085, 0.38);
      bell(1318.51, 0.22, 0.095, 0.46);
    },
    thermometerBeep() {
      // Klinik dijital termometre kristal pi-pi-piii sinyali
      bell(1567.98, 0.055, 0.075, 0);
      bell(1567.98, 0.055, 0.075, 0.08);
      bell(2093.00, 0.18, 0.095, 0.16);
    },
    imagingCapture() {
      // Radyoloji / PACS deklanşör + derin rezonanslı görüntü açılış akoru
      noiseBurst(0.045, 0.040, 0, 2400);
      tap(1280, 0.022, 0.06, 0.01);
      bell(587.33, 0.16, 0.080, 0.04);
      bell(880.00, 0.20, 0.085, 0.10);
      bell(1174.66, 0.28, 0.090, 0.16);
    },
    order() {
      // Laboratuvar pnömatik tüp gönderimi + LIS barkod onayı
      noiseBurst(0.06, 0.028, 0, 1300);
      bell(587.33, 0.10, 0.075, 0.02);
      bell(783.99, 0.12, 0.082, 0.075);
      bell(1046.50, 0.20, 0.090, 0.13);
    },
    labReady() {
      // Hastane PACS / LIS sonuç hazır sıcak dörtlü celesta çanı
      bell(523.25, 0.14, 0.080, 0);
      bell(659.25, 0.15, 0.085, 0.07);
      bell(783.99, 0.17, 0.090, 0.14);
      bell(1046.50, 0.30, 0.105, 0.21);
    },
    stepLock() {
      // 2A basamak kilitleme: tok mekanik kilit + temiz oktav
      tap(780, 0.022, 0.07, 0);
      bell(523.25, 0.10, 0.072, 0.015);
      bell(783.99, 0.14, 0.078, 0.055);
    },
    chainComplete() {
      // 5. basamak spesifik tanı kilitlendi: dolgun majör akor
      bell(523.25, 0.16, 0.085, 0);
      bell(659.25, 0.18, 0.090, 0.06);
      bell(783.99, 0.20, 0.095, 0.12);
      bell(1046.50, 0.32, 0.110, 0.18);
    },
    undo() {
      tap(620, 0.020, 0.055, 0);
      bell(659.25, 0.11, 0.075, 0.01, 493.88);
      bell(493.88, 0.15, 0.070, 0.07, 392.00);
    },
    match() {
      // Eşleşme ve yeni vaka başlangıcı: sinematik klinik arena akoru
      thump(92, 0.12, 0.14, 0);
      bell(440.00, 0.18, 0.085, 0.02);
      bell(554.37, 0.20, 0.090, 0.08);
      bell(659.25, 0.22, 0.095, 0.14);
      bell(880.00, 0.36, 0.115, 0.21);
    },
    monitorBeep(hr = 75) {
      // Gerçek Philips/GE yatak başı pulse-oksimetre tonu
      const pitch = Math.min(1040, Math.max(620, 720 + (hr - 72) * 2.1));
      bell(pitch, 0.09, 0.068, 0);
    },
    submit() {
      tap(920, 0.022, 0.07, 0);
      bell(587.33, 0.12, 0.085, 0.015);
      bell(880.00, 0.15, 0.092, 0.07);
      bell(1174.66, 0.28, 0.105, 0.13);
    },
    result(good = true) {
      if (good) {
        bell(523.25, 0.18, 0.090, 0.00);
        bell(659.25, 0.18, 0.092, 0.07);
        bell(783.99, 0.20, 0.098, 0.14);
        bell(987.77, 0.24, 0.102, 0.21);
        bell(1046.50, 0.38, 0.118, 0.28);
      } else {
        // Yumuşak akustik minör iniş (cızırtısız, tok marimba karakteri)
        thump(82, 0.11, 0.12, 0);
        bell(392.00, 0.18, 0.082, 0.02);
        bell(349.23, 0.20, 0.080, 0.12);
        bell(293.66, 0.32, 0.088, 0.23);
      }
    },
    urgentTick() {
      tap(1240, 0.018, 0.055, 0);
      bell(880.00, 0.055, 0.048, 0.005);
    },
    heartLost() {
      thump(76, 0.13, 0.15, 0);
      bell(392.00, 0.16, 0.085, 0.02, 329.63);
      bell(311.13, 0.20, 0.085, 0.12, 261.63);
      bell(246.94, 0.34, 0.092, 0.23, 196.00);
    },
    heartGain() {
      bell(587.33, 0.14, 0.088, 0.00);
      bell(783.99, 0.15, 0.094, 0.065);
      bell(987.77, 0.18, 0.100, 0.13);
      bell(1174.66, 0.34, 0.115, 0.195);
    },
    seniorCall() {
      // Hastane DECT konsültasyon çağrı melodisi
      bell(783.99, 0.09, 0.080, 0.00);
      bell(1046.50, 0.09, 0.082, 0.085);
      bell(783.99, 0.09, 0.080, 0.17);
      bell(1318.51, 0.24, 0.098, 0.255);
    },
    redZoneAlarm() {
      // IEC 60601-1-8 yoğun bakım klinik uyarı üçlüsü (tok ve temiz, cızırtısız)
      bell(523.25, 0.12, 0.085, 0.00);
      bell(659.25, 0.12, 0.085, 0.14);
      bell(783.99, 0.18, 0.095, 0.28);
    },
    auscultate(rowId, findingText = '') {
      // Yüksek Sesli, Net ve Gerçekçi Stetoskop Oskültasyon & Perküsyon Sentezleyicisi
      const txt = String(findingText || '').toLowerCase();
      const hr = (cs && cs.hr) ? cs.hr : 78;
      if (rowId === 'gg_osk') {
        if (/ronküs|wheezing|ekspiryum/.test(txt)) {
          // Obstrüktif ekspiratuar sibilan ronküs / wheezing (Astım / KOAH) - 2 tam solunum döngüsü
          for (let cyc = 0; cyc < 2; cyc++) {
            const t0 = cyc * 1.25;
            // İnspiryum
            breathFlow(0.42, 0.34, t0, 560, 0.9);
            // Uzamış müzikal ekspiryum + polifonik sibilan ronküs
            breathFlow(0.72, 0.30, t0 + 0.44, 680, 1.2);
            tone(460, 0.68, 'triangle', 0.28, t0 + 0.45, 385);
            tone(615, 0.66, 'sine', 0.24, t0 + 0.47, 520);
            tone(740, 0.60, 'sine', 0.16, t0 + 0.49, 640);
          }
        } else if (/ral|krepitasyon/.test(txt)) {
          // İnspiratuar ince krepitan raller (Pnömoni / Akciğer ödemi) - Velcro çıtırtısı
          for (let cyc = 0; cyc < 2; cyc++) {
            const t0 = cyc * 1.18;
            breathFlow(0.55, 0.36, t0, 620, 0.85);
            for (let i = 0; i < 12; i++) {
              const dt = t0 + 0.14 + i * 0.032 + (i % 2) * 0.006;
              noiseBurst(0.024, 0.34, dt, 1650 + (i % 4) * 340);
              tone(1350 + (i % 3) * 280, 0.018, 'triangle', 0.18, dt, 920);
            }
            breathFlow(0.36, 0.22, t0 + 0.62, 440, 0.9);
          }
        } else if (/frotman/.test(txt)) {
          // Plevral sürtünme sesi (frotman) - deri gıcırtısı karakterinde bifazik ses
          for (let cyc = 0; cyc < 2; cyc++) {
            const t0 = cyc * 1.05;
            breathFlow(0.32, 0.38, t0, 390, 1.8);
            tone(185, 0.26, 'sawtooth', 0.18, t0 + 0.03, 140);
            breathFlow(0.32, 0.36, t0 + 0.42, 360, 1.8);
            tone(170, 0.25, 'sawtooth', 0.16, t0 + 0.45, 130);
          }
        } else {
          // Normal veziküler solunum sesi (net, dolgun inspiryum + yumuşak kısa ekspiryum)
          for (let cyc = 0; cyc < 2; cyc++) {
            const t0 = cyc * 1.15;
            breathFlow(0.58, 0.38, t0, 480, 0.75);
            tone(210, 0.48, 'sine', 0.11, t0 + 0.04, 175);
            breathFlow(0.34, 0.24, t0 + 0.62, 360, 0.85);
          }
        }
        return;
      }
      if (/^(kl_mitral|kl_trikuspit|kl_pulmoner|kl_aort|kl_karotis|td_osk)$/.test(rowId)) {
        const beatInterval = Math.max(0.42, Math.min(0.92, 60 / hr));
        const hasS3 = /s3|galo/.test(txt);
        const hasS4 = /s4/.test(txt);
        const hasMurmur = /üfürüm|bruit/.test(txt) && !/üfürüm işitilmedi|üfürüm yok|üfürüm duyulmadı/.test(txt);
        for (let b = 0; b < 4; b++) {
          const t0 = b * beatInterval;
          // S4 atriyal galo (varsa S1'in hemen önünde)
          if (hasS4) {
            tone(92, 0.075, 'triangle', 0.28, Math.max(0, t0 - 0.085), 58);
          }
          // S1 (LUB - tok ve güçlü mitral/triküspit kapanma sesi)
          tone(128, 0.095, 'triangle', 0.42, t0, 68);
          tone(86, 0.105, 'sine', 0.44, t0, 52);
          noiseBurst(0.035, 0.16, t0, 260);
          // Sistolik üfürüm veya tiroid bruit
          if (hasMurmur) {
            breathFlow(0.22, 0.38, t0 + 0.055, 580, 1.1);
          }
          // S2 (DUB - daha keskin aort/pulmoner kapanma sesi)
          tone(156, 0.08, 'triangle', 0.36, t0 + 0.22, 88);
          tone(104, 0.085, 'sine', 0.38, t0 + 0.22, 64);
          noiseBurst(0.03, 0.14, t0 + 0.22, 340);
          // S3 ventriküler galo (Kalp yetmezliği - S2'den hemen sonra)
          if (hasS3) {
            tone(98, 0.085, 'triangle', 0.34, t0 + 0.34, 56);
            tone(74, 0.09, 'sine', 0.36, t0 + 0.34, 48);
          }
        }
        return;
      }
      if (rowId === 'bt_osk') {
        // Bağırsak sesleri (normoaktif / hiperaktif borborigmi gurultusu)
        const count = /artmış|hiper/.test(txt) ? 7 : 5;
        for (let i = 0; i < count; i++) {
          const d = i * 0.23;
          tone(195 + (i % 3) * 75, 0.13, 'triangle', 0.30, d, 390 + (i % 2) * 90);
          tone(140 + (i % 2) * 50, 0.12, 'sine', 0.28, d + 0.03, 280);
          breathFlow(0.14, 0.26, d + 0.01, 640, 1.4);
        }
        return;
      }
      if (/^(gg_perk|bt_perk_kc|bt_perk_asit)$/.test(rowId)) {
        // Perküsyon (hipersonorite vs matite vs sonor) - 4 net parmak darbesi
        const isDull = /matite/.test(txt) && !/matite yok/.test(txt);
        const isHyper = /hipersonor/.test(txt);
        for (let i = 0; i < 4; i++) {
          const d = i * 0.27;
          if (isDull) {
            tone(110, 0.065, 'triangle', 0.38, d, 65);
            noiseBurst(0.03, 0.22, d, 320);
          } else if (isHyper) {
            tone(220, 0.18, 'triangle', 0.42, d, 155);
            tone(145, 0.20, 'sine', 0.36, d, 110);
          } else {
            tone(165, 0.13, 'triangle', 0.38, d, 112);
            tone(118, 0.14, 'sine', 0.34, d, 88);
          }
        }
        return;
      }
      this.exam();
    }
  };
})();

function paintSoundBtn() {
  const btn = $('#soundToggleBtn');
  if (!btn) return;
  const on = sfx.isEnabled();
  btn.classList.toggle('muted', !on);
  btn.setAttribute('aria-pressed', String(on));
  btn.title = on
    ? tr('Ses Açık (Kapatmak için tıkla)', 'Sound On (Click to mute)')
    : tr('Sessiz Mod (Açmak için tıkla)', 'Muted (Click to unmute)');
  btn.setAttribute('aria-label', tr('Ses efektlerini aç veya kapat', 'Toggle sound effects'));
}

/* ---------- Emil Kowalski Yığınlı Klinik Bildirim (Toast Stacking) Motoru ---------- */
const activeToasts = [];
function getToasterEl() {
  let el = $('#clinicalToaster');
  if (!el) {
    el = document.createElement('div');
    el.id = 'clinicalToaster';
    el.className = 'clinical-toaster';
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  return el;
}

function syncToastIndices() {
  const total = activeToasts.length;
  activeToasts.forEach((item, i) => {
    const revIndex = total - 1 - i;
    item.el.style.setProperty('--index', String(revIndex));
  });
}

function showClinicalToast(icon, title, desc = '', tone = 'ok', durationMs = 3400) {
  if (typeof document === 'undefined') return;
  const toaster = getToasterEl();
  const toastEl = document.createElement('div');
  toastEl.className = `clinical-toast tone-${tone}`;
  toastEl.style.setProperty('--index', '0');
  toastEl.innerHTML = `
    <span class="ct-icon" aria-hidden="true">${esc(icon)}</span>
    <span class="ct-body">
      <b class="ct-title">${esc(title)}</b>
      ${desc ? `<small class="ct-desc">${esc(desc)}</small>` : ''}
    </span>`;
  toaster.appendChild(toastEl);

  const entry = { el: toastEl, timer: 0 };
  activeToasts.push(entry);
  while (activeToasts.length > 3) {
    const oldest = activeToasts.shift();
    if (oldest) {
      clearTimeout(oldest.timer);
      oldest.el.remove();
    }
  }
  syncToastIndices();

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      toastEl.dataset.mounted = 'true';
    });
  });

  entry.timer = setTimeout(() => {
    toastEl.dataset.exiting = 'true';
    setTimeout(() => {
      const idx = activeToasts.indexOf(entry);
      if (idx !== -1) activeToasts.splice(idx, 1);
      toastEl.remove();
      syncToastIndices();
    }, 175);
  }, durationMs);
}

function closeModalAnimated(modalEl) {
  if (!modalEl || modalEl.hidden) return;
  modalEl.classList.add('is-closing');
  setTimeout(() => {
    modalEl.hidden = true;
    modalEl.classList.remove('is-closing');
  }, 150);
}

function setScoreAnimated(el, newVal) {
  if (!el) return;
  const prev = el.textContent;
  const next = String(newVal);
  el.textContent = next;
  if (prev !== '' && prev !== next) {
    el.classList.remove('score-pop');
    void el.offsetWidth;
    el.classList.add('score-pop');
  }
}

// Odak modunda muayene yapılan bölgeyi göstermek için arka plan koyuluğunu geçici kaldırır
let peekTimer = 0;
function peekPatient(ms = 2600) {
  document.body.classList.add('patient-peek');
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => document.body.classList.remove('patient-peek'), ms);
}

function ensureScene() {
  if (sceneTried) return scene;
  sceneTried = true;
  try {
    scene = createScene($('#scene'));
  } catch (err) {
    console.warn('3B sahne açılamadı:', err);
    scene = null;
  }
  if (!scene) $('#scene').classList.add('no-3d');
  return scene;
}

function show(v) {
  VIEWS.forEach(x => {
    const el = $('#v-' + x);
    if (el) el.hidden = x !== v;
  });
  const inGame = v === 'game';
  document.body.classList.toggle('in-game', inGame);
  document.body.classList.toggle('in-lobby', v === 'lobby');
  if (inGame && !document.body.dataset.mobTab) document.body.dataset.mobTab = 'chart';
  if (scene) { scene.setMode(inGame ? 'game' : 'lobby'); scene.start(); }
  if (heroEcg) { heroEcg.active = v === 'lobby'; if (v === 'lobby') heroEcg.resize(); }
  if (cardEcg) cardEcg.active = inGame;
  if (v === 'queue') paintQueueTip(true);
  window.scrollTo(0, 0);
}

function send(o) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(o));
    return true;
  }
  if (o && ['play', 'playBot', 'createRoom', 'joinRoom'].includes(o.t)) {
    showClinicalToast('🔌', 'Sunucu Bağlantısı Bekleniyor', 'Bağlantı henüz kurulmadı veya koptu. Lütfen birkaç saniye bekleyip tekrar dene.', 'warn', 3500);
  }
  return false;
}

const mins = ms => {
  const m = Math.round(ms / 60000);
  return m >= 1 ? `${m} ${tr('dakika', 'min')}` : `${Math.round(ms / 1000)} ${tr('saniye', 'sec')}`;
};

const initialsOf = name => {
  const parts = String(name || 'Dr').replace(/^Dr\.?\s*/i, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Dr';
  return parts.slice(0, 2).map(p => p[0].toUpperCase()).join('');
};

/* ---------- Tanı Ağacı & 2A (Genelden Özele 5 Basamak) + 1A (Klavye ile Direkt Yazım) ---------- */
function indexTree(list) {
  tree = list;
  nodes = new Map();
  (function walk(arr, trail) {
    for (const n of arr) {
      const path = trail.concat(n.label);
      const info = { node: n, path, leaves: [] };
      nodes.set(n.id, info);
      if (n.children) {
        walk(n.children, path);
        for (const c of n.children) info.leaves.push(...(nodes.get(c.id).leaves.length ? nodes.get(c.id).leaves : [c.id]));
      }
    }
  })(list, []);
}
const pathOf = id => {
  if (nodes.get(id)) return nodes.get(id).path.join(' › ');
  return String(id).replace(/^__unmatched__:/, tr('Yazılan: ', 'Typed: '));
};

function setDiagMode(mode) {
  diagMode = mode === '1A' ? '1A' : '2A';
  $('#tabMode2A').classList.toggle('on', diagMode === '2A');
  $('#tabMode1A').classList.toggle('on', diagMode === '1A');
  $('#tabMode2A').setAttribute('aria-selected', String(diagMode === '2A'));
  $('#tabMode1A').setAttribute('aria-selected', String(diagMode === '1A'));
  $('#mode2ABox').hidden = diagMode !== '2A';
  $('#mode1ABox').hidden = diagMode !== '1A';
  renderTree();
  renderTypedDiags();
  updateSelUI();
}

function syncSelectionToServer() {
  send({
    t: 'select',
    mode: diagMode,
    ids: [...sel],
    texts: typedDiags.slice(),
    txIdx: selectedTxIdx
  });
}

function renderTree() {
  const el = $('#checklist');
  if (!el) return;
  const html = [];
  const canUndoHere = !submitted && (activeChain.length > 0 || completedChains.length > 0);

  // Daha önce tamamlanmış 5 basamaklı tanı zincirleri (doğru/yanlış ipucusuz)
  if (completedChains.length > 0) {
    html.push(`<div class="completed-chains">`);
    completedChains.forEach((ch, idx) => {
      html.push(`
        <div class="locked-chain-card">
          <div class="lcc-head"><span>🔒 ${tr(`Kilitlenen Tanı Zinciri #${idx + 1}`, `Locked Diagnosis Chain #${idx + 1}`)}</span><small>${tr('İpucusuz kilitlendi', 'Locked without hints')}</small></div>
          <ol class="lcc-steps">
            ${ch.steps.map((s, si) => `<li><span class="st-num">${si + 1}.</span> ${esc(s)}</li>`).join('')}
          </ol>
        </div>`);
    });
    html.push(`</div>`);
  }

  // 1 Kere Geri Dönme Hakkı Çubuğu
  if (canUndoHere) {
    if (undoLeft > 0) {
      html.push(`
        <div class="undo-bar">
          <button type="button" class="btn undo-step-btn" data-funnel-undo="1">
            ↩ ${tr('Bir Adım Geri Dön', 'Undo One Step')} <small>(${tr(`${undoLeft} geri dönme hakkın var`, `${undoLeft} undo left`)})</small>
          </button>
        </div>`);
    } else {
      html.push(`<div class="undo-used-note">🔒 ${tr('Geri dönme hakkın bu vakada kullanıldı (0 hak kaldı)', 'Undo already used in this case (0 left)')}</div>`);
    }
  }

  // Eğer en az 1 zincir tamamlandıysa ve şu an aktif bir yeni zincir başlatılmadıysa:
  if (completedChains.length > 0 && activeChain.length === 0 && activeFunnelNode === null && !addingExtraChain) {
    if (!submitted) {
      html.push(`
        <div class="funnel-done-bar">
          <p class="funnel-done-note">${tr('Tanı zincirin kilitlendi. Aşağıdan <b>Cevabı gönder</b> diyebilir veya eşlik eden ikinci bir tanı için yeni zincir başlatabilirsin.', 'Your diagnosis chain is locked. Click <b>Submit Answer</b> below or start another chain for a secondary diagnosis.')}</p>
          <button type="button" class="btn ghost sm block" data-funnel-new="1">${tr('+ Eşlik Eden Ek Tanı İçin Yeni 5 Adımlı Daraltma Başlat', '+ Start New 5-Step Funnel for Secondary Diagnosis')}</button>
        </div>`);
    }
    el.innerHTML = html.join('');
    el.classList.toggle('locked', submitted);
    return;
  }

  // Şu anki aktif zincirde kilitlenmiş basamakları göster (doğru/yanlış ipucu YOK)
  const stepIndex = activeChain.length; // 0..4
  if (activeChain.length > 0) {
    html.push(`<div class="active-locked-trail">`);
    activeChain.forEach((lbl, idx) => {
      html.push(`
        <div class="locked-step-row">
          <span class="ls-badge">🔒 ${tr(`Adım ${idx + 1}`, `Step ${idx + 1}`)}</span>
          <div class="ls-text">
            <small>${esc(getFunnelStepTitle(idx))}</small>
            <b>${esc(lbl)}</b>
          </div>
        </div>`);
    });
    html.push(`</div>`);
  }

  // Sıradaki basamağın seçeneklerini göster (Yönlü adım geçişi + Staggered liste)
  const currentTitle = getFunnelStepTitle(stepIndex);
  const cancelExtraBtn = (addingExtraChain && completedChains.length > 0 && activeChain.length === 0 && !submitted)
    ? `<button type="button" class="fsh-cancel-extra" data-funnel-cancel-new="1">✕ ${tr('Ek Tanıdan Vazgeç', 'Cancel Extra Diagnosis')}</button>`
    : '';
  html.push(`<div class="funnel-step-stage" data-dir="${funnelDir}">`);
  html.push(`
    <div class="funnel-step-header">
      <div class="fsh-top">
        <span class="fsh-step">${completedChains.length > 0 ? tr(`Ek Tanı #${completedChains.length + 1} · `, `Extra #${completedChains.length + 1} · `) : ''}${tr(`Adım ${stepIndex + 1} / 5`, `Step ${stepIndex + 1} / 5`)}</span>
        ${cancelExtraBtn}
        <span class="fsh-undo-pill ${undoLeft > 0 ? 'has' : 'used'}">${undoLeft > 0 ? `↩ ${undoLeft} ${tr('geri dönme hakkı', 'undo left')}` : `🔒 0 ${tr('geri dönme hakkı', 'undo left')}`}</span>
      </div>
      <h4>${esc(currentTitle)}</h4>
      <small>${undoLeft > 0 ? tr('Bir seçenek belirle (vaka boyunca yalnız 1 kez geri dönme hakkın var)', 'Pick an option (only 1 undo available per case)') : tr('Geri dönme hakkın bitti; seçtiğin basamak kesin kilitlenir', 'No undo left; your selected step locks permanently')}</small>
    </div>`);

  if (stepIndex < 4) {
    const options = stepIndex === 0
      ? funnelTree
      : (activeFunnelNode && activeFunnelNode.children) ? activeFunnelNode.children : [];
    html.push(`<div class="funnel-options">`);
    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      html.push(`
        <button type="button" class="funnel-opt-btn" style="--stagger-i:${i}" data-fidx="${i}" ${submitted ? 'disabled' : ''}>
          <span class="fob-arrow" aria-hidden="true">▸</span>
          <span class="fob-label">${esc(opt.label)}</span>
        </button>`);
    }
    html.push(`</div>`);
  } else {
    // 5. Basamak: Spesifik Hastalık / Tanı yaprakları
    const leaves = (activeFunnelNode && activeFunnelNode.leaves) ? activeFunnelNode.leaves : [];
    html.push(`<div class="funnel-options leaf-options">`);
    for (let i = 0; i < leaves.length; i++) {
      const lf = leaves[i];
      const already = sel.has(lf.id);
      html.push(`
        <button type="button" class="funnel-opt-btn leaf-btn ${already ? 'picked' : ''}" style="--stagger-i:${i}" data-leaf="${esc(lf.id)}" data-label="${esc(lf.label)}" ${submitted || already ? 'disabled' : ''}>
          <span class="fob-arrow" aria-hidden="true">${already ? '🔒' : '🎯'}</span>
          <span class="fob-label">${esc(lf.label)}</span>
        </button>`);
    }
    html.push(`</div>`);
  }
  html.push(`</div>`);

  el.innerHTML = html.join('');
  el.classList.toggle('locked', submitted);
}

function renderTypedDiags() {
  const el = $('#typedDiagList');
  if (!el) return;
  if (!typedDiags.length) {
    el.innerHTML = `<p class="mini">${tr(
      `Henüz klavyeyle tanı kilitlemedin. Yukarıdaki kutuya yazıp <b>Kilitle &amp; Ekle</b> veya <b>Cevabı gönder</b> düğmesine basabilirsin (${undoLeft > 0 ? '1 geri alma hakkın var' : 'geri alma hakkın kullanıldı'}).`,
      `No typed diagnosis locked yet. Type above and click <b>Lock &amp; Add</b> or <b>Submit Answer</b> (${undoLeft > 0 ? '1 undo left' : 'undo already used'}).`
    )}</p>`;
    return;
  }
  const undoHtml = !submitted
    ? (undoLeft > 0
      ? `<div class="undo-bar"><button type="button" class="btn undo-step-btn" data-typed-undo="1">↩ ${tr('Son Yazılan Tanıyı Geri Al', 'Undo Last Typed Diagnosis')} <small>(${tr('1 geri alma hakkın var', '1 undo left')})</small></button></div>`
      : `<div class="undo-used-note">🔒 ${tr('Geri dönme hakkın bu vakada kullanıldı (0 hak kaldı)', 'Undo already used in this case (0 left)')}</div>`)
    : '';
  el.innerHTML = typedDiags.map((t, i) => `
    <div class="typed-chip">
      <span class="tc-lock" aria-hidden="true">🔒</span>
      <span class="tc-txt">${esc(t)}</span>
      <small>${tr(`Kilitlendi (#${i + 1})`, `Locked (#${i + 1})`)}</small>
    </div>`).join('') + undoHtml;
}

function updateSelUI() {
  const inputVal = $('#directDiagInput') ? $('#directDiagInput').value.trim() : '';
  const totalCount = sel.size + typedDiags.length + (diagMode === '1A' && inputVal.length >= 2 ? 1 : 0);
  const parts = [];
  if (sel.size) parts.push(tr(`${sel.size} huni tanısı`, `${sel.size} funnel dx`));
  if (typedDiags.length) parts.push(tr(`${typedDiags.length} yazılı tanı`, `${typedDiags.length} typed dx`));
  if (diagMode === '1A' && inputVal.length >= 2 && !typedDiags.includes(inputVal)) parts.push(tr('1 yazılan metin hazır', '1 typed text ready'));
  if (typeof selectedTxIdx === 'number') parts.push(tr('💉 İlk Müdahale seçildi', '💉 First-Line Tx picked'));
  $('#selCount').textContent = parts.length
    ? `${tr('Seçilen:', 'Selected:')} ${parts.join(' + ')}`
    : tr('Henüz bir tanı kilitlenmedi.', 'No diagnosis locked yet.');
  const btn = $('#submitBtn');
  if (!submitted) {
    btn.disabled = totalCount === 0;
    btn.textContent = tr('Cevabı gönder', 'Submit Answer');
  } else {
    btn.textContent = tr('Gönderildi', 'Submitted');
  }
  renderFirstTxBox();
}

let firstTxMenuOpen = true;

function renderFirstTxBox() {
  const box = $('#firstTxBox');
  const optsEl = $('#firstTxOptions');
  const promptEl = $('#firstTxPrompt');
  const bodyEl = $('#firstTxBody');
  const toggleBtn = $('#firstTxToggleBtn');
  const pickedBadge = $('#firstTxPickedBadge');
  const caret = $('#firstTxCaret');
  if (!box || !optsEl) return;
  const inputVal = $('#directDiagInput') ? $('#directDiagInput').value.trim() : '';
  const hasDiagnosis = sel.size > 0 || typedDiags.length > 0 || (diagMode === '1A' && inputVal.length >= 2);
  if (!firstTx || !Array.isArray(firstTx.options) || !firstTx.options.length || !hasDiagnosis) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if (bodyEl) bodyEl.hidden = !firstTxMenuOpen;
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(firstTxMenuOpen));
  if (caret) caret.textContent = firstTxMenuOpen ? '▾' : '▸';
  if (pickedBadge) {
    const hasPick = typeof selectedTxIdx === 'number';
    pickedBadge.hidden = !hasPick;
    if (hasPick) {
      pickedBadge.textContent = `✓ ${['A', 'B', 'C', 'D'][selectedTxIdx] || ''} ${tr('Seçildi', 'Picked')}`;
    }
  }
  if (promptEl && firstTx.prompt) promptEl.textContent = firstTx.prompt;
  optsEl.innerHTML = firstTx.options.map((opt, idx) => {
    const on = selectedTxIdx === idx;
    return `
      <button type="button" class="ftx-opt-btn ${on ? 'picked' : ''}" data-tx-idx="${idx}" ${submitted ? 'disabled' : ''}>
        <span class="ftx-letter">${['A', 'B', 'C', 'D'][idx] || '•'}</span>
        <span class="ftx-txt">${esc(opt)}</span>
        ${on ? '<span class="ftx-check" aria-hidden="true">✓</span>' : ''}
      </button>`;
  }).join('');
}

function lock() {
  $('#checklist').classList.add('locked');
  if ($('#directDiagInput')) $('#directDiagInput').disabled = true;
  if ($('#addTypedDiagBtn')) $('#addTypedDiagBtn').disabled = true;
  if ($('#firstTxOptions')) {
    $('#firstTxOptions').querySelectorAll('button').forEach(b => { b.disabled = true; });
  }
  $('#submitBtn').disabled = true;
}

/* ---------- Hasta dosyası ---------- */
function avatar(p) {
  const child = p.age < 14;
  const female = p.sex === 'K';
  const hairBack = female ? '<path d="M17 44c0-17 9-28 23-28s23 11 23 28v20H17z" fill="#2B3F46"/>' : '';
  return `<svg class="avatar" viewBox="0 0 80 80" aria-hidden="true">
    <circle cx="40" cy="40" r="40" fill="#CFE3E4"/>
    <g transform="translate(40 ${child ? 50 : 44}) scale(${child ? 0.82 : 1}) translate(-40 -44)">
      ${hairBack}
      <path d="M12 90c2-18 12-28 28-28s26 10 28 28z" fill="#0E5A63"/>
      <circle cx="40" cy="38" r="14" fill="#F0CFB5"/>
      <path d="M27 34c1-9 6-14 13-14s12 5 13 14c-4-4-8-6-13-6s-9 2-13 6z" fill="#2B3F46"/>
    </g>
  </svg>`;
}

function flagGlyph(f) {
  if (f === 'high') return '<span class="fg" aria-hidden="true">▲</span><span class="sr">yüksek</span>';
  if (f === 'low') return '<span class="fg" aria-hidden="true">▼</span><span class="sr">düşük</span>';
  return '';
}

const IMAGING_IDS = new Set(['ekg', 'akciger_grafisi', 'pef', 'batin_usg', 'bos', 'bt_anjiyo', 'eko', 'beyin_bt', 'batin_bt', 'endoskopi']);
const IMAGING_META = {
  ekg:             { icon: '📈', modality: '12 Derivasyonlu EKG', badge: 'EKG · 25 mm/s' },
  akciger_grafisi: { icon: '🩻', modality: 'PA Akciğer Grafisi (Röntgen)', badge: 'PA Grafi · CR' },
  pef:             { icon: '🌬️', modality: 'Tepe Akım Hızı (PEF) Spirometri', badge: 'Akım-Hacim · PEF' },
  batin_usg:       { icon: '🔊', modality: 'Batın Ultrasonografisi (B-Mod USG)', badge: '3.5–7.5 MHz USG' },
  bos:             { icon: '🔬', modality: 'Lomber Ponksiyon / BOS Mikroskopisi', badge: 'BOS · Sitoloji' },
  bt_anjiyo:       { icon: '🌀', modality: 'Toraks BT Pulmoner Anjiyografi (BTPA)', badge: 'Kontrastlı BT' },
  eko:             { icon: '🫀', modality: 'Transtorasik Ekokardiyografi (EKO)', badge: 'EKO · Doppler' },
  beyin_bt:        { icon: '🧠', modality: 'Kontrastsız Beyin BT', badge: 'Kraniyal BT' },
  batin_bt:        { icon: '🩻', modality: 'Abdominal BT', badge: 'Batın BT' },
  endoskopi:       { icon: '🩺', modality: 'Üst GİS Endoskopisi', badge: 'Özofagogastroduodenoskopi' }
};
let activeImagingId = '';

function getCapturedImagingLabs() {
  return labRes.filter(l => IMAGING_IDS.has(l.id));
}

function buildImagingSvg(labItem) {
  const id = labItem.id;
  const val = String(labItem.value || '').toLowerCase();
  const pName = cs && cs.patient ? `${cs.patient.name} (${cs.patient.age}${cs.patient.sex})` : 'Hasta';
  const hr = cs ? cs.hr : 78;

  if (id === 'ekg') {
    const isStemi = /st segment yüksel/.test(val);
    const isStDep = /st çökmesi/.test(val);
    const isS1Q3 = /s1q3t3/.test(val);
    const isQWave = /q dalgaları/.test(val);
    let gridLines = '';
    for (let x = 0; x <= 680; x += 17) {
      gridLines += `<line x1="${x}" y1="0" x2="${x}" y2="290" stroke="${x % 85 === 0 ? 'rgba(244,63,94,0.28)' : 'rgba(244,63,94,0.11)'}" stroke-width="${x % 85 === 0 ? '1.1' : '0.6'}"/>`;
    }
    for (let y = 0; y <= 290; y += 17) {
      gridLines += `<line x1="0" y1="${y}" x2="680" y2="${y}" stroke="${y % 85 === 0 ? 'rgba(244,63,94,0.28)' : 'rgba(244,63,94,0.11)'}" stroke-width="${y % 85 === 0 ? '1.1' : '0.6'}"/>`;
    }
    const beatCycle = (x0, y0, stShift = 0, deepQ = false, invT = false) => {
      const qY = deepQ ? y0 + 26 : y0 + 5;
      const rY = y0 - 44;
      const sY = y0 + (isS1Q3 ? 20 : 10) - stShift * 0.5;
      const jY = y0 - stShift;
      const tPeak = invT ? y0 + 18 : (stShift > 10 ? y0 - stShift - 14 : y0 - 15);
      return `M ${x0} ${y0} L ${x0 + 14} ${y0} Q ${x0 + 22} ${y0 - 9} ${x0 + 30} ${y0} L ${x0 + 38} ${y0} L ${x0 + 42} ${qY} L ${x0 + 48} ${rY} L ${x0 + 54} ${sY} L ${x0 + 58} ${jY} C ${x0 + 72} ${jY}, ${x0 + 78} ${tPeak}, ${x0 + 92} ${tPeak} C ${x0 + 104} ${tPeak}, ${x0 + 110} ${y0}, ${x0 + 122} ${y0} L ${x0 + 145} ${y0}`;
    };
    const stAnt = isStemi ? 24 : 0;
    const stLat = isStDep ? -14 : 0;
    const traceLeadII = [20, 175, 330, 485].map(x => beatCycle(x, 82, isStDep ? -11 : 0, false, isStDep)).join(' ');
    const traceV2 = [20, 175, 330, 485].map(x => beatCycle(x, 178, stAnt, isQWave, isS1Q3)).join(' ');
    const traceV5 = [20, 175, 330, 485].map(x => beatCycle(x, 252, stLat, false, isStDep)).join(' ');
    const badgeCol = isStemi || isStDep || isS1Q3 ? '#FB7185' : '#34D399';
    return `<svg class="im-svg ekg-paper" viewBox="0 0 680 290" role="img" aria-label="12 Derivasyonlu EKG Görüntüsü">
      <rect width="680" height="290" fill="#130D14"/>
      ${gridLines}
      <text x="16" y="22" fill="#F8FAFC" font-size="12" font-weight="700" font-family="monospace">12-KANAL ELEKTROKARDİYOGRAFİ · ${esc(pName)} · HR: ${hr} /dk · 25 mm/s 10 mm/mV</text>
      <text x="16" y="56" fill="#F43F5E" font-size="12" font-weight="700" font-family="monospace">Derivasyon II (Ritim)</text>
      <path d="${traceLeadII}" fill="none" stroke="#38BDF8" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="16" y="142" fill="#F43F5E" font-size="12" font-weight="700" font-family="monospace">V1–V4 (Anterior Prekordiyal)${isStemi ? '  [▲ ST ELEVASYONU]' : isQWave ? '  [Patolojik Q Dalgası]' : isS1Q3 ? '  [S1Q3T3 / Sağ Yüklenme]' : ''}</text>
      <path d="${traceV2}" fill="none" stroke="${badgeCol}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="16" y="224" fill="#F43F5E" font-size="12" font-weight="700" font-family="monospace">V5–V6 / DII-DIII-aVF${isStDep ? '  [▼ ST ÇÖKMESİ &amp; T NEGATİFLİĞİ]' : ''}</text>
      <path d="${traceV5}" fill="none" stroke="#4ADE80" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  if (id === 'akciger_grafisi') {
    const isPneumonia = /konsolidasyon/.test(val);
    const isEdema = /kardiyomegali/.test(val);
    const isHyper = /hiperinflasyon/.test(val);
    const ribs = [70, 96, 122, 148, 174, 200].map((ry, i) => {
      const w = 85 + i * 8;
      return `<path d="M 332 ${ry} Q ${332 - w * 0.6} ${ry - 10} ${332 - w} ${ry + 18}" fill="none" stroke="rgba(226,238,248,0.26)" stroke-width="5" stroke-linecap="round"/>
              <path d="M 348 ${ry} Q ${348 + w * 0.6} ${ry - 10} ${348 + w} ${ry + 18}" fill="none" stroke="rgba(226,238,248,0.26)" stroke-width="5" stroke-linecap="round"/>`;
    }).join('');
    const rightDiaphragmY = isHyper ? 248 : 226;
    const leftDiaphragmY = isHyper ? 250 : 230;
    const heartRx = isEdema ? 68 : 42;
    return `<svg class="im-svg xray-view" viewBox="0 0 680 310" role="img" aria-label="PA Akciğer Grafisi">
      <defs>
        <radialGradient id="xrBg" cx="50%" cy="48%" r="58%">
          <stop offset="0%" stop-color="#1E2D3B"/>
          <stop offset="100%" stop-color="#070C12"/>
        </radialGradient>
        <radialGradient id="lungGrad" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stop-color="#060B10"/>
          <stop offset="100%" stop-color="#162330"/>
        </radialGradient>
        <radialGradient id="consolGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="rgba(232,244,252,0.88)"/>
          <stop offset="65%" stop-color="rgba(186,214,232,0.52)"/>
          <stop offset="100%" stop-color="rgba(186,214,232,0)"/>
        </radialGradient>
      </defs>
      <rect width="680" height="310" fill="url(#xrBg)"/>
      <!-- R / L Radyoloji İşareti -->
      <rect x="24" y="20" width="28" height="28" rx="5" fill="rgba(56,189,248,0.16)" stroke="#38BDF8"/>
      <text x="38" y="39" text-anchor="middle" fill="#38BDF8" font-size="15" font-weight="800" font-family="monospace">R</text>
      <text x="64" y="36" fill="#94A3B8" font-size="11" font-family="monospace">PA TORAKS RADYOGRAFİSİ · ${esc(pName)}</text>
      <!-- Omurga ve Trakea -->
      <rect x="331" y="28" width="18" height="245" rx="6" fill="rgba(226,240,250,0.34)"/>
      <rect x="336" y="28" width="8" height="72" rx="3" fill="rgba(10,18,26,0.72)"/>
      <!-- Klavikulalar -->
      <path d="M 330 56 Q 260 42 195 62" fill="none" stroke="rgba(235,245,255,0.62)" stroke-width="6" stroke-linecap="round"/>
      <path d="M 350 56 Q 420 42 485 62" fill="none" stroke="rgba(235,245,255,0.62)" stroke-width="6" stroke-linecap="round"/>
      <!-- Sağ Akciğer (Ekranda Sol) ve Sol Akciğer (Ekranda Sağ) -->
      <path d="M 326 58 C 255 54, 205 98, 202 ${rightDiaphragmY} Q 264 ${isHyper ? rightDiaphragmY - 3 : rightDiaphragmY - 22} 326 ${rightDiaphragmY - 6} Z" fill="url(#lungGrad)" stroke="rgba(148,184,210,0.35)" stroke-width="1.5"/>
      <path d="M 354 58 C 425 54, 475 98, 478 ${leftDiaphragmY} Q 416 ${isHyper ? leftDiaphragmY - 3 : leftDiaphragmY - 22} 354 ${leftDiaphragmY - 6} Z" fill="url(#lungGrad)" stroke="rgba(148,184,210,0.35)" stroke-width="1.5"/>
      ${ribs}
      <!-- Kardiyak Silüet -->
      <ellipse cx="${isEdema ? 366 : 358}" cy="182" rx="${heartRx}" ry="${isEdema ? 54 : 46}" fill="rgba(232,243,252,0.78)"/>
      ${isPneumonia ? `
        <!-- Sağ Alt Lob Lober Konsolidasyon + Hava Bronkogramı -->
        <ellipse cx="262" cy="196" rx="54" ry="38" fill="url(#consolGrad)"/>
        <path d="M 285 174 L 254 196 M 268 185 L 246 206" stroke="rgba(15,28,40,0.75)" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="262" cy="196" r="44" fill="none" stroke="#F59E0B" stroke-width="1.6" stroke-dasharray="5 4"/>
        <text x="115" y="278" fill="#FBBF24" font-size="11" font-weight="700" font-family="monospace">▲ Sağ Alt Lob Konsolidasyon + Hava Bronkogramı</text>
      ` : ''}
      ${isEdema ? `
        <!-- Kardiyomegali + Bilateral Plevral Efüzyon + Hiler Dolgunluk -->
        <path d="M 202 208 L 202 232 L 265 226 Z" fill="rgba(226,240,252,0.76)"/>
        <path d="M 478 208 L 478 232 L 415 226 Z" fill="rgba(226,240,252,0.76)"/>
        <ellipse cx="305" cy="142" rx="26" ry="22" fill="rgba(220,238,252,0.42)"/>
        <ellipse cx="385" cy="142" rx="28" ry="22" fill="rgba(220,238,252,0.42)"/>
        <text x="150" y="282" fill="#F87171" font-size="11" font-weight="700" font-family="monospace">▲ Kardiyomegali (KTO &gt; 0.55) + Bilateral Plevral Efüzyon</text>
      ` : ''}
      ${isHyper ? `
        <!-- Hiperinflasyon & Diyafram Düzleşmesi -->
        <line x1="196" y1="${rightDiaphragmY}" x2="484" y2="${leftDiaphragmY}" stroke="#38BDF8" stroke-width="1.8" stroke-dasharray="6 4"/>
        <text x="165" y="284" fill="#38BDF8" font-size="11" font-weight="700" font-family="monospace">▲ Hiperinflasyon · Diyafram Kubbesinde Düzleşme</text>
      ` : ''}
      ${(!isPneumonia && !isEdema && !isHyper) ? `
        <text x="205" y="282" fill="#34D399" font-size="11" font-weight="700" font-family="monospace">✓ Akciğer Parankimi Temiz · Sinüsler Açık · KTO Normal</text>
      ` : ''}
    </svg>`;
  }

  if (id === 'batin_usg') {
    const isAppendicitis = /apendiks/.test(val);
    const isPyelo = /böbrek/.test(val) || /ekojenite/.test(val);
    return `<svg class="im-svg usg-view" viewBox="0 0 680 300" role="img" aria-label="Batın Ultrasonografisi">
      <rect width="680" height="300" fill="#060A0F"/>
      <text x="20" y="26" fill="#38BDF8" font-size="12" font-weight="700" font-family="monospace">B-MOD ULTRASONOGRAFİ · KONVEKS PROB 5.0 MHz · ${esc(pName)}</text>
      <text x="580" y="26" fill="#94A3B8" font-size="11" font-family="monospace">MI: 1.1 · TIS: 0.4</text>
      <!-- Konveks Sektör Konisi -->
      <path d="M 250 42 Q 340 28 430 42 L 565 268 Q 340 296 115 268 Z" fill="#131E29" stroke="rgba(56,189,248,0.35)" stroke-width="1.5"/>
      <!-- Akustik speckle katmanları -->
      <path d="M 210 95 Q 340 82 470 95" fill="none" stroke="rgba(203,225,245,0.22)" stroke-width="3"/>
      <path d="M 175 150 Q 340 132 505 150" fill="none" stroke="rgba(203,225,245,0.16)" stroke-width="2"/>
      ${isAppendicitis ? `
        <!-- Target Sign (Hedef Tahtası Görünümü - Non-kompresibl 9mm Apendiks) -->
        <circle cx="340" cy="168" r="42" fill="#091017" stroke="#E2E8F0" stroke-width="7"/>
        <circle cx="340" cy="168" r="24" fill="#1E293B" stroke="#94A3B8" stroke-width="4"/>
        <circle cx="340" cy="168" r="9" fill="#F8FAFC"/>
        <!-- Sarı Kaliper Ölçüm Çizgisi (+ ... +) -->
        <line x1="294" y1="168" x2="386" y2="168" stroke="#FACC15" stroke-width="2" stroke-dasharray="4 3"/>
        <text x="284" y="173" fill="#FACC15" font-size="16" font-weight="800" font-family="monospace">+</text>
        <text x="382" y="173" fill="#FACC15" font-size="16" font-weight="800" font-family="monospace">+</text>
        <text x="405" y="164" fill="#FACC15" font-size="12" font-weight="700" font-family="monospace">D1: 9.2 mm (Non-kompresibl)</text>
        <text x="405" y="182" fill="#FB7185" font-size="11" font-weight="700" font-family="monospace">▲ Hedef Tahtası (Target Sign)</text>
      ` : isPyelo ? `
        <!-- Sağ Böbrek Parankim Ekojenite Artışı -->
        <ellipse cx="340" cy="168" rx="78" ry="44" transform="rotate(-12 340 168)" fill="#263849" stroke="#CBD5E1" stroke-width="4"/>
        <ellipse cx="340" cy="168" rx="38" ry="18" transform="rotate(-12 340 168)" fill="#0F172A" stroke="#94A3B8" stroke-width="2"/>
        <text x="210" y="248" fill="#FBBF24" font-size="12" font-weight="700" font-family="monospace">▲ Sağ Böbrek Korteks Ekojenitesinde Artış · Pelvikaliksiyel Ektazi Yok</text>
      ` : `
        <ellipse cx="340" cy="168" rx="72" ry="40" fill="#1B2A38" stroke="rgba(203,213,225,0.45)" stroke-width="2.5"/>
        <text x="235" y="248" fill="#34D399" font-size="12" font-weight="700" font-family="monospace">✓ Batın Solid Organlar ve Lümenli Yapılar Doğal</text>
      `}
      <!-- Derinlik Cetveli -->
      <text x="585" y="80" fill="#64748B" font-size="10" font-family="monospace">2 cm</text>
      <text x="585" y="140" fill="#64748B" font-size="10" font-family="monospace">5 cm</text>
      <text x="585" y="200" fill="#64748B" font-size="10" font-family="monospace">8 cm</text>
      <text x="585" y="260" fill="#64748B" font-size="10" font-family="monospace">12 cm</text>
    </svg>`;
  }

  if (id === 'bt_anjiyo') {
    const hasEmbolism = /dolum defekt/.test(val) || /emboli/.test(val);
    return `<svg class="im-svg ct-view" viewBox="0 0 680 300" role="img" aria-label="BT Pulmoner Anjiyografi Aksiyel Kesit">
      <rect width="680" height="300" fill="#05080D"/>
      <text x="20" y="25" fill="#38BDF8" font-size="12" font-weight="700" font-family="monospace">BT PULMONER ANJİYOGRAFİ (AKSİYEL KESİT · KONTRASTLI) · ${esc(pName)}</text>
      <!-- Toraks Dış Çeperi -->
      <ellipse cx="340" cy="158" rx="170" ry="112" fill="#18222D" stroke="#CBD5E1" stroke-width="5"/>
      <!-- Sağ ve Sol Akciğer Parankimi -->
      <ellipse cx="258" cy="154" rx="68" ry="82" fill="#090E14" stroke="#475569" stroke-width="1.5"/>
      <ellipse cx="422" cy="154" rx="68" ry="82" fill="#090E14" stroke="#475569" stroke-width="1.5"/>
      <!-- Vertebra Korpusu & Sternum -->
      <circle cx="340" cy="238" r="22" fill="#F1F5F9"/>
      <rect x="326" y="52" width="28" height="10" rx="4" fill="#F1F5F9"/>
      <!-- Asendan ve Desendan Aort -->
      <circle cx="318" cy="128" r="18" fill="#E2E8F0"/>
      <circle cx="362" cy="206" r="14" fill="#E2E8F0"/>
      <!-- Ana Pulmoner Arter Trunkusu ve Sağ/Sol Dalları (Kontrastlı Parlak Lümen) -->
      <path d="M 342 118 L 342 156 L 265 168 M 342 156 L 415 168" fill="none" stroke="#F8FAFC" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
      ${hasEmbolism ? `
        <!-- Koyu Trombüs Dolum Defektleri -->
        <ellipse cx="288" cy="164" rx="14" ry="7" transform="rotate(-10 288 164)" fill="#1E293B" stroke="#FB7185" stroke-width="2"/>
        <ellipse cx="392" cy="164" rx="13" ry="6.5" transform="rotate(10 392 164)" fill="#1E293B" stroke="#FB7185" stroke-width="2"/>
        <line x1="288" y1="154" x2="245" y2="95" stroke="#FB7185" stroke-width="2"/>
        <text x="155" y="88" fill="#FB7185" font-size="11" font-weight="800" font-family="monospace">▲ Segmenter Dolum Defekti (Trombüs)</text>
      ` : `
        <text x="200" y="286" fill="#34D399" font-size="11" font-weight="700" font-family="monospace">✓ Pulmoner Arteriyel Yatak Homojen Kontrastlanıyor · Dolum Defekti Yok</text>
      `}
    </svg>`;
  }

  if (id === 'pef') {
    const pefNum = parseInt(val, 10) || 95;
    const isLow = pefNum < 80;
    const peakY = isLow ? 172 : 68;
    const curvePath = isLow
      ? `M 80 240 L 135 ${peakY} Q 210 218 330 232 L 540 240 Z`
      : `M 80 240 L 150 ${peakY} L 360 165 L 540 240 Z`;
    return `<svg class="im-svg pef-view" viewBox="0 0 680 290" role="img" aria-label="PEF Akım Hacim Eğrisi">
      <rect width="680" height="290" fill="#0B131E"/>
      <text x="20" y="26" fill="#38BDF8" font-size="12" font-weight="700" font-family="monospace">SPİROMETRİ &amp; TEPE AKIM HIZI (PEF) AKIM-HACİM EĞRİSİ · ${esc(pName)}</text>
      <line x1="80" y1="45" x2="80" y2="240" stroke="#475569" stroke-width="2"/>
      <line x1="80" y1="240" x2="600" y2="240" stroke="#475569" stroke-width="2"/>
      <!-- Beklenen Normal Eğri (Kesikli) -->
      <path d="M 80 240 L 150 68 L 360 165 L 540 240" fill="none" stroke="rgba(148,163,184,0.45)" stroke-width="2" stroke-dasharray="6 4"/>
      <!-- Hastanın Ölçülen Eğrisi -->
      <path d="${curvePath}" fill="${isLow ? 'rgba(244,63,94,0.22)' : 'rgba(52,211,153,0.20)'}" stroke="${isLow ? '#FB7185' : '#34D399'}" stroke-width="3"/>
      <circle cx="${isLow ? 135 : 150}" cy="${peakY}" r="5" fill="#FACC15"/>
      <text x="${isLow ? 150 : 165}" y="${peakY + 4}" fill="#FACC15" font-size="13" font-weight="800" font-family="monospace">PEF: %${pefNum} Beklenen ${isLow ? '(Obstrüktif Çanaklaşma ▼)' : '(Normal)'}</text>
      <text x="86" y="60" fill="#94A3B8" font-size="10" font-family="monospace">Akım (L/sn)</text>
      <text x="520" y="262" fill="#94A3B8" font-size="10" font-family="monospace">Hacim (L)</text>
    </svg>`;
  }

  // Lomber Ponksiyon / BOS Analizi (id === 'bos')
  if (id === 'bos') {
  const isPurulent = /bulanık/.test(val) || /nötrofil/.test(val);
  return `<svg class="im-svg bos-view" viewBox="0 0 680 290" role="img" aria-label="BOS Analizi ve Mikroskopi">
    <rect width="680" height="290" fill="#0B131E"/>
    <text x="20" y="26" fill="#38BDF8" font-size="12" font-weight="700" font-family="monospace">LOMBER PONKSİYON · BOS MAKROSKOPİ &amp; SİTOLOJİ MİKROSKOPİSİ · ${esc(pName)}</text>
    <!-- BOS Tüpü -->
    <rect x="85" y="58" width="54" height="175" rx="27" fill="rgba(255,255,255,0.08)" stroke="#94A3B8" stroke-width="2.5"/>
    <path d="M 88 105 L 136 105 L 136 206 Q 112 232 88 206 Z" fill="${isPurulent ? 'rgba(234,224,168,0.82)' : 'rgba(186,230,253,0.38)'}"/>
    <text x="112" y="256" text-anchor="middle" fill="#E2E8F0" font-size="11" font-weight="700" font-family="monospace">${isPurulent ? 'Bulanık (Pürülan)' : 'Berrak (Kaya Suyu)'}</text>
    <!-- Mikroskopi Sahası -->
    <circle cx="385" cy="148" r="88" fill="#161F30" stroke="#38BDF8" stroke-width="3"/>
    ${isPurulent ? `
      <g fill="#C084FC" opacity="0.9">
        <circle cx="345" cy="120" r="8"/><circle cx="349" cy="123" r="4" fill="#581C87"/>
        <circle cx="395" cy="112" r="9"/><circle cx="392" cy="110" r="4" fill="#581C87"/>
        <circle cx="368" cy="152" r="8.5"/><circle cx="370" cy="154" r="4" fill="#581C87"/>
        <circle cx="422" cy="148" r="8"/><circle cx="420" cy="146" r="4" fill="#581C87"/>
        <circle cx="352" cy="182" r="9"/><circle cx="355" cy="180" r="4" fill="#581C87"/>
        <circle cx="404" cy="184" r="8.5"/><circle cx="402" cy="186" r="4" fill="#581C87"/>
        <circle cx="382" cy="132" r="7.5"/><circle cx="430" cy="124" r="7.5"/>
      </g>
      <text x="500" y="118" fill="#FB7185" font-size="12" font-weight="800" font-family="monospace">▲ PNL Hakimiyetli Pleositoz</text>
      <text x="500" y="140" fill="#F8FAFC" font-size="11" font-family="monospace">• Lökosit: 2.400 /µL (%90 Nötrofil)</text>
      <text x="500" y="160" fill="#F8FAFC" font-size="11" font-family="monospace">• Protein: 280 mg/dL (▲ Yüksek)</text>
      <text x="500" y="180" fill="#F8FAFC" font-size="11" font-family="monospace">• Glukoz: 18 mg/dL (▼ Hipoglikoraji)</text>
    ` : `
      <text x="500" y="138" fill="#34D399" font-size="12" font-weight="800" font-family="monospace">✓ Normal BOS Mikroskopisi</text>
      <text x="500" y="160" fill="#CBD5E1" font-size="11" font-family="monospace">• Hücre (Lökosit/Eritrosit) yok</text>
      <text x="500" y="180" fill="#CBD5E1" font-size="11" font-family="monospace">• Protein &amp; Glukoz normal</text>
    `}
  </svg>`;
  }

  // EKO, Beyin BT, Batın BT, Endoskopi için PACS Rapor Görseli
  const meta = IMAGING_META[id] || { icon: '🩻', modality: labItem.label || id, badge: 'PACS' };
  const isAbn = labItem.flag === 'high' || labItem.flag === 'low';
  const rawTxt = String(labItem.value || 'Normal bulgular.');
  const words = rawTxt.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 56) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) lines.push(cur);
  const textRows = lines.slice(0, 6).map((ln, i) => `<text x="36" y="${126 + i * 22}" fill="#F1F5F9" font-size="12.5" font-family="monospace">${esc(ln)}</text>`).join('');
  return `<svg viewBox="0 0 680 290" class="pacs-svg" role="img" aria-label="${esc(meta.modality)}">
    <rect width="680" height="290" fill="#0B1320"/>
    <rect x="20" y="20" width="640" height="250" rx="12" fill="#111C2E" stroke="${isAbn ? '#FB7185' : '#38BDF8'}" stroke-width="1.5"/>
    <text x="36" y="50" fill="#38BDF8" font-size="11" font-weight="700" font-family="monospace">${esc(meta.badge)} // ${esc(pName)}</text>
    <text x="36" y="76" fill="#FFFFFF" font-size="16" font-weight="800" font-family="sans-serif">${esc(meta.modality)}</text>
    <line x1="36" y1="92" x2="644" y2="92" stroke="rgba(148,163,184,0.22)"/>
    ${textRows}
    <text x="36" y="252" fill="${isAbn ? '#FB7185' : '#34D399'}" font-size="11.5" font-weight="700" font-family="monospace">${isAbn ? '▲ ANORMAL BULGU RAPORLANDI' : '✓ NORMAL SINIRLARDA'}</text>
  </svg>`;
}

function updateImagingBadges() {
  const imgs = getCapturedImagingLabs();
  const hudBtn = $('#hudImagingBtn');
  if (hudBtn) {
    hudBtn.classList.toggle('has-images', imgs.length > 0);
    if ($('#hudImagingCount')) $('#hudImagingCount').textContent = String(imgs.length);
  }
  const tabBtn = $('#tabBtnGoruntuleme');
  if (tabBtn) {
    const lbl = tr('Görüntüler', 'Imaging');
    tabBtn.innerHTML = imgs.length > 0
      ? `${lbl} <span class="tab-ok-badge">${imgs.length}</span>`
      : lbl;
  }
}

function openImagingModal(focusId = '') {
  const modal = $('#imagingModal');
  if (!modal) return;
  const imgs = getCapturedImagingLabs();
  if (focusId && imgs.some(x => x.id === focusId)) {
    activeImagingId = focusId;
  } else if (!activeImagingId || !imgs.some(x => x.id === activeImagingId)) {
    activeImagingId = imgs[0] ? imgs[0].id : '';
  }
  sfx.imagingCapture();
  if (imgs.length) send({ t: 'statEvent', kind: 'viewImaging' });
  renderImagingModal();
  modal.hidden = false;
}

function closeImagingModal() {
  closeModalAnimated($('#imagingModal'));
}

function renderImagingModal() {
  const thumbList = $('#imagingThumbList');
  const viewer = $('#imagingViewerArea');
  if (!thumbList || !viewer) return;
  const imgs = getCapturedImagingLabs();
  if (!imgs.length) {
    thumbList.innerHTML = `<div class="im-empty-side">${tr('Henüz görüntü çekilmedi', 'No imaging captured yet')}</div>`;
    viewer.innerHTML = `
      <div class="im-empty-state">
        <span class="im-empty-ico" aria-hidden="true">🩻</span>
        <h3>${tr('Henüz Çekilmiş Görüntü Yok', 'No Imaging Captured Yet')}</h3>
        <p>${tr(
          'Hasta dosyasındaki <b>Tetkik › Görüntüleme ve işlev testleri</b> bölümünden <b>EKG, PA Akciğer Grafisi, Batın USG, BT Pulmoner Anjiyografi, PEF</b> veya <b>BOS analizi</b> istediğinde çekilen tüm görüntüler burada arşivlenir.',
          'Order an <b>ECG, Chest X-Ray (PA), Abdominal US, CT Pulmonary Angiography, PEF</b> or <b>CSF analysis</b> under <b>Labs › Imaging &amp; Function Tests</b> to view PACS images here.'
        )}</p>
        <button type="button" class="btn primary sm" id="goOrderImagingBtn">${tr('Tetkik Sekmesine Git', 'Go to Labs Tab')}</button>
      </div>`;
    const goBtn = $('#goOrderImagingBtn');
    if (goBtn) {
      goBtn.addEventListener('click', () => {
        closeImagingModal();
        tab = 'tetkik';
        openGroups.add('l:diger');
        renderTabs();
      });
    }
    return;
  }

  if (!activeImagingId || !imgs.some(x => x.id === activeImagingId)) {
    activeImagingId = imgs[0].id;
  }

  thumbList.innerHTML = imgs.map(item => {
    const meta = IMAGING_META[item.id] || { icon: '🩻', modality: item.label, badge: tr('Görüntü', 'Image') };
    const on = item.id === activeImagingId;
    return `
      <button type="button" class="im-thumb-btn ${on ? 'on' : ''} ${esc(item.flag)}" data-img-id="${esc(item.id)}">
        <span class="imt-ico" aria-hidden="true">${meta.icon}</span>
        <span class="imt-txt">
          <b>${esc(item.label)}</b>
          <small>${esc(meta.badge)}</small>
        </span>
        <span class="imt-flag ${esc(item.flag)}">${item.flag === 'normal' ? tr('Normal', 'Normal') : tr('Patolojik', 'Pathologic')}</span>
      </button>`;
  }).join('');

  const current = imgs.find(x => x.id === activeImagingId) || imgs[0];
  const meta = IMAGING_META[current.id] || { icon: '🩻', modality: current.label, badge: tr('Görüntü', 'Image') };
  viewer.innerHTML = `
    <div class="im-screen-head">
      <div>
        <span class="im-mod-badge">${meta.icon} ${esc(meta.modality)}</span>
        <h3>${esc(current.label)}</h3>
      </div>
      <span class="im-status-pill ${esc(current.flag)}">${current.flag === 'normal' ? tr('✓ Normal Bulgu', '✓ Normal Finding') : tr('⚠ Patolojik Bulgu', '⚠ Pathological Finding')}</span>
    </div>
    <div class="im-canvas-frame">
      ${buildImagingSvg(current)}
    </div>
    <div class="im-report-box ${esc(current.flag)}">
      <span class="imr-kicker">${tr('📋 RADYOLOJİ / KLİNİK İŞLEV RAPORU', '📋 RADIOLOGY / FUNCTION TEST REPORT')}</span>
      <p class="imr-text">${esc(current.value)} ${current.unit ? `<span class="vu">${esc(current.unit)}</span>` : ''}</p>
    </div>`;

  thumbList.querySelectorAll('[data-img-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeImagingId = btn.dataset.imgId;
      sfx.click();
      renderImagingModal();
    });
  });
}

function renderImagingTab() {
  const imgs = getCapturedImagingLabs();
  if (!imgs.length) {
    $('#panel').innerHTML = `
      <div class="imaging-tab-empty">
        <span class="ite-ico" aria-hidden="true">🩻</span>
        <h4>${tr('Henüz Çekilmiş Görüntü Yok', 'No Imaging Captured Yet')}</h4>
        <p>${tr(
          '<b>Tetkik › Görüntüleme ve işlev testleri</b> grubundan EKG, Akciğer Grafisi (PA), Batın USG, BT Anjiyografi, PEF veya BOS istediğinde çekilen görüntüler burada ve üstteki <b>Görüntüler</b> menüsünde açılır.',
          'Order ECG, Chest X-Ray (PA), Abdominal US, CT Angiography, PEF or CSF under <b>Labs › Imaging</b> to inspect captured studies here and in the top <b>Imaging</b> viewer.'
        )}</p>
        <button type="button" class="btn primary sm" data-goto-imaging-order="1">${tr('+ Görüntüleme Tetkiki İste', '+ Order Imaging Study')}</button>
      </div>`;
    return;
  }
  $('#panel').innerHTML = `
    <div class="imaging-tab-head">
      <span>${tr(`Çekilen Görüntüler (${imgs.length})`, `Captured Studies (${imgs.length})`)}</span>
      <button type="button" class="btn ghost sm" data-open-imaging-modal="${esc(imgs[0].id)}">${tr('⛶ Tam Ekran PACS Monitöründe Aç', '⛶ Open Fullscreen PACS Viewer')}</button>
    </div>
    <div class="imaging-cards-list">
      ${imgs.map(item => {
        const meta = IMAGING_META[item.id] || { icon: '🩻', modality: item.label, badge: tr('Görüntü', 'Image') };
        return `
          <article class="imaging-inline-card ${esc(item.flag)}">
            <div class="iic-top">
              <div>
                <span class="iic-badge">${meta.icon} ${esc(meta.modality)}</span>
                <h4>${esc(item.label)}</h4>
              </div>
              <button type="button" class="btn ghost sm" data-open-imaging-modal="${esc(item.id)}">${tr('🔍 Büyüt', '🔍 Zoom')}</button>
            </div>
            <div class="iic-preview" data-open-imaging-modal="${esc(item.id)}">
              ${buildImagingSvg(item)}
            </div>
            <p class="iic-report"><b>${tr('Rapor:', 'Report:')}</b> ${esc(item.value)} ${item.unit ? esc(item.unit) : ''}</p>
          </article>`;
      }).join('')}
    </div>`;
}

function renderChart() {
  if (!cs) return;
  const c = cs;
  const p = c.patient;
  const sex = p.sex === 'E' ? tr('Erkek', 'Male') : tr('Kadın', 'Female');
  const vitals = c.vitals.map(v => {
    const isBp = v.label === 'Tansiyon';
    const isTemp = v.label === 'Ateş';
    const examKey = isBp ? 'vt_tansiyon' : isTemp ? 'vt_ates' : '';
    const isMeasured = !examKey || findings.has(examKey);
    const dispLabel = vitalLabel(v.label);
    if (!isMeasured) {
      return `
        <div class="vital unmeasured">
          <span class="vl">${esc(dispLabel)}</span>
          <button type="button" class="vital-measure-btn doit" data-row="${examKey}" title="${esc(dispLabel)} ${tr('ölçümü yap (1 hak)', 'measure (1 credit)')}">
            ${tr('+ Ölç (1 hak)', '+ Measure (1 cr)')}
          </button>
        </div>`;
    }
    return `
      <div class="vital ${esc(v.flag)}">
        <span class="vl">${esc(dispLabel)}</span>
        <span class="vv">${esc(v.value)}</span> <span class="vu">${esc(v.unit)}</span>
        ${flagGlyph(v.flag)}
      </div>`;
  }).join('');
  const informant = c.informant !== 'hasta' ? `<p class="inf">${tr('Bilgi veren:', 'Informant:')} ${esc(informantLabel(c.informant))}</p>` : '';
  $('#hrNum').textContent = c.hr;
  if ($('#hrHeart')) {
    $('#hrHeart').style.animationDuration = `${Math.max(0.35, Math.min(1.5, 60 / (c.hr || 72))).toFixed(2)}s`;
  }
  $('#monitorBox').setAttribute('aria-label', tr(`EKG izlemi, nabız dakikada ${c.hr}`, `ECG monitor, heart rate ${c.hr} bpm`));
  $('#chartBody').innerHTML = `
    <div class="who">
      ${scene ? '' : avatar(p)}
      <div>
        <div class="who-name">${esc(p.name)}</div>
        <div class="who-meta">${tr(`${esc(p.age)} yaşında`, `${esc(p.age)} yrs`)}, ${sex} · ${esc(p.job)}</div>
      </div>
    </div>
    <section><h3>${tr('Başvuru şikayeti', 'Chief Complaint')}</h3><p class="note">${esc(c.complaint)}</p>${informant}</section>
    <section><h3>${tr('Vital bulgular', 'Vital Signs')}</h3><div class="vitals" id="vitalsGrid">${vitals}</div></section>
    <div class="budget" id="budget" aria-live="polite"></div>
    <div class="tabs" role="tablist">
      <button type="button" role="tab" class="tab" data-tab="anamnez" data-key="1">${tr('Anamnez', 'History')}</button>
      <button type="button" role="tab" class="tab" data-tab="muayene" data-key="2">${tr('Muayene', 'Exam')}</button>
      <button type="button" role="tab" class="tab" data-tab="tetkik" data-key="3" id="tabBtnTetkik">${tr('Tetkik', 'Labs')}</button>
      <button type="button" role="tab" class="tab" data-tab="goruntuleme" data-key="4" id="tabBtnGoruntuleme">${tr('Görüntüler', 'Imaging')}</button>
    </div>
    <div id="panel" class="panel-body"></div>`;
  $('#pName').textContent = `${p.name}, ${p.age} ${tr('yaş', 'y/o')}`;
  renderTabs();
  paintBudget();
  updateImagingBadges();
}

function paintBudget() {
  const el = $('#budget');
  if (!el) return;
  const rem = Math.max(0, Math.round((budget.free - budget.used) * 100) / 100);
  const pct = Math.min(100, (budget.used / budget.free) * 100);
  const hasPen = (budget.penalty || 0) > 0;
  el.className = 'budget' + (hasPen ? ' over' : budget.used >= budget.free ? ' full' : '');
  const cluesCount = asked.size + findings.size + labRes.length;
  const canAskSenior = cluesCount >= 1;
  const topic1 = labRes.length > 0
    ? { id: 'lab', label: tr('Tetkik Sonuçlarını Yorumla', 'Interpret Lab Results') }
    : { id: 'test', label: tr('Kritik Tetkik Öner', 'Suggest Key Labs') };
  const topic2 = findings.size > 0
    ? { id: 'exam', label: tr('Muayene Bulgularını Yorumla', 'Interpret Exam Findings') }
    : { id: 'diff', label: tr('Ayırıcı Tanı & Sistem', 'Differential & System') };
  const topic3 = { id: 'tx', label: tr('Acil & Kırmızı Bayrak', 'Red Flags & First Tx') };

  const consultHtml = seniorHintText
    ? `<div class="senior-hint-box">
         <span class="sh-badge">${tr('Kıdemli Asistan Dr. Selim (−7 Puan):', 'Senior Resident Dr. Selim (−7 pts):')}</span>
         <p class="sh-text">${esc(seniorHintText)}</p>
       </div>`
    : `<div class="senior-consult-bar">
         <button type="button" class="senior-consult-btn" id="askSeniorBtn" aria-expanded="${seniorMenuOpen}" ${(submitted || !canAskSenior) ? 'disabled' : ''}>
           ${canAskSenior
             ? tr('Kıdemli Asistana Sor <small>(−7 Puan · Bulgularına Göre 3 Soru)</small>', 'Consult Senior Resident <small>(−7 pts · 3 Targeted Topics)</small>')
             : tr('Kıdemliye Sor (−7p) <small>Önce en az 1 bulgu (anamnez, muayene veya tetkik) topla</small>', 'Consult Senior (−7p) <small>Collect at least 1 clue (history, exam, or lab) first</small>')}
         </button>
         ${seniorMenuOpen && canAskSenior && !submitted ? `
           <div class="senior-topic-grid" role="group" aria-label="${tr('Kıdemli asistana sorulacak konu', 'Consultation topic')}">
             <button type="button" class="st-btn" data-senior-topic="${topic1.id}">${topic1.label}</button>
             <button type="button" class="st-btn" data-senior-topic="${topic2.id}">${topic2.label}</button>
             <button type="button" class="st-btn" data-senior-topic="${topic3.id}">${topic3.label}</button>
           </div>
         ` : ''}
       </div>`;
  let penLabel = tr('Ceza: 0 puan (Aşımda −2p/hak)', 'Penalty: 0 pts (−2p per extra credit)');
  if (hasPen) {
    const parts = [];
    if ((budget.overPenalty || 0) > 0) parts.push(`${tr('Aşım', 'Extra')}: −${budget.overPenalty}p`);
    if ((budget.seniorPenalty || 0) > 0) parts.push(`${tr('Kıdemli', 'Consult')}: −${budget.seniorPenalty}p`);
    penLabel = parts.length ? parts.join(' · ') : `${tr('Ceza', 'Penalty')}: −${budget.penalty} ${tr('puan', 'pts')}`;
  }
  el.innerHTML = `<div class="b-top">
      <span>${tr('Kalan Hak:', 'Free Credits:')} <b>${fmtNum(rem)} / ${fmtNum(budget.free)}</b></span>
      <b class="b-pen ${hasPen ? 'is-over' : ''}">${penLabel}</b>
    </div>
    <div class="b-bar"><i style="width:${pct}%"></i></div>
    ${consultHtml}`;
}

function updateTetkikTabBadge() {
  const btn = $('#tabBtnTetkik');
  if (!btn) return;
  const base = tr('Tetkik', 'Labs');
  if (pendingLabs.size > 0) {
    btn.innerHTML = `${base} <span class="tab-wait-badge">⏳ ${pendingLabs.size}</span>`;
  } else if (labRes.length > 0) {
    btn.innerHTML = `${base} <span class="tab-ok-badge">${labRes.length}</span>`;
  } else {
    btn.textContent = base;
  }
  updateImagingBadges();
}

function renderTabs() {
  const tabsWrap = $('#chartBody .tabs');
  const tabOrder = ['anamnez', 'muayene', 'tetkik', 'goruntuleme'];
  const activeIdx = Math.max(0, tabOrder.indexOf(tab));
  if (tabsWrap) tabsWrap.style.setProperty('--active-tab-idx', String(activeIdx));
  document.querySelectorAll('#chartBody .tab').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  updateTetkikTabBadge();
  const panelEl = $('#panel');
  if (panelEl) {
    panelEl.classList.remove('panel-body');
    void panelEl.offsetWidth;
    panelEl.classList.add('panel-body');
  }
  if (tab === 'anamnez') renderAnamnez();
  else if (tab === 'muayene') renderExam();
  else if (tab === 'goruntuleme') renderImagingTab();
  else renderLabs();
}

const detailsOpen = key => (openGroups.has(key) ? 'open' : '');

function renderAnamnez() {
  const who = informantLabel(cs.informant);
  const log = askOrder.length
    ? askOrder.map(id => {
      const a = asked.get(id);
      return `<div class="msg q"><span class="who-l">${tr('Sen', 'You')}</span>${esc(a.ask)}</div>
        <div class="msg a"><span class="who-l">${esc(who)}</span>${esc(a.text)}</div>`;
    }).join('')
    : `<p class="empty">${tr('Aşağıdan sormak istediğin soruları seç. Her anamnez sorusu 1 hak harcar.', 'Select history questions below. Each question costs 1 credit.')}</p>`;
  const groups = cat.history.map(g => {
    const gCost = g.cost || 1;
    return `
    <details data-k="a:${esc(g.id)}" ${detailsOpen('a:' + g.id)}>
      <summary>
        <span>${esc(g.label)}</span>
        <span class="sm cost-pill low-cost">${fmtNum(gCost)} ${tr('hak / soru', 'cr / question')}</span>
      </summary>
      <div class="qs">${g.questions.map(q => `
        <button type="button" class="qbtn ${asked.has(q.id) ? 'done' : ''}" data-q="${esc(q.id)}" ${asked.has(q.id) ? 'disabled' : ''}>
          <span class="mk" aria-hidden="true">${asked.has(q.id) ? '✓' : '?'}</span>
          <span class="qt">${esc(q.ask)}</span>
          <em class="qcost">${fmtNum(q.cost || gCost)} ${tr('hak', 'cr')}</em>
        </button>`).join('')}
      </div>
    </details>`;
  }).join('');
  const panel = $('#panel');
  panel.innerHTML = `<div class="log" id="qLog" aria-live="polite">${log}</div>
    <p class="mini">${asked.size} ${tr('soru soruldu · Her soru 1 hak (bütçe aşımında −2p)', 'questions asked · 1 credit each (−2p over budget)')}</p>${groups}`;
  const el = $('#qLog');
  el.scrollTop = el.scrollHeight;
}

const AUSCULTATION_ROWS = new Set([
  'gg_osk', 'gg_perk',
  'kl_mitral', 'kl_trikuspit', 'kl_pulmoner', 'kl_aort', 'kl_karotis',
  'td_osk',
  'bt_osk', 'bt_perk_kc', 'bt_perk_asit'
]);

// Bulguda gerçekten ağrı/hassasiyet/defans/rebound/pozitiflik olup olmadığını kontrol eder ("hassasiyet yok" gibi negatif cümleleri eler)
function hasClinicalTenderness(text = '') {
  const clauses = String(text || '').toLowerCase().split(/[.,;]+/);
  for (const raw of clauses) {
    const c = raw.trim();
    if (!c) continue;
    if (/yok|değil|saptanmadı|negatif|görülmedi|alınmadı/.test(c)) continue;
    if (/hassasiyet|hassas|rebound|defans|rijidite|pozitif|ense sertliği var/.test(c)) {
      return true;
    }
  }
  return false;
}

function renderExam() {
  const groups = cat.exam.map(g => {
    const rowCost = g.cost || 1;
    const done = g.rows.filter(r => findings.has(r.id)).length;
    const rem = g.rows.length - done;
    return `<details data-k="e:${esc(g.id)}" ${detailsOpen('e:' + g.id)}>
      <summary>${esc(g.label)}<span class="sm">${done}/${g.rows.length} · ${fmtNum(rowCost)} ${tr('hak', 'cr')}</span></summary>
      <div class="ex">
        ${rem > 0 ? `<button type="button" class="link" data-all="${esc(g.id)}">${tr(`Tümünü muayene et (${fmtNum(rem * rowCost)} hak)`, `Examine all (${fmtNum(rem * rowCost)} cr)`)}</button>` : ''}
        <table class="ex-t"><tbody>${g.rows.map(r => {
          const hasF = findings.has(r.id);
          const fText = hasF ? findings.get(r.id) : '';
          const canListen = hasF && AUSCULTATION_ROWS.has(r.id);
          const isPerk = /^(gg_perk|bt_perk_kc|bt_perk_asit)$/.test(r.id);
          const listenLabel = isPerk ? tr('🥁 Perküsyon Sesi Dinle', '🥁 Listen Percussion') : tr('🔊 Stetoskopla Dinle', '🔊 Auscultate');
          return `
          <tr>
            <th scope="row">${esc(r.label)}</th>
            <td>${hasF
              ? `<div class="exam-found-wrap">
                   <span class="found">${esc(fText)}</span>
                   ${canListen ? `<div class="exam-interactive-btns"><button type="button" class="ausc-btn" data-auscultate="${esc(r.id)}">${listenLabel}</button></div>` : ''}
                 </div>`
              : `<button type="button" class="doit" data-row="${esc(r.id)}">${tr(`Muayene et (${fmtNum(rowCost)} hak)`, `Examine (${fmtNum(rowCost)} cr)`)}</button>`}</td>
          </tr>`;
        }).join('')}</tbody></table>
      </div>
    </details>`;
  }).join('');
  $('#panel').innerHTML = `<p class="mini">${tr(
    'Fizik muayene yatak başı değerlendirmedir; satır başına <b>1 hak</b> harcar ve oskültasyon bulgularını <b>stetoskopla yüksek sesle dinleyebilirsin</b>.',
    'Bedside physical exam costs <b>1 credit</b> per finding, and auscultation findings can be <b>listened to with your stethoscope</b>.'
  )}</p>${groups}`;
}

const findTestMeta = id => cat.labs.flatMap(g => g.tests).find(t => t.id === id) || { cost: 1, waitSec: 6 };
function orderLabel() {
  if (!labPick.size) return tr('Tetkik seç', 'Select tests');
  const units = Math.round([...labPick].reduce((n, id) => n + (findTestMeta(id).cost || 1), 0) * 100) / 100;
  const extraPoints = Math.max(0, Math.round(Math.max(0, budget.used + units - budget.free) * budget.perUnit) - budget.penalty);
  return tr(
    `Seçilen ${labPick.size} tetkiki iste (${fmtNum(units)} hak${extraPoints > 0 ? `, −${extraPoints} puan` : ''})`,
    `Order ${labPick.size} selected (${fmtNum(units)} cr${extraPoints > 0 ? `, −${extraPoints} pts` : ''})`
  );
}

function renderPendingLabsBox() {
  const box = $('#pendingLabsBox');
  if (!box) return;
  if (!pendingLabs.size) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const now = Date.now();
  const rows = [...pendingLabs.values()].map(item => {
    const leftMs = Math.max(0, item.readyAt - now);
    const leftSec = Math.ceil(leftMs / 1000);
    const pct = Math.min(100, Math.max(8, ((item.waitMs - leftMs) / Math.max(1, item.waitMs)) * 100));
    return `
      <div class="pend-row">
        <div class="pend-top">
          <span>🧪 <b>${esc(item.label)}</b> ${tr('çalışılıyor…', 'processing…')}</span>
          <b class="pend-sec">${leftSec} ${tr('sn kaldı', 's left')}</b>
        </div>
        <div class="pend-bar"><i style="width:${pct}%"></i></div>
      </div>`;
  }).join('');
  box.innerHTML = `
    <div class="pend-head">
      <span>${tr('⏳ Laboratuvar Süreci (Kan / İdrar Örnekleri)', '⏳ Laboratory Processing (Blood / Urine Samples)')}</span>
      <small>${tr('Sonuç çıkarken anamnez ve muayeneye devam edebilirsin', 'You can continue history & exam while samples run')}</small>
    </div>
    ${rows}`;
}

function ensureLabCountdown() {
  clearInterval(labTimerId);
  if (!pendingLabs.size) return;
  labTimerId = setInterval(() => {
    if (!pendingLabs.size) {
      clearInterval(labTimerId);
      return;
    }
    if (tab === 'tetkik') renderPendingLabsBox();
  }, 250);
}

function renderLabs() {
  const results = labRes.length
    ? `<table class="labs"><thead><tr><th>${tr('Test', 'Test')}</th><th>${tr('Sonuç', 'Result')}</th><th>${tr('Referans', 'Reference')}</th></tr></thead><tbody>${labRes.map(l => {
      const isImg = IMAGING_IDS.has(l.id);
      const imgBtnHtml = isImg
        ? `<div class="lab-img-act"><button type="button" class="lab-view-img-btn" data-open-imaging-modal="${esc(l.id)}">${tr('🩻 Görüntüyü Aç', '🩻 View Study')}</button></div>`
        : '';
      return `
      <tr class="${esc(l.flag)}"><td>${esc(l.label)}</td>
      <td class="v">${esc(l.value)} <span class="vu">${esc(l.unit)}</span>${flagGlyph(l.flag)}${imgBtnHtml}</td>
      <td class="r">${esc(l.ref)}</td></tr>`;
    }).join('')}</tbody></table>`
    : `<p class="empty">${tr('Henüz sonuçlanmış tetkik yok. Kan ve idrar tahlilleri istem gönderildikten sonra <b>5–10 saniye</b> içinde çıkar.', 'No completed lab results yet. Blood and urine tests return within <b>5–10 seconds</b> after ordering.')}</p>`;
  const ordered = new Set([...labRes.map(l => l.id), ...pendingLabs.keys()]);
  const groups = cat.labs.map(g => `
    <details data-k="l:${esc(g.id)}" ${detailsOpen('l:' + g.id)}>
      <summary>${esc(g.label)}<span class="sm">${g.tests.filter(t => ordered.has(t.id)).length}/${g.tests.length}</span></summary>
      <div class="lt">${g.tests.map(t => {
        const isPending = pendingLabs.has(t.id);
        const isDone = ordered.has(t.id);
        const c = t.cost || 1;
        const w = t.waitSec !== undefined ? t.waitSec : 6;
        const costClass = c >= 2.5 ? 'expensive' : c > 1 ? 'medium' : 'routine';
        return `
        <label class="lab-opt ${isDone ? 'got' : ''}">
          <input type="checkbox" value="${esc(t.id)}" ${isDone ? 'checked disabled' : labPick.has(t.id) ? 'checked' : ''}>
          <span class="lt-name">${esc(t.label)}</span>
          <span class="lt-badges">
            <em class="wait-tag">${isPending ? tr('⏳ Çalışılıyor', '⏳ Running') : w > 0 ? `⏱ ${w} ${tr('sn', 's')}` : tr('⚡ Anında', '⚡ Instant')}</em>
            <em class="cost ${costClass}">${fmtNum(c)} ${tr('hak', 'cr')} (−${fmtNum(c * budget.perUnit)}p)</em>
          </span>
        </label>`;
      }).join('')}
      </div>
    </details>`).join('');
  $('#panel').innerHTML = `
    <div id="pendingLabsBox" class="pending-labs-box" ${pendingLabs.size ? '' : 'hidden'}></div>
    <div class="lab-res">${results}</div>
    <div class="order-bar"><button type="button" class="btn primary" id="orderBtn" ${labPick.size ? '' : 'disabled'}>${orderLabel()}</button></div>${groups}`;
  renderPendingLabsBox();
}

let cardEcgThemePref = '';
let currentStOn = false;
let oppIsPremium = false;
let oppPremTier = 0;

const PREMIUM_PLANS = {
  1: { tier: 1, name: 'Klinik Plus',    nameEn: 'Clinical Plus',  badge: '👑 PLUS', price: '79,99 TL', priceEn: '79.99 TL', refills: 2, speedMul: 1.2, shortMin: 25, longMin: 50, xpPct: 3,  goldName: false, tus: false },
  2: { tier: 2, name: 'Uzman Pro',      nameEn: 'Specialist Pro', badge: '👑 PRO',  price: '89,99 TL', priceEn: '89.99 TL', refills: 3, speedMul: 1.5, shortMin: 20, longMin: 40, xpPct: 5,  goldName: true,  tus: true  },
  3: { tier: 3, name: 'Ordinaryüs VIP', nameEn: 'Ordinarius VIP', badge: '👑 VIP',  price: '99,99 TL', priceEn: '99.99 TL', refills: 5, speedMul: 2.0, shortMin: 15, longMin: 30, xpPct: 15, goldName: true,  tus: true  }
};
const planNameOf = p => (!p ? '' : isEn() ? (p.nameEn || p.name) : p.name);
const planPriceOf = p => (!p ? '' : isEn() ? (p.priceEn || p.price) : p.price);

function getUserPremTier(u = user) {
  if (!u || !u.isPremium) return 0;
  const t = Number(u.premiumTier);
  return (t === 1 || t === 2 || t === 3) ? t : 3;
}

function formatDoctorDisplayName(rawName, tier) {
  const clean = String(rawName || '').trim();
  return tier >= 1 ? `👑 ${clean}` : clean;
}

function computeEcgTheme(hr, st = false, caseObj = cs, isLobbyDemo = false) {
  if (isLobbyDemo) return 'green';
  if (cardEcgThemePref === 'red' || cardEcgThemePref === 'yellow' || cardEcgThemePref === 'green') return cardEcgThemePref;

  const rate = Number(hr) || 72;
  const c = caseObj || null;
  const isChild = !!(c && c.patient && Number(c.patient.age) < 15);
  const vitals = (c && Array.isArray(c.vitals)) ? c.vitals : [];
  const findV = lbl => vitals.find(v => v.label === lbl);

  const spoV = findV('SpO₂');
  const spo = spoV ? Number(String(spoV.value).replace(',', '.')) : 98;
  const rrV = findV('Solunum');
  const rr = rrV ? Number(String(rrV.value).replace(',', '.')) : 16;

  let sys = 120;
  let dia = 80;
  const bpMeasured = findings && findings.has('vt_tansiyon');
  if (bpMeasured) {
    const bpV = findV('Tansiyon');
    if (bpV && bpV.value) {
      const p = String(bpV.value).split('/').map(Number);
      if (p[0]) sys = p[0];
      if (p[1]) dia = p[1];
    }
  }

  let temp = 36.6;
  const tempMeasured = findings && findings.has('vt_ates');
  if (tempMeasured) {
    const tV = findV('Ateş');
    if (tV && tV.value) temp = Number(String(tV.value).replace(',', '.')) || 36.6;
  }

  const ekgLab = Array.isArray(labRes) ? labRes.find(l => l.id === 'ekg') : null;
  const ekgAbn = !!(ekgLab && ekgLab.flag && ekgLab.flag !== 'normal');

  // 1. KIRMIZI ALARM (Kritik Hayati Sınırlar: Ciddi taşikardi/bradikardi, ST↑, ağır hipoksi, şok / hipertansif kriz)
  const hrCritical = isChild ? (rate >= 150 || rate < 55) : (rate >= 130 || rate < 50);
  const bpCritical = bpMeasured && (sys < 90 || sys >= 180 || dia >= 115);
  const rrCritical = rr >= 30 || rr <= 8;
  if (st || hrCritical || spo < 90 || bpCritical || rrCritical) {
    return 'red';
  }

  // 2. SARI UYARI (Sınır Dışı / Orta Derece Sapma: Hafif-orta taşikardi/bradikardi, sınırda SpO₂, HT/hipotansiyon, yüksek ateş, anormal EKG)
  const hrWarn = isChild ? ((rate > 118 && rate < 150) || (rate >= 55 && rate < 65)) : ((rate > 100 && rate < 130) || (rate >= 50 && rate < 60));
  const spoWarn = spo >= 90 && spo <= 94;
  const rrWarn = (rr >= 22 && rr < 30) || (rr > 8 && rr <= 11);
  const bpWarn = bpMeasured && ((sys >= 140 && sys < 180) || (sys >= 90 && sys <= 95) || (dia >= 90 && dia < 115));
  const tempWarn = tempMeasured && (temp >= 38.0 || temp < 35.5);
  if (hrWarn || spoWarn || rrWarn || bpWarn || tempWarn || ekgAbn) {
    return 'yellow';
  }

  // 3. YEŞİL (Normal Fizyolojik İzlem: 60–100 /dk, SpO₂ ≥ %95, normal vitaller)
  return 'green';
}

function syncMonitorThemeClass(theme) {
  const box = $('#monitorBox');
  if (box) {
    box.classList.toggle('theme-red', theme === 'red');
    box.classList.toggle('theme-yellow', theme === 'yellow');
    box.title = theme === 'red'
      ? tr('Kritik Alarm (Kırmızı): ST yükselmesi, nabız <50 / ≥130, SpO₂ <%90 veya şok/kriz', 'Critical Alarm (Red): ST elevation, HR <50 / ≥130, SpO₂ <90% or shock/crisis')
      : theme === 'yellow'
        ? tr('Klinik Uyarı (Sarı): Sınırda nabız (50–59 / 101–129), SpO₂ %90–94, ateş veya tansiyon sapması', 'Clinical Warning (Yellow): Borderline HR (50–59 / 101–129), SpO₂ 90–94%, fever or BP deviation')
        : tr('Normal Fizyolojik İzlem (Yeşil): Nabız 60–100/dk, SpO₂ ≥%95', 'Normal Physiological Rhythm (Green): HR 60–100 bpm, SpO₂ ≥95%');
  }
  if (cardEcg) cardEcg.setTheme(theme);
  if (heroEcg) heroEcg.setTheme('green');
  if (scene && scene.setTheme) scene.setTheme(theme);
}

function refreshActiveEcgTheme() {
  if (!cs) return;
  const theme = computeEcgTheme(cs.hr, currentStOn, cs, false);
  syncMonitorThemeClass(theme);
}

function syncLobbyDemoEcg() {
  if (!demoCase) return;
  if (heroEcg) {
    heroEcg.set(demoCase.hr, false);
    heroEcg.setTheme('green');
  }
  if (scene) {
    scene.setCase(demoCase);
    if (scene.setTheme) scene.setTheme('green');
  }
}

function mountCardEcg() {
  if (cardEcg) cardEcg.destroy();
  const cv = $('#ecgCard');
  currentStOn = false;
  const theme = computeEcgTheme(cs ? cs.hr : 72, false, cs, false);
  cardEcg = new Ecg(cv, {
    rate: cs.hr,
    st: false,
    grid: true,
    theme,
    speed: 92,
    waveWidth: 190,
    flowSpeed: 0,
    onBeat: () => {
      const box = $('#monitorBox');
      if (!box) return;
      box.classList.remove('beat-flash');
      void box.offsetWidth;
      box.classList.add('beat-flash');
    }
  });
  syncMonitorThemeClass(theme);
  ro.disconnect();
  ro.observe(cv);
  if ($('#heroEcg')) ro.observe($('#heroEcg'));
  cardEcg.resize();
}

function setSt(on) {
  currentStOn = !!on;
  const hr = cs ? cs.hr : 72;
  const theme = computeEcgTheme(hr, currentStOn, cs, false);
  if (cardEcg) {
    cardEcg.set(hr, currentStOn);
    cardEcg.setTheme(theme);
  }
  if (scene) {
    scene.setSt(currentStOn);
    if (scene.setTheme) scene.setTheme(theme);
  }
  syncMonitorThemeClass(theme);
}

/* ---------- Zamanlayıcı ---------- */
let lastUrgentSec = -1;
function startTimer() {
  clearInterval(timerId);
  lastUrgentSec = -1;
  const bar = $('#timerBar');
  const rz = $('#redZoneBanner');
  const tick = () => {
    const left = Math.max(0, deadline - Date.now());
    bar.style.width = (left / roundMs) * 100 + '%';
    const isLate = left <= 30000 && left > 0;
    bar.classList.toggle('late', left <= 30000);
    if (rz) {
      const isCritCase = cs && (cs.hr >= 100 || (cs.vitals || []).some(v => v.flag && v.flag !== 'normal'));
      rz.hidden = !(isLate && isCritCase && !submitted);
      if (isLate && isCritCase && !submitted && !redZoneTriggered) {
        redZoneTriggered = true;
        sfx.redZoneAlarm();
      }
    }
    const s = Math.ceil(left / 1000);
    $('#timerText').textContent = s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} ${tr('sn', 's')}`;
    if (!submitted && s > 0 && s <= 10 && s !== lastUrgentSec) {
      lastUrgentSec = s;
      sfx.urgentTick();
    }
    if (left <= 0) {
      clearInterval(timerId);
      if (rz) rz.hidden = true;
      if (!submitted) {
        lock();
        $('#submitBtn').textContent = tr('Süre doldu', "Time's up");
      }
    }
  };
  tick();
  timerId = setInterval(tick, 250);
}

/* ---------- Sıralama ---------- */
function renderLB(list, el) {
  if (el === $('#lbLobby')) lastLbList = list;
  if (!el) return;
  if (!list || !list.length) {
    el.innerHTML = `<p class="empty">${tr('Henüz oynanmış maç yok. İlk puanı sen yaz.', 'No ranked matches played yet. Be the first on the board!')}</p>`;
    return;
  }
  el.innerHTML = '<ol class="lb">' + list.map((r, i) => {
    const rTier = r.premiumTier ? Number(r.premiumTier) : (r.isPremium ? 3 : 0);
    const goldCls = rTier >= 2 ? 'premium-name' : '';
    const ptsVal = r.points !== undefined ? r.points : (r.score || 0);
    return `
    <li>
      <span class="rank">${i + 1}</span>
      <span class="${r.name === myName ? 'me ' : ''}${goldCls}">${rTier >= 1 ? '👑 ' : ''}${esc(r.name)}</span>
      <span class="pts">${esc(ptsVal)} ${tr('puan', 'pts')}</span>
    </li>`;
  }).join('') + '</ol>';
}

/* ---------- Sonuç ekranı ---------- */
function chipsFor(selected, correct) {
  const cs2 = new Set(correct);
  const out = [];
  const lab = id => esc(pathOf(id));
  for (const id of selected) {
    out.push(cs2.has(id)
      ? `<span class="chip ok"><span aria-hidden="true">✓</span>${lab(id)}<span class="sr"> (${tr('doğru', 'correct')})</span></span>`
      : `<span class="chip bad"><span aria-hidden="true">✕</span>${lab(id)}<span class="sr"> (${tr('yanlış', 'wrong')})</span></span>`);
  }
  for (const id of correct) {
    if (!selected.includes(id)) {
      out.push(`<span class="chip miss"><span aria-hidden="true">○</span>${lab(id)}<span class="sr"> (${tr('kaçırıldı', 'missed')})</span></span>`);
    }
  }
  return out.join('') || `<span class="muted">${tr('Hiçbir şey işaretlenmedi.', 'No diagnosis selected.')}</span>`;
}

function breakdown(r) {
  const parts = [tr(`tanı ${r.accuracy} puan (${r.right} doğru, ${r.wrong} yanlış)`, `diagnosis ${r.accuracy} pts (${r.right} right, ${r.wrong} wrong)`)];
  if (r.bonus) parts.push(tr(`hız bonusu +${r.bonus}`, `speed bonus +${r.bonus}`));
  if (r.txBonus) parts.push(tr(`ilk müdahale bonusu +${r.txBonus}`, `first-line tx +${r.txBonus}`));
  if (r.penalty) parts.push(tr(`fazla istek −${r.penalty}`, `extra credits −${r.penalty}`));
  return parts.join(', ');
}

const signed = n => (n > 0 ? '+' + n : String(n));

function renderResult(m, skipSideEffects = false) {
  if (!m) return;
  lastResultMsg = m;
  $('#resTitle').textContent = tr(`Vaka ${m.n} / ${m.total} sonucu`, `Case ${m.n} / ${m.total} Result`);
  $('#resDiag').textContent = m.title;
  $('#resPaths').innerHTML = m.paths.map(p => `<li>${esc(p)}</li>`).join('');

  // 5 Basamaklı Klinik Akıl Yürütme zincirini sonuç ekranında göster
  const fBox = $('#resFunnel');
  if (fBox && Array.isArray(m.funnelPaths) && m.funnelPaths.length) {
    const primarySteps = m.funnelPaths[0];
    fBox.innerHTML = primarySteps.map((stepLbl, idx) => `
      <div class="rf-step">
        <span class="rf-num">${tr(`${idx + 1}. Basamak`, `Step ${idx + 1}`)}</span>
        <small>${esc(getFunnelStepTitle(idx))}</small>
        <b>${esc(stepLbl)}</b>
      </div>`).join('');
  }

  const myTier = getUserPremTier();
  $('#resYouName').textContent = formatDoctorDisplayName(myName || tr('Sen', 'You'), myTier);
  $('#resYouName').classList.toggle('premium-name', myTier >= 2);
  $('#resYouDelta').textContent = signed(m.you.delta);
  const hb = $('#resHeartBanner');
  if (hb) {
    const hs = getHeartsState();
    if (m.you.heartLost) {
      const remClock = hs.hearts < hs.maxHearts && hs.nextHeartAt > Date.now()
        ? ` · ${tr('Yeni can:', 'Next heart:')} ${fmtClock(hs.nextHeartAt - Date.now())}`
        : '';
      hb.className = 'res-heart-banner lost';
      hb.innerHTML = `
        <span class="rhb-ico" aria-hidden="true">💔</span>
        <div class="rhb-txt">
          <b>${tr(`−1 Can Kaybedildi! (Kalan: ${hs.hearts}/${hs.maxHearts} ❤️${esc(remClock)})`, `−1 Heart Lost! (Left: ${hs.hearts}/${hs.maxHearts} ❤️${esc(remClock)})`)}</b>
          <small>${tr('Hatalı veya eksik tanıda 1 can eksilir. Pratik yaparak hemen geri kazanabilirsin.', 'Wrong or incomplete diagnosis costs 1 heart. Practice to earn it back right away!')}</small>
        </div>
        <button type="button" class="btn ghost sm rhb-btn" id="resRefillBtn">${tr('+ Can Kazan', '+ Earn Heart')}</button>`;
      const rBtn = $('#resRefillBtn');
      if (rBtn) rBtn.addEventListener('click', () => openHeartsModal());
    } else {
      hb.className = 'res-heart-banner kept';
      hb.innerHTML = `
        <span class="rhb-ico" aria-hidden="true">❤️</span>
        <div class="rhb-txt">
          <b>${tr(`Doğru Tanı! Canların Korundu (${hs.hearts}/${hs.maxHearts} ❤️)`, `Accurate Diagnosis! Hearts Intact (${hs.hearts}/${hs.maxHearts} ❤️)`)}</b>
          <small>${tr('Hatasız tanı koyarak nöbet enerjini korudun.', 'Spot-on clinical reasoning preserved your shift energy.')}</small>
        </div>`;
    }
  }
  $('#resYouChips').innerHTML = chipsFor(m.you.selected, m.correct);
  $('#resYouBreak').textContent = breakdown(m.you);
  const u = m.you.used;
  $('#resYouUsed').textContent = tr(
    `${u.asked} soru, ${u.examined} muayene bulgusu, ${u.tests} tetkik istedin (${fmtNum(m.you.units)} hak).`,
    `Used ${u.asked} history Qs, ${u.examined} exam items, ${u.tests} labs (${fmtNum(m.you.units)} credits).`
  );
  $('#resOppName').textContent = formatDoctorDisplayName(m.opp.name, oppPremTier);
  $('#resOppName').classList.toggle('premium-name', oppPremTier >= 2);
  $('#resOppDelta').textContent = signed(m.opp.delta);
  $('#resOppCase').textContent = `${tr('Rakibin hastası:', "Opponent's case:")} ${m.opp.title}`;
  $('#resOppBreak').textContent = breakdown(m.opp);
  $('#resExplain').textContent = m.explanation;

  // İlk Acil Müdahale / Reçete sonucu
  const txBox = $('#resTxBox');
  if (txBox) {
    if (m.txResult && m.txResult.correctText) {
      txBox.hidden = false;
      const right = !!m.txResult.youRight;
      const picked = m.txResult.youPicked;
      const bonusEarned = (m.you && m.you.txBonus) ? m.you.txBonus : 0;
      txBox.innerHTML = `
        <div class="res-tx-card ${right ? 'ok' : picked ? 'bad' : 'neutral'}">
          <div class="rtc-top">
            <span class="rtc-kicker">${tr('💉 İLK ACİL MÜDAHALE &amp; REÇETE DEĞERLENDİRMESİ', '💉 FIRST-LINE EMERGENCY MANAGEMENT REVIEW')}</span>
            <span class="rtc-badge ${right ? 'ok' : 'bad'}">${right
              ? (bonusEarned ? tr(`✓ Doğru Müdahale (+${bonusEarned}p Bonus)`, `✓ Correct Management (+${bonusEarned}p Bonus)`) : tr('✓ Doğru Müdahale', '✓ Correct Management'))
              : (picked ? tr('✕ Hatalı Müdahale Seçimi', '✕ Incorrect Management') : tr('○ Müdahale Seçilmedi', '○ Not Selected'))}</span>
          </div>
          <p class="rtc-correct"><b>${tr('Doğru İlk Yaklaşım:', 'Correct First-Line Action:')}</b> ${esc(m.txResult.correctText)}</p>
          ${picked && !right ? `<p class="rtc-picked"><b>${tr('Senin Seçimin:', 'Your Choice:')}</b> ${esc(picked)}</p>` : ''}
          ${m.txResult.explain ? `<p class="rtc-exp">${esc(m.txResult.explain)}</p>` : ''}
        </div>`;
    } else {
      txBox.hidden = true;
    }
  }

  // TUS İncisi / Klinik Spot Bilgi (Sadece Premium üyelere açık)
  const pearlBox = $('#resTusPearlBox');
  if (pearlBox) {
    if (m.tusPearl) {
      pearlBox.hidden = false;
      pearlBox.innerHTML = `
        <div class="res-pearl-card">
          <div class="rpc-top">
            <span class="rpc-ico" aria-hidden="true">💡</span>
            <b>${tr('TUS İncisi &amp; Klinik Spot Bilgi', 'Board Exam Pearl &amp; Clinical High-Yield')}</b>
            <span class="prem-badge-sm">👑 PREMIUM</span>
          </div>
          <p class="rpc-txt">${esc(m.tusPearl)}</p>
        </div>`;
    } else if (m.tusPearlLocked) {
      const curTier = getUserPremTier();
      pearlBox.hidden = false;
      pearlBox.innerHTML = `
        <div class="res-pearl-card locked">
          <div class="rpc-top">
            <span class="rpc-ico" aria-hidden="true">🔒</span>
            <b>${tr('TUS İncisi &amp; Klinik Spot Bilgi', 'Board Exam Pearl &amp; Clinical High-Yield')}</b>
            <span class="prem-badge-sm">👑 PRO / VIP</span>
          </div>
          <p class="rpc-txt">${curTier === 1
            ? tr(
              '1. Paket (Klinik Plus) üyeliğinde TUS İncileri kapalıdır. Yalnızca +10 TL farkla Uzman Pro veya Ordinaryüs VIP paketine geçerek tüm TUS spotlarını açabilirsin.',
              'Board Exam Pearls are locked on Tier 1 (Clinical Plus). Upgrade to Specialist Pro or Ordinarius VIP for just +10 TL to unlock all clinical pearls!'
            )
            : tr(
              'Bu vakaya ait yüksek verimli TUS notu ve ayırıcı tanı incileri Uzman Pro (89,99 TL) ve Ordinaryüs VIP (99,99 TL) üyelere açıktır.',
              'High-yield board exam notes and differential pearls for this case are unlocked with Specialist Pro (89.99 TL) and Ordinarius VIP (99.99 TL).'
            )}</p>
          <button type="button" class="btn sm prem-cta-sm" id="resUnlockTusBtn">${curTier === 1 ? tr('👑 Paketi Yükselt', '👑 Upgrade Plan') : tr('👑 Paketleri İncele', '👑 View Plans')}</button>
        </div>`;
      const unlockBtn = $('#resUnlockTusBtn');
      if (unlockBtn) unlockBtn.addEventListener('click', () => openModalSimple('premiumModal'));
    } else {
      pearlBox.hidden = true;
    }
  }

  // Yeni açılan başarımlar için bildirim
  if (!skipSideEffects && Array.isArray(m.newAchievements) && m.newAchievements.length) {
    m.newAchievements.forEach(achId => {
      const meta = ACHIEVEMENTS_LIST.find(a => a.id === achId);
      if (meta) {
        showClinicalToast(meta.icon, `${tr('Başarım Açıldı:', 'Achievement Unlocked:')} ${achTitleOf(meta)}`, achDescOf(meta), 'ok', 4500);
      }
    });
  }

  $('#resTotals').innerHTML =
    `<span class="t-you">${esc(myName || tr('Sen', 'You'))}: ${esc(m.you.total)} ${tr('puan', 'pts')}</span>` +
    `<span class="t-opp">${esc(m.opp.name)}: ${esc(m.opp.total)} ${tr('puan', 'pts')}</span>`;

  const btn = $('#nextBtn');
  if (!skipSideEffects) {
    btn.disabled = false;
    btn.textContent = m.last ? tr('Sonucu gör', 'View Final Score') : tr('Sonraki vaka', 'Next Case');
    let left = Math.round(m.nextMs / 1000);
    const count = $('#nextCount');
    const paint = () => { count.textContent = left > 0 ? tr(`${left} sn içinde otomatik devam edilir`, `Auto-advancing in ${left}s`) : ''; };
    paint();
    clearInterval(nextId);
    nextId = setInterval(() => {
      left--;
      paint();
      if (left <= 0) clearInterval(nextId);
    }, 1000);
  } else if (!btn.disabled) {
    btn.textContent = m.last ? tr('Sonucu gör', 'View Final Score') : tr('Sonraki vaka', 'Next Case');
  } else {
    btn.textContent = tr('Rakip bekleniyor…', 'Waiting for opponent…');
  }
}

/* ---------- Duolingo Tarzı Can (Hearts) & Bekleme Süresi + Klinik Pratik ---------- */
const DEFAULT_MAX_HEARTS = 5;
const DEFAULT_REFILL_MS = 30 * 60 * 1000;      // 1-2 can kaybında: 30 dakika
const DEFAULT_LONG_REFILL_MS = 60 * 60 * 1000; // 3-5 can kaybında: 1 saat
let localHearts = { hearts: DEFAULT_MAX_HEARTS, maxHearts: DEFAULT_MAX_HEARTS, nextHeartAt: 0, refillMs: DEFAULT_REFILL_MS };
try {
  const savedH = JSON.parse(localStorage.getItem('vd-hearts') || 'null');
  if (savedH && typeof savedH.hearts === 'number') {
    localHearts = { ...localHearts, ...savedH };
  }
} catch { /* yoksay */ }

function getRefillMsForHearts(hearts, maxH = DEFAULT_MAX_HEARTS) {
  const lost = Math.max(0, maxH - hearts);
  const shortMs = cfg.heartRefillMs || DEFAULT_REFILL_MS;
  const longMs = cfg.heartRefillLongMs || DEFAULT_LONG_REFILL_MS;
  const raw = lost >= 3 ? longMs : shortMs;
  const tier = getUserPremTier();
  if (tier > 0 && PREMIUM_PLANS[tier]) {
    return Math.round(raw / PREMIUM_PLANS[tier].speedMul);
  }
  return raw;
}

const FALLBACK_PRACTICE_QUIZZES = [
  {
    who: 'Ahmet B. (58y, Erkek)',
    complaint: 'Göğüs ortasında ezici tarzda ağrı, sol kola yayılım ve soğuk terleme.',
    vitals: 'Tansiyon: 145/90 mmHg · Nabız: 104 /dk · SpO₂: %95',
    options: ['Akut ST Elevasyonlu Miyokard Enfarktüsü (STEMI)', 'Gastroözofageal Reflü Hastalığı', 'Akut Perikardit', 'Kostokondrit'],
    correctIdx: 0,
    explanation: 'Tipik anginal göğüs ağrısı, sol kola yayılım ve diaforez akut koroner sendrom / STEMI lehinedir.'
  },
  {
    who: 'Zeynep T. (24y, Kadın)',
    complaint: 'Çok su içme, sık idrara çıkma, bulantı-kusma, karın ağrısı ve derin hızlı solunum (Kussmaul).',
    vitals: 'Kan Şekeri: 410 mg/dL · Kan pH: 7.18 · İdrar Ketonu: +++',
    options: ['Diyabetik Ketoasidoz (DKA)', 'Akut Gastroenterit', 'Akut Apandisit', 'Panik Atak'],
    correctIdx: 0,
    explanation: 'Hiperglisemi, ketonemi ve yüksek anyon açıklı metabolik asidoz triadı Diyabetik Ketoasidoz için tanısaldır.'
  },
  {
    who: 'Meral S. (64y, Kadın)',
    complaint: 'Uzun uçak yolculuğu sonrası sağ bacakta şişlik ve ani başlayan nefes darlığı, plöritik göğüs ağrısı.',
    vitals: 'Nabız: 118 /dk · SpO₂: %88 · Solunum: 28 /dk',
    options: ['Akut Pulmoner Emboli', 'Kronik Bronşit Atağı', 'Pnömotoraks', 'Bakteriyel Pnömoni'],
    correctIdx: 0,
    explanation: 'İmmobilizasyon/DVT öyküsü sonrası ani dispne, taşikardi ve hipoksemi Akut Pulmoner Emboli tablosudur.'
  },
  {
    who: 'Kaan Y. (19y, Erkek)',
    complaint: 'Göbek çevresinde başlayıp sağ alt kadrana yerleşen ağrı, iştahsızlık ve subfebril ateş.',
    vitals: 'Ateş: 38.1 °C · Lökosit: 15.200 /mm³ · McBurney: Pozitif',
    options: ['Akut Apandisit', 'Böbrek Taşı (Renal Kolik)', 'Ülseratif Kolit', 'Akut Kolesistit'],
    correctIdx: 0,
    explanation: 'Periumbilikal başlayıp sağ iliak fossaya göç eden ağrı, anoreksi ve lökositoz klasik Akut Apandisit bulgusudur.'
  }
];
let fallbackQuizIdx = 0;

function fmtClock(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function saveLocalHearts() {
  try { localStorage.setItem('vd-hearts', JSON.stringify(localHearts)); } catch { /* yoksay */ }
}

function getHeartsState() {
  const st = userStats || (user && user.stats) || null;
  const maxH = (st && st.maxHearts) || cfg.maxHearts || DEFAULT_MAX_HEARTS;
  const target = st || localHearts;
  if (typeof target.hearts !== 'number' || Number.isNaN(target.hearts)) target.hearts = maxH;
  target.maxHearts = maxH;

  const now = Date.now();
  if (target.hearts < maxH) {
    const curRefill = getRefillMsForHearts(target.hearts, maxH);
    if (!target.nextHeartAt || target.nextHeartAt <= 0) {
      target.nextHeartAt = now + curRefill;
    } else if (now >= target.nextHeartAt) {
      const prev = target.hearts;
      while (target.hearts < maxH && now >= target.nextHeartAt) {
        target.hearts += 1;
        if (target.hearts >= maxH) {
          target.nextHeartAt = 0;
          break;
        }
        target.nextHeartAt += getRefillMsForHearts(target.hearts, maxH);
      }
      if (target.hearts > prev) {
        sfx.heartGain();
        showClinicalToast('❤️', '+1 Can Yenilendi!', `Bekleme süresi tamamlandı (${target.hearts}/${maxH} Can).`, 'ok', 3200);
      }
    }
  } else {
    target.nextHeartAt = 0;
  }

  target.refillMs = getRefillMsForHearts(target.hearts, maxH);
  localHearts = { hearts: target.hearts, maxHearts: maxH, nextHeartAt: target.nextHeartAt || 0, refillMs: target.refillMs };
  saveLocalHearts();
  return localHearts;
}

const HEART_SVG_PATH = 'M10 17.2s-6.4-4.1-7.8-8.1C1.1 6 3.1 3 6.2 3c1.6 0 3 .8 3.8 2 .8-1.2 2.2-2 3.8-2 3.1 0 5.1 3 4 6.1-1.4 4-7.8 8.1-7.8 8.1Z';

function renderHeartsVisual(hearts, maxHearts, cls = 'svg-heart') {
  const arr = [];
  for (let i = 0; i < maxHearts; i++) {
    const full = i < hearts;
    arr.push(`<svg class="${cls} ${full ? 'is-full' : 'is-empty'}" viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="${HEART_SVG_PATH}"/></svg>`);
  }
  return arr.join('');
}

function paintHeartsUI() {
  const hs = getHeartsState();
  const isFull = hs.hearts >= hs.maxHearts;
  const isEmpty = hs.hearts <= 0;
  const now = Date.now();
  const leftMs = (!isFull && hs.nextHeartAt > now) ? (hs.nextHeartAt - now) : 0;
  const clockStr = fmtClock(leftMs);

  // 1. Üst şerit (#heartsPill)
  const pill = $('#heartsPill');
  if (pill) {
    pill.classList.toggle('empty-hearts', isEmpty);
    pill.classList.toggle('refilling', !isFull);
    if ($('#heartsPillIcon')) {
      $('#heartsPillIcon').innerHTML = `<svg class="svg-heart ${isEmpty ? 'is-empty' : 'is-full'}" viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="${HEART_SVG_PATH}"/></svg>`;
    }
    if ($('#heartsCount')) $('#heartsCount').textContent = `${hs.hearts}/${hs.maxHearts}`;
    const topTimer = $('#heartsTopTimer');
    if (topTimer) {
      topTimer.hidden = isFull;
      if (!isFull) topTimer.textContent = clockStr;
    }
  }

  // 2. Lobi sağ kart (#spHeartsBox)
  if ($('#spHeartsIcons')) $('#spHeartsIcons').innerHTML = renderHeartsVisual(hs.hearts, hs.maxHearts, 'svg-heart');
  if ($('#spHeartsLabel')) $('#spHeartsLabel').textContent = `${hs.hearts} / ${hs.maxHearts} ${tr('Can', 'Hearts')}`;
  if ($('#spHeartsTimer')) {
    $('#spHeartsTimer').textContent = isFull
      ? tr('Nöbet enerjisi tam · Düelloya hazırsın', 'Full stamina · Ready for duel')
      : isEmpty
        ? tr(`Canların bitti · Yeni can: ${clockStr}`, `Out of hearts · Next: ${clockStr}`)
        : tr(`Sonraki can: ${clockStr}`, `Next heart: ${clockStr}`);
  }
  if ($('#spRefillBtn')) {
    $('#spRefillBtn').hidden = isFull;
    $('#spRefillBtn').textContent = tr('+ Can Kazan', '+ Earn Heart');
  }

  // 3. Oyun içi HUD (#hudHeartsBtn)
  if ($('#hudHeartsIcons')) $('#hudHeartsIcons').innerHTML = renderHeartsVisual(hs.hearts, hs.maxHearts, 'svg-heart sm');
  const hudTimer = $('#hudHeartsTimer');
  if (hudTimer) {
    hudTimer.hidden = isFull;
    if (!isFull) hudTimer.textContent = clockStr;
  }

  // 4. Can Modalı (#heartsModal açıkken canlı güncelle)
  const modal = $('#heartsModal');
  if (modal && !modal.hidden) {
    const row = $('#hmHeartsRow');
    if (row) {
      const spans = [];
      for (let i = 0; i < hs.maxHearts; i++) {
        const full = i < hs.hearts;
        spans.push(`<span class="hm-heart ${full ? 'full' : 'empty'}"><svg class="svg-heart lg ${full ? 'is-full' : 'is-empty'}" viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="${HEART_SVG_PATH}"/></svg></span>`);
      }
      row.innerHTML = spans.join('');
    }
    if ($('#hmStatusText')) {
      $('#hmStatusText').textContent = isFull
        ? tr('Tüm Canlar Dolu (5 / 5)', 'All Hearts Full (5 / 5)')
        : isEmpty
          ? tr('Canların Bitti (0 / 5)', 'Out of Hearts (0 / 5)')
          : tr(`${hs.hearts} / ${hs.maxHearts} Can Mevcut`, `${hs.hearts} / ${hs.maxHearts} Hearts Available`);
    }
    const cdBox = $('#hmCountdownBox');
    if (cdBox) {
      cdBox.hidden = isFull;
      if (!isFull) {
        if ($('#hmClock')) $('#hmClock').textContent = clockStr;
        const pct = Math.min(100, Math.max(2, ((hs.refillMs - leftMs) / Math.max(1, hs.refillMs)) * 100));
        if ($('#hmProgressBar')) $('#hmProgressBar').style.width = `${pct.toFixed(1)}%`;
        let totalWaitMs = leftMs;
        const pTier = getUserPremTier();
        const plan = PREMIUM_PLANS[pTier] || null;
        const sMs = plan ? plan.shortMin * 60 * 1000 : 30 * 60 * 1000;
        const lMs = plan ? plan.longMin * 60 * 1000 : 60 * 60 * 1000;
        for (let h = hs.hearts + 1; h < hs.maxHearts; h++) {
          totalWaitMs += (hs.maxHearts - h >= 3 ? lMs : sMs);
        }
        const pName = planNameOf(plan);
        const tierNote = plan
          ? ((hs.maxHearts - hs.hearts) >= 3
            ? tr(` (👑 ${pName} ${plan.speedMul}× Hız: ${plan.longMin} dk/can)`, ` (👑 ${pName} ${plan.speedMul}× Speed: ${plan.longMin}m/heart)`)
            : tr(` (👑 ${pName} ${plan.speedMul}× Hız: ${plan.shortMin} dk/can)`, ` (👑 ${pName} ${plan.speedMul}× Speed: ${plan.shortMin}m/heart)`))
          : ((hs.maxHearts - hs.hearts) >= 3
            ? tr(' (3+ can kaybı: 1 saat/can)', ' (3+ lost: 1h/heart)')
            : tr(' (1–2 can kaybı: 30 dk/can)', ' (1–2 lost: 30m/heart)'));
        if ($('#hmAllFullText')) $('#hmAllFullText').textContent = `${tr('Tüm canların tamamen dolması:', 'All hearts full in:')} ${fmtClock(totalWaitMs)}${tierNote}`;
      }
    }
    if ($('#instantRefillBtn')) {
      const pTier = getUserPremTier();
      const plan = PREMIUM_PLANS[pTier] || null;
      const maxR = plan ? plan.refills : 5;
      const st = userStats || (user && user.stats) || {};
      const refillsLeft = pTier > 0 ? (typeof st.premiumRefillsLeft === 'number' ? st.premiumRefillsLeft : maxR) : 0;
      $('#instantRefillBtn').disabled = isFull && pTier > 0;
      if (!pTier) {
        $('#instantRefillBtn').textContent = tr('👑 Aylık Anında Can Fulle (Premium Paketleri)', '👑 Monthly Instant Refill (Premium Plans)');
      } else if (isFull) {
        $('#instantRefillBtn').textContent = tr(`✓ Canların Tam Dolu (${refillsLeft}/${maxR} Aylık Hak)`, `✓ Hearts Full (${refillsLeft}/${maxR} Monthly Refills)`);
      } else if (refillsLeft <= 0) {
        $('#instantRefillBtn').textContent = tr(`⏳ Bu Ayki ${maxR}/${maxR} Can Fulleme Hakkın Doldu`, `⏳ ${maxR}/${maxR} Monthly Refills Used`);
      } else {
        $('#instantRefillBtn').textContent = tr(`☕ Canları Anında Doldur (${refillsLeft}/${maxR} Aylık Hak)`, `☕ Instant Full Refill (${refillsLeft}/${maxR} Left)`);
      }
    }
  }
}

let heartsTickId = 0;
function startHeartsTicker() {
  clearInterval(heartsTickId);
  paintHeartsUI();
  heartsTickId = setInterval(paintHeartsUI, 1000);
}

function openHeartsModal(autoStartQuiz = false) {
  const modal = $('#heartsModal');
  if (!modal) return;
  modal.hidden = false;
  paintHeartsUI();
  if (autoStartQuiz && $('#hmQuizBox') && $('#hmQuizBox').hidden) {
    requestPracticeQuiz();
  }
}

function closeHeartsModal() {
  closeModalAnimated($('#heartsModal'));
}

function grantLocalOrServerHeart(all = false) {
  const st = userStats || (user && user.stats) || localHearts;
  const maxH = st.maxHearts || DEFAULT_MAX_HEARTS;
  if (all) {
    st.hearts = maxH;
    st.nextHeartAt = 0;
  } else {
    st.hearts = Math.min(maxH, (st.hearts || 0) + 1);
    if (st.hearts >= maxH) st.nextHeartAt = 0;
  }
  localHearts = { hearts: st.hearts, maxHearts: maxH, nextHeartAt: st.nextHeartAt || 0, refillMs: st.refillMs || DEFAULT_REFILL_MS };
  saveLocalHearts();
  if (user) {
    send({ t: 'refillHeart', all: !!all });
  }
  sfx.heartGain();
  paintHeartsUI();
}

function renderPracticeQuiz(q) {
  const box = $('#hmQuizBox');
  if (!box || !q) return;
  box.hidden = false;
  $('#hmqWho').textContent = `${tr('Hasta:', 'Patient:')} ${q.who}`;
  $('#hmqComplaint').textContent = `${tr('Başvuru:', 'Complaint:')} "${q.complaint}"`;
  $('#hmqVitals').textContent = q.vitals || '';
  const fb = $('#hmqFeedback');
  if (fb) {
    fb.hidden = true;
    fb.textContent = '';
    fb.className = 'hmq-feedback';
  }
  const optsEl = $('#hmqOptions');
  optsEl.innerHTML = (q.options || []).map((opt, idx) => `
    <button type="button" class="hmq-opt-btn" data-qidx="${idx}">
      <span class="hmq-letter">${['A', 'B', 'C', 'D'][idx] || '•'}</span>
      <span>${esc(opt)}</span>
    </button>`).join('');

  optsEl.querySelectorAll('.hmq-opt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const picked = Number(btn.dataset.qidx);
      const isRight = picked === q.correctIdx;
      optsEl.querySelectorAll('.hmq-opt-btn').forEach((b, bi) => {
        b.disabled = true;
        if (bi === q.correctIdx) b.classList.add('correct');
        else if (bi === picked && !isRight) b.classList.add('wrong');
      });
      if (fb) {
        fb.hidden = false;
        fb.className = 'hmq-feedback ' + (isRight ? 'ok' : 'bad');
        fb.innerHTML = isRight
          ? `<b>${tr('✓ Doğru Tanı! +1 ❤️ Can Kazandın!', '✓ Correct Diagnosis! +1 ❤️ Heart Earned!')}</b><br><small>${esc(q.explanation || '')}</small>`
          : `<b>${tr(`✕ Yanlış Seçim. Doğru tanı: ${esc(q.options[q.correctIdx])}`, `✕ Incorrect. Correct dx: ${esc(q.options[q.correctIdx])}`)}</b><br><small>${tr('Yeni bir pratik sorusuyla tekrar deneyebilirsin!', 'Try again with a new practice case!')}</small>`;
      }
      if (isRight) {
        grantLocalOrServerHeart(false);
        showClinicalToast('❤️', tr('+1 Can Kazandın!', '+1 Heart Earned!'), tr('Klinik pratik sorusunu doğru yanıtladın.', 'You answered the clinical practice case accurately.'), 'ok', 3000);
      } else {
        sfx.result(false);
      }
    });
  });
}

function requestPracticeQuiz() {
  sfx.click();
  if (ws && ws.readyState === 1) {
    send({ t: 'practiceQuestion' });
  } else {
    const q = FALLBACK_PRACTICE_QUIZZES[fallbackQuizIdx % FALLBACK_PRACTICE_QUIZZES.length];
    fallbackQuizIdx++;
    renderPracticeQuiz(q);
  }
}

/* ---------- Tıbbi Kariyer Ünvanları (12 Basamak), 30 Klinik Başarım & Avatar/Premium ---------- */
const CAREER_RANKS = [
  { id: 'gozlemci',  min: 0,      max: 1000,     icon: '📘', title: 'Klinik Gözlemci',         titleEn: 'Clinical Observer',       short: 'Gözlemci (0–1.000p)' },
  { id: 'd4',        min: 1000,   max: 3000,     icon: '🩺', title: 'Dönem 4 Stajyer Doktor',  titleEn: '4th-Year Medical Clerk',  short: 'Dönem 4 (1.000–3.000p)' },
  { id: 'd5',        min: 3000,   max: 6000,     icon: '📋', title: 'Dönem 5 Kıdemli Stajyer', titleEn: '5th-Year Senior Clerk',   short: 'Dönem 5 (3.000–6.000p)' },
  { id: 'intern',    min: 6000,   max: 12000,    icon: '🥼', title: 'İntörn Doktor',           titleEn: 'Sub-Intern Doctor',       short: 'İntörn (6.000–12.000p)' },
  { id: 'pratisyen', min: 12000,  max: 22000,    icon: '🏥', title: 'Pratisyen Hekim',         titleEn: 'General Practitioner',    short: 'Pratisyen (12.000–22.000p)' },
  { id: 'asistan',   min: 22000,  max: 38000,    icon: '🚑', title: 'Tıp Asistanı',            titleEn: 'Resident Physician',      short: 'Asistan (22.000–38.000p)' },
  { id: 'kidemli',   min: 38000,  max: 60000,    icon: '⚡', title: 'Kıdemli Asistan',         titleEn: 'Senior Resident',         short: 'Kıdemli (38.000–60.000p)' },
  { id: 'basasist',  min: 60000,  max: 95000,    icon: '🔬', title: 'Başasistan Doktor',       titleEn: 'Chief Resident',          short: 'Başasistan (60.000–95.000p)' },
  { id: 'uzman',     min: 95000,  max: 150000,   icon: '🎖️', title: 'Uzman Doktor',            titleEn: 'Attending Specialist',    short: 'Uzman Dr. (95.000–150.000p)' },
  { id: 'docent',    min: 150000, max: 240000,   icon: '🏛️', title: 'Doçent Doktor',           titleEn: 'Associate Professor',     short: 'Doç. Dr. (150.000–240.000p)' },
  { id: 'prof',      min: 240000, max: 400000,   icon: '🎓', title: 'Profesör Doktor',         titleEn: 'Professor of Medicine',   short: 'Prof. Dr. (240.000–400.000p)' },
  { id: 'ord',       min: 400000, max: Infinity, icon: '👑', title: 'Ordinaryüs Profesör',     titleEn: 'Ordinarius Professor',    short: 'Ordinaryüs (400.000p+)' }
];
const rankTitleOf = r => (!r ? '' : isEn() ? (r.titleEn || r.title) : r.title);

const ACHIEVEMENTS_LIST = [
  { id: 'first_case',        icon: '🩺', title: 'İlk Nöbet',                 titleEn: 'First Shift',           desc: 'İlk klinik vakanı tamamla',                         descEn: 'Complete your first clinical case' },
  { id: 'first_perfect',     icon: '🎯', title: 'Tam İsabet',                titleEn: 'Bullseye Diagnosis',    desc: 'İlk hatasız tanını koy',                            descEn: 'Make your first flawless diagnosis' },
  { id: 'ten_cases',         icon: '📂', title: 'Nöbetçi Hekim',             titleEn: 'On-Call Physician',     desc: 'Toplam 10 vaka tamamla',                            descEn: 'Complete 10 clinical cases in total' },
  { id: 'fifty_cases',       icon: '🏥', title: 'Klinik Kıdemlisi',          titleEn: 'Ward Veteran',          desc: 'Toplam 50 vaka tamamla',                            descEn: 'Complete 50 clinical cases in total' },
  { id: 'hundred_cases',     icon: '🌟', title: 'Yüzüncü Vaka',              titleEn: 'Centurion Clinician',   desc: 'Toplam 100 vaka tamamla',                           descEn: 'Complete 100 clinical cases in total' },
  { id: 'frugal_doc',        icon: '💰', title: 'Tasarruflu Hekim',          titleEn: 'Resourceful Clinician', desc: 'En fazla 6 hak harcayarak hatasız tanı koy',        descEn: 'Make a flawless diagnosis using ≤6 credits' },
  { id: 'speed_diag',        icon: '⚡', title: 'Şimşek Konsültan',          titleEn: 'Lightning Consultant',  desc: '45 saniyenin altında hatasız tanı koy',             descEn: 'Make a flawless diagnosis in under 45 seconds' },
  { id: 'speed_master',      icon: '🚀', title: 'Acil Refleksi',             titleEn: 'ER Reflexes',           desc: '10 kez 45 saniyenin altında hatasız tanı koy',      descEn: 'Diagnose flawlessly under 45s ten times' },
  { id: 'auscultator',       icon: '🔊', title: 'Altın Steteskop',           titleEn: 'Golden Stethoscope',    desc: 'Fizik muayenede stetoskopla 5 kez ses dinle',       descEn: 'Auscultate 5 times during physical exams' },
  { id: 'pacs_master',       icon: '🩻', title: 'Radyoloji & EKG Kurdu',     titleEn: 'PACS & ECG Ace',        desc: 'Görüntüleme arşivinden 5 tıbbi görüntü incele',     descEn: 'Inspect 5 medical studies in PACS viewer' },
  { id: 'life_saver',        icon: '💉', title: 'Hayat Kurtaran',            titleEn: 'Life Saver',            desc: 'İlk Acil Müdahale sorusunu 5 kez doğru yanıtla',    descEn: 'Pick the right First-Line Treatment 5 times' },
  { id: 'tx_veteran',        icon: '🛡️', title: 'Resüsitasyon Uzmanı',       titleEn: 'Resuscitation Chief',   desc: 'İlk Acil Müdahale sorusunu 20 kez doğru yanıtla',   descEn: 'Pick the right First-Line Treatment 20 times' },
  { id: 'streak_3',          icon: '🔥', title: 'Nöbet Serisi',              titleEn: '3-Day Shift Streak',    desc: '3 günlük kesintisiz vaka serisine ulaş',            descEn: 'Reach a 3-day active clinical streak' },
  { id: 'streak_7',          icon: '💥', title: 'Haftalık Maraton',          titleEn: 'Weekly Marathon',       desc: '7 günlük kesintisiz vaka serisine ulaş',            descEn: 'Reach a 7-day active clinical streak' },
  { id: 'streak_30',         icon: '💎', title: 'Aylık Disiplin',            titleEn: 'Monthly Discipline',    desc: '30 günlük kesintisiz vaka serisine ulaş',           descEn: 'Reach a 30-day active clinical streak' },
  { id: 'no_hint_win',       icon: '🦅', title: 'Bağımsız Hekim',            titleEn: 'Independent MD',        desc: 'Kıdemli ipucu almadan 10 hatasız vaka çöz',         descEn: 'Solve 10 flawless cases without senior consult' },
  { id: 'tus_scholar',       icon: '📚', title: 'TUS Derecesi',              titleEn: 'Board Honor Roll',      desc: 'Toplam 25 hatasız vaka tamamla',                    descEn: 'Complete 25 flawless clinical cases' },
  { id: 'duel_champion',     icon: '🏆', title: 'Vaka Düellocusu',           titleEn: 'Case Duelist',          desc: '10 düello maçı kazan',                              descEn: 'Win 10 clinical duel matches' },
  { id: 'duel_legend',       icon: '⚔️', title: 'Arena Efsanesi',            titleEn: 'Arena Legend',          desc: '25 düello maçı kazan',                              descEn: 'Win 25 clinical duel matches' },
  { id: 'chief_physician',   icon: '👑', title: 'Klinik Efsanesi',           titleEn: 'Chief of Medicine',     desc: '30.000 toplam kariyer puanına ulaş',                descEn: 'Reach 30,000 total career points' },
  { id: 'cardio_master',     icon: '🫀', title: 'Kardiyoloji Kıdemlisi',     titleEn: 'Cardiology Fellow',     desc: '3 kardiyovasküler vakayı hatasız çöz',              descEn: 'Solve 3 cardiovascular cases flawlessly' },
  { id: 'neuro_expert',      icon: '🧠', title: 'Nöroloji Konsültanı',       titleEn: 'Neurology Consultant',  desc: '3 nörolojik vakayı hatasız çöz',                    descEn: 'Solve 3 neurology cases flawlessly' },
  { id: 'pulmo_doc',         icon: '🫁', title: 'Göğüs Hastalıkları Uzmanı', titleEn: 'Pulmonology Ace',       desc: '3 solunum vakasını hatasız çöz',                    descEn: 'Solve 3 respiratory cases flawlessly' },
  { id: 'infect_hunter',     icon: '🦠', title: 'Enfeksiyon Avcısı',         titleEn: 'ID Specialist',         desc: '3 enfeksiyon vakasını hatasız çöz',                 descEn: 'Solve 3 infectious disease cases flawlessly' },
  { id: 'pediatric_friend',  icon: '🧸', title: 'Pediatri Dostu',            titleEn: 'Pediatrics Friend',     desc: 'Bir çocuk hastaya hatasız tanı koy',                descEn: 'Diagnose a pediatric patient flawlessly' },
  { id: 'lab_detective',     icon: '🧪', title: 'Laboratuvar Dedektifi',     titleEn: 'Lab Detective',         desc: 'Toplam 25 tetkik istemi yap',                       descEn: 'Order 25 laboratory tests in total' },
  { id: 'comorbid_solver',   icon: '🔗', title: 'Çoklu Tanı Ustası',         titleEn: 'Comorbidity Master',    desc: 'Birden fazla tanılı bir vakayı hatasız çöz',        descEn: 'Flawlessly solve a multi-diagnosis case' },
  { id: 'perfect_streak_5',  icon: '✨', title: 'Beşli Kusursuz Seri',       titleEn: '5x Flawless Run',       desc: 'Üst üste 5 vakada %100 doğru tanı koy',             descEn: 'Achieve 100% accuracy in 5 consecutive cases' },
  { id: 'thorough_clinician',icon: '📋', title: 'Detaycı Klinisyen',         titleEn: 'Thorough Clinician',    desc: 'En az 4 muayene bulgusuyla hatasız tanı koy',       descEn: 'Diagnose flawlessly after ≥4 exam findings' },
  { id: 'night_shift_md',    icon: '🌙', title: 'Gece Nöbeti Hekimi',        titleEn: 'Night Shift MD',        desc: '00:00–06:00 arası bir vaka tamamla',                descEn: 'Complete a clinical case between 00:00–06:00' }
];
const achTitleOf = a => (!a ? '' : isEn() ? (a.titleEn || a.title) : a.title);
const achDescOf = a => (!a ? '' : isEn() ? (a.descEn || a.desc) : a.desc);

function makeAvatarSvg(bg1, bg2, coat, accent, variant) {
  const hair = variant === 'f1'
    ? `<path d="M18 32c0-11 6-18 14-18s14 7 14 18v8c-2-5-5-8-14-8s-12 3-14 8v-8z" fill="#2A1F2D"/><path d="M20 27c2-7 7-10 12-10s10 3 12 10" fill="#3B2C3E"/>`
    : variant === 'f2'
    ? `<path d="M17 30c0-11 7-17 15-17s15 6 15 17c-3-4-7-6-15-6s-12 2-15 6z" fill="#7C3F23"/><circle cx="19" cy="34" r="4" fill="#7C3F23"/><circle cx="45" cy="34" r="4" fill="#7C3F23"/>`
    : variant === 'cap'
    ? `<path d="M19 25c0-8 6-13 13-13s13 5 13 13H19z" fill="${accent}"/><rect x="29" y="15" width="6" height="2" rx="1" fill="#fff"/><rect x="31" y="13" width="2" height="6" rx="1" fill="#fff"/>`
    : `<path d="M20 26c1-8 6-12 12-12s11 4 12 12c-3-3-7-4-12-4s-9 1-12 4z" fill="#1F2937"/>`;
  const glasses = (variant === 'glasses' || variant === 'f1')
    ? `<rect x="23" y="27" width="7" height="5" rx="2" fill="none" stroke="#1E293B" stroke-width="1.5"/><rect x="34" y="27" width="7" height="5" rx="2" fill="none" stroke="#1E293B" stroke-width="1.5"/><line x1="30" y1="29.5" x2="34" y2="29.5" stroke="#1E293B" stroke-width="1.5"/>`
    : '';
  const badge = variant === 'cardio'
    ? `<path d="M48 45c-1.4-1.5-3.8-1.5-5 0-1.2-1.5-3.6-1.5-5 0-1.5 1.7-1.1 4.4 1 6.2l4 3.5 4-3.5c2.1-1.8 2.5-4.5 1-6.2z" fill="#FB7185"/>`
    : variant === 'neuro'
    ? `<circle cx="45" cy="48" r="6" fill="#0F172A" opacity="0.85"/><path d="M42 48h2l1-2.5 1.5 5 1-2.5h2" fill="none" stroke="#38BDF8" stroke-width="1.4" stroke-linecap="round"/>`
    : `<circle cx="46" cy="48" r="6" fill="${accent}"/><path d="M43.5 48h5M46 45.5v5" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`;
  return `<svg viewBox="0 0 64 64" class="avatar-svg" aria-hidden="true"><defs><linearGradient id="g_${variant}_${bg1.slice(1)}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#g_${variant}_${bg1.slice(1)})"/><circle cx="32" cy="32" r="29" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/><path d="M12 62c2-12 10-18 20-18s18 6 20 18z" fill="${coat}"/><path d="M27 44l5 11 5-11" fill="${accent}" opacity="0.9"/><path d="M23 44c0 7 4 11 9 11s9-4 9-11" fill="none" stroke="#334155" stroke-width="2.2" stroke-linecap="round"/><circle cx="32" cy="30" r="10.5" fill="#F3C9A6"/><circle cx="27.5" cy="29.5" r="1.4" fill="#1E293B"/><circle cx="36.5" cy="29.5" r="1.4" fill="#1E293B"/><path d="M28.5 34.5c2 1.6 5 1.6 7 0" fill="none" stroke="#B4694E" stroke-width="1.6" stroke-linecap="round"/>${hair}${glasses}${badge}</svg>`;
}

const PRESET_AVATARS = [
  { id: 'preset:doc_m',   label: 'Başhekim',      labelEn: 'Chief Physician',      svg: makeAvatarSvg('#0EA5A4', '#0F3A44', '#F8FAFC', '#0E7C86', 'glasses') },
  { id: 'preset:doc_f',   label: 'Uzman Hekim',   labelEn: 'Attending Specialist', svg: makeAvatarSvg('#0891B2', '#1E3A8A', '#F8FAFC', '#38BDF8', 'f1') },
  { id: 'preset:surgeon', label: 'Cerrah',        labelEn: 'Surgeon',              svg: makeAvatarSvg('#059669', '#064E3B', '#D1FAE5', '#10B981', 'cap') },
  { id: 'preset:cardio',  label: 'Kardiyolog',    labelEn: 'Cardiologist',         svg: makeAvatarSvg('#E11D48', '#4C0519', '#F8FAFC', '#FB7185', 'cardio') },
  { id: 'preset:neuro',   label: 'Nörolog',       labelEn: 'Neurologist',          svg: makeAvatarSvg('#6366F1', '#1E1B4B', '#F8FAFC', '#818CF8', 'neuro') },
  { id: 'preset:er_f',    label: 'Acil Doktoru',  labelEn: 'ER Physician',         svg: makeAvatarSvg('#F59E0B', '#78350F', '#FEF3C7', '#F59E0B', 'f2') },
  { id: 'preset:pulmo',   label: 'Göğüs Uzmanı',  labelEn: 'Pulmonologist',        svg: makeAvatarSvg('#0284C7', '#0C4A6E', '#F8FAFC', '#38BDF8', 'm1') },
  { id: 'preset:intern',  label: 'İntörn Doktor', labelEn: 'Sub-Intern MD',        svg: makeAvatarSvg('#14B8A6', '#134E4A', '#F0FDFA', '#2DD4BF', 'm2') }
];

function renderAvatarInto(el, avatarVal, nameStr, isPrem = false) {
  if (!el) return;
  el.classList.toggle('premium-avatar', !!isPrem);
  const val = String(avatarVal || '');
  if (val.startsWith('data:image/')) {
    el.innerHTML = `<img src="${val}" alt="${esc(nameStr || 'Profil')}" class="avatar-img">`;
    return;
  }
  const preset = PRESET_AVATARS.find(p => p.id === val);
  if (preset) {
    el.innerHTML = preset.svg || `<span class="avatar-emoji" aria-hidden="true">${preset.ico || '🩺'}</span>`;
    return;
  }
  el.textContent = initialsOf(nameStr);
}

function getCareerRankInfo(points = 0) {
  const pts = Math.max(0, Math.round(points || 0));
  let currentIdx = 0;
  for (let i = 0; i < CAREER_RANKS.length; i++) {
    if (pts >= CAREER_RANKS[i].min) currentIdx = i;
  }
  const current = CAREER_RANKS[currentIdx];
  const next = CAREER_RANKS[currentIdx + 1] || null;
  let pct = 100;
  if (next) {
    pct = Math.min(100, Math.max(2, ((pts - current.min) / Math.max(1, next.min - current.min)) * 100));
  }
  return { pts, currentIdx, current, next, pct };
}

function paintCareerAndAchievements() {
  const st = userStats || (user && user.stats) || null;
  const pts = st ? (st.totalPoints || 0) : 0;
  const unlockedSet = new Set((st && Array.isArray(st.unlockedAchievements)) ? st.unlockedAchievements : []);
  const info = getCareerRankInfo(pts);

  // 1. Ana Menü Orta Vitrin (#lobbyCareerShowcase)
  if ($('#csCurrentTitle')) {
    $('#csCurrentTitle').textContent = rankTitleOf(info.current);
  }
  if ($('#csCurrentPts')) {
    $('#csCurrentPts').textContent = `${fmtNum(info.pts)} ${tr('Puan', 'Points')}`;
  }
  if ($('#csNextRankHint')) {
    $('#csNextRankHint').textContent = info.next
      ? tr(
        `Sonraki ünvan: ${rankTitleOf(info.next)} (${fmtNum(info.next.min - info.pts)} puan kaldı)`,
        `Next rank: ${rankTitleOf(info.next)} (${fmtNum(info.next.min - info.pts)} pts to go)`
      )
      : tr('En üst akademik ünvana ulaştın', 'Highest academic rank achieved');
  }
  if ($('#csProgressFill')) {
    $('#csProgressFill').style.width = `${info.pct.toFixed(1)}%`;
  }

  const trackEl = $('#csRanksTrack');
  if (trackEl) {
    trackEl.innerHTML = CAREER_RANKS.map((r, idx) => {
      const state = idx < info.currentIdx ? 'passed' : idx === info.currentIdx ? 'active' : 'locked';
      const rangeTxt = r.max === Infinity ? `${fmtNum(r.min)}+ p` : `${fmtNum(r.min)}–${fmtNum(r.max)}p`;
      return `
        <div class="cs-rank-step ${state}">
          <span class="crs-ico" aria-hidden="true">${r.icon}</span>
          <div class="crs-body">
            <b>${esc(rankTitleOf(r))}</b>
            <small>${esc(rangeTxt)}</small>
          </div>
          <span class="crs-tag">${state === 'active' ? tr('Mevcut', 'Current') : state === 'passed' ? tr('✓ Açıldı', '✓ Unlocked') : '🔒'}</span>
        </div>`;
    }).join('');
  }

  if ($('#csAchCount')) {
    $('#csAchCount').textContent = `${unlockedSet.size} / ${ACHIEVEMENTS_LIST.length}`;
  }
  if ($('#achCountPill')) {
    $('#achCountPill').textContent = `${unlockedSet.size}/${ACHIEVEMENTS_LIST.length}`;
  }
  const achGrid = $('#csAchGrid');
  if (achGrid) {
    achGrid.innerHTML = ACHIEVEMENTS_LIST.map(a => {
      const on = unlockedSet.has(a.id);
      const tTxt = achTitleOf(a);
      const dTxt = achDescOf(a);
      return `
        <div class="cs-ach-card ${on ? 'unlocked' : 'locked'}" title="${esc(dTxt)}">
          <span class="cac-ico" aria-hidden="true">${on ? a.icon : '🔒'}</span>
          <div class="cac-txt">
            <b>${esc(tTxt)}</b>
            <small>${esc(dTxt)}</small>
          </div>
          ${on ? '<span class="cac-check" aria-hidden="true">✓</span>' : ''}
        </div>`;
    }).join('');
  }

  // 2. Sağ sütun Doktor Profili Kartı (#spRankBox)
  if ($('#spRankTitle')) $('#spRankTitle').textContent = rankTitleOf(info.current);
  if ($('#spRankPts')) $('#spRankPts').textContent = `${fmtNum(info.pts)} p`;
  if ($('#spRankFill')) $('#spRankFill').style.width = `${info.pct.toFixed(1)}%`;
  if ($('#spRankNext')) {
    $('#spRankNext').textContent = info.next
      ? tr(`Sonraki: ${rankTitleOf(info.next)} (${fmtNum(info.next.min)}p)`, `Next: ${rankTitleOf(info.next)} (${fmtNum(info.next.min)}p)`)
      : tr('En üst klinik ünvan: Ordinaryüs Profesör', 'Highest clinical rank: Ordinarius Professor');
  }
}

/* ---------- Hesap, Günlük Seri (Streak) ve Hata Analizi ---------- */
function paintRules() {
  if ($('#ruleTime')) $('#ruleTime').textContent = `${mins(cfg.roundMs)}`;
  if ($('#ruleFree')) $('#ruleFree').textContent = tr(`${cfg.freeUnits} hak ücretsiz`, `${cfg.freeUnits} free credits`);
  if ($('#rulePenalty')) $('#rulePenalty').textContent = tr(`Aşımda hak başı −${cfg.penaltyPerUnit} puan`, `−${cfg.penaltyPerUnit} pts per extra credit`);
}

function paintStreakAndMiniProfile() {
  const st = userStats || (user && user.stats) || null;
  const streak = st ? (st.streak || 0) : 0;
  const isTwoDigit = streak >= 10;
  if ($('#streakCount')) {
    $('#streakCount').textContent = String(streak);
    $('#streakCount').classList.toggle('two-digit', isTwoDigit);
  }
  if ($('#spStreakCount')) {
    $('#spStreakCount').textContent = String(streak);
    $('#spStreakCount').classList.toggle('two-digit', isTwoDigit);
  }
  const streakTip = tr(`Günlük nöbet serisi: ${streak} gün`, `Daily shift streak: ${streak} days`);
  if ($('#avatarFlameBadge')) {
    $('#avatarFlameBadge').classList.toggle('is-lit', streak > 0);
    $('#avatarFlameBadge').title = streakTip;
  }
  if ($('#spFlameBadge')) {
    $('#spFlameBadge').classList.toggle('is-lit', streak > 0);
    $('#spFlameBadge').title = streakTip;
  }
  if ($('#streakPill')) $('#streakPill').classList.toggle('active', streak > 0);
  if ($('#spStreakBadge')) $('#spStreakBadge').textContent = `🔥 ${streak} ${tr('gün', 'd')}`;
  paintHeartsUI();
  paintCareerAndAchievements();

  if (user) {
    const pTier = getUserPremTier(user);
    $('#spTitle').textContent = formatDoctorDisplayName(user.name, pTier);
    $('#spTitle').classList.toggle('premium-name', pTier >= 2);
    renderAvatarInto($('#spAvatar'), user.avatar, user.name, pTier > 0);
    const rounds = st ? (st.totalRounds || 0) : 0;
    const perf = st ? (st.perfectRounds || 0) : 0;
    const acc = rounds ? Math.round((perf / rounds) * 100) : 0;
    const mistakes = st && Array.isArray(st.recentMistakes) ? st.recentMistakes.length : 0;
    $('#spMiniStats').hidden = false;
    $('#spCases').textContent = String(rounds);
    $('#spAcc').textContent = isEn() ? `${acc}%` : `%${acc}`;
    $('#spMistakes').textContent = String(mistakes);
    $('#spDesc').textContent = rounds
      ? tr(`${rounds} vaka çözdün · %${acc} tam isabet.`, `${rounds} cases solved · ${acc}% accuracy.`)
      : tr('Henüz vaka çözmedin. İlk düellonu başlat!', 'No cases solved yet. Start your first duel!');
    $('#userSubStat').textContent = rounds
      ? tr(`${rounds} vaka · %${acc} tam isabet`, `${rounds} cases · ${acc}% accuracy`)
      : tr('Profil & Hata Analizi', 'Profile & Error Analytics');
  } else {
    $('#spTitle').textContent = tr('Doktor Profili', 'Doctor Profile');
    $('#spTitle').classList.remove('premium-name');
    renderAvatarInto($('#spAvatar'), '', 'Doktor', false);
    $('#spMiniStats').hidden = true;
    $('#spDesc').textContent = tr('Giriş yaparak günlük vaka serini ve profilini özelleştir.', 'Sign in to track your daily streak and customize your profile.');
  }
}

function paintAuth() {
  const logged = !!user;
  $('#openAuthBtn').hidden = logged;
  $('#authIn').hidden = !logged;
  const pTier = getUserPremTier(user);
  if (logged) {
    myName = user.name;
    if (user.stats) userStats = user.stats;
    $('#userName').textContent = formatDoctorDisplayName(user.name, pTier);
    $('#userName').classList.toggle('premium-name', pTier >= 2);
    renderAvatarInto($('#userAvatar'), user.avatar, user.name, pTier > 0);
    $('#authModal').hidden = true;
  }
  paintStreakAndMiniProfile();
  paintPremiumUI();
}

function paintPremiumUI() {
  const curTier = getUserPremTier();
  const isPrem = curTier > 0;
  const plan = PREMIUM_PLANS[curTier] || null;
  const st = userStats || (user && user.stats) || {};
  const maxR = plan ? plan.refills : 5;
  const refills = isPrem ? (typeof st.premiumRefillsLeft === 'number' ? st.premiumRefillsLeft : maxR) : 0;

  if ($('#spPremiumBadge')) {
    $('#spPremiumBadge').hidden = !isPrem;
    if (plan) $('#spPremiumBadge').textContent = plan.badge;
  }
  if ($('#profPremiumBadge')) {
    $('#profPremiumBadge').hidden = !isPrem;
    if (plan) $('#profPremiumBadge').textContent = plan.badge;
  }
  if ($('#premStatusBanner')) {
    $('#premStatusBanner').classList.toggle('active', isPrem);
  }
  if ($('#premStatusText')) {
    $('#premStatusText').textContent = isPrem && plan
      ? tr(
        `👑 Aktif Paket: ${planNameOf(plan)} (${planPriceOf(plan)}/ay) · Bu ay ${refills}/${maxR} can fulleme hakkın kaldı · +%${plan.xpPct} Kariyer Bonusu`,
        `👑 Active Plan: ${planNameOf(plan)} (${planPriceOf(plan)}/mo) · ${refills}/${maxR} instant refills left · +${plan.xpPct}% Career XP`
      )
      : tr(
        'Standart Üyelik · Paketler arası yalnızca 10 TL farkla Ordinaryüs VIP tüm özellikleri açar!',
        'Standard Account · For just +10 TL steps, Ordinarius VIP unlocks every clinical perk!'
      );
  }
  if ($('#cancelPremiumBtn')) {
    $('#cancelPremiumBtn').hidden = !isPrem;
  }
  document.querySelectorAll('[data-tier-card]').forEach(card => {
    const t = Number(card.dataset.tierCard);
    const tPlan = PREMIUM_PLANS[t];
    const active = curTier === t;
    card.classList.toggle('is-current', active);
    const btn = card.querySelector('[data-select-tier]');
    if (btn && tPlan) {
      const pNm = planNameOf(tPlan);
      const pPr = planPriceOf(tPlan);
      btn.classList.toggle('is-active', active);
      if (active) {
        btn.textContent = tr(`✓ Aktif Paketiniz (${pNm})`, `✓ Current Plan (${pNm})`);
      } else if (curTier > 0 && t > curTier) {
        btn.textContent = tr(`👑 ${pNm}’ya Yükselt · ${pPr}`, `👑 Upgrade to ${pNm} · ${pPr}`);
      } else if (curTier > 0 && t < curTier) {
        btn.textContent = tr(`${pNm}’a Geç · ${pPr}`, `Switch to ${pNm} · ${pPr}`);
      } else if (t === 3) {
        btn.textContent = tr(`👑 Ordinaryüs VIP Başlat · ${pPr}`, `👑 Start Ordinarius VIP · ${pPr}`);
      } else {
        btn.textContent = tr(`${pNm} Seç · ${pPr}`, `Choose ${pNm} · ${pPr}`);
      }
    }
  });
  if ($('#profPremiumBtn')) {
    $('#profPremiumBtn').textContent = isPrem && plan
      ? `${plan.badge} · ${tr('Paketim', 'My Plan')}`
      : tr('👑 Premium Paketleri', '👑 Premium Plans');
  }
}

function openAuthModal(promptMsg = '') {
  $('#authModal').hidden = false;
  if (authMode === 'forgot') setAuthMode('login');
  if (promptMsg) $('#authErr').textContent = promptMsg;
  else $('#authErr').textContent = '';
  setTimeout(() => {
    const inp = authMode === 'reg' ? $('#aName') : $('#aEmail');
    if (inp) inp.focus();
  }, 40);
}

function closeAuthModal() {
  closeModalAnimated($('#authModal'));
}

function renderProfileModal() {
  if (!user) {
    openAuthModal(tr('Profil ve hata analizini görmek için önce giriş yapmalısın.', 'Please sign in first to view your profile and clinical analytics.'));
    return;
  }
  const st = userStats || user.stats || {
    streak: 0, bestStreak: 0, activeDays: [], totalRounds: 0, perfectRounds: 0,
    totalPoints: 0, totalUnits: 0, gamesPlayed: 0, wins: 0, byCategory: {}, byDisease: {}, recentMistakes: []
  };

  const pTier = getUserPremTier(user);
  renderAvatarInto($('#profAvatar'), user.avatar, user.name, pTier > 0);
  $('#profileModalTitle').textContent = formatDoctorDisplayName(user.name, pTier);
  $('#profileModalTitle').classList.toggle('premium-name', pTier >= 2);
  $('#profEmail').textContent = user.email || (user.isGuest ? tr('Misafir Oturum', 'Guest Session') : '');
  paintPremiumUI();

  const presetsEl = $('#avatarPresets');
  if (presetsEl) {
    presetsEl.innerHTML = PRESET_AVATARS.map(p => `
      <button type="button" class="ap-preset-btn ${user.avatar === p.id ? 'on' : ''}" data-avatar-id="${p.id}" title="${esc(isEn() ? (p.labelEn || p.label) : p.label)}">${p.svg || p.ico}</button>
    `).join('');
  }

  const streak = st.streak || 0;
  const best = st.bestStreak || streak;
  $('#profStreakNow').textContent = tr(`${streak} Günlük Seri`, `${streak}-Day Streak`);
  $('#profStreakBest').textContent = tr(`En iyi: ${best} gün`, `Best: ${best} days`);

  // Son 7 gün takvimi
  const activeSet = new Set(st.activeDays || []);
  const daysHtml = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    const hit = activeSet.has(key);
    const lbl = i === 0 ? tr('Bugün', 'Today') : dayNameOf(d.getDay());
    daysHtml.push(`<div class="day-pill ${hit ? 'hit' : ''}" title="${key}">
      <span class="day-dot">${hit ? '🔥' : '·'}</span>
      <small>${esc(lbl)}</small>
    </div>`);
  }
  $('#streakWeek').innerHTML = daysHtml.join('');

  // KPI kutuları
  const rounds = st.totalRounds || 0;
  const perfect = st.perfectRounds || 0;
  const acc = rounds ? Math.round((perfect / rounds) * 100) : 0;
  const avgUnits = rounds ? (st.totalUnits / rounds).toFixed(1) : '0.0';
  $('#kpiRounds').textContent = String(rounds);
  $('#kpiGames').textContent = tr(`${st.gamesPlayed || 0} maç tamamlandı`, `${st.gamesPlayed || 0} matches played`);
  $('#kpiAccuracy').textContent = isEn() ? `${acc}%` : `%${acc}`;
  $('#kpiPerfect').textContent = tr(`${perfect} hatasız vaka`, `${perfect} flawless cases`);
  $('#kpiAvgUnits').textContent = avgUnits;
  $('#kpiPoints').textContent = String(st.totalPoints || 0);
  $('#kpiWins').textContent = tr(`${st.wins || 0} maç galibiyeti`, `${st.wins || 0} duel wins`);

  // Branş bazlı analiz
  const catEntries = Object.entries(st.byCategory || {}).map(([name, c]) => {
    const total = (c.seen || 0);
    const errCount = (c.missed || 0) + (c.wrong || 0);
    const rate = total ? Math.round(((c.right || 0) / total) * 100) : 0;
    return { name, ...c, total, errCount, rate };
  }).sort((a, b) => b.errCount - a.errCount || a.rate - b.rate);

  if (!catEntries.length) {
    $('#catStatsList').innerHTML = `<p class="empty">${tr('Henüz branş verisi oluşmadı. Vaka çözdükçe sistem/branş başarı oranların burada listelenir.', 'No specialty stats yet. Solve cases to track your accuracy by organ system.')}</p>`;
  } else {
    $('#catStatsList').innerHTML = catEntries.map(c => `
      <div class="cat-stat-row">
        <div class="cat-stat-top">
          <b>${esc(c.name)}</b>
          <span class="cat-rate ${c.rate >= 75 ? 'ok' : c.rate >= 45 ? 'mid' : 'bad'}">${isEn() ? `${c.rate}% accuracy` : `%${c.rate} isabet`}</span>
        </div>
        <div class="cat-bar"><i style="width:${c.rate}%" class="${c.rate >= 75 ? 'ok' : c.rate >= 45 ? 'mid' : 'bad'}"></i></div>
        <div class="cat-tags">
          <span class="ctag ok">✓ ${c.right || 0} ${tr('doğru', 'right')}</span>
          ${c.missed ? `<span class="ctag miss">○ ${c.missed} ${tr('kaçırıldı', 'missed')}</span>` : ''}
          ${c.wrong ? `<span class="ctag bad">✕ ${c.wrong} ${tr('hatalı seçim', 'wrong')}</span>` : ''}
          ${c.near ? `<span class="ctag near">⇄ ${c.near} ${tr('alt dal karışıklığı', 'sub-branch mixup')}</span>` : ''}
        </div>
      </div>`).join('');
  }

  // En çok zorlanılan spesifik tanılar
  const weakList = Object.values(st.byDisease || {})
    .filter(d => (d.missed || 0) + (d.wrong || 0) > 0)
    .sort((a, b) => ((b.missed || 0) + (b.wrong || 0)) - ((a.missed || 0) + (a.wrong || 0)))
    .slice(0, 8);

  if (!weakList.length) {
    $('#weakDiseasesList').innerHTML = `<p class="empty">${tr('Şu ana kadar kaçırdığın veya yanlış işaretlediğin bir tanı kaydı yok. Harika gidiyorsun!', 'No missed or misdiagnosed conditions recorded so far. Great work!')}</p>`;
  } else {
    $('#weakDiseasesList').innerHTML = weakList.map(d => `
      <div class="weak-item">
        <div class="weak-main">
          <b>${esc(d.label)}</b>
          <small>${esc(d.path)}</small>
        </div>
        <div class="weak-badges">
          ${d.missed ? `<span class="wbadge miss">${d.missed}× ${tr('kaçırıldı', 'missed')}</span>` : ''}
          ${d.wrong ? `<span class="wbadge bad">${d.wrong}× ${tr('yanlış seçildi', 'wrong')}</span>` : ''}
        </div>
      </div>`).join('');
  }

  // Akıllı klinik öneri
  if (!rounds) {
    $('#profAdviceText').textContent = tr(
      'Henüz vaka çözmedin. İlk düellonu tamamla; hangi hastalık dallarında hata yaptığını ve tetkik bütçeni nasıl kullandığını burada analiz edelim.',
      'No cases completed yet. Finish your first duel to unlock personalized specialty feedback and credit-efficiency insights.'
    );
  } else {
    const worstCat = catEntries[0];
    const unitNum = parseFloat(avgUnits);
    const parts = [];
    if (worstCat && worstCat.errCount > 0) {
      parts.push(tr(
        `En çok <b>${esc(worstCat.name)}</b> grubunda puan kaybediyorsun (${worstCat.missed || 0} kaçırılan, ${worstCat.wrong || 0} hatalı işaretleme${worstCat.near ? `, ${worstCat.near} kez aynı dalda alt tip karışıklığı` : ''}).`,
        `Most points lost in <b>${esc(worstCat.name)}</b> (${worstCat.missed || 0} missed, ${worstCat.wrong || 0} wrong picks).`
      ));
    } else {
      parts.push(tr('Tüm branşlarda tanı isabetin çok yüksek!', 'Your diagnostic accuracy is strong across all specialties!'));
    }
    if (unitNum > cfg.freeUnits) {
      parts.push(tr(
        `Vaka başına ortalama <b>${avgUnits} hak</b> harcıyorsun (${cfg.freeUnits} ücretsiz hakkı aştığın için puan cezası alıyorsun). Önce düşük maliyetli anamnez ve fizik muayene (1 hak) ile ayırıcı tanıyı daraltıp pahalı testleri hedefe yönelik iste.`,
        `You spend an average of <b>${avgUnits} credits</b> per case (exceeding the ${cfg.freeUnits} free credits). Narrow your differential with history & bedside exam (1 credit) before ordering high-cost labs.`
      ));
    } else {
      parts.push(tr(
        `Vaka başına ortalama <b>${avgUnits} istek hakkı</b> ile bütçeni ekonomik kullanıyorsun.`,
        `You manage your budget efficiently with an average of <b>${avgUnits} credits</b> per case.`
      ));
    }
    $('#profAdviceText').innerHTML = parts.join(' ');
  }

  // Son hatalı vakalar
  const mistakes = st.recentMistakes || [];
  if (!mistakes.length) {
    $('#recentMistakesList').innerHTML = `<p class="empty">${tr('Henüz hatalı vaka kaydın bulunmuyor.', 'No missed cases recorded yet.')}</p>`;
  } else {
    $('#recentMistakesList').innerHTML = mistakes.map(m => `
      <article class="mistake-card">
        <div class="mc-head">
          <div>
            <span class="mc-kicker">${tr('Kaçırılan / Hatalı Vaka', 'Missed / Incorrect Case')}</span>
            <h4>${esc(m.title)}</h4>
          </div>
          <span class="mc-units">${fmtNum(m.units)} ${tr('hak kullanıldı', 'credits used')}</span>
        </div>
        <p class="mc-complaint"><b>${tr('Başvuru:', 'Complaint:')}</b> ${esc(m.complaint)}</p>
        <div class="mc-compare">
          <div class="mc-box ok">
            <span>${tr('Doğru Tanı Yolu', 'Correct Diagnosis Path')}</span>
            <b>${m.correct.map(esc).join('<br>')}</b>
          </div>
          <div class="mc-box bad">
            <span>${tr('Senin İşaretlediğin', 'Your Selection')}</span>
            <b>${m.selected && m.selected.length ? m.selected.map(esc).join('<br>') : tr('Hiçbir tanı seçilmedi (Süre doldu)', 'None selected (Timed out)')}</b>
          </div>
        </div>
        ${m.explanation ? `<p class="mc-exp"><b>${tr('Klinik Açıklama:', 'Clinical Explanation:')}</b> ${esc(m.explanation)}</p>` : ''}
      </article>`).join('');
  }

  $('#profileModal').hidden = false;
}

function setAuthMode(m) {
  authMode = m;
  const reg = m === 'reg';
  const forgot = m === 'forgot';
  // 'forgot' modu: yalnızca e-posta alanı görünür (gizleme kuralları refresh.css içinde, data-mode ile)
  $('#authOut').dataset.mode = m;
  $('#tabLogin').classList.toggle('on', !reg);
  $('#tabReg').classList.toggle('on', reg);
  $('#tabLogin').setAttribute('aria-selected', String(!reg));
  $('#tabReg').setAttribute('aria-selected', String(reg));
  $('#fName').hidden = !reg;
  $('#authSubmit').textContent = forgot
    ? tr('Sıfırlama bağlantısı gönder', 'Send reset link')
    : reg ? tr('Hesap aç', 'Create Account') : tr('Giriş yap', 'Sign In');
  $('#aPass').autocomplete = reg ? 'new-password' : 'current-password';
  $('#forgotBtn').textContent = tr('Şifremi unuttum', 'Forgot my password');
  $('#backToLoginBtn').textContent = tr('← Girişe dön', '← Back to sign in');
  $('#forgotHint').textContent = tr(
    'Hesabının e-posta adresini yaz; yeni şifre belirlemen için sana bir bağlantı gönderelim.',
    'Enter your account email and we will send you a link to set a new password.');
  $('#authErr').textContent = '';
  $('#authInfo').textContent = '';
}

function saveToken(t) {
  token = t;
  try { if (t) localStorage.setItem('vd-token', t); else localStorage.removeItem('vd-token'); } catch { /* yoksay */ }
}

async function post(url, body) {
  try {
    return await window.parent.CaseRaceBridge.auth(url, body);
  } catch {
    return { ok: false, error: 'Sunucuya ulaşılamadı.' };
  }
}

function onAuthResult(r) {
  if (!r.ok) { $('#authErr').textContent = r.error || 'Bir hata oluştu.'; return; }
  saveToken(r.token);
  user = r.user;
  if (user && user.stats) userStats = user.stats;
  paintAuth();
  send({ t: 'auth', token });
}

function initGoogle() {
  // Lovable migration: Google sign-in goes through the app shell.
  $('#gWrap').hidden = false;
  const b = document.createElement('button');
  b.type = 'button';
  b.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg><span></span>';
  b.querySelector('span').textContent = tr('Google ile devam et', 'Continue with Google');
  b.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;gap:10px;width:280px;max-width:100%;height:40px;padding:0 12px;border-radius:20px;background:#131314;border:1px solid #8E918F;color:#E3E3E3;font:500 14px/20px "Google Sans",Roboto,Arial,sans-serif;cursor:pointer';
  b.addEventListener('click', async () => {
    b.disabled = true;
    let r;
    try { r = await window.parent.CaseRaceBridge.google(); } catch { r = { ok: false, error: 'Google girişi doğrulanamadı.' }; }
    b.disabled = false;
    if (r && r.pending) return;
    onAuthResult(r);
  });
  $('#gBtn').replaceChildren(b);
}

/* ---------- Sunucu mesajları ---------- */
function handle(m) {
  switch (m.t) {
    case 'hello':
      lastOnlineCount = m.online;
      paintHeroStats(m);
      $('#online').textContent = `${m.online} ${tr('çevrimiçi', 'online')}`;
      renderLB(m.leaderboard, $('#lbLobby'));
      roundMs = m.roundMs || roundMs;
      cfg.rounds = m.rounds || cfg.rounds;
      cfg.roundMs = m.roundMs || cfg.roundMs;
      cfg.freeUnits = m.freeUnits || cfg.freeUnits;
      cfg.penaltyPerUnit = m.penaltyPerUnit || cfg.penaltyPerUnit;
      if (m.maxHearts) cfg.maxHearts = m.maxHearts;
      if (m.heartRefillMs) cfg.heartRefillMs = m.heartRefillMs;
      if (m.heartRefillLongMs) cfg.heartRefillLongMs = m.heartRefillLongMs;
      paintRules();
      paintHeartsUI();
      indexTree(m.tree || []);
      funnelTree = m.funnel || [];
      if (hadHello) show('lobby');
      hadHello = true;
      if (token) send({ t: 'auth', token });
      if (m.demo && ensureScene()) {
        demoCase = { ...m.demo, vitals: m.demo.vitals || [] };
        syncLobbyDemoEcg();
        scene.setMode($('#v-game').hidden ? 'lobby' : 'game');
        scene.start();
      }
      break;
    case 'auth':
      if (m.ok) {
        user = m.user;
        if (m.user && m.user.stats) userStats = m.user.stats;
      } else {
        user = null;
        userStats = null;
        saveToken('');
      }
      paintAuth();
      break;
    case 'profile':
      if (m.stats) userStats = m.stats;
      if (m.user) user = m.user;
      paintAuth();
      if (!$('#profileModal').hidden) renderProfileModal();
      break;
    case 'noHearts':
      if (m.stats) {
        userStats = m.stats;
        if (user) user.stats = m.stats;
      }
      sfx.heartLost();
      paintHeartsUI();
      showClinicalToast('💔', 'Canların Bitti!', m.msg || 'Yeni can için bekleme süresini tamamla veya pratik yap.', 'warn', 4000);
      openHeartsModal(true);
      break;
    case 'heartsUpdated':
      if (m.stats) {
        userStats = m.stats;
        if (user) user.stats = m.stats;
      }
      if (m.user) user = m.user;
      paintHeartsUI();
      paintPremiumUI();
      if (m.msg) {
        showClinicalToast('👑', 'Premium Ayrıcalığı', m.msg, 'warn', 3600);
      }
      break;
    case 'practiceQuestion':
      if (m.q) {
        if ($('#warmupModal') && !$('#warmupModal').hidden) renderWarmupQuiz(m.q);
        else renderPracticeQuiz(m.q);
      }
      break;
    case 'online':
      lastOnlineCount = m.n;
      $('#online').textContent = `${m.n} ${tr('çevrimiçi', 'online')}`;
      break;
    case 'lb':
      renderLB(m.leaderboard, $('#lbLobby'));
      break;
    case 'error':
      $('#nameErr').textContent = m.msg;
      show('lobby');
      break;
    case 'roomCreated':
      currentRoomPin = m.code;
      $('#roomPinDisplay').textContent = m.code;
      $('#roomErr').textContent = '';
      $('#copyPinBtn').textContent = tr('Kodu Kopyala', 'Copy Code');
      show('room');
      break;
    case 'roomError':
      $('#roomErr').textContent = m.msg;
      break;
    case 'roomCancelled':
      currentRoomPin = '';
      show('lobby');
      break;
    case 'queued':
      show('queue');
      $('#botBtn').hidden = true;
      clearTimeout(queueId);
      queueId = setTimeout(() => { $('#botBtn').hidden = false; }, 8000);
      break;
    case 'match':
      clearTimeout(queueId);
      matchRounds = [];
      matchBranch = m.branch || '';
      currentRoomPin = '';
      sfx.match();
      oppIsPremium = !!(m.opponent && m.opponent.isPremium);
      oppIsBot = !!(m.opponent && m.opponent.isBot);
      oppPremTier = m.opponent && m.opponent.premiumTier ? Number(m.opponent.premiumTier) : (oppIsPremium ? 3 : 0);
      oppName = m.opponent.name + (m.opponent.isBot && !m.opponent.name.includes('Bot') ? ' (bot)' : '');
      $('#introTitle').textContent = tr('Eşleşti', 'Match Found');
      $('#introText').textContent = tr(
        `Rakibin: ${oppName}. Her biriniz kendi odanızdaki hastayla ilgilenirsiniz; ilk vaka birazdan açılıyor.`,
        `Opponent: ${oppName}. Each of you manages the patient in your own room; the first case opens shortly.`
      );
      ensureScene();
      show('intro');
      break;
    case 'round':
      clearInterval(nextId);
      clearInterval(labTimerId);
      ensureScene();
      cs = m.case;
      cat = m.catalog;
      cardEcgThemePref = ''; // Yeni vakada her iki ekran da hastanın gerçek klinik ritim rengiyle senkron başlasın
      sel = new Set();
      typedDiags = [];
      completedChains = [];
      activeChain = [];
      activeFunnelNode = null;
      funnelNodeStack = [];
      addingExtraChain = false;
      funnelDir = 0;
      undoLeft = 1;
      submitted = false;
      sfx.monitorBeep(cs.hr);
      if ($('#directDiagInput')) {
        $('#directDiagInput').value = '';
        $('#directDiagInput').disabled = false;
      }
      if ($('#addTypedDiagBtn')) $('#addTypedDiagBtn').disabled = false;
      tab = 'anamnez';
      asked = new Map();
      askOrder = [];
      findings = new Map();
      labRes = [];
      pendingLabs = new Map();
      labPick = new Set();
      openGroups = new Set();
      activeImagingId = '';
      firstTx = m.firstTreatment || null;
      selectedTxIdx = null;
      firstTxMenuOpen = true;
      seniorHintText = '';
      seniorMenuOpen = false;
      redZoneTriggered = false;
      if ($('#redZoneBanner')) $('#redZoneBanner').hidden = true;
      if ($('#imagingModal')) $('#imagingModal').hidden = true;
      budget = m.budget;
      roundMs = m.roundMs;
      renderChart();
      renderFirstTxBox();
      setDiagMode(diagMode);
      if (scene) {
        if (scene.setTheme) scene.setTheme('');
        if (scene.setBpMeasured) scene.setBpMeasured(false);
        scene.setCase(m.case);
      }
      {
        const myTier = getUserPremTier();
        $('#hudRound').textContent = tr(`Vaka ${m.n} / ${m.total}`, `Case ${m.n} / ${m.total}`);
        $('#hudRound').dataset.roundN = String(m.n);
        $('#hudRound').dataset.roundTotal = String(m.total);
        $('#hudYouName').textContent = formatDoctorDisplayName(myName || tr('Sen', 'You'), myTier);
        $('#hudYouName').classList.toggle('premium-name', myTier >= 2);
        $('#hudOppName').textContent = formatDoctorDisplayName(oppName || tr('Rakip', 'Opponent'), oppPremTier);
        $('#hudOppName').classList.toggle('premium-name', oppPremTier >= 2);
      }
      setScoreAnimated($('#hudYou'), m.scores.you);
      setScoreAnimated($('#hudOpp'), m.scores.opp);
      paintHeartsUI();
      $('#oppStatus').textContent = tr(`${oppName || 'Rakip'} düşünüyor…`, `${oppName || 'Opponent'} is thinking…`);
      $('#oppStatus').classList.remove('done');
      deadline = Date.now() + m.endsIn;
      startTimer();
      show('game');
      mountCardEcg();
      if (scene) scene.resize();
      $('.paper').scrollTop = 0;
      break;
    case 'answer':
      if (!asked.has(m.q)) {
        const q = cat.history.flatMap(g => g.questions).find(x => x.id === m.q);
        asked.set(m.q, { ask: q ? q.ask : m.q, text: m.text, cost: m.cost || 1 });
        askOrder.push(m.q);
        sfx.ask();
      }
      if (m.budget) budget = m.budget;
      refreshActiveEcgTheme();
      paintBudget();
      if (tab === 'anamnez') renderAnamnez();
      break;
    case 'findings': {
      let measuredBp = false;
      let measuredTemp = false;
      for (const it of m.items) {
        findings.set(it.id, it.text);
        if (it.id === 'vt_tansiyon') {
          measuredBp = true;
          showClinicalToast('🩺', 'Tansiyon Ölçüldü', it.text, 'ok', 2800);
        } else if (it.id === 'vt_ates') {
          measuredTemp = true;
          showClinicalToast('🌡️', 'Ateş Ölçüldü', it.text, 'ok', 2800);
        }
      }
      if (measuredBp) {
        sfx.cuffMeasure();
        if (scene && scene.setBpMeasured) scene.setBpMeasured(true);
      } else if (measuredTemp) {
        sfx.thermometerBeep();
      } else if (m.items && m.items.length === 1 && AUSCULTATION_ROWS.has(m.items[0].id)) {
        sfx.auscultate(m.items[0].id, m.items[0].text || '');
      } else {
        sfx.exam();
      }
      if (scene && scene.focusExamRegion && m.items && m.items.length === 1) {
        const firstIt = m.items[0];
        const painful = hasClinicalTenderness(firstIt.text || '');
        scene.focusExamRegion(firstIt.id, painful);
        peekPatient();
      }
      if (m.budget) budget = m.budget;
      if (measuredBp || measuredTemp) {
        renderChart();
        refreshActiveEcgTheme();
      } else {
        paintBudget();
        if (tab === 'muayene') renderExam();
      }
      break;
    }
    case 'seniorConsult':
      seniorHintText = m.hint || '';
      if (m.budget) budget = m.budget;
      sfx.seniorCall();
      paintBudget();
      showClinicalToast('📞', 'Kıdemli Asistan Dr. Selim', seniorHintText, 'ok', 5200);
      break;
    case 'achievementUnlocked':
      if (m.stats) {
        userStats = m.stats;
        if (user) user.stats = m.stats;
        paintStreakAndMiniProfile();
      }
      if (Array.isArray(m.newAchievements)) {
        m.newAchievements.forEach(achId => {
          const meta = ACHIEVEMENTS_LIST.find(a => a.id === achId);
          if (meta) {
            sfx.heartGain();
            showClinicalToast(meta.icon, `Başarım Açıldı: ${meta.title}`, meta.desc, 'ok', 4500);
          }
        });
      }
      break;
    case 'labsPending':
      for (const it of m.items) {
        pendingLabs.set(it.id, { ...it, startedAt: Date.now() });
        labPick.delete(it.id);
      }
      sfx.order();
      if (m.items && m.items.length) {
        const names = m.items.map(x => x.label).join(', ');
        showClinicalToast('🧪', 'Tetkik Laboratuvara Gönderildi', `${names} çalışılıyor…`, 'warn');
      }
      if (m.budget) budget = m.budget;
      refreshActiveEcgTheme();
      paintBudget();
      updateTetkikTabBadge();
      ensureLabCountdown();
      if (tab === 'tetkik') renderLabs();
      break;
    case 'labs': {
      let hasNewImaging = false;
      for (const it of m.items) {
        pendingLabs.delete(it.id);
        if (!labRes.some(l => l.id === it.id)) labRes.push(it);
        labPick.delete(it.id);
        if (it.st) setSt(true);
        if (IMAGING_IDS.has(it.id)) {
          hasNewImaging = true;
          activeImagingId = it.id;
        }
      }
      if (hasNewImaging) sfx.imagingCapture();
      else sfx.labReady();
      if (m.items && m.items.length) {
        const names = m.items.map(x => `${x.label}: ${x.value} ${x.unit || ''}`.trim()).join(' · ');
        showClinicalToast(
          hasNewImaging ? '🩻' : '✅',
          hasNewImaging ? 'Görüntüleme Çekildi (Görüntüler Menüsüne Eklendi)' : 'Laboratuvar Sonucu Çıktı',
          names,
          'ok'
        );
      }
      if (m.budget) budget = m.budget;
      refreshActiveEcgTheme();
      paintBudget();
      updateTetkikTabBadge();
      if (tab === 'tetkik') renderLabs();
      else if (tab === 'goruntuleme') renderImagingTab();
      if ($('#imagingModal') && !$('#imagingModal').hidden) renderImagingModal();
      break;
    }
    case 'opp':
      $('#oppStatus').textContent = tr(`${oppName || 'Rakip'} cevabını gönderdi.`, `${oppName || 'Opponent'} submitted an answer.`);
      $('#oppStatus').classList.add('done');
      break;
    case 'result':
      matchRounds.push({ n: m.n, title: m.title, you: m.you || {}, opp: m.opp || {} });
      clearInterval(timerId);
      clearInterval(labTimerId);
      if (m.you && m.you.heartLost) {
        sfx.heartLost();
      } else {
        sfx.result(m.you && m.you.accuracy >= 50);
      }
      if (m.stats) {
        userStats = m.stats;
        if (user) user.stats = m.stats;
        paintStreakAndMiniProfile();
      } else if (m.you && m.you.heartLost) {
        const hs = getHeartsState();
        hs.hearts = Math.max(0, hs.hearts - 1);
        const refMs = getRefillMsForHearts(hs.hearts, hs.maxHearts);
        hs.refillMs = refMs;
        hs.nextHeartAt = Date.now() + refMs;
        saveLocalHearts();
        paintHeartsUI();
      }
      if (m.you && m.you.heartLost) {
        const hs = getHeartsState();
        const lostCount = hs.maxHearts - hs.hearts;
        const durTxt = lostCount >= 3 ? '1 saat' : '30 dk';
        showClinicalToast('💔', '1 Can Kaybedildi!', `Kalan can: ${hs.hearts}/${hs.maxHearts}. Yeni can yenilenme süresi: ${durTxt}.`, 'warn', 3800);
      }
      renderResult(m);
      if (typeof recordDailyQuestRound === 'function') recordDailyQuestRound(m);
      show('result');
      break;
    case 'leftPenalty':
      sfx.heartLost();
      if (m.stats) {
        userStats = m.stats;
        if (user) user.stats = m.stats;
        paintStreakAndMiniProfile();
      } else {
        const hs = getHeartsState();
        hs.hearts = Math.max(0, hs.hearts - 1);
        const refMs = getRefillMsForHearts(hs.hearts, hs.maxHearts);
        hs.refillMs = refMs;
        hs.nextHeartAt = Date.now() + refMs;
        saveLocalHearts();
        paintHeartsUI();
      }
      {
        const hs = getHeartsState();
        const lostCount = hs.maxHearts - hs.hearts;
        const durTxt = lostCount >= 3 ? '1 saat' : '30 dk';
        showClinicalToast('💔', 'Maçtan Çıkış Cezası: −1 Can', `Devam eden maçtan ayrıldığın için 1 can eksildi (${hs.hearts}/${hs.maxHearts} ❤️ · Yenilenme: ${durTxt}).`, 'warn', 4400);
      }
      break;
    case 'end': {
      lastEndMsg = m;
      clearInterval(timerId);
      clearInterval(labTimerId);
      clearInterval(nextId);
      sfx.result(m.outcome !== 'lose');
      if (m.stats) {
        userStats = m.stats;
        if (user) user.stats = m.stats;
        paintStreakAndMiniProfile();
      }
      paintEndView(m);
      show('end');
      break;
    }
    case 'opp_left':
      clearInterval(timerId);
      clearInterval(labTimerId);
      clearInterval(nextId);
      show('left');
      break;
    default:
      break;
  }
}

function paintEndView(m) {
  if (!m) return;
  const title = isEn()
    ? ({ win: 'Victory!', lose: 'Defeat', draw: 'Draw' }[m.outcome] || '')
    : ({ win: 'Kazandın', lose: 'Kaybettin', draw: 'Berabere' }[m.outcome] || '');
  $('#endTitle').textContent = title;
  $('#endTitle').className = m.outcome;
  const myTier = getUserPremTier();
  const endOppTier = m.oppPremiumTier ? Number(m.oppPremiumTier) : (m.oppPremium ? 3 : oppPremTier);
  const youPremCls = myTier >= 2 ? ' premium-name' : '';
  const oppPremCls = endOppTier >= 2 ? ' premium-name' : '';
  $('#endScore').innerHTML =
    `<div><span class="big you">${esc(m.you)}</span><span class="nm${youPremCls}">${esc(formatDoctorDisplayName(myName || tr('Sen', 'You'), myTier))}</span></div>` +
    `<span class="sep">–</span>` +
    `<div><span class="big opp">${esc(m.opp)}</span><span class="nm${oppPremCls}">${esc(formatDoctorDisplayName(m.oppName, endOppTier))}</span></div>`;
  $('#endNote').textContent = m.ranked
    ? tr('Puanların sıralamaya ve klinik profiline eklendi.', 'Your points were added to the leaderboard and your clinical profile.')
    : oppIsBot
      ? tr('Bot antrenmanı klinik hata analizine ve günlük seriye eklendi (sıralamaya yazılmaz).', 'Simulation added to your error analytics and daily streak (unranked).')
      : tr('Özel oda maçı klinik hata analizine ve günlük seriye eklendi (sıralamaya yazılmaz).', 'Private room match added to your error analytics and daily streak (unranked).');
  renderLB(m.leaderboard, $('#lbEnd'));
  paintEndSummary();
  paintShareBtn(false);
}

/* ---------- Bağlantı ---------- */
function connect() {
  // Lovable migration: the app shell provides a socket-like object instead of a WebSocket.
  ws = window.parent.CaseRaceBridge.createSocket();
  ws.onopen = () => { $('#conn').hidden = true; };
  ws.onmessage = e => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    handle(m);
  };
  ws.onclose = () => {
    $('#conn').hidden = false;
    clearInterval(timerId);
    clearInterval(labTimerId);
    setTimeout(connect, 2000);
  };
}

/* ---------- Olaylar ---------- */
function requireLogin(msg) {
  if (user) return true;
  openAuthModal(msg || 'Devam etmek için lütfen giriş yap veya hızlıca hesap aç.');
  return false;
}

function ensureHasHearts() {
  const hs = getHeartsState();
  if (hs.hearts > 0) return true;
  sfx.heartLost();
  showClinicalToast('💔', 'Canların Bitti!', 'Oynamak için bekleme süresini tamamla veya Hızlı Klinik Pratik yaparak +1 can kazan.', 'warn', 3800);
  openHeartsModal(true);
  return false;
}

function startPlay() {
  if (user && !ensureHasHearts()) return;
  $('#nameErr').textContent = '';
  $('#roomErr').textContent = '';
  send({ t: 'play' });
}

function startBotPlay() {
  if (user && !ensureHasHearts()) return;
  $('#nameErr').textContent = '';
  $('#roomErr').textContent = '';
  send({ t: 'playBot', level: botLevel, branch: botBranch || undefined });
}

function createPrivateRoom() {
  if (user && !ensureHasHearts()) return;
  $('#nameErr').textContent = '';
  $('#roomErr').textContent = '';
  send({ t: 'createRoom' });
}

function joinPrivateRoom() {
  if (user && !ensureHasHearts()) return;
  const code = $('#roomCodeInput').value.replace(/\D/g, '').slice(0, 6);
  $('#roomCodeInput').value = code;
  if (code.length !== 6) {
    $('#roomErr').textContent = 'Lütfen 6 haneli oda PIN kodunu gir.';
    return;
  }
  $('#roomErr').textContent = '';
  send({ t: 'joinRoom', code });
}

$('#openAuthBtn').addEventListener('click', () => openAuthModal());
$('#closeAuthBtn').addEventListener('click', closeAuthModal);
$('#authModal').addEventListener('click', e => {
  if (e.target === $('#authModal')) closeAuthModal();
});

$('#profileBtn').addEventListener('click', () => {
  send({ t: 'profile' });
  renderProfileModal();
});
if ($('#streakPill')) {
  $('#streakPill').addEventListener('click', () => {
    if (!user) return openAuthModal('Günlük vaka serini (streak) başlatmak için giriş yap.');
    send({ t: 'profile' });
    renderProfileModal();
  });
}
$('#lobbyProfileBtn').addEventListener('click', () => {
  if (!user) return openAuthModal('Klinik hata analizini görmek için giriş yap.');
  send({ t: 'profile' });
  renderProfileModal();
});
$('#resProfileBtn').addEventListener('click', () => {
  send({ t: 'profile' });
  renderProfileModal();
});
$('#endProfileBtn').addEventListener('click', () => {
  send({ t: 'profile' });
  renderProfileModal();
});
$('#closeProfileBtn').addEventListener('click', () => {
  closeModalAnimated($('#profileModal'));
});
$('#profileModal').addEventListener('click', e => {
  if (e.target === $('#profileModal')) closeModalAnimated($('#profileModal'));
});

/* ---------- Başarımlar, Nasıl Oynanır, Rehber & Sıralama Pencereleri ---------- */
function setAchTab(name) {
  document.querySelectorAll('#achModal .ach-tab').forEach(b => {
    const on = b.dataset.achTab === name;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll('.ach-pane').forEach(p => { p.hidden = p.dataset.achPane !== name; });
}
function openModalSimple(id) {
  const m = document.getElementById(id);
  if (!m) return;
  m.classList.remove('is-closing');
  m.hidden = false;
}
function closeHowModal() {
  const chk = $('#howDontShow');
  if (chk && chk.checked) {
    try { localStorage.setItem('vd-how-hide', '1'); } catch { /* yoksay */ }
  }
  closeModalAnimated($('#howModal'));
}
function openAchModal(tabName = 'ach') {
  paintCareerAndAchievements();
  setAchTab(tabName);
  openModalSimple('achModal');
  sfx.click && sfx.click();
}
if ($('#openAchBtn')) $('#openAchBtn').addEventListener('click', () => openAchModal('ach'));
if ($('#spRankBox')) $('#spRankBox').addEventListener('click', () => openAchModal('ranks'));
if ($('#closeAchBtn')) $('#closeAchBtn').addEventListener('click', () => closeModalAnimated($('#achModal')));
if ($('#achModal')) {
  $('#achModal').addEventListener('click', e => {
    if (e.target === $('#achModal')) closeModalAnimated($('#achModal'));
  });
}
document.querySelectorAll('#achModal .ach-tab').forEach(b => b.addEventListener('click', () => setAchTab(b.dataset.achTab)));

// "Nasıl Oynanır" penceresi: Oynanış / Tanı Rehberi sekmeleri
function setInfoTab(name) {
  document.querySelectorAll('#howModal [data-info-tab]').forEach(b => {
    const on = b.dataset.infoTab === name;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll('#howModal [data-info-pane]').forEach(p => { p.hidden = p.dataset.infoPane !== name; });
}
document.querySelectorAll('#howModal [data-info-tab]').forEach(b => {
  b.addEventListener('click', () => setInfoTab(b.dataset.infoTab));
  b.addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = b.dataset.infoTab === 'play' ? 'guide' : 'play';
    setInfoTab(next);
    const t = document.querySelector('#howModal [data-info-tab="' + next + '"]');
    if (t) t.focus();
  });
});

document.querySelectorAll('[data-open-modal]').forEach(btn => {
  btn.addEventListener('click', () => {
    sfx.click && sfx.click();
    if (btn.dataset.openModal === 'howModal') setInfoTab('play');
    openModalSimple(btn.dataset.openModal);
  });
});
['howModal', 'lbModal', 'premiumModal', 'questsModal', 'warmupModal', 'labRefModal'].forEach(id => {
  const m = document.getElementById(id);
  if (!m) return;
  const closeFn = () => (id === 'howModal' ? closeHowModal() : closeModalAnimated(m));
  m.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeFn));
  m.addEventListener('click', e => { if (e.target === m) closeFn(); });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  for (const id of ['achModal', 'howModal', 'lbModal', 'premiumModal', 'questsModal', 'warmupModal', 'labRefModal']) {
    const m = document.getElementById(id);
    if (m && !m.hidden) {
      if (id === 'howModal') closeHowModal();
      else closeModalAnimated(m);
    }
  }
});

// Site ilk açıldığında "Nasıl Oynanır" penceresini otomatik göster
try {
  if (localStorage.getItem('vd-how-hide') !== '1') {
    setTimeout(() => {
      if ($('#v-lobby') && !$('#v-lobby').hidden) openModalSimple('howModal');
    }, 320);
  }
} catch { /* yoksay */ }

// Hasta dosyasındaki grup menüleri: yalnızca kullanıcı açtığında yumuşak açılış animasyonu
document.addEventListener('click', e => {
  const sum = e.target.closest('#chartBody summary');
  if (!sum) return;
  const d = sum.parentElement;
  if (!d || d.open) return;
  d.classList.remove('just-opened');
  void d.offsetWidth;
  d.classList.add('just-opened');
  setTimeout(() => d.classList.remove('just-opened'), 400);
});

/* ---------- Kart Üzeri Işık Takibi (Hub kartları) ---------- */
document.querySelectorAll('.hub-card').forEach(card => {
  card.addEventListener('pointermove', e => {
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
});

/* ---------- Oyun İçi Odak Modu (arka planı koyulaştırır, menüleri öne çıkarır) ---------- */
let focusMode = true;
try { if (localStorage.getItem('vd-focus') === '0') focusMode = false; } catch { /* yoksay */ }
function applyFocusMode() {
  document.body.classList.toggle('focus-mode', focusMode);
  const btn = $('#focusToggleBtn');
  if (btn) {
    btn.setAttribute('aria-pressed', String(focusMode));
    btn.classList.toggle('on', focusMode);
    btn.title = tr('Odak modu: arka planı koyulaştırır, menüleri öne çıkarır', 'Focus mode: dims background to highlight clinical panels');
  }
  if ($('#focusToggleLabel')) $('#focusToggleLabel').textContent = focusMode ? tr('Odak', 'Focus') : tr('Hasta', 'Patient');
}
applyFocusMode();
if ($('#focusToggleBtn')) {
  $('#focusToggleBtn').addEventListener('click', () => {
    focusMode = !focusMode;
    try { localStorage.setItem('vd-focus', focusMode ? '1' : '0'); } catch { /* yoksay */ }
    applyFocusMode();
  });
}

/* ---------- Mobil Oyun İçi Alt Sekme (Hasta / Dosya / Tanı) ---------- */
function setMobGameTab(tabName) {
  document.body.dataset.mobTab = tabName;
  document.querySelectorAll('.mob-nav-btn').forEach(b => {
    b.classList.toggle('on', b.dataset.mobView === tabName);
  });
  if (tabName === 'patient') {
    setTimeout(() => window.dispatchEvent(new Event('resize')), 40);
  }
}
document.querySelectorAll('.mob-nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    sfx.click && sfx.click();
    setMobGameTab(btn.dataset.mobView || 'chart');
  });
});

$('#tabLogin').addEventListener('click', () => setAuthMode('login'));
$('#tabReg').addEventListener('click', () => setAuthMode('reg'));

$('#forgotBtn').addEventListener('click', () => { setAuthMode('forgot'); $('#aEmail').focus(); });
$('#backToLoginBtn').addEventListener('click', () => { setAuthMode('login'); $('#aEmail').focus(); });

$('#authForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('#authErr').textContent = '';
  $('#authInfo').textContent = '';
  if (authMode === 'forgot') {
    $('#authSubmit').disabled = true;
    const fr = await post('/api/forgot', { email: $('#aEmail').value.trim() });
    $('#authSubmit').disabled = false;
    if (fr.ok) {
      // Hesabın var olup olmadığını açığa vurmamak için her zaman aynı mesaj gösterilir.
      $('#authInfo').textContent = tr(
        'Bu e-postayla bir hesap varsa şifre sıfırlama bağlantısı gönderildi. Gelen kutunu ve spam klasörünü kontrol et.',
        'If an account exists for this email, a password reset link has been sent. Check your inbox and spam folder.');
    } else {
      $('#authErr').textContent = fr.error || 'Bir hata oluştu.';
    }
    return;
  }
  const body = { email: $('#aEmail').value.trim(), password: $('#aPass').value };
  if (authMode === 'reg') body.name = $('#aName').value.trim();
  $('#authSubmit').disabled = true;
  const r = await post(authMode === 'reg' ? '/api/register' : '/api/login', body);
  $('#authSubmit').disabled = false;
  if (r.ok) $('#aPass').value = '';
  onAuthResult(r);
});

$('#playBtn').addEventListener('click', startPlay);
$('#lobbyBotBtn').addEventListener('click', startBotPlay);

document.querySelectorAll('.lvl-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    botLevel = btn.dataset.level;
    document.querySelectorAll('.lvl-btn').forEach(b => b.classList.toggle('on', b === btn));
  });
});

$('#createRoomBtn').addEventListener('click', createPrivateRoom);
$('#joinRoomBtn').addEventListener('click', joinPrivateRoom);
$('#roomCodeInput').addEventListener('input', e => {
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
  if ($('#roomErr').textContent) $('#roomErr').textContent = '';
});
$('#roomCodeInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    joinPrivateRoom();
  }
});

$('#copyPinBtn').addEventListener('click', async () => {
  if (!currentRoomPin) return;
  try {
    await navigator.clipboard.writeText(currentRoomPin);
    $('#copyPinBtn').textContent = '✓ Kopyalandı';
  } catch {
    $('#copyPinBtn').textContent = currentRoomPin;
  }
});
$('#cancelRoomBtn').addEventListener('click', () => {
  send({ t: 'cancelRoom' });
  show('lobby');
});

$('#logoutBtn').addEventListener('click', () => {
  send({ t: 'logout' });
  window.parent.CaseRaceBridge.logout();
  saveToken('');
  user = null;
  userStats = null;
  myName = '';
  paintAuth();
});

$('#cancelBtn').addEventListener('click', () => {
  clearTimeout(queueId);
  send({ t: 'cancel' });
  show('lobby');
});
$('#botBtn').addEventListener('click', () => send({ t: 'playBot', level: botLevel }));

// 1A vs 2A Tanı Modu Sekmeleri
$('#tabMode2A').addEventListener('click', () => { sfx.click(); setDiagMode('2A'); });
$('#tabMode1A').addEventListener('click', () => {
  sfx.click();
  setDiagMode('1A');
  if ($('#directDiagInput')) $('#directDiagInput').focus();
});

// 2A: Genelden Özele 5 Basamaklı Huni (1 Geri Dönme Hakkı, Doğru/Yanlış İpucusuz)
$('#checklist').addEventListener('click', e => {
  if (submitted) return;

  const undoBtn = e.target.closest('[data-funnel-undo]');
  if (undoBtn) {
    if (undoLeft <= 0) return;
    if (activeChain.length > 0) {
      undoLeft = Math.max(0, undoLeft - 1);
      activeChain.pop();
      activeFunnelNode = funnelNodeStack.pop() || null;
      funnelDir = -1;
      sfx.undo();
      showClinicalToast('↩', '1 Geri Dönme Hakkı Kullanıldı', 'Önceki basamağa dönüldü (0 hak kaldı).', 'warn', 2800);
      renderTree();
      updateSelUI();
      return;
    }
    if (completedChains.length > 0) {
      undoLeft = Math.max(0, undoLeft - 1);
      const last = completedChains.pop();
      sel.delete(last.leafId);
      activeChain = last.steps.slice(0, 4);
      activeFunnelNode = last.step4Node || null;
      funnelNodeStack = Array.isArray(last.nodeStack) ? last.nodeStack.slice() : [];
      addingExtraChain = true;
      funnelDir = -1;
      sfx.undo();
      showClinicalToast('↩', '1 Geri Dönme Hakkı Kullanıldı', 'Son kilitlenen tanı geri açıldı (0 hak kaldı).', 'warn', 2800);
      renderTree();
      updateSelUI();
      syncSelectionToServer();
      return;
    }
    return;
  }

  const cancelNewBtn = e.target.closest('[data-funnel-cancel-new]');
  if (cancelNewBtn) {
    addingExtraChain = false;
    activeChain = [];
    activeFunnelNode = null;
    funnelNodeStack = [];
    funnelDir = -1;
    sfx.click();
    renderTree();
    return;
  }

  const newChainBtn = e.target.closest('[data-funnel-new]');
  if (newChainBtn) {
    addingExtraChain = true;
    activeChain = [];
    activeFunnelNode = null;
    funnelNodeStack = [];
    funnelDir = 1;
    sfx.click();
    renderTree();
    return;
  }

  const leafBtn = e.target.closest('[data-leaf]');
  if (leafBtn) {
    const leafId = leafBtn.dataset.leaf;
    const leafLabel = leafBtn.dataset.label;
    sel.add(leafId);
    completedChains.push({
      steps: activeChain.concat(leafLabel),
      leafId,
      leafLabel,
      step4Node: activeFunnelNode,
      nodeStack: funnelNodeStack.slice()
    });
    activeChain = [];
    activeFunnelNode = null;
    funnelNodeStack = [];
    addingExtraChain = false;
    funnelDir = 1;
    sfx.chainComplete();
    showClinicalToast('🔒', `Tanı Zinciri #${completedChains.length} Kilitlendi`, leafLabel, 'lock', 3000);
    renderTree();
    updateSelUI();
    syncSelectionToServer();
    return;
  }

  const stepBtn = e.target.closest('[data-fidx]');
  if (stepBtn) {
    const idx = Number(stepBtn.dataset.fidx);
    const stepIndex = activeChain.length;
    const options = stepIndex === 0
      ? funnelTree
      : (activeFunnelNode && activeFunnelNode.children) ? activeFunnelNode.children : [];
    const chosen = options[idx];
    if (!chosen) return;
    funnelNodeStack.push(activeFunnelNode);
    activeChain.push(chosen.label);
    activeFunnelNode = chosen;
    funnelDir = 1;
    sfx.stepLock();
    renderTree();
  }
});

// 1A: Klavye ile Direkt Tanı Yazma (2-3 harf hatası toleranslı, 1 geri alma hakkı)
function addTypedDiagnosis() {
  if (submitted) return;
  const inp = $('#directDiagInput');
  if (!inp) return;
  const val = inp.value.trim();
  if (val.length < 2) return;
  if (!typedDiags.includes(val)) {
    typedDiags.push(val);
    sfx.stepLock();
  }
  inp.value = '';
  renderTypedDiags();
  updateSelUI();
  syncSelectionToServer();
}

$('#addTypedDiagBtn').addEventListener('click', addTypedDiagnosis);
$('#typedDiagList').addEventListener('click', e => {
  if (submitted) return;
  const undoTyped = e.target.closest('[data-typed-undo]');
  if (undoTyped && undoLeft > 0 && typedDiags.length > 0) {
    undoLeft = Math.max(0, undoLeft - 1);
    typedDiags.pop();
    sfx.undo();
    renderTypedDiags();
    updateSelUI();
    syncSelectionToServer();
  }
});
$('#directDiagInput').addEventListener('input', () => {
  updateSelUI();
});
$('#directDiagInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addTypedDiagnosis();
  }
});

if ($('#firstTxToggleBtn')) {
  $('#firstTxToggleBtn').addEventListener('click', () => {
    firstTxMenuOpen = !firstTxMenuOpen;
    sfx.click();
    renderFirstTxBox();
  });
}

if ($('#firstTxOptions')) {
  $('#firstTxOptions').addEventListener('click', e => {
    if (submitted) return;
    const btn = e.target.closest('[data-tx-idx]');
    if (!btn) return;
    const idx = Number(btn.dataset.txIdx);
    selectedTxIdx = selectedTxIdx === idx ? null : idx;
    sfx.stepLock();
    renderFirstTxBox();
    updateSelUI();
    syncSelectionToServer();
  });
}

$('#submitBtn').addEventListener('click', () => {
  if (submitted) return;
  // 1A modunda kutuda yazılı ama henüz listeye eklenmemiş metin varsa onu da dahil et
  if ($('#directDiagInput') && $('#directDiagInput').value.trim().length >= 2) {
    addTypedDiagnosis();
  }
  if (!sel.size && !typedDiags.length) return;
  submitted = true;
  if ($('#redZoneBanner')) $('#redZoneBanner').hidden = true;
  sfx.submit();
  send({
    t: 'submit',
    mode: diagMode,
    ids: [...sel],
    texts: typedDiags.slice(),
    txIdx: selectedTxIdx
  });
  lock();
  $('#submitBtn').textContent = 'Gönderildi';
});

// Hasta dosyası: sekmeler, sorular, muayene, tetkik ve görüntüleme
$('#chart').addEventListener('click', e => {
  const t = e.target.closest('.tab');
  if (t) { sfx.click(); tab = t.dataset.tab; renderTabs(); return; }
  const seniorBtn = e.target.closest('#askSeniorBtn');
  if (seniorBtn && !seniorBtn.disabled && !seniorHintText) {
    sfx.click();
    seniorMenuOpen = !seniorMenuOpen;
    renderBudget();
    return;
  }
  const seniorTopicBtn = e.target.closest('[data-senior-topic]');
  if (seniorTopicBtn && !seniorHintText && !submitted) {
    sfx.click();
    seniorMenuOpen = false;
    send({ t: 'seniorConsult', topic: seniorTopicBtn.dataset.seniorTopic });
    return;
  }
  const auscBtn = e.target.closest('[data-auscultate]');
  if (auscBtn) {
    const rId = auscBtn.dataset.auscultate;
    const fTxt = findings.get(rId) || '';
    sfx.auscultate(rId, fTxt);
    send({ t: 'statEvent', kind: 'auscultate' });
    if (scene && scene.focusExamRegion) {
      scene.focusExamRegion(rId, hasClinicalTenderness(fTxt));
      peekPatient();
    }
    showClinicalToast('🔊', 'Stetoskop Oskültasyonu', fTxt || 'Oskültasyon sesi dinleniyor…', 'ok', 2800);
    return;
  }
  const imgBtn = e.target.closest('[data-open-imaging-modal]');
  if (imgBtn) {
    openImagingModal(imgBtn.dataset.openImagingModal || '');
    return;
  }
  const gotoImgOrder = e.target.closest('[data-goto-imaging-order]');
  if (gotoImgOrder) {
    sfx.click();
    tab = 'tetkik';
    openGroups.add('l:diger');
    renderTabs();
    return;
  }
  const q = e.target.closest('.qbtn');
  if (q && !q.disabled) { send({ t: 'ask', q: q.dataset.q }); return; }
  const row = e.target.closest('.doit');
  if (row) { send({ t: 'exam', rows: [row.dataset.row] }); return; }
  const all = e.target.closest('[data-all]');
  if (all) {
    const g = cat.exam.find(x => x.id === all.dataset.all);
    send({ t: 'exam', rows: g.rows.filter(r => !findings.has(r.id)).map(r => r.id) });
    return;
  }
  if (e.target.closest('#orderBtn')) {
    send({ t: 'order', tests: [...labPick] });
  }
});
$('#chart').addEventListener('change', e => {
  if (!e.target.closest('.lab-opt')) return;
  if (e.target.checked) labPick.add(e.target.value); else labPick.delete(e.target.value);
  const b = $('#orderBtn');
  b.disabled = !labPick.size;
  b.textContent = orderLabel();
});
$('#chart').addEventListener('toggle', e => {
  const d = e.target;
  if (!d.matches || !d.matches('details[data-k]')) return;
  if (d.open) openGroups.add(d.dataset.k); else openGroups.delete(d.dataset.k);
}, true);

$('#nextBtn').addEventListener('click', () => {
  send({ t: 'ready' });
  $('#nextBtn').disabled = true;
  $('#nextBtn').textContent = 'Rakip bekleniyor…';
});

const backToLobby = () => {
  clearInterval(timerId);
  clearInterval(labTimerId);
  clearInterval(nextId);
  clearTimeout(queueId);
  currentRoomPin = '';
  cardEcgThemePref = '';
  send({ t: 'leave' });
  send({ t: 'cancel' });
  send({ t: 'cancelRoom' });
  send({ t: 'lb' });
  if ($('#authModal')) $('#authModal').hidden = true;
  if ($('#profileModal')) $('#profileModal').hidden = true;
  if ($('#heartsModal')) $('#heartsModal').hidden = true;
  if ($('#imagingModal')) $('#imagingModal').hidden = true;
  syncLobbyDemoEcg();
  show('lobby');
};
$('#lobbyBtn').addEventListener('click', backToLobby);
$('#leftLobbyBtn').addEventListener('click', backToLobby);
if ($('#quitGameBtn')) $('#quitGameBtn').addEventListener('click', backToLobby);
if ($('#brandHomeBtn')) {
  $('#brandHomeBtn').addEventListener('click', backToLobby);
  $('#brandHomeBtn').addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      backToLobby();
    }
  });
}
$('#againBtn').addEventListener('click', startPlay);
$('#leftAgainBtn').addEventListener('click', startPlay);

// PACS / Klinik Görüntüleme Arşivi Modal Olayları
if ($('#hudImagingBtn')) {
  $('#hudImagingBtn').addEventListener('click', () => openImagingModal());
}
if ($('#closeImagingBtn')) {
  $('#closeImagingBtn').addEventListener('click', closeImagingModal);
}
if ($('#imagingModal')) {
  $('#imagingModal').addEventListener('click', e => {
    if (e.target === $('#imagingModal')) closeImagingModal();
  });
}

// Duolingo Can (Hearts) Modal Olayları
if ($('#heartsPill')) $('#heartsPill').addEventListener('click', () => { sfx.click(); openHeartsModal(); });
if ($('#spRefillBtn')) $('#spRefillBtn').addEventListener('click', () => { sfx.click(); openHeartsModal(true); });
if ($('#spHeartsBox')) {
  $('#spHeartsBox').addEventListener('click', e => {
    if (e.target.closest('#spRefillBtn')) return;
    sfx.click();
    openHeartsModal();
  });
}
if ($('#hudHeartsBtn')) $('#hudHeartsBtn').addEventListener('click', () => { sfx.click(); openHeartsModal(); });
if ($('#closeHeartsBtn')) $('#closeHeartsBtn').addEventListener('click', closeHeartsModal);
if ($('#heartsModal')) {
  $('#heartsModal').addEventListener('click', e => {
    if (e.target === $('#heartsModal')) closeHeartsModal();
  });
}
if ($('#startPracticeQuizBtn')) {
  $('#startPracticeQuizBtn').addEventListener('click', () => requestPracticeQuiz());
}
if ($('#instantRefillBtn')) {
  $('#instantRefillBtn').addEventListener('click', () => {
    const pTier = getUserPremTier();
    const plan = PREMIUM_PLANS[pTier] || null;
    const maxR = plan ? plan.refills : 5;
    const st = userStats || (user && user.stats) || {};
    const refillsLeft = pTier > 0 ? (typeof st.premiumRefillsLeft === 'number' ? st.premiumRefillsLeft : maxR) : 0;
    if (!pTier) {
      closeHeartsModal();
      openModalSimple('premiumModal');
      return;
    }
    if (refillsLeft <= 0) {
      showClinicalToast('⏳', 'Aylık Limit Doldu', `Bu ayki ${maxR}/${maxR} can fulleme hakkını kullandın. Üst pakete geçebilir veya gelecek ayı bekleyebilirsin!`, 'warn', 3600);
      return;
    }
    grantLocalOrServerHeart(true);
    showClinicalToast('☕', 'Canların Fullendi!', `Tüm canların (5/5 ❤️) dolduruldu! Kalan aylık hak: ${Math.max(0, refillsLeft - 1)}/${maxR}`, 'ok', 3200);
  });
}

/* ---------- Profil Sekmeleri, Avatar Yükleme & Premium ---------- */
document.querySelectorAll('.prof-tab').forEach(tabBtn => {
  tabBtn.addEventListener('click', () => {
    const target = tabBtn.dataset.profTab;
    document.querySelectorAll('.prof-tab').forEach(b => {
      const on = b === tabBtn;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('.prof-pane').forEach(p => {
      p.hidden = p.dataset.profPane !== target;
    });
  });
});

if ($('#avatarPresets')) {
  $('#avatarPresets').addEventListener('click', e => {
    const btn = e.target.closest('[data-avatar-id]');
    if (!btn) return;
    const av = btn.dataset.avatarId;
    if (user) user.avatar = av;
    send({ t: 'updateAvatar', avatar: av });
    paintAuth();
    renderProfileModal();
  });
}

if ($('#avatarResetBtn')) {
  $('#avatarResetBtn').addEventListener('click', () => {
    if (user) user.avatar = '';
    send({ t: 'updateAvatar', avatar: '' });
    paintAuth();
    renderProfileModal();
  });
}

if ($('#avatarUploadInput')) {
  $('#avatarUploadInput').addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        if (user) user.avatar = dataUrl;
        send({ t: 'updateAvatar', avatar: dataUrl });
        paintAuth();
        renderProfileModal();
        showClinicalToast('📷', 'Profil Resmi Güncellendi', 'Yeni profil fotoğrafın kaydedildi.', 'ok', 2600);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  });
}

if ($('#profPremiumBtn')) {
  $('#profPremiumBtn').addEventListener('click', () => {
    closeModalAnimated($('#profileModal'));
    openModalSimple('premiumModal');
  });
}

if ($('#premTiersGrid')) {
  $('#premTiersGrid').addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('[data-select-tier]');
    if (!btn) return;
    const pickedTier = Number(btn.dataset.selectTier);
    const plan = PREMIUM_PLANS[pickedTier];
    if (!plan) return;
    if (!user) {
      closeModalAnimated($('#premiumModal'));
      openAuthModal(`${plan.name} (${plan.price}/ay) paketini başlatmak için önce giriş yapmalısın veya ücretsiz hesap açmalısın.`);
      return;
    }
    const curTier = getUserPremTier();
    if (curTier === pickedTier) {
      showClinicalToast('👑', `${plan.name} Zaten Aktif`, 'İptal etmek istersen alt kısımdaki "Aboneliği İptal Et" düğmesini kullanabilirsin.', 'ok', 3200);
      return;
    }
    sfx.click();
    send({ t: 'activatePremium', tier: pickedTier, cancel: false });
    showClinicalToast(
      '👑',
      `${plan.name} Aktif Edildi!`,
      `${plan.goldName ? 'Altın parlayan isim, TUS İncileri, ' : 'Taç rozeti, '}aylık ${plan.refills}× can fulleme, ${plan.speedMul}× hız ve +%${plan.xpPct} kariyer bonusu tanımlandı!`,
      'ok',
      4200
    );
  });
}

if ($('#cancelPremiumBtn')) {
  $('#cancelPremiumBtn').addEventListener('click', () => {
    if (!getUserPremTier()) return;
    sfx.click();
    send({ t: 'activatePremium', cancel: true });
    showClinicalToast('👑', 'Premium İptal Edildi', 'Standart üyeliğe geçildi.', 'warn', 3200);
  });
}

if ($('#soundToggleBtn')) {
  $('#soundToggleBtn').addEventListener('click', () => {
    sfx.toggle();
    paintSoundBtn();
  });
}

/* ---------- Ana Menü Faydalı Klinik Araçlar: Günlük Görevler, Hızlı Vaka & Lab Cetveli ---------- */
const DAILY_QUESTS_DEF = [
  { id: 'q_play_2',    icon: '🩺', title: 'Nöbet Viziti',       titleEn: 'Ward Rounds',         desc: 'Bugün 2 klinik vaka tamamla',                     descEn: 'Complete 2 clinical cases today',                         target: 2, xp: 150, heart: false },
  { id: 'q_perfect_1', icon: '🎯', title: 'Kusursuz Tanı',      titleEn: 'Flawless Diagnosis',  desc: 'Bugün en az 1 vakada hatasız (%100) tanı koy',    descEn: 'Diagnose at least 1 case with 100% accuracy today',       target: 1, xp: 250, heart: false },
  { id: 'q_smart_tx',  icon: '💉', title: 'Acil Müdahale Şefi', titleEn: 'ER Action Chief',     desc: 'İlk Acil Müdahaleyi doğru seç veya ≤6 hakla çöz', descEn: 'Pick right First-Line Tx or solve within ≤6 credits',     target: 1, xp: 200, heart: true  }
];

function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

function loadDailyQuestState() {
  const today = getTodayKey();
  try {
    const raw = JSON.parse(localStorage.getItem('vd-daily-quests') || 'null');
    if (raw && raw.day === today && raw.prog && raw.claimed) return raw;
  } catch { /* yoksay */ }
  return { day: today, prog: { q_play_2: 0, q_perfect_1: 0, q_smart_tx: 0 }, claimed: {} };
}

function saveDailyQuestState(st) {
  try { localStorage.setItem('vd-daily-quests', JSON.stringify(st)); } catch { /* yoksay */ }
}

function renderDailyQuests() {
  const st = loadDailyQuestState();
  const doneCount = DAILY_QUESTS_DEF.filter(q => (st.prog[q.id] || 0) >= q.target).length;
  if ($('#questsCountPill')) $('#questsCountPill').textContent = `${doneCount}/${DAILY_QUESTS_DEF.length}`;
  const listEl = $('#dailyQuestsList');
  if (!listEl) return;
  listEl.innerHTML = DAILY_QUESTS_DEF.map(q => {
    const cur = Math.min(q.target, st.prog[q.id] || 0);
    const pct = Math.round((cur / q.target) * 100);
    const ready = cur >= q.target;
    const isClaimed = !!st.claimed[q.id];
    const qTitle = isEn() ? (q.titleEn || q.title) : q.title;
    const qDesc = isEn() ? (q.descEn || q.desc) : q.desc;
    const rewardTxt = isEn()
      ? `+${q.xp}p XP${q.heart ? ' + 1 ❤️ Heart' : ''}`
      : `+${q.xp}p Kariyer${q.heart ? ' + 1 ❤️ Can' : ''}`;
    return `
      <div class="dq-card ${ready ? 'done' : ''} ${isClaimed ? 'claimed' : ''}">
        <span class="dq-ico" aria-hidden="true">${q.icon}</span>
        <div class="dq-main">
          <div class="dq-top">
            <b>${esc(qTitle)}</b>
            <span class="dq-reward">${rewardTxt}</span>
          </div>
          <small>${esc(qDesc)}</small>
          <div class="dq-bar-row">
            <div class="dq-bar"><i style="width:${pct}%"></i></div>
            <span class="dq-num">${cur}/${q.target}</span>
          </div>
        </div>
        <button type="button" class="btn sm ${ready && !isClaimed ? 'cta' : 'ghost-light'} dq-claim-btn" data-claim-quest="${q.id}" ${(!ready || isClaimed) ? 'disabled' : ''}>
          ${isClaimed ? tr('✓ Alındı', '✓ Claimed') : ready ? tr('Ödülü Al', 'Claim') : tr('Devam', 'In Progress')}
        </button>
      </div>`;
  }).join('');
}

function recordDailyQuestRound(m) {
  if (!m || !m.you) return;
  const st = loadDailyQuestState();
  st.prog.q_play_2 = (st.prog.q_play_2 || 0) + 1;
  if (m.you.accuracy === 100 && m.you.wrong === 0) {
    st.prog.q_perfect_1 = (st.prog.q_perfect_1 || 0) + 1;
  }
  if ((m.txResult && m.txResult.youRight) || (m.you.accuracy >= 80 && m.you.units <= 6)) {
    st.prog.q_smart_tx = (st.prog.q_smart_tx || 0) + 1;
  }
  saveDailyQuestState(st);
  renderDailyQuests();
}

if ($('#openQuestsBtn')) {
  $('#openQuestsBtn').addEventListener('click', () => {
    renderDailyQuests();
    openModalSimple('questsModal');
  });
}
if ($('#openLabRefBtn')) {
  $('#openLabRefBtn').addEventListener('click', () => {
    renderLabRefTable();
    openModalSimple('labRefModal');
  });
}
if ($('#dailyQuestsList')) {
  $('#dailyQuestsList').addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('[data-claim-quest]');
    if (!btn || btn.disabled) return;
    const qId = btn.dataset.claimQuest;
    const q = DAILY_QUESTS_DEF.find(x => x.id === qId);
    const st = loadDailyQuestState();
    if (!q || st.claimed[qId] || (st.prog[qId] || 0) < q.target) return;
    st.claimed[qId] = true;
    saveDailyQuestState(st);
    sfx.heartGain();
    if (user) {
      send({ t: 'claimQuestReward', questId: qId, xp: q.xp, heart: q.heart });
    } else if (q.heart) {
      grantLocalOrServerHeart(false);
    }
    renderDailyQuests();
    const qTitle = isEn() ? (q.titleEn || q.title) : q.title;
    showClinicalToast(
      '🎁',
      tr(`Görev Ödülü Alındı: ${qTitle}`, `Quest Reward Claimed: ${qTitle}`),
      tr(`+${q.xp} Kariyer Puanı${q.heart ? ' ve +1 ❤️ Can' : ''} hesabına eklendi!`, `+${q.xp} Career XP${q.heart ? ' and +1 ❤️ Heart' : ''} added!`),
      'ok',
      3600
    );
  });
}

let warmupStreak = 0;
function requestWarmupQuiz() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    send({ t: 'practiceQuestion' });
  } else if (FALLBACK_PRACTICE_QUIZZES.length) {
    renderWarmupQuiz(FALLBACK_PRACTICE_QUIZZES[Math.floor(Math.random() * FALLBACK_PRACTICE_QUIZZES.length)]);
  }
}

function renderWarmupQuiz(q) {
  if (!q || !$('#warmupQuizBox')) return;
  $('#wuWho').textContent = `${tr('Hasta:', 'Patient:')} ${q.who}`;
  $('#wuComplaint').textContent = `${tr('Başvuru:', 'Complaint:')} "${q.complaint}"`;
  $('#wuVitals').textContent = q.vitals || '';
  const fb = $('#wuFeedback');
  if (fb) {
    fb.hidden = true;
    fb.textContent = '';
    fb.className = 'hmq-feedback';
  }
  const optsEl = $('#wuOptions');
  optsEl.innerHTML = (q.options || []).map((opt, idx) => `
    <button type="button" class="hmq-opt-btn" data-wuqidx="${idx}">
      <span class="hmq-letter">${['A', 'B', 'C', 'D'][idx] || '•'}</span>
      <span>${esc(opt)}</span>
    </button>`).join('');
  optsEl.querySelectorAll('.hmq-opt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const picked = Number(btn.dataset.wuqidx);
      const isRight = picked === q.correctIdx;
      optsEl.querySelectorAll('.hmq-opt-btn').forEach((b, bi) => {
        b.disabled = true;
        if (bi === q.correctIdx) b.classList.add('correct');
        else if (bi === picked && !isRight) b.classList.add('wrong');
      });
      warmupStreak = isRight ? warmupStreak + 1 : 0;
      if ($('#warmupStreakPill')) $('#warmupStreakPill').textContent = tr(`🔥 Doğru Serisi: ${warmupStreak}`, `🔥 Streak: ${warmupStreak}`);
      if (isRight) sfx.result(true);
      else sfx.result(false);
      if (fb) {
        fb.hidden = false;
        fb.className = 'hmq-feedback ' + (isRight ? 'ok' : 'bad');
        fb.innerHTML = isRight
          ? `<b>${tr('✓ Doğru Tanı!', '✓ Correct Diagnosis!')}</b><br><small>${esc(q.explanation || '')}</small>`
          : `<b>${tr(`✕ Doğru Tanı: ${esc(q.options[q.correctIdx])}`, `✕ Correct Diagnosis: ${esc(q.options[q.correctIdx])}`)}</b><br><small>${esc(q.explanation || '')}</small>`;
      }
    });
  });
}

if ($('#openWarmupBtn')) {
  $('#openWarmupBtn').addEventListener('click', () => {
    sfx.click();
    openModalSimple('warmupModal');
    requestWarmupQuiz();
  });
}
if ($('#nextWarmupBtn')) {
  $('#nextWarmupBtn').addEventListener('click', () => {
    sfx.click();
    requestWarmupQuiz();
  });
}

const LAB_REFERENCE_ITEMS = [
  { cat: 'vital',     name: 'Kalp Hızı (Erişkin EKG)',     nameEn: 'Heart Rate (Adult ECG)',       range: '60 – 100 /dk',             rangeEn: '60 – 100 bpm',             note: '🟢 60–100 Normal · 🟡 50–59 / 101–129 Uyarı · 🔴 <50 veya ≥130 Kritik', noteEn: '🟢 60–100 Normal · 🟡 50–59 / 101–129 Warning · 🔴 <50 or ≥130 Critical' },
  { cat: 'vital',     name: 'SpO₂ (Oksijen Satürasyonu)', nameEn: 'SpO₂ (Oxygen Saturation)',     range: '%95 – %100',               rangeEn: '95% – 100%',               note: '🟡 %90–94 Hipoksemi Uyarısı · 🔴 <%90 Akut Solunum Yetmezliği',        noteEn: '🟡 90–94% Hypoxemia Warning · 🔴 <90% Acute Respiratory Failure' },
  { cat: 'vital',     name: 'Kan Basıncı (Tansiyon)',     nameEn: 'Blood Pressure (BP)',          range: '100/60 – 139/89 mmHg',     rangeEn: '100/60 – 139/89 mmHg',     note: '🟡 ≥140/90 Evre 1–2 HT · 🔴 <90/60 Şok veya ≥180/115 Hipertansif Kriz', noteEn: '🟡 ≥140/90 Stage 1–2 HTN · 🔴 <90/60 Shock or ≥180/115 HTN Crisis' },
  { cat: 'vital',     name: 'Solunum Sayısı & Ateş',      nameEn: 'Respiratory Rate & Temp',      range: '12–20 /dk · 36,2–37,5 °C', rangeEn: '12–20 /min · 36.2–37.5 °C',note: '≥22 /dk Takipne (DKA/Sepsis/PE) · ≥38,0 °C Febril Yanıt',               noteEn: '≥22 /min Tachypnea (DKA/Sepsis/PE) · ≥38.0 °C Febrile Response' },
  { cat: 'hemogram',  name: 'Hemoglobin (Hb)',            nameEn: 'Hemoglobin (Hb)',              range: 'E: 13–17 · K: 12–16 g/dL', rangeEn: 'M: 13–17 · F: 12–16 g/dL', note: '<7 g/dL transfüzyon eşiği; MCV <80 mikrositer, >100 makrositer',        noteEn: '<7 g/dL transfusion threshold; MCV <80 microcytic, >100 macrocytic' },
  { cat: 'hemogram',  name: 'Lökosit (WBC)',              nameEn: 'White Blood Cells (WBC)',      range: '4.000 – 10.000 /µL',       rangeEn: '4,000 – 10,000 /µL',       note: 'Bakteriyel enfeksiyon, DKA ve streste ↑; viral/sepsiste ↓ olabilir',    noteEn: '↑ in bacterial infection, DKA & stress; may ↓ in viral sepsis' },
  { cat: 'hemogram',  name: 'MCV (Ortalama Eritrosit H.)',nameEn: 'MCV (Mean Corpuscular Vol.)',  range: '80 – 100 fL',              rangeEn: '80 – 100 fL',              note: 'Demir eksikliğinde ↓ (<80 fL), B12/Folat eksikliğinde ↑ (>100 fL)',     noteEn: '↓ in iron deficiency (<80 fL), ↑ in B12/Folate deficiency (>100 fL)' },
  { cat: 'hemogram',  name: 'Trombosit (PLT)',            nameEn: 'Platelets (PLT)',              range: '150.000 – 450.000 /µL',    rangeEn: '150,000 – 450,000 /µL',    note: '<50.000 kanama riski; DİK, sepsis ve hipersplenizmde ↓',                noteEn: '<50,000 bleeding risk; ↓ in DIC, sepsis, and hypersplenism' },
  { cat: 'biyokimya', name: 'Açlık Kan Şekeri (Glukoz)',  nameEn: 'Fasting Blood Glucose',        range: '70 – 100 mg/dL',           rangeEn: '70 – 100 mg/dL',           note: '<70 Hipoglisemi · >250 + keton/asidoz DKA · >600 HHD',                  noteEn: '<70 Hypoglycemia · >250 + ketones/acidosis DKA · >600 HHS' },
  { cat: 'biyokimya', name: 'Sodyum (Na⁺)',               nameEn: 'Sodium (Na⁺)',                 range: '135 – 145 mEq/L',          rangeEn: '135 – 145 mEq/L',          note: '<135 Hiponatremi (SIADH, KY) · >145 Hipernatremi (Dehidratasyon)',      noteEn: '<135 Hyponatremia (SIADH, HF) · >145 Hypernatremia (Dehydration)' },
  { cat: 'biyokimya', name: 'Potasyum (K⁺)',              nameEn: 'Potassium (K⁺)',               range: '3,5 – 5,0 mEq/L',          rangeEn: '3.5 – 5.0 mEq/L',          note: '>5,5 sivri T dalgası / aritmi riski; DKA tedavisinde yakından izlenir', noteEn: '>5.5 peaked T waves / arrhythmia risk; monitor closely in DKA' },
  { cat: 'biyokimya', name: 'Kreatinin & BUN',            nameEn: 'Creatinine & BUN',             range: '0,6–1,2 · 7–20 mg/dL',     rangeEn: '0.6–1.2 · 7–20 mg/dL',     note: 'BUN/Kreatinin >20:1 prerenal azotemi / dehidratasyon lehine',           noteEn: 'BUN/Cr >20:1 favors prerenal azotemia / dehydration' },
  { cat: 'biyokimya', name: 'AST / ALT / Amilaz / Lipaz', nameEn: 'AST / ALT / Amylase / Lipase', range: '0–40 U/L · Lipaz <60',     rangeEn: '0–40 U/L · Lipase <60',    note: 'Akut pankreatitte Lipaz/Amilaz >3× üst sınır anlamlıdır',               noteEn: 'Lipase/Amylase >3× ULN is diagnostic in acute pancreatitis' },
  { cat: 'biyokimya', name: 'CRP & Prokalsitonin',        nameEn: 'CRP & Procalcitonin',          range: 'CRP <5 mg/L · PCT <0,05',  rangeEn: 'CRP <5 mg/L · PCT <0.05',  note: 'Bakteriyel pnömoni, piyelonefrit, menenjit ve sepsiste belirgin ↑',     noteEn: 'Markedly ↑ in bacterial pneumonia, pyelonephritis, meningitis & sepsis' },
  { cat: 'biyokimya', name: 'TSH & Serbest T4',           nameEn: 'TSH & Free T4',                range: '0,4–4,0 mIU/L · 0,8–1,8',  rangeEn: '0.4–4.0 mIU/L · 0.8–1.8',  note: 'Primer hipotiroidide TSH ↑ sT4 ↓; Graves tirotoksikozda TSH ↓↓ sT4 ↑', noteEn: 'Primary hypothyroidism: ↑TSH ↓fT4; Graves thyrotoxicosis: ↓↓TSH ↑fT4' },
  { cat: 'kangazi',   name: 'Arter Kan pH & HCO₃⁻',       nameEn: 'Arterial pH & HCO₃⁻',          range: 'pH 7,35–7,45 · HCO₃ 22–26',rangeEn: 'pH 7.35–7.45 · HCO₃ 22–26',note: 'pH <7,35 + düşük HCO₃: Metabolik asidoz (DKA, laktik asidoz)',          noteEn: 'pH <7.35 + low HCO₃: Metabolic acidosis (DKA, lactic acidosis)' },
  { cat: 'kangazi',   name: 'PaCO₂ & Laktat',             nameEn: 'PaCO₂ & Lactate',              range: '35–45 mmHg · Laktat <2,0', rangeEn: '35–45 mmHg · Lactate <2.0',note: 'KOAH alevlenmede PaCO₂ ↑; doku hipoperfüzyonu/şokta Laktat >2 mmol/L',  noteEn: '↑ PaCO₂ in COPD flare; Lactate >2 mmol/L in hypoperfusion/shock' },
  { cat: 'kangazi',   name: 'Yüksek Duyarlı Troponin',    nameEn: 'High-Sensitivity Troponin',    range: '< 14 ng/L',                rangeEn: '< 14 ng/L',                note: 'NSTEMI / STEMI miyokardiyal nekrozda yükselir; seri takip yapılır',     noteEn: 'Elevated in NSTEMI / STEMI myocardial injury; follow serial trend' },
  { cat: 'kangazi',   name: 'D-Dimer & BNP',              nameEn: 'D-Dimer & BNP',                range: '<500 µg/L · BNP <100 pg/mL',rangeEn: '<500 µg/L · BNP <100 pg/mL',note: 'D-Dimer düşüklüğü PE dışlamada değerli; BNP akut kalp yetmezliğinde ↑↑',noteEn: 'Low D-Dimer rules out PE; BNP markedly ↑↑ in acute heart failure' }
];

let activeLabRefCat = 'all';
function renderLabRefTable() {
  const bodyEl = $('#labRefBody');
  if (!bodyEl) return;
  const q = ($('#labRefSearch') ? $('#labRefSearch').value : '').trim().toLowerCase();
  const rows = LAB_REFERENCE_ITEMS.filter(it => {
    if (activeLabRefCat !== 'all' && it.cat !== activeLabRefCat) return false;
    if (!q) return true;
    const hay = `${it.name} ${it.nameEn || ''} ${it.range} ${it.rangeEn || ''} ${it.note} ${it.noteEn || ''}`.toLowerCase();
    return hay.includes(q);
  });
  bodyEl.innerHTML = rows.length
    ? rows.map(it => {
      const nm = isEn() ? (it.nameEn || it.name) : it.name;
      const rg = isEn() ? (it.rangeEn || it.range) : it.range;
      const nt = isEn() ? (it.noteEn || it.note) : it.note;
      return `<tr><td><b>${esc(nm)}</b></td><td class="lr-rng">${esc(rg)}</td><td>${esc(nt)}</td></tr>`;
    }).join('')
    : `<tr><td colspan="3" class="lr-empty">${tr('Aramanızla eşleşen parametre bulunamadı.', 'No matching lab parameters found.')}</td></tr>`;
}

if ($('#labRefSearch')) {
  $('#labRefSearch').addEventListener('input', renderLabRefTable);
}
if ($('#labRefCats')) {
  $('#labRefCats').addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-lrcat]');
    if (!b) return;
    sfx.click();
    activeLabRefCat = b.dataset.lrcat;
    document.querySelectorAll('#labRefCats .lr-cat').forEach(x => x.classList.toggle('on', x === b));
    renderLabRefTable();
  });
}

(function initLobbyEffectsAndGlobalClicks() {
  const hub = $('#gameHub');
  if (hub && typeof hub.addEventListener === 'function') {
    hub.addEventListener('pointermove', e => {
      const card = e.target.closest && e.target.closest('.hub-card');
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`);
      card.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
    });
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('button, .btn, .top-nav-btn, .lvl-btn, .dock-btn');
    if (btn && !btn.disabled && btn.id !== 'soundToggleBtn') {
      sfx.click();
    }
  });
})();

/* ---------- Dil (TR / EN) & Tema (Dark / Light) Motoru ---------- */
const STATIC_HTML_I18N = [
  ['[data-open-modal="howModal"]', 'How to Play'],
  ['[data-open-modal="lbModal"]', 'Leaderboard'],
  ['[data-open-modal="premiumModal"] .prem-nav-label', 'Premium'],
  ['[data-open-modal="premiumModal"] .prem-sale-tag', '-33%'],
  ['#openAuthBtn span', 'Sign In / Register'],
  ['#conn', 'Connection lost. Reconnecting…'],

  // Lobi sol oyun kartları
  ['.rail-code', 'Game modes'],
  ['.hub-card.featured-card .hub-tag', '1v1 · RANKED'],
  ['.hub-card.featured-card h3', 'Live Duel'],
  ['.hub-card.featured-card .hub-sub', 'Two patient rooms in real time; first accurate diagnosis wins.'],
  ['#playBtn', 'Enter Duel'],
  ['.sim-card .hub-tag', 'SOLO SHIFT'],
  ['.sim-card h3', 'Bot Doctor'],
  ['.sim-card .hub-sub', 'Clinical reasoning and credit budget practice.'],
  ['.lvl-btn[data-level="stajyer"]', 'Intern'],
  ['.lvl-btn[data-level="asistan"]', 'Resident'],
  ['.lvl-btn[data-level="uzman"]', 'Attending'],
  ['#lobbyBotBtn', 'Start Shift'],
  ['.room-card .hub-tag', 'PRIVATE ROOM'],
  ['.room-card h3', 'Consultation'],
  ['.room-card .hub-sub', 'Head-to-head clinical case room with a 6-digit PIN.'],
  ['#joinRoomBtn', 'Join'],
  ['#createRoomBtn', '+ Create Room'],

  // Lobi orta sahne ve alt araç çubuğu
  ['#wardHudLabel', 'Emergency Dept · Bay 1'],
  ['#openQuestsBtn span', 'Shift Quests'],
  ['#openWarmupBtn span', 'Quick Case'],
  ['#openLabRefBtn span', 'Lab Reference'],

  // Lobi sağ profil kartı
  ['#spMiniStats .sp-stat:nth-child(1) span', 'Cases'],
  ['#spMiniStats .sp-stat:nth-child(2) span', 'Accuracy'],
  ['#spMiniStats .sp-stat:nth-child(3) span', 'Mistakes'],
  ['#lobbyProfileBtn', 'Clinical Report &amp; Analytics'],

  // Özel oda, sıra, oyun içi ve sonuç ekranları
  ['#v-room .pin-badge', 'PRIVATE DUEL ROOM'],
  ['#v-room h2', 'Room PIN Ready'],
  ['#v-room .pin-panel > p:not(.muted)', 'Once your friend enters this 6-digit code in the lobby <b>"PIN"</b> box, the duel begins immediately.'],
  ['#v-room .muted', 'Waiting for opponent doctor…'],
  ['#cancelRoomBtn', 'Close Room'],
  ['#v-queue h2', 'Searching for Opponent'],
  ['#v-queue .panel > p', 'Match begins immediately when an online doctor is found.'],
  ['#cancelBtn', 'Cancel'],
  ['#botBtn', 'Play vs Bot'],
  ['#redZoneText', 'CODE RED · Patient deteriorating, final 30 seconds — urgent diagnosis &amp; first-line action needed!'],
  ['.hr-badge > span', 'bpm'],
  ['#hudImagingBtn > span', 'PACS'],
  ['#quitGameBtn', '✕ Leave Match'],
  ['.ftx-menu-title', 'FIRST-LINE ACTION'],
  ['#chartTitle', 'CLINICAL DIAGNOSIS &amp; ORDER SHEET'],
  ['.paper > h2', 'Lock Diagnosis'],
  ['#tabMode2A', '<b>2A · General to Specific</b><small>5-Step Funnel (1 Undo Available)</small>'],
  ['#tabMode1A', '<b>1A · Type Directly</b><small>Direct Input (1–3 Typo Tolerance)</small>'],
  ['#mode2ABox > .hint', 'Selected steps lock in (only <b>1 undo</b> per case), and no right/wrong hints are shown until the round ends.'],
  ['#mode1ABox > .hint', 'Type the diagnosis directly (1–3 character typos accepted; random strings rejected, results revealed at round end).'],
  ['#addTypedDiagBtn', 'Lock &amp; Add'],
  ['[data-mob-view="chart"] span', 'Patient Chart'],
  ['[data-mob-view="diag"] span', 'Diagnosis &amp; Tx'],
  ['#resFunnelBox h4', '5-Step Clinical Reasoning Path'],
  ['#v-result .explain h3', 'Why this diagnosis?'],
  ['#resProfileBtn', 'My Analytics'],
  ['#v-end h3', 'Leaderboard'],
  ['#lobbyBtn', 'Back to Lobby'],
  ['#endProfileBtn', 'My Analytics'],
  ['#againBtn', 'Play Again'],
  ['#v-left h2', 'Opponent Disconnected'],
  ['#v-left .panel > p', 'The match ended and was not recorded on the leaderboard. You can find a new opponent.'],
  ['#leftLobbyBtn', 'Back to Lobby'],
  ['#leftAgainBtn', 'Find New Opponent'],

  // Başarımlar Modalı
  ['#achModal .modal-kicker', 'ACADEMIC CAREER &amp; BADGES'],
  ['#achModalTitle', 'Achievements &amp; Ranks'],
  ['#achModal .cs-kicker', 'Current Rank'],
  ['[data-ach-tab="ranks"]', 'Career Ranks'],

  // Nasıl Oynanır Modalı
  ['#howModal .modal-kicker', 'CLINICAL PROTOCOL'],
  ['#howModalTitle', 'How to Play?'],
  ['#howModal .how-steps li:nth-child(1) div', '<b>Examine the patient</b><small>Request history, physical exam &amp; labs. Routine items cost <b>1 credit</b>, advanced tests <b>3–4 credits</b>.</small>'],
  ['#howModal .how-steps li:nth-child(2) div', '<b>Wait for lab turnaround</b><small>Blood &amp; urine tests take <b>5–10 sec</b>; keep examining while they run.</small>'],
  ['#howModal .how-steps li:nth-child(3) div', '<b>Lock in your diagnosis</b><small><b>Type</b> the diagnosis directly or narrow it down in <b>5 steps</b>.</small>'],
  ['#howModal .how-points .plus', '0–100 pts per case'],
  ['#howModal .how-foot .btn.cta', 'Got It'],

  // Tanı Rehberi Modalı
  ['#infoTabPlay', 'Gameplay'],
  ['#infoTabGuide', 'Diagnosis Guide'],
  ['#guideLead', 'If you narrow down instead of typing the diagnosis, you go through these 5 steps, from general to specific.'],
  ['#howModal .rg-step:nth-child(1)', '<span>1</span><b>Syndromic Category</b><small>Broad organ/system group (Cardiovascular, GI, Endocrine…)</small>'],
  ['#howModal .rg-step:nth-child(2)', '<span>2</span><b>Mechanism</b><small>Ischemic, Inflammatory, Metabolic, Obstructive…</small>'],
  ['#howModal .rg-step:nth-child(3)', '<span>3</span><b>Organ / Subsystem</b><small>Coronary arteries, Endocrine pancreas, Alveoli…</small>'],
  ['#howModal .rg-step:nth-child(4)', '<span>4</span><b>Etiology</b><small>Plaque rupture, Insulin deficiency, Bacterial invasion…</small>'],
  ['#howModal .rg-step:nth-child(5)', '<span>5</span><b>Specific Diagnosis</b><small>Confirm the final diagnosis with targeted tests.</small>'],
  ['#howModal .rg-warnings span:nth-child(1)', 'Never over-rely on a single clue.'],
  ['#howModal .rg-warnings span:nth-child(2)', 'Do not ignore pertinent negatives.'],
  ['#howModal .rg-warnings span:nth-child(3)', 'Update your differential as new data arrives.'],

  // Sıralama & Giriş Modalı
  ['#lbModal .modal-kicker', 'RANKED STANDINGS'],
  ['#lbModalTitle', 'Global Leaderboard'],
  ['#authModal .modal-kicker', 'PHYSICIAN ACCOUNT'],
  ['#authModalTitle', 'Sign in to CASE/RACE'],
  ['#authModal .modal-sub', 'Sign in to keep your daily shift streak, host private rooms, and track your clinical error analytics.'],
  ['#tabLogin', 'Sign In'],
  ['#tabReg', 'Create Account'],
  ['#gWrap .or span', 'or'],

  // Profil Modalı
  ['#avatarPickerBar .ap-label', 'Avatar:'],
  ['#avatarPickerBar .ap-upload-btn span', 'Upload Photo'],
  ['#avatarResetBtn', 'Reset'],
  ['#profileModal .kpi-box:nth-child(1) .kpi-lbl', 'Cases'],
  ['#profileModal .kpi-box:nth-child(2) .kpi-lbl', 'Flawless'],
  ['#profileModal .kpi-box:nth-child(3) .kpi-lbl', 'Avg. Credits'],
  ['#profileModal .kpi-box:nth-child(3) small', '10 free'],
  ['#profileModal .kpi-box:nth-child(4) .kpi-lbl', 'Career Pts'],
  ['[data-prof-tab="overview"]', 'Specialty Analytics &amp; Advice'],
  ['[data-prof-tab="mistakes"]', 'Recent Mistakes'],
  ['#profAdviceBox strong', 'Clinical Study Recommendation'],
  ['#profileModal [data-prof-pane="overview"] .prof-sec:nth-child(1) h3', 'Specialty Breakdown'],
  ['#profileModal [data-prof-pane="overview"] .prof-sec:nth-child(2) h3', 'Challenging Diagnoses'],
  ['#profileModal .mistakes-sec h3', 'Recently Missed Cases'],

  // 3 Kademeli Premium Modalı
  ['#premiumModal .modal-kicker', 'CLINICAL ACADEMY MEMBERSHIP'],
  ['#premiumModalTitle', 'CaseRace <span class="premium-name">Premium</span> Plans'],
  ['[data-tier-card="1"] .ptc-tag', 'TIER 1 · STARTER'],
  ['[data-tier-card="1"] h3', 'Clinical Plus'],
  ['[data-tier-card="1"] .ptc-price', '79.99 <small>TL/mo</small>'],
  ['[data-tier-card="1"] .ptc-sub', 'Essential shift support'],
  ['[data-tier-card="1"] .ptc-features', `
    <li class="ok"><span>✓</span><div><b>Crown Prestige Badge</b><small>Crown icon next to your name</small></div></li>
    <li class="no"><span>✕</span><div><b>No Gold Shimmer Name</b><small>Unlocked on Tier 2 &amp; Tier 3 only</small></div></li>
    <li class="no"><span>✕</span><div><b>No Board Exam Pearls</b><small>Post-case clinical pearls stay locked</small></div></li>
    <li class="ok"><span>✓</span><div><b>2× Monthly Instant Refills</b><small>Refill 5/5 hearts instantly twice a month</small></div></li>
    <li class="ok"><span>✓</span><div><b>1.2× Heart Regen Speed</b><small>25 min wait instead of 30 min</small></div></li>
    <li class="ok"><span>✓</span><div><b>+3% Career XP Bonus</b><small>+3% extra career points every case</small></div></li>`],
  ['[data-tier-card="2"] .ptc-tag', 'TIER 2 · STANDARD PRO'],
  ['[data-tier-card="2"] h3', 'Specialist Pro'],
  ['[data-tier-card="2"] .ptc-price', '89.99 <small>TL/mo</small>'],
  ['[data-tier-card="2"] .ptc-sub', '+10 TL unlocks Exam Pearls &amp; Gold Name'],
  ['[data-tier-card="2"] .ptc-features', `
    <li class="ok"><span>✓</span><div><b>Gold Shimmer Name &amp; Crown</b><small>Your name shines in gold everywhere</small></div></li>
    <li class="ok"><span>✓</span><div><b>Board Exam Pearls Unlocked</b><small>High-yield clinical pearls after every case</small></div></li>
    <li class="ok"><span>✓</span><div><b>3× Monthly Instant Refills</b><small>Refill 5/5 hearts instantly 3 times/mo</small></div></li>
    <li class="ok"><span>✓</span><div><b>1.5× Heart Regen Speed</b><small>20 min wait instead of 30 min</small></div></li>
    <li class="ok"><span>✓</span><div><b>+5% Career XP Bonus</b><small>+5% extra career points every case</small></div></li>`],
  ['[data-tier-card="3"] .ptc-ribbon', 'RECOMMENDED · +10 TL FOR 3× CAREER BONUS'],
  ['[data-tier-card="3"] .ptc-tag', 'TIER 3 · ALL-ACCESS VIP'],
  ['[data-tier-card="3"] h3', '👑 <span class="premium-name">Ordinarius VIP</span>'],
  ['[data-tier-card="3"] .ptc-anchor', '<del>149.99 TL</del> <span class="ptc-save">Save 33%</span>'],
  ['[data-tier-card="3"] .ptc-price', '99.99 <small>TL/mo</small>'],
  ['[data-tier-card="3"] .ptc-sub', 'Maximum clinical perks for only +10 TL over Tier 2'],
  ['[data-tier-card="3"] .ptc-features', `
    <li class="ok highlight"><span>✓</span><div><b>24K Gold Name &amp; VIP Crown</b><small>Signature gold glow in lobby, duels &amp; rankings</small></div></li>
    <li class="ok highlight"><span>✓</span><div><b>All Exam Pearls &amp; Clinical Spots</b><small>Every differential diagnosis secret unlocked</small></div></li>
    <li class="ok highlight"><span>✓</span><div><b>5× Monthly Instant Refills</b><small>5 instant 5/5 heart refills every month</small></div></li>
    <li class="ok highlight"><span>✓</span><div><b>2× Maximum Regen Speed</b><small>Half the wait time: 15 min instead of 30 min</small></div></li>
    <li class="ok highlight"><span>✓</span><div><b>Full +15% Career XP Bonus</b><small>Rank up 3× faster than Specialist Pro</small></div></li>`],
  ['#premSimNote', 'Simulation checkout mode: test any membership tier instantly with no card required.'],
  ['#cancelPremiumBtn', 'Cancel Subscription'],

  // Can (Hearts), PACS, Günlük Görevler, Isınma ve Lab Cetveli Modalları
  ['#heartsModal .modal-kicker', 'SHIFT STAMINA'],
  ['#heartsModalTitle', 'Your Hearts &amp; Refill Timer'],
  ['#heartsModal .hm-rule-note', 'A wrong/incomplete diagnosis or <b>leaving a live match costs 1 heart</b>. Losing 1–2 hearts refills in <b>30 minutes</b>; losing 3–5 hearts takes <b>60 minutes</b> per heart.'],
  ['#heartsModal .hmc-label', 'Time Until Next Heart'],
  ['#startPracticeQuizBtn', 'Solve Quick Clinical Question (+1 Heart)'],
  ['#hmQuizBox .hmq-badge', 'CLINICAL PRACTICE'],
  ['#hmQuizBox .hmq-head small', 'Pick the right diagnosis to earn +1 heart instantly'],
  ['#imagingModal .modal-kicker', 'HOSPITAL PACS STATION'],
  ['#imagingModalTitle', 'Imaging &amp; Function Archive'],
  ['#questsModal .modal-kicker', 'DAILY SHIFT GOALS'],
  ['#questsModalTitle', 'Shift Quests'],
  ['#questsModal .qm-sub', 'Complete daily tasks to earn bonus <b>Career XP</b> and <b>+1 Shift Heart</b>.'],
  ['#warmupModal .modal-kicker', 'RISK-FREE TRIAGE DRILL'],
  ['#warmupModalTitle', 'Quick Case Warmup'],
  ['#nextWarmupBtn', '↻ New Case'],
  ['#labRefModal .modal-kicker', 'CLINICAL REFERENCE ARCHIVE'],
  ['#labRefModalTitle', 'Lab &amp; Vital Reference Guide'],
  ['[data-lrcat="all"]', 'All'],
  ['[data-lrcat="vital"]', 'Vitals &amp; Monitor'],
  ['[data-lrcat="hemogram"]', 'CBC / Hematology'],
  ['[data-lrcat="biyokimya"]', 'Biochemistry'],
  ['[data-lrcat="kangazi"]', 'ABG &amp; Cardiac'],
  ['#labRefModal .lr-table thead tr', '<th>Parameter</th><th>Normal Range</th><th>Critical / Clinical Pearl</th>'],
  ['footer.foot', 'For educational purposes only; not a substitute for professional medical advice.']
];

function setLeadingTextNode(selStr, trTxt, enTxt) {
  const el = $(selStr);
  if (!el) return;
  const target = isEn() ? enTxt : trTxt;
  const node = el.firstChild;
  if (node && node.nodeType === Node.TEXT_NODE) {
    node.nodeValue = target;
  }
}

function setTrailingTextNode(selStr, trTxt, enTxt) {
  const el = $(selStr);
  if (!el) return;
  const target = isEn() ? enTxt : trTxt;
  const node = el.lastChild;
  if (node && node.nodeType === Node.TEXT_NODE) {
    node.nodeValue = target;
  }
}

function applyTheme(nextTheme) {
  curTheme = nextTheme === 'light' ? 'light' : 'dark';
  try { localStorage.setItem('vd-theme', curTheme); } catch { /* yoksay */ }
  document.body.classList.toggle('theme-light', curTheme === 'light');
  document.body.classList.toggle('theme-dark', curTheme === 'dark');
  const btn = $('#themeToggleBtn');
  if (btn) {
    const isLight = curTheme === 'light';
    btn.classList.toggle('is-light', isLight);
    btn.setAttribute('aria-pressed', String(!isLight));
    btn.title = isLight
      ? tr('Açık Mod Aktif (Koyu moda geçmek için tıkla)', 'Light Mode On (Click for Dark Mode)')
      : tr('Koyu Mod Aktif (Açık moda geçmek için tıkla)', 'Dark Mode On (Click for Light Mode)');
    btn.setAttribute('aria-label', tr('Açık ve koyu tema arasında geçiş yap', 'Switch between light and dark mode'));
  }
}

function applyLanguage(nextLang) {
  curLang = nextLang === 'en' ? 'en' : 'tr';
  try { localStorage.setItem('vd-lang', curLang); } catch { /* yoksay */ }
  document.documentElement.lang = curLang;
  document.title = tr('CaseRace // Klinik Vaka Düellosu', 'CaseRace // Clinical Case Duel');

  const langBtn = $('#langToggleBtn');
  if (langBtn) {
    langBtn.dataset.lang = curLang;
    langBtn.title = tr('Dili İngilizceye çevir (Switch to English)', 'Switch language to Turkish (Türkçeye geç)');
    langBtn.querySelectorAll('[data-lang-opt]').forEach(sp => {
      sp.classList.toggle('on', sp.dataset.langOpt === curLang);
    });
  }

  // 1. Tam HTML / Metin blokları (ilk geçişte orijinal Türkçe HTML saklanır)
  for (const [selStr, enHtml] of STATIC_HTML_I18N) {
    const el = $(selStr);
    if (!el) continue;
    if (el.dataset.i18nOrig === undefined) {
      el.dataset.i18nOrig = el.innerHTML;
    }
    el.innerHTML = isEn() ? enHtml : el.dataset.i18nOrig;
  }

  // 2. İçinde canlı çocuk eleman (#id) barındıran düğme/etiketlerin metin düğümleri
  setLeadingTextNode('#openAchBtn', 'Başarımlar ', 'Achievements ');
  setLeadingTextNode('#lobbyProfileCard .sp-kicker', 'HEKİM KİMLİK KARTI ', 'PHYSICIAN ID BADGE ');
  setLeadingTextNode('#profileModal .modal-kicker', 'Doktor Profili ', 'Physician Profile ');
  setLeadingTextNode('.clipboard .form-line', 'Hasta: ', 'Patient: ');
  setLeadingTextNode('#v-result .diag', 'Doğru tanı: ', 'Correct diagnosis: ');
  setLeadingTextNode('[data-ach-tab="ach"]', 'Başarımlar ', 'Achievements ');
  setTrailingTextNode('#howModal .how-dont', ' Bir daha gösterme', " Don't show again");
  setLeadingTextNode('#fName', 'Doktor adın\n            ', 'Doctor Name\n            ');
  setLeadingTextNode('#authForm label.fld:nth-of-type(2)', 'E-posta\n            ', 'Email\n            ');
  setLeadingTextNode('#authForm label.fld:nth-of-type(3)', 'Şifre\n            ', 'Password\n            ');

  // 3. Placeholder, title ve aria-label öznitelikleri
  if ($('#brandHomeBtn')) {
    $('#brandHomeBtn').title = tr('CaseRace Ana Menü', 'CaseRace Main Menu');
    $('#brandHomeBtn').setAttribute('aria-label', tr('CaseRace ana menü', 'CaseRace main menu'));
  }
  if ($('#heartsPill')) $('#heartsPill').title = tr('Canların ve yenilenme bekleme süresi', 'Your hearts and refill timer');
  if ($('#profileBtn')) $('#profileBtn').title = tr('Profilim ve Hata Analizi', 'My Profile & Error Analytics');
  if ($('#logoutBtn')) {
    $('#logoutBtn').title = tr('Çıkış yap', 'Sign out');
    $('#logoutBtn').setAttribute('aria-label', tr('Çıkış yap', 'Sign out'));
  }
  if ($('#spRankBox')) $('#spRankBox').title = tr('Ünvanları gör', 'View career ranks');
  if ($('#roomCodeInput')) {
    $('#roomCodeInput').placeholder = tr('ODA PIN', 'ROOM PIN');
    $('#roomCodeInput').setAttribute('aria-label', tr('6 haneli oda kodu', '6-digit room PIN'));
  }
  if ($('#directDiagInput')) $('#directDiagInput').placeholder = tr('Örn: Diyabetik ketoasidoz, STEMI…', 'e.g. Diabetic ketoacidosis, STEMI…');
  if ($('#aName')) $('#aName').placeholder = tr('Örn. Dr. Elif', 'e.g. Dr. Sarah');
  if ($('#aEmail')) $('#aEmail').placeholder = tr('ornek@mail.com', 'doctor@hospital.org');
  if ($('#aPass')) $('#aPass').placeholder = tr('En az 8 karakter', 'At least 8 characters');
  if ($('#labRefSearch')) $('#labRefSearch').placeholder = tr('Parametre ara (ör. Troponin, pH, Lökosit, Potasyum, SpO₂)…', 'Search parameter (e.g. Troponin, pH, WBC, Potassium, SpO₂)…');
  document.querySelectorAll('.modal-close').forEach(b => b.setAttribute('aria-label', tr('Kapat', 'Close')));

  // 4. Aktif dinamik görünümleri anında seçili dilde yenile
  if (lastOnlineCount !== null && $('#online')) {
    $('#online').textContent = `${lastOnlineCount} ${tr('çevrimiçi', 'online')}`;
  }
  if ($('#warmupStreakPill')) {
    $('#warmupStreakPill').textContent = tr(`Seri: ${warmupStreak}`, `Streak: ${warmupStreak}`);
  }
  applyTheme(curTheme);
  paintSoundBtn();
  applyFocusMode();
  paintRules();
  setAuthMode(authMode);
  paintStreakAndMiniProfile();
  paintPremiumUI();
  renderDailyQuests();
  renderLabRefTable();
  if (lastLbList !== null) renderLB(lastLbList, $('#lbLobby'));
  if ($('#profileModal') && !$('#profileModal').hidden && user) renderProfileModal();
  if ($('#imagingModal') && !$('#imagingModal').hidden) renderImagingModal();

  if (cs && $('#v-game') && !$('#v-game').hidden) {
    const rn = $('#hudRound') && $('#hudRound').dataset.roundN;
    const rt = $('#hudRound') && $('#hudRound').dataset.roundTotal;
    if (rn && rt) $('#hudRound').textContent = tr(`Vaka ${rn} / ${rt}`, `Case ${rn} / ${rt}`);
    const myTier = getUserPremTier();
    $('#hudYouName').textContent = formatDoctorDisplayName(myName || tr('Sen', 'You'), myTier);
    $('#hudOppName').textContent = formatDoctorDisplayName(oppName || tr('Rakip', 'Opponent'), oppPremTier);
    if ($('#oppStatus')) {
      const done = $('#oppStatus').classList.contains('done');
      $('#oppStatus').textContent = done
        ? tr(`${oppName || 'Rakip'} cevabını gönderdi.`, `${oppName || 'Opponent'} submitted an answer.`)
        : tr(`${oppName || 'Rakip'} düşünüyor…`, `${oppName || 'Opponent'} is thinking…`);
    }
    renderChart();
    renderTree();
    renderTypedDiags();
    updateSelUI();
    refreshActiveEcgTheme();
  }
  if (lastResultMsg && $('#v-result') && !$('#v-result').hidden) {
    renderResult(lastResultMsg, true);
  }
  if (lastEndMsg && $('#v-end') && !$('#v-end').hidden) {
    paintEndView(lastEndMsg);
  }
  paintQueueTip(false);
  paintBranchPicker();
  paintHeroText();
  paintShareBtn(false);
  if ($('#howKeys')) {
    $('#howKeys').innerHTML = tr(
      'Klavye kısayolu: <kbd>1</kbd> Anamnez · <kbd>2</kbd> Muayene · <kbd>3</kbd> Tetkik · <kbd>4</kbd> Görüntüler',
      'Keyboard: <kbd>1</kbd> History · <kbd>2</kbd> Exam · <kbd>3</kbd> Labs · <kbd>4</kbd> Imaging'
    );
  }
}

if ($('#themeToggleBtn')) {
  $('#themeToggleBtn').addEventListener('click', () => {
    applyTheme(curTheme === 'light' ? 'dark' : 'light');
  });
}
if ($('#langToggleBtn')) {
  $('#langToggleBtn').addEventListener('click', () => {
    applyLanguage(curLang === 'en' ? 'tr' : 'en');
  });
}

renderDailyQuests();
renderLabRefTable();

/* ---------- Başlangıç ---------- */
applyTheme(curTheme);
applyLanguage(curLang);
paintSoundBtn();
startHeartsTicker();
if ($('#heroEcg')) {
  heroEcg = new Ecg($('#heroEcg'), { rate: 75, grid: true, theme: 'green', speed: 155 });
  ro.observe($('#heroEcg'));
  setTimeout(() => { if (heroEcg) heroEcg.resize(); }, 60);
}
token = window.parent.CaseRaceBridge.hasSession ? 'session' : '';
paintRules();
paintAuth();
show('lobby');
ensureScene();
Promise.resolve({}).then(c => {
  cfg = { ...cfg, ...c };
  paintRules();
  paintHeartsUI();
  initGoogle();
}).catch(() => {});
connect();
/* ---------- Bekleme ekranı ipuçları, sonuç paylaşma, klavye kısayolları ---------- */
var queueTipIdx = -1; // var: applyLanguage() reads it during start-up, before this line runs
function queueTips() {
  return [
    tr('Kan ve idrar tetkikleri 5–10 saniyede çıkar. Beklerken anamnez ve muayeneye devam et.', 'Blood and urine tests take 5–10 seconds. Keep taking history and examining while they run.'),
    tr('Basit istekler 1 hak, ileri testler 3–4 hak harcar. Ücretsiz hakların bitince her ek istek puan düşürür.', 'Routine requests cost 1 credit, advanced tests 3–4. Once your free credits run out, every extra request costs points.'),
    tr('Tanıyı doğrudan yazabilir ya da 5 adımda genelden özele daraltabilirsin.', 'You can type the diagnosis directly or narrow it down in 5 steps.'),
    tr('5 adımlı daraltmada vaka boyunca yalnızca 1 kez geri dönebilirsin. Basamağı kilitlemeden önce emin ol.', 'In the 5-step funnel you can step back only once per case. Be sure before you lock a step.'),
    tr('Hastada birden fazla tanı olabilir. İlk zinciri kilitledikten sonra eşlik eden tanı için yeni bir zincir başlat.', 'A patient can have more than one diagnosis. After locking your first chain, start another for a secondary diagnosis.'),
    tr('Oskültasyon bulgularını stetoskopla sesli dinleyebilirsin.', 'You can listen to auscultation findings with your stethoscope.'),
    tr('En az bir bulgu topladıktan sonra kıdemli asistana danışabilirsin.', 'Once you have gathered at least one finding you can consult the senior resident.'),
    tr('Son 30 saniyede KOD KIRMIZI başlar: hastanın kliniği ağırlaşır, tanıyı kilitlemeyi geciktirme.', 'CODE RED starts in the last 30 seconds: the patient deteriorates, so do not delay locking your diagnosis.'),
    tr('Klavyede 1–4 tuşlarıyla Anamnez, Muayene, Tetkik ve Görüntüler arasında geçebilirsin.', 'Press 1–4 on your keyboard to switch between History, Exam, Labs and Imaging.'),
  ];
}
function paintQueueTip(advance) {
  const box = $('#queueTipText');
  if (!box) return;
  const tips = queueTips();
  if (queueTipIdx === undefined || queueTipIdx < 0) queueTipIdx = Math.floor(Math.random() * tips.length);
  else if (advance) queueTipIdx = (queueTipIdx + 1) % tips.length;
  box.textContent = tips[queueTipIdx];
  $('#queueTipKicker').textContent = tr('NÖBET İPUCU', 'ON-CALL TIP');
  $('#queueTipNext').textContent = tr('Başka ipucu →', 'Another tip →');
}
if ($('#queueTipNext')) {
  $('#queueTipNext').addEventListener('click', () => { sfx.click(); paintQueueTip(true); });
}

function shareText(m) {
  const me = myName || tr('Ben', 'Me');
  const score = `${m.you}–${m.opp}`;
  const opp = m.oppName || tr('rakip', 'opponent');
  const line = isEn()
    ? ({ win: `I beat ${opp} ${score} in a CaseRace clinical case duel! 🩺`, lose: `I lost ${score} to ${opp} in a CaseRace clinical case duel. Rematch time! 🩺`, draw: `I drew ${score} with ${opp} in a CaseRace clinical case duel. 🩺` }[m.outcome] || '')
    : ({ win: `CaseRace vaka düellosunda ${opp} karşısında ${score} kazandım! 🩺`, lose: `CaseRace vaka düellosunda ${opp} karşısında ${score} kaybettim. Rövanş zamanı! 🩺`, draw: `CaseRace vaka düellosunda ${opp} ile ${score} berabere kaldım. 🩺` }[m.outcome] || '');
  let url = '';
  try { url = window.parent.location.origin; } catch { url = location.origin; }
  return { title: 'CaseRace', text: `${line}\n${tr('Sen de dene:', 'Try it:')} ${url}`, me };
}
function paintShareBtn(done) {
  const b = $('#shareBtn');
  if (!b) return;
  b.textContent = done ? tr('✓ Kopyalandı', '✓ Copied') : tr('Sonucu paylaş', 'Share result');
}
if ($('#shareBtn')) {
  $('#shareBtn').addEventListener('click', async () => {
    if (!lastEndMsg) return;
    sfx.click();
    const s = shareText(lastEndMsg);
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.share) {
      try { await navigator.share({ title: s.title, text: s.text }); return; } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(s.text);
      paintShareBtn(true);
    } catch {
      window.prompt(tr('Metni kopyala:', 'Copy this text:'), s.text);
    }
  });
}

// Oyun içinde 1–4 tuşları hasta dosyası sekmelerini değiştirir (yazı alanında değilken).
document.addEventListener('keydown', e => {
  if (!document.body.classList.contains('in-game')) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (!['1', '2', '3', '4'].includes(e.key)) return;
  const el = e.target;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
  if (document.querySelector('.modal-backdrop:not([hidden])')) return;
  const btn = document.querySelector(`#chartBody .tab[data-key="${e.key}"]`);
  if (!btn) return;
  e.preventDefault();
  btn.click();
});


/* ---------- Branş nöbeti (bot maçında tek branştan vaka) ---------- */
var matchRounds = [];
var matchBranch = '';
var botBranch = '';
try { botBranch = localStorage.getItem('vd-branch') || ''; } catch { /* yoksay */ }
var BRANCH_OPTIONS = [
  ['', 'Karışık (tüm branşlar)', 'Mixed (all specialties)'],
  ['kardiyo', 'Kardiyoloji', 'Cardiology'],
  ['solunum', 'Göğüs Hastalıkları', 'Pulmonology'],
  ['endokrin', 'Endokrin ve Metabolizma', 'Endocrine & Metabolism'],
  ['gis', 'Gastroenteroloji', 'Gastroenterology'],
  ['renal', 'Nefroloji ve Üroloji', 'Renal & Urinary'],
  ['noro', 'Nöroloji', 'Neurology'],
  ['hemato', 'Hematoloji ve Acil', 'Hematology & Emergency'],
];
function branchLabel(id) {
  const b = BRANCH_OPTIONS.find(x => x[0] === id);
  return b ? tr(b[1], b[2]) : '';
}
function paintBranchPicker() {
  const sel = $('#botBranchSel');
  if (!sel || !BRANCH_OPTIONS) return; // dil ayarı bu blok yüklenmeden önce de çağırır
  if (!BRANCH_OPTIONS.some(x => x[0] === botBranch)) botBranch = '';
  sel.innerHTML = BRANCH_OPTIONS.map(b => `<option value="${b[0]}">${esc(tr(b[1], b[2]))}</option>`).join('');
  sel.value = botBranch;
  $('#botBranchLabel').textContent = tr('Branş nöbeti', 'Specialty shift');
  const hint = $('#botBranchHint');
  hint.hidden = !botBranch;
  hint.textContent = botBranch
    ? tr(`Üç vaka da ${branchLabel(botBranch)} branşından gelir.`, `All three cases come from ${branchLabel(botBranch)}.`)
    : '';
}
if ($('#botBranchSel')) {
  $('#botBranchSel').addEventListener('change', e => {
    botBranch = e.target.value;
    try { localStorage.setItem('vd-branch', botBranch); } catch { /* yoksay */ }
    paintBranchPicker();
  });
  paintBranchPicker();
}

/* ---------- Maç sonu özeti: vaka vaka puan dökümü ve istenenlerin verimi ---------- */
function paintEndSummary() {
  const box = $('#endSummary');
  if (!box) return;
  if (!matchRounds.length) { box.hidden = true; return; }
  box.hidden = false;
  $('#endSummaryTitle').textContent = matchBranch
    ? tr(`Maç özeti · ${branchLabel(matchBranch)} nöbeti`, `Match summary · ${branchLabel(matchBranch)} shift`)
    : tr('Maç özeti', 'Match summary');
  const sign = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v);
  const oppShort = oppName || tr('Rakip', 'Opponent');
  $('#endSummaryList').innerHTML = matchRounds.map(r => {
    const y = r.you, o = r.opp, rv = y.review;
    const parts = [
      `<span>${tr('Doğruluk', 'Accuracy')} <b>${esc(y.accuracy ?? 0)}</b></span>`,
      y.bonus ? `<span>${tr('Hız', 'Speed')} <b>+${esc(y.bonus)}</b></span>` : '',
      y.txBonus ? `<span>${tr('İlk tedavi', 'First treatment')} <b>+${esc(y.txBonus)}</b></span>` : '',
      y.penalty ? `<span class="neg">${tr('Hak aşımı', 'Over budget')} <b>−${esc(y.penalty)}</b></span>` : '',
    ].filter(Boolean).join('');
    let work = '';
    if (rv) {
      const item = (lbl, p) => p.n
        ? `<span>${lbl} <b>${p.n}</b> <small>${tr(`${p.hit} vakaya özgü`, `${p.hit} case-specific`)}</small></span>`
        : `<span class="none">${lbl} <b>0</b></span>`;
      work = `<div class="es-work">${item(tr('Anamnez', 'History'), rv.asked)}${item(tr('Muayene', 'Exam'), rv.examined)}${item(tr('Tetkik', 'Tests'), rv.tests)}<span>${tr('Harcanan hak', 'Credits used')} <b>${esc(y.units ?? 0)}</b></span></div>`;
      if (rv.missedTests && rv.missedTests.length) {
        const more = rv.missedMore ? tr(` ve ${rv.missedMore} tetkik daha`, ` and ${rv.missedMore} more`) : '';
        work += `<p class="es-missed">${tr('Bu vakanın dosyasında olup istemediğin tetkikler:', 'Tests in this case file you did not order:')} ${esc(rv.missedTests.join(', '))}${esc(more)}</p>`;
      } else {
        work += `<p class="es-missed ok">${tr('Vaka dosyasındaki tetkiklerin hepsini istedin.', 'You ordered every test in the case file.')}</p>`;
      }
    }
    const times = rv
      ? `<small class="es-time">${tr(`${rv.secs} sn`, `${rv.secs}s`)}${o.secs ? ' · ' + esc(oppShort) + ' ' + tr(`${o.secs} sn`, `${o.secs}s`) : ''}</small>`
      : '';
    return `<li class="es-case">
      <div class="es-head">
        <span class="es-title"><small>${tr('Vaka', 'Case')} ${esc(r.n)}</small>${esc(r.title || '')}</span>
        <span class="es-pts"><b class="${y.delta >= o.delta ? 'up' : 'down'}">${sign(y.delta ?? 0)}</b><small>${esc(oppShort)} ${sign(o.delta ?? 0)}</small></span>
      </div>
      <div class="es-break">${parts}${times}</div>
      ${work}
    </li>`;
  }).join('');
  const withRv = matchRounds.filter(r => r.you.review);
  if (withRv.length) {
    const units = matchRounds.reduce((a, r) => a + (r.you.units || 0), 0);
    const pen = matchRounds.reduce((a, r) => a + (r.you.penalty || 0), 0);
    const req = withRv.reduce((a, r) => a + r.you.review.asked.n + r.you.review.examined.n + r.you.review.tests.n, 0);
    const hit = withRv.reduce((a, r) => a + r.you.review.asked.hit + r.you.review.examined.hit + r.you.review.tests.hit, 0);
    const fastest = withRv.reduce((a, r) => (!a || r.you.review.secs < a.you.review.secs ? r : a), null);
    $('#endSummaryTotal').textContent = tr(
      `Toplam ${units} hak harcadın${pen ? `, hak aşımından ${pen} puan kaybettin` : ''}. İstediğin ${req} şeyin ${hit} tanesi vakaya özgü bilgi verdi. En hızlı tanın: Vaka ${fastest.n} (${fastest.you.review.secs} sn).`,
      `You used ${units} credits in total${pen ? ` and lost ${pen} points to going over budget` : ''}. ${hit} of your ${req} requests returned case-specific information. Fastest diagnosis: Case ${fastest.n} (${fastest.you.review.secs}s).`
    );
  } else {
    $('#endSummaryTotal').textContent = '';
  }
}


/* ---------- Ana ekran başlığı: sayılar sunucudan gelir ve bir kez sayarak dolar ---------- */
var heroStatsDone = false;
function paintHeroText() {
  if (!$('#lhTitle')) return;
  const lines = isEn() ? ['Diagnose', 'first.'] : ['Tanıyı önce', 'sen koy.'];
  $('#lhTitle').querySelectorAll('.lh-line > span').forEach((el, i) => { el.textContent = lines[i]; });
  $('#lhSub').textContent = tr(
    'Rakibinle aynı anda birer hasta alırsınız. Sor, muayene et, tetkik iste; doğru tanıyı ilk koyan kazanır.',
    'You and your rival each get a patient at the same time. Ask, examine, order tests; the first correct diagnosis wins.'
  );
  $('#lhCasesLbl').textContent = tr('vaka', 'cases');
  $('#lhBranchesLbl').textContent = tr('branş', 'specialties');
  $('#lhRoundsLbl').textContent = tr('vakalık maç', 'cases per match');
}
function paintHeroStats(m) {
  const box = $('#lhStats');
  if (!box || !m || !m.caseCount) return;
  const targets = [['#lhCases', m.caseCount], ['#lhBranches', m.branchCount || 0], ['#lhRounds', m.rounds || 0]];
  box.hidden = false;
  const still = heroStatsDone || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  heroStatsDone = true;
  if (still) { targets.forEach(([sel, v]) => { $(sel).textContent = v; }); return; }
  const t0 = performance.now(), dur = 900;
  const step = now => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    targets.forEach(([sel, v]) => { $(sel).textContent = Math.round(v * e); });
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
paintHeroText();
