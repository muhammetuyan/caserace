// @ts-nocheck -- game rules ported from the original Node/WebSocket server (server.js).
// Pure logic only: no database or network access. Match state is a plain JSON object;
// messages for a player are appended to that player's outbox inside the state.
import casesData from "./data/cases.json";
import catalogData from "./data/catalog.json";
import { buildFunnel, createFuzzyMatcher } from "./reasoning.server";

export const ROUNDS = 3;
export const ROUND_MS = 180000;
export const FREE_UNITS = 8;
export const PENALTY_PER_UNIT = 4;
const BOT_SPREAD_MS = 150000;
export const DISCONNECT_MS = 45000;
export const CATALOG_MARK = "__CATALOG__";
export const LB_MARK = "__LB__";

const CASES = casesData.cases || [];
export const catalog = catalogData;
const { funnel: FUNNEL_TREE, leafFunnelPath } = buildFunnel(catalog.diagnoses || []);
const fuzzyMatcher = createFuzzyMatcher(catalog.diagnoses || []);

const diagLabelMap = new Map();
(function indexLabels(nodes) {
  for (const n of nodes || []) {
    if (n.children && n.children.length) indexLabels(n.children);
    else diagLabelMap.set(n.id, n.label);
  }
})(catalog.diagnoses || []);

function patientLabel(c) {
  const p = c && c.patient;
  if (p && typeof p === "object") return p.name || "Hasta";
  return String(p || "Hasta");
}

const MAX_HEARTS = 5;
const HEART_REFILL_MS = 30 * 60 * 1000;
const HEART_REFILL_LONG_MS = 60 * 60 * 1000;
const PREM_REFILL_MS = 15 * 60 * 1000;
const PREM_REFILL_LONG_MS = 30 * 60 * 1000;
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

const PREMIUM_TIERS = {
  1: { tier: 1, name: 'Klinik Plus',    price: '79,99 TL', refills: 2, speedMul: 1.2, xpBonus: 0.03, goldName: false, tus: false },
  2: { tier: 2, name: 'Uzman Pro',      price: '89,99 TL', refills: 3, speedMul: 1.5, xpBonus: 0.05, goldName: true,  tus: true  },
  3: { tier: 3, name: 'Ordinaryüs VIP', price: '99,99 TL', refills: 5, speedMul: 2.0, xpBonus: 0.15, goldName: true,  tus: true  }
};

function isPrem(u) {
  return !!(u && u.premiumUntil && u.premiumUntil > Date.now());
}

function getPremTier(u) {
  if (!isPrem(u)) return 0;
  const t = Number(u.premiumTier);
  return (t === 1 || t === 2 || t === 3) ? t : 3;
}

function getRefillInterval(hearts, maxH, premOrTier) {
  const lost = maxH - hearts;
  const base = lost >= 3 ? HEART_REFILL_LONG_MS : HEART_REFILL_MS;
  const tierNum = typeof premOrTier === 'number' ? premOrTier : (premOrTier ? 3 : 0);
  const cfg = PREMIUM_TIERS[tierNum];
  if (cfg && cfg.speedMul > 1) return Math.round(base / cfg.speedMul);
  return base;
}

function ensureStats(u) {
  if (!u.stats) {
    u.stats = {
      xp: 0,
      totalPoints: 0,
      games: 0,
      gamesPlayed: 0,
      wins: 0,
      totalRounds: 0,
      perfectRounds: 0,
      totalUnits: 0,
      streak: 0,
      bestStreak: 0,
      lastPlayDay: '',
      activeDays: [],
      hearts: MAX_HEARTS,
      maxHearts: MAX_HEARTS,
      nextHeartAt: 0,
      refillMs: HEART_REFILL_MS,
      achievements: [],
      unlockedAchievements: [],
      errorStats: {},
      auscultateCount: 0,
      pacsViewCount: 0,
      fastPerfectCount: 0,
      noHintPerfectCount: 0,
      txCorrectCount: 0,
      perfectStreak: 0,
      labOrderCount: 0,
      systemPerfects: {},
      premiumRefillsLeft: isPrem(u) ? 5 : 0,
      premiumRefillMonth: ''
    };
  }
  const s = u.stats;
  if (typeof s.hearts !== 'number') s.hearts = MAX_HEARTS;
  if (typeof s.maxHearts !== 'number') s.maxHearts = MAX_HEARTS;
  if (!Array.isArray(s.achievements)) s.achievements = [];
  if (!Array.isArray(s.unlockedAchievements)) s.unlockedAchievements = s.achievements.slice();
  if (typeof s.totalPoints !== 'number') s.totalPoints = s.xp || 0;
  if (typeof s.gamesPlayed !== 'number') s.gamesPlayed = s.games || 0;
  if (typeof s.totalRounds !== 'number') s.totalRounds = 0;
  if (typeof s.perfectRounds !== 'number') s.perfectRounds = 0;
  if (typeof s.totalUnits !== 'number') s.totalUnits = 0;
  if (typeof s.bestStreak !== 'number') s.bestStreak = s.streak || 0;
  if (!Array.isArray(s.activeDays)) s.activeDays = [];
  if (!s.errorStats || typeof s.errorStats !== 'object') s.errorStats = {};
  if (typeof s.auscultateCount !== 'number') s.auscultateCount = 0;
  if (typeof s.pacsViewCount !== 'number') s.pacsViewCount = 0;
  if (typeof s.fastPerfectCount !== 'number') s.fastPerfectCount = 0;
  if (typeof s.noHintPerfectCount !== 'number') s.noHintPerfectCount = 0;
  if (typeof s.txCorrectCount !== 'number') s.txCorrectCount = 0;
  if (typeof s.perfectStreak !== 'number') s.perfectStreak = 0;
  if (typeof s.labOrderCount !== 'number') s.labOrderCount = 0;
  if (!s.systemPerfects || typeof s.systemPerfects !== 'object') s.systemPerfects = {};
  const pTier = getPremTier(u);
  if (pTier > 0) {
    const tCfg = PREMIUM_TIERS[pTier];
    const ym = new Date().toISOString().slice(0, 7);
    s.premiumRefillsMax = tCfg.refills;
    if (s.premiumRefillMonth !== ym) {
      s.premiumRefillMonth = ym;
      s.premiumRefillsLeft = tCfg.refills;
    }
  } else {
    s.premiumRefillsMax = 0;
  }
  return s;
}

function syncHearts(u) {
  const s = ensureStats(u);
  const pTier = getPremTier(u);
  const now = Date.now();
  let changed = false;
  while (s.hearts < s.maxHearts && s.nextHeartAt > 0 && now >= s.nextHeartAt) {
    s.hearts += 1;
    changed = true;
    if (s.hearts < s.maxHearts) {
      const iv = getRefillInterval(s.hearts, s.maxHearts, pTier);
      s.refillMs = iv;
      s.nextHeartAt += iv;
    } else {
      s.nextHeartAt = 0;
    }
  }
  if (s.hearts >= s.maxHearts) s.nextHeartAt = 0;
  else if (!s.nextHeartAt) {
    const iv = getRefillInterval(s.hearts, s.maxHearts, pTier);
    s.refillMs = iv;
    s.nextHeartAt = now + iv;
    changed = true;
  }
  if (changed) (u.__dirty = true);
  return s;
}

function loseHeart(u) {
  const s = syncHearts(u);
  s.hearts = Math.max(0, s.hearts - 1);
  const iv = getRefillInterval(s.hearts, s.maxHearts, getPremTier(u));
  s.refillMs = iv;
  if (!s.nextHeartAt) s.nextHeartAt = Date.now() + iv;
  (u.__dirty = true);
  return s;
}

function gainHeart(u, full = false) {
  const s = syncHearts(u);
  if (full) {
    s.hearts = s.maxHearts;
    s.nextHeartAt = 0;
  } else {
    s.hearts = Math.min(s.maxHearts, s.hearts + 1);
    if (s.hearts >= s.maxHearts) s.nextHeartAt = 0;
  }
  (u.__dirty = true);
  return s;
}

function unlockAchievements(u, ctx = {}) {
  const s = ensureStats(u);
  const newly = [];
  const grant = id => {
    if (!s.unlockedAchievements.includes(id)) {
      s.unlockedAchievements.push(id);
      if (!s.achievements.includes(id)) s.achievements.push(id);
      newly.push(id);
    }
  };
  if (s.totalRounds >= 1) grant('first_case');
  if (s.perfectRounds >= 1) grant('first_perfect');
  if (s.totalRounds >= 10) grant('ten_cases');
  if (s.totalRounds >= 50) grant('fifty_cases');
  if (s.totalRounds >= 100) grant('hundred_cases');
  if (ctx.accuracy === 100 && ctx.units <= 6) grant('frugal_doc');
  if (s.fastPerfectCount >= 1) grant('speed_diag');
  if (s.fastPerfectCount >= 10) grant('speed_master');
  if (s.auscultateCount >= 5) grant('auscultator');
  if (s.pacsViewCount >= 5) grant('pacs_master');
  if (s.txCorrectCount >= 5) grant('life_saver');
  if (s.txCorrectCount >= 20) grant('tx_veteran');
  if (s.streak >= 3) grant('streak_3');
  if (s.streak >= 7) grant('streak_7');
  if (s.streak >= 30) grant('streak_30');
  if (s.noHintPerfectCount >= 10) grant('no_hint_win');
  if (s.perfectRounds >= 25) grant('tus_scholar');
  if (s.wins >= 10) grant('duel_champion');
  if (s.wins >= 25) grant('duel_legend');
  if ((s.totalPoints || 0) >= 30000) grant('chief_physician');
  if ((s.systemPerfects.cardio || 0) >= 3) grant('cardio_master');
  if ((s.systemPerfects.neuro || 0) >= 3) grant('neuro_expert');
  if ((s.systemPerfects.pulmo || 0) >= 3) grant('pulmo_doc');
  if ((s.systemPerfects.infect || 0) >= 3) grant('infect_hunter');
  if (ctx.pediatricPerfect) grant('pediatric_friend');
  if (s.labOrderCount >= 25) grant('lab_detective');
  if (ctx.multiPerfect) grant('comorbid_solver');
  if (s.perfectStreak >= 5) grant('perfect_streak_5');
  if (ctx.fullExamPerfect) grant('thorough_clinician');
  const hr = new Date().getHours();
  if (hr >= 0 && hr < 6 && s.totalRounds >= 1) grant('night_shift_md');
  if (newly.length) (u.__dirty = true);
  return newly;
}

function cleanNick(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);
}

function demoCasePayload() {
  const c = CASES[0] || {};
  return {
    id: c.id || 'demo',
    patient: c.patient || '38y E',
    complaint: c.complaint || 'Göğüs ağrısı',
    look: c.look || {},
    hr: c.hr || 82,
    vitals: Array.isArray(c.vitals) ? c.vitals : []
  };
}

const MALE_FIRST_NAMES = ['Ahmet', 'Mehmet', 'Mustafa', 'Emre', 'Can', 'Burak', 'Murat', 'Serkan', 'Hakan', 'Kemal', 'Onur', 'Kerem', 'Tarık', 'Yusuf', 'İbrahim', 'Oğuz', 'Tolga', 'Umut', 'Kaan', 'Barış'];
const FEMALE_FIRST_NAMES = ['Ayşe', 'Fatma', 'Zeynep', 'Elif', 'Merve', 'Selin', 'Ebru', 'Deniz', 'Büşra', 'Gamze', 'Esra', 'İrem', 'Ceren', 'Derya', 'Seda', 'Aslı', 'Gül', 'Nihan', 'Melis', 'Ece'];
const SURNAME_INITIALS = 'ABCDEFGHKLMNOPRSTUVYZ';
const ADULT_JOBS = ['Yazılımcı', 'Öğretmen', 'Mühendis', 'Muhasebeci', 'Esnaf', 'Mimar', 'Teknisyen', 'Avukat', 'Eczacı', 'Grafiker', 'Bankacı', 'Aşçı', 'Pazarlama Uzmanı', 'Memur'];
const SENIOR_JOBS_M = ['Emekli', 'Emekli Öğretmen', 'Emekli Memur', 'Emekli Mühendis', 'Emekli Teknisyen'];
const SENIOR_JOBS_F = ['Emekli', 'Emekli Öğretmen', 'Emekli Memur', 'Ev Hanımı', 'Emekli Hemşire'];

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
function pickOne(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function jitterNumericLab(valStr, flag) {
  const s = String(valStr || '').trim();
  if (!/^[0-9.,]+$/.test(s)) return s;
  const hasDotThousands = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s);
  const hasCommaDec = s.includes(',');
  const num = Number(s.replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return s;
  const factor = 1 + (Math.random() * 0.10 - 0.05);
  let next = num * factor;
  if (flag === 'high') next = Math.max(num * 0.96, next);
  if (flag === 'low') next = Math.min(num * 1.04, next);
  if (hasCommaDec && !hasDotThousands) {
    const dec = (s.split(',')[1] || '').length;
    return next.toFixed(dec).replace('.', ',');
  }
  const rounded = Math.round(next);
  if (hasDotThousands || rounded >= 1000) {
    return rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  return String(rounded);
}

function generateDynamicCase(base) {
  const c = JSON.parse(JSON.stringify(base));
  const pat = c.patient || { name: 'Hasta', age: 35, sex: 'E', job: 'Memur' };
  const sex = pat.sex === 'K' ? 'K' : 'E';
  const origFirst = String(pat.name || '').split(' ')[0];
  const namePool = (sex === 'K' ? FEMALE_FIRST_NAMES : MALE_FIRST_NAMES).filter(n => n !== origFirst);
  const first = pickOne(namePool.length ? namePool : MALE_FIRST_NAMES);
  const lastIni = SURNAME_INITIALS[Math.floor(Math.random() * SURNAME_INITIALS.length)];
  pat.name = `${first} ${lastIni}.`;

  const origAge = Number(pat.age) || 35;
  if (origAge < 15) {
    pat.age = clamp(origAge + randInt(-2, 2), 4, 14);
    pat.job = pat.age <= 6 ? 'Anaokulu Öğrencisi' : pat.age <= 10 ? 'İlkokul Öğrencisi' : 'Ortaokul Öğrencisi';
  } else if (origAge >= 65) {
    pat.age = clamp(origAge + randInt(-5, 5), 63, 84);
    pat.job = pickOne(sex === 'K' ? SENIOR_JOBS_F : SENIOR_JOBS_M);
  } else {
    pat.age = clamp(origAge + randInt(-6, 6), 19, 63);
    pat.job = pickOne(ADULT_JOBS);
  }
  c.patient = pat;

  const baseHr = Number(c.hr) || 80;
  let newHr = baseHr + randInt(-4, 4);
  if (baseHr > 100) newHr = clamp(newHr, 102, 165);
  else if (baseHr < 60) newHr = clamp(newHr, 38, 58);
  else newHr = clamp(newHr, 62, 96);
  c.hr = newHr;

  if (Array.isArray(c.vitals)) {
    c.vitals = c.vitals.map(v => {
      const nv = { ...v };
      if (nv.label === 'Nabız') {
        nv.value = String(newHr);
      } else if (nv.label === 'Tansiyon') {
        const parts = String(nv.value || '120/80').split('/');
        if (parts.length === 2) {
          let sys = Number(parts[0]) || 120;
          let dia = Number(parts[1]) || 80;
          sys += randInt(-6, 6);
          dia += randInt(-4, 4);
          if (nv.flag === 'high') { sys = clamp(sys, 142, 210); dia = clamp(dia, 88, 120); }
          else if (nv.flag === 'low') { sys = clamp(sys, 74, 96); dia = clamp(dia, 45, 64); }
          else { sys = clamp(sys, 106, 128); dia = clamp(dia, 66, 82); }
          nv.value = `${sys}/${dia}`;
        }
      } else if (nv.label === 'Solunum') {
        let rr = (Number(nv.value) || 16) + randInt(-2, 2);
        rr = nv.flag === 'high' ? clamp(rr, 22, 34) : nv.flag === 'low' ? clamp(rr, 8, 11) : clamp(rr, 13, 18);
        nv.value = String(rr);
      } else if (nv.label === 'Ateş') {
        let tmp = Number(String(nv.value || '36,6').replace(',', '.')) || 36.6;
        tmp += (randInt(-2, 2) * 0.1);
        tmp = nv.flag === 'high' ? clamp(tmp, 37.6, 39.8) : nv.flag === 'low' ? clamp(tmp, 35.0, 35.8) : clamp(tmp, 36.2, 36.9);
        nv.value = tmp.toFixed(1).replace('.', ',');
      } else if (nv.label === 'SpO₂') {
        let spo = (Number(nv.value) || 98) + randInt(-1, 1);
        spo = nv.flag === 'low' ? clamp(spo, 82, 92) : clamp(spo, 96, 99);
        nv.value = String(spo);
      }
      return nv;
    });
  }

  if (c.labs && typeof c.labs === 'object') {
    for (const [k, raw] of Object.entries(c.labs)) {
      if (Array.isArray(raw) && raw[0] !== undefined) {
        c.labs[k] = [jitterNumericLab(raw[0], raw[1]), ...raw.slice(1)];
      }
    }
  }
  return c;
}

// Branş nöbeti: bot maçında vakalar tek bir branştan gelir. Branş, tanının daraltma
// zincirindeki ilk basamaktan (sendromik kategori) bulunur.
export const BRANCHES = [
  { id: "kardiyo", re: /kardiy/i },
  { id: "solunum", re: /solunum/i },
  { id: "endokrin", re: /endokrin/i },
  { id: "gis", re: /gastro/i },
  { id: "renal", re: /renal/i },
  { id: "noro", re: /nöro/i },
  { id: "hemato", re: /hemato/i },
];
export function caseBranchId(c) {
  const step1 = (leafFunnelPath.get(parseAnswerIds(c)[0]) || [])[0] || "";
  const b = BRANCHES.find((x) => x.re.test(step1));
  return b ? b.id : null;
}

export function pickCases(n, excludeKeys = new Set(), branch = null) {
  const inBranch = branch ? CASES.filter((c) => caseBranchId(c) === branch) : [];
  const POOL = inBranch.length ? inBranch : CASES;
  const shuffle = arr => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const primaryKey = c => parseAnswerIds(c)[0] || c.id;
  const fresh = shuffle(POOL.filter(c => !excludeKeys.has(primaryKey(c))));
  const fallback = shuffle(POOL.filter(c => excludeKeys.has(primaryKey(c))));
  const picked = [];
  const usedKeys = new Set();
  for (const c of [...fresh, ...fallback]) {
    if (picked.length >= n) break;
    const k = primaryKey(c);
    if (usedKeys.has(k)) continue;
    usedKeys.add(k);
    picked.push(generateDynamicCase(c));
  }
  // Küçük bir branşta farklı tanı sayısı yetmezse aynı tanının başka vakasıyla tamamla.
  if (picked.length < n && inBranch.length) {
    const usedIds = new Set(picked.map((c) => c.id));
    for (const c of [...fresh, ...fallback]) {
      if (picked.length >= n) break;
      if (usedIds.has(c.id)) continue;
      usedIds.add(c.id);
      picked.push(generateDynamicCase(c));
    }
  }
  return picked;
}

function parseAnswerIds(c) {
  if (!c) return [];
  const raw = Array.isArray(c.answers) && c.answers.length ? c.answers : c.answer;
  if (Array.isArray(raw)) return raw.map(x => String(x).trim()).filter(Boolean);
  return String(raw || '').split(',').map(x => x.trim()).filter(Boolean);
}

function makeFirstTreatment(c) {
  const ansIds = parseAnswerIds(c);
  const label = ansIds.map(id => diagLabelMap.get(id) || id).join(' + ') || 'Acil stabilizasyon';
  const custom = c.firstTx;
  if (custom && Array.isArray(custom.options) && custom.options.length) return custom;
  const correctOpt = `Monitörizasyon, damar yolu + ${label} için hedefe yönelik ilk acil yaklaşım`;
  const distractors = [
    'Sadece oral analjezik verip ayaktan taburcu etmek',
    'Vital ve tetkik beklemeden doğrudan yüksek doz sedasyon uygulamak',
    'Acil değerlendirme yapmadan 24 saat gözlem altına almak'
  ];
  const options = [correctOpt, ...distractors];
  const idx = Math.floor(Math.random() * options.length);
  [options[0], options[idx]] = [options[idx], options[0]];
  return {
    prompt: `${patientLabel(c)} hastasında ilk acil müdahalen ne olur?`,
    options,
    correctIdx: idx,
    explain: c.explanation || `${label} olgusunda erken stabilizasyon ve hedefe yönelik acil tedavi önceliklidir.`
  };
}

function findQuestionMeta(qId) {
  for (const g of catalog.history || []) {
    const q = (g.questions || []).find(x => x.id === qId);
    if (q) return q;
  }
  return null;
}

function findExamRow(eId) {
  for (const sec of catalog.exam || []) {
    const r = (sec.rows || []).find(x => x.id === eId);
    if (r) return r;
  }
  return null;
}

function findLabMeta(lId) {
  for (const g of catalog.labs || []) {
    const it = (g.tests || g.items || []).find(x => x.id === lId);
    if (it) return it;
  }
  return null;
}

function buildSeniorHint(c, p, topic) {
  const mainId = parseAnswerIds(c)[0] || '';
  const ansLabel = diagLabelMap.get(mainId) || mainId;
  const pathSteps = leafFunnelPath.get(mainId) || [];
  const sys = pathSteps[0] || 'Klinik';
  if (topic === 'test') {
    const labKeys = Object.keys(c.labs || {}).filter(k => !p.ordered.includes(k));
    if (labKeys.length) {
      const m = findLabMeta(labKeys[0]);
      return `Bu hastada özellikle "${m ? m.label : labKeys[0]}" tetkikini istemek ayırıcı tanıyı hızla netleştirecektir.`;
    }
    return `Elindeki bulguları ${sys} başlığı altında birleştirip temel belirteçlere odaklan.`;
  }
  if (topic === 'redflag') {
    return `${patientLabel(c)} (${c.complaint}) için acil kırmızı bayraklar: hemodinamik instabilite, ani bilinç/solunum bozulması ve ${sys} acilleri.`;
  }
  return `Ön planda ${sys} kaynaklı bir tablo (${pathSteps[1] || ansLabel}) düşünülmeli; bulguları bu yönde daralt.`;
}

function budgetOf(p) {
  const used = p.units;
  const over = Math.max(0, used - FREE_UNITS);
  return {
    used,
    free: FREE_UNITS,
    left: Math.max(0, FREE_UNITS - used),
    over,
    penalty: over * PENALTY_PER_UNIT + (p.seniorPenalty || 0)
  };
}

function buildPracticeQuestion() {
  const pool = CASES.filter(c => parseAnswerIds(c).some(id => diagLabelMap.has(id)));
  const rawCase = pool[Math.floor(Math.random() * pool.length)] || CASES[0];
  const c = generateDynamicCase(rawCase);
  const mainId = parseAnswerIds(c)[0];
  const correctLabel = diagLabelMap.get(mainId) || mainId;
  const otherLabels = [...diagLabelMap.values()].filter(l => l !== correctLabel);
  for (let i = otherLabels.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [otherLabels[i], otherLabels[j]] = [otherLabels[j], otherLabels[i]];
  }
  const options = [correctLabel, ...otherLabels.slice(0, 3)];
  const correctIdx = Math.floor(Math.random() * options.length);
  [options[0], options[correctIdx]] = [options[correctIdx], options[0]];
  const vitals = (c.vitals || []).map(v => `${v.label}: ${v.value}${v.unit ? ' ' + v.unit : ''}`).join(' · ');
  const pat = c.patient && typeof c.patient === 'object'
    ? `${c.patient.name} (${c.patient.age}y, ${c.patient.sex === 'K' ? 'Kadın' : 'Erkek'} · ${c.patient.job || ''})`
    : String(c.patient || 'Hasta');
  return {
    who: pat,
    complaint: c.complaint,
    vitals,
    options,
    correctIdx,
    explanation: c.explanation || ''
  };
}
/* ------------------------------------------------------------------ public shapes */
export function publicUser(u) {
  const activePrem = isPrem(u);
  const tierNum = Number(u.premiumTier);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    google: !!u.google,
    avatar: u.avatar || null,
    isPremium: activePrem,
    premiumTier: activePrem ? (tierNum === 1 || tierNum === 2 || tierNum === 3 ? tierNum : 3) : 0,
    usedFreeTrial: !!u.usedFreeTrial,
    stats: u.stats || null,
  };
}

export function helloPayload(online, leaderboard) {
  return {
    t: "hello",
    online,
    leaderboard,
    rounds: ROUNDS,
    caseCount: CASES.length,
    branchCount: BRANCHES.length,
    roundMs: ROUND_MS,
    freeUnits: FREE_UNITS,
    penaltyPerUnit: PENALTY_PER_UNIT,
    maxHearts: MAX_HEARTS,
    heartRefillMs: HEART_REFILL_MS,
    heartRefillLongMs: HEART_REFILL_LONG_MS,
    tree: catalog.diagnoses || [],
    funnel: FUNNEL_TREE,
    demo: demoCasePayload(),
  };
}

export const ACCOUNT_TYPES = new Set([
  "auth", "logout", "profile", "updateAvatar", "activatePremium",
  "refillHeart", "practiceQuestion", "claimQuestReward", "statEvent", "lb",
]);
export const LOBBY_TYPES = new Set(["play", "cancel", "playBot", "createRoom", "joinRoom", "cancelRoom"]);
export const MATCH_TYPES = new Set(["ask", "exam", "order", "seniorConsult", "select", "submit", "ready", "leave"]);

export { cleanNick, syncHearts, getPremTier, buildPracticeQuestion, loseHeart, ensureStats };

/* ------------------------------------------------------------------ account messages */
// Returns the messages to send straight back to the caller. `u` is mutated and flagged dirty.
export function handleAccountMessage(u, m, leaderboard) {
  const out = [];
  switch (m.t) {
    case "auth":
      out.push({ t: "auth", ok: true, user: { ...publicUser(u), stats: syncHearts(u) } });
      break;
    case "logout":
      break;
    case "profile":
      out.push({ t: "profile", user: publicUser(u), stats: syncHearts(u) });
      break;
    case "updateAvatar":
      if (typeof m.avatar === "string" && m.avatar.length < 350000) {
        u.avatar = m.avatar;
        u.__dirty = true;
        out.push({ t: "profile", user: publicUser(u), stats: syncHearts(u) });
      }
      break;
    case "activatePremium": {
      if (m.cancel) {
        u.premiumUntil = 0;
        u.premiumTier = 0;
        const s = syncHearts(u);
        s.premiumRefillsLeft = 0;
        s.premiumRefillsMax = 0;
        if (s.hearts < s.maxHearts) {
          const iv = getRefillInterval(s.hearts, s.maxHearts, 0);
          s.refillMs = iv;
          s.nextHeartAt = Date.now() + iv;
        }
        u.__dirty = true;
        out.push({ t: "profile", user: publicUser(u), stats: s });
        out.push({ t: "heartsUpdated", user: publicUser(u), stats: s });
      } else {
        const reqTier = [1, 2, 3].includes(Number(m.tier)) ? Number(m.tier) : 3;
        const tCfg = PREMIUM_TIERS[reqTier];
        u.usedFreeTrial = true;
        u.premiumTier = reqTier;
        u.premiumUntil = Date.now() + MONTH_MS;
        const s = syncHearts(u);
        s.premiumRefillsMax = tCfg.refills;
        s.premiumRefillsLeft = tCfg.refills;
        s.premiumRefillMonth = new Date().toISOString().slice(0, 7);
        if (s.hearts < s.maxHearts) {
          const iv = getRefillInterval(s.hearts, s.maxHearts, reqTier);
          s.refillMs = iv;
          s.nextHeartAt = Math.min(s.nextHeartAt || Date.now() + iv, Date.now() + iv);
        }
        u.__dirty = true;
        out.push({ t: "profile", user: publicUser(u), stats: s });
        out.push({
          t: "heartsUpdated",
          user: publicUser(u),
          stats: s,
          msg: `${tCfg.name} (${tCfg.price}/ay) aktif! Aylık ${tCfg.refills}× can fulleme ve ${tCfg.speedMul}× hız tanımlandı.`,
        });
      }
      break;
    }
    case "refillHeart": {
      const s = syncHearts(u);
      if (m.mode === "premiumRefill" || m.full || m.all) {
        const pTier = getPremTier(u);
        if (pTier > 0 && (s.premiumRefillsLeft || 0) > 0) {
          const maxR = s.premiumRefillsMax || PREMIUM_TIERS[pTier].refills;
          s.premiumRefillsLeft -= 1;
          gainHeart(u, true);
          out.push({
            t: "heartsUpdated",
            user: publicUser(u),
            stats: s,
            msg: `Canların tamamen yenilendi! (Kalan hak: ${s.premiumRefillsLeft}/${maxR})`,
          });
        }
      } else {
        gainHeart(u, false);
        out.push({ t: "heartsUpdated", user: publicUser(u), stats: s });
      }
      break;
    }
    case "practiceQuestion":
      out.push({ t: "practiceQuestion", q: buildPracticeQuestion() });
      break;
    case "claimQuestReward":
      if (typeof m.questId === "string") {
        const s = syncHearts(u);
        const today = new Date().toISOString().slice(0, 10);
        if (!s.claimedQuests || typeof s.claimedQuests !== "object") s.claimedQuests = {};
        const dayList = Array.isArray(s.claimedQuests[today]) ? s.claimedQuests[today] : [];
        if (!dayList.includes(m.questId)) {
          dayList.push(m.questId);
          // keep only today's list so the stored stats do not grow without bound
          s.claimedQuests = { [today]: dayList };
          const bonusXp = Math.max(0, Math.min(500, Number(m.xp) || 0));
          s.xp = (s.xp || 0) + bonusXp;
          s.totalPoints = (s.totalPoints || 0) + bonusXp;
          if (m.heart) gainHeart(u, false);
          u.__dirty = true;
          out.push({ t: "profile", user: publicUser(u), stats: s });
          out.push({ t: "heartsUpdated", user: publicUser(u), stats: s });
        }
      }
      break;
    case "statEvent":
      if (m.kind === "auscultate" || m.kind === "viewImaging") {
        const s = ensureStats(u);
        if (m.kind === "auscultate") s.auscultateCount += 1;
        else s.pacsViewCount += 1;
        u.__dirty = true;
        const newly = unlockAchievements(u);
        if (newly.length) out.push({ t: "achievementUnlocked", newAchievements: newly, stats: s });
      }
      break;
    case "lb":
      out.push({ t: "lb", leaderboard });
      break;
  }
  return out;
}

/* ------------------------------------------------------------------ match state */
function push(p, m) {
  if (!p || p.isBot) return;
  p.seq += 1;
  p.outbox.push({ s: p.seq, m });
}

function newPlayer(o, now) {
  return {
    uid: o.uid || null,
    name: o.name,
    isBot: !!o.isBot,
    botLevel: o.botLevel || null,
    tier: o.tier || 0,
    score: 0,
    units: 0,
    asked: [],
    examined: [],
    ordered: [],
    seniorPenalty: 0,
    seniorUsed: false,
    submitted: false,
    submitData: null,
    draftSelect: null,
    readyNext: false,
    pendingLabs: [],
    botSubmitAt: 0,
    outbox: [],
    seq: 0,
    lastSeen: now,
  };
}

const BOT_NAMES = { stajyer: "Stajyer Bot", asistan: "Asistan Bot", uzman: "Uzman Bot" };

// c1 / c2: { uid, name, tier, recentCaseKeys }. c2 null = bot match.
export function createMatch(c1, c2, ranked, botLevel, now, branch = null) {
  const exclude = new Set([...(c1.recentCaseKeys || []), ...((c2 && c2.recentCaseKeys) || [])]);
  const branchId = !c2 && BRANCHES.some((b) => b.id === branch) ? branch : null;
  const cases = pickCases(ROUNDS, exclude, branchId);
  const pickedKeys = cases.map((c) => parseAnswerIds(c)[0] || c.id);
  const level = BOT_NAMES[botLevel] ? botLevel : "asistan";
  const p1 = newPlayer({ uid: c1.uid, name: c1.name || "Doktor", tier: c1.tier }, now);
  const p2 = c2
    ? newPlayer({ uid: c2.uid, name: c2.name || "Rakip", tier: c2.tier }, now)
    : newPlayer({ name: BOT_NAMES[level], isBot: true, botLevel: level }, now);
  const match = {
    players: [p1, p2],
    cases,
    round: 0,
    ranked: !!ranked,
    branch: branchId,
    finished: false,
    phase: "starting",
    startAt: now + 1800,
    roundStart: 0,
    endedRound: false,
    firstTx: null,
  };
  push(p1, { t: "match", branch: branchId, opponent: { name: p2.name, isBot: p2.isBot, isPremium: p2.tier > 0, premiumTier: p2.tier } });
  push(p2, { t: "match", opponent: { name: p1.name, isBot: false, isPremium: p1.tier > 0, premiumTier: p1.tier } });
  return { match, pickedKeys };
}

function sendRound(match, now) {
  const idx = match.round;
  const c = match.cases[idx];
  const publicCase = {
    id: c.id,
    patient: c.patient,
    informant: c.informant || "hasta",
    complaint: c.complaint,
    look: c.look || {},
    hr: c.hr || 80,
    vitals: Array.isArray(c.vitals) ? c.vitals : [],
  };
  match.roundStart = now;
  match.firstTx = makeFirstTreatment(c);
  match.endedRound = false;
  match.phase = "round";

  for (const p of match.players) {
    p.asked = [];
    p.examined = [];
    p.ordered = [];
    p.units = 0;
    p.seniorPenalty = 0;
    p.seniorUsed = false;
    p.submitted = false;
    p.submitData = null;
    p.draftSelect = null;
    p.readyNext = false;
    p.pendingLabs = [];
    p.botSubmitAt = 0;

    if (!p.isBot) {
      const opp = match.players.find((x) => x !== p);
      push(p, {
        t: "round",
        n: idx + 1,
        total: match.cases.length,
        case: publicCase,
        catalog: CATALOG_MARK,
        firstTreatment: { prompt: match.firstTx.prompt, options: match.firstTx.options },
        budget: budgetOf(p),
        roundMs: ROUND_MS,
        endsIn: ROUND_MS,
        scores: { you: p.score, opp: opp.score },
      });
    } else {
      const delayByLvl = { stajyer: 0.75, asistan: 0.5, uzman: 0.3 };
      const ratio = delayByLvl[p.botLevel] || 0.5;
      const wait = Math.max(6000, Math.min(ROUND_MS - 3000, Math.floor(BOT_SPREAD_MS * ratio * (0.7 + Math.random() * 0.5))));
      p.botSubmitAt = now + wait;
    }
  }
}

function botSubmit(match, bot, c) {
  const accChance = { stajyer: 0.55, asistan: 0.78, uzman: 0.92 }[bot.botLevel] || 0.75;
  const right = Math.random() < accChance;
  const ansIds = parseAnswerIds(c);
  const allIds = [...diagLabelMap.keys()];
  const wrongId = allIds.find((id) => !ansIds.includes(id)) || ansIds[0];
  bot.units = FREE_UNITS - Math.floor(Math.random() * 3);
  bot.submitted = true;
  bot.submitData = {
    ids: right ? ansIds : [wrongId],
    txIdx: right ? match.firstTx.correctIdx : 0,
    at: bot.botSubmitAt,
  };
  push(match.players.find((x) => !x.isBot), { t: "opp" });
}

function buildLabResult(c, id, label) {
  const meta = findLabMeta(id) || { id, label: id, cost: 1, waitSec: 3, unit: "", ref: "", normal: "Normal" };
  const pat = c.patient || {};
  const vKey = pat.age < 15 ? "child" : pat.sex === "E" ? "E" : "";
  const variant = meta.v && vKey && meta.v[vKey] ? meta.v[vKey] : null;
  const ref = (variant && variant.ref) || meta.ref || "";
  const normalVal = (variant && variant.normal) || meta.normal || "Normal";
  const rawLab = c.labs && c.labs[id];
  let val = normalVal;
  let flag = "normal";
  let st = false;
  if (Array.isArray(rawLab)) {
    val = rawLab[0] !== undefined ? rawLab[0] : normalVal;
    flag = rawLab[1] || "normal";
    st = rawLab[2] === "st" || (id === "ekg" && /st\s*(yüksel|elevasyon)/i.test(String(val)));
  } else if (rawLab && typeof rawLab === "object") {
    val = rawLab.value !== undefined ? rawLab.value : normalVal;
    flag = rawLab.flag || "normal";
    st = !!rawLab.st;
  } else if (rawLab !== undefined) {
    val = String(rawLab);
  }
  return { id, label: label || meta.label, value: val, unit: (rawLab && rawLab.unit) || meta.unit || "", ref, flag, st };
}

// Scores one player's round. Exported so the rules can be tested on their own.
export function scoreSubmission({ selected, correctList, elapsedMs, txRight, units, seniorPenalty }) {
  const correctSet = new Set(correctList);
  const right = selected.filter((id) => correctSet.has(id)).length;
  const wrong = selected.filter((id) => !correctSet.has(id)).length;
  const accuracy = selected.length
    ? Math.max(0, Math.round((right / Math.max(correctSet.size, selected.length)) * 100) - wrong * 15)
    : 0;
  const speedBonus = accuracy >= 50 ? Math.max(0, Math.round((1 - elapsedMs / ROUND_MS) * 25)) : 0;
  const txBonus = txRight ? 15 : 0;
  const penalty = Math.max(0, units - FREE_UNITS) * PENALTY_PER_UNIT + (seniorPenalty || 0);
  return {
    right,
    wrong,
    accuracy,
    speedBonus,
    txBonus,
    penalty,
    delta: accuracy + speedBonus + txBonus - penalty,
    heartLost: accuracy < 50,
    isPerfect: wrong === 0 && right >= correctSet.size,
  };
}

// Maç sonu özeti için: oyuncunun bu vakada ne istediği ve bunların kaçının vakaya özgü
// bulgu verdiği. Vakada yazmayan her şey katalogdaki normal cevapla geldiği için
// "bulgu veren" = vakanın kendi history / exam / labs anahtarları.
export function caseReview(c, p, elapsedMs) {
  const part = (list, spec, extra = []) => {
    const keys = new Set([...Object.keys(spec || {}), ...extra]);
    return { n: list.length, hit: list.filter((id) => keys.has(id)).length };
  };
  const labKeys = Object.keys(c.labs || {});
  const missed = labKeys
    .filter((k) => !p.ordered.includes(k))
    .map((k) => {
      const meta = findLabMeta(k);
      return meta ? meta.label : k;
    });
  return {
    secs: Math.round(elapsedMs / 1000),
    asked: part(p.asked || [], c.history),
    examined: part(p.examined || [], c.exam, ["vt_tansiyon", "vt_ates"]),
    tests: part(p.ordered || [], c.labs),
    missedTests: missed.slice(0, 4),
    missedMore: Math.max(0, missed.length - 4),
  };
}

// ctx: { getUser(uid) -> user object or null, lb: [] }
async function resolveRound(match, now, ctx) {
  if (match.endedRound) return;
  match.endedRound = true;
  match.phase = "result";
  const c = match.cases[match.round];
  const correctList = parseAnswerIds(c);

  const playerResults = [];
  for (const p of match.players) {
    p.pendingLabs = [];
    const sub = p.submitData || p.draftSelect || { ids: [], texts: [], txIdx: null, at: match.roundStart + ROUND_MS };
    const selectedSet = new Set(sub.ids || []);
    for (const txt of sub.texts || []) {
      const matched = fuzzyMatcher.matchSingleText(txt, correctList);
      if (matched) selectedSet.add(matched);
    }
    const selected = [...selectedSet];
    const elapsedMs = Math.max(1000, (sub.at || now) - match.roundStart);
    const txRight = sub.txIdx !== null && sub.txIdx !== undefined && sub.txIdx === match.firstTx.correctIdx;
    const sc = scoreSubmission({ selected, correctList, elapsedMs, txRight, units: p.units, seniorPenalty: p.seniorPenalty });
    const { right, wrong, accuracy, delta, heartLost, isPerfect } = sc;
    p.score += delta;

    let statsOut = null;
    const u = !p.isBot && p.uid ? await ctx.getUser(p.uid) : null;
    if (u) {
      if (heartLost) loseHeart(u);
      const s = syncHearts(u);
      const uTier = getPremTier(u);
      const xpMul = uTier > 0 ? 1 + (PREMIUM_TIERS[uTier].xpBonus || 0) : 1;
      const careerGain = delta > 0 ? Math.round(delta * xpMul) : 0;
      s.xp = Math.max(0, (s.xp || 0) + careerGain);
      s.totalPoints = Math.max(0, (s.totalPoints || 0) + careerGain);
      s.totalRounds = (s.totalRounds || 0) + 1;
      s.totalUnits = (s.totalUnits || 0) + p.units;
      s.labOrderCount = (s.labOrderCount || 0) + p.ordered.length;
      if (isPerfect) {
        s.perfectRounds = (s.perfectRounds || 0) + 1;
        s.perfectStreak = (s.perfectStreak || 0) + 1;
        if (elapsedMs < 45000) s.fastPerfectCount = (s.fastPerfectCount || 0) + 1;
        if (!p.seniorUsed) s.noHintPerfectCount = (s.noHintPerfectCount || 0) + 1;
        const fPath = (leafFunnelPath.get(correctList[0]) || [])[0] || "";
        if (/kardiy/i.test(fPath)) s.systemPerfects.cardio = (s.systemPerfects.cardio || 0) + 1;
        else if (/nöro|noro/i.test(fPath)) s.systemPerfects.neuro = (s.systemPerfects.neuro || 0) + 1;
        else if (/solunum/i.test(fPath)) s.systemPerfects.pulmo = (s.systemPerfects.pulmo || 0) + 1;
        else if (/enfeks|infeks/i.test(fPath)) s.systemPerfects.infect = (s.systemPerfects.infect || 0) + 1;
      } else {
        s.perfectStreak = 0;
      }
      if (txRight) s.txCorrectCount = (s.txCorrectCount || 0) + 1;
      if (heartLost && correctList[0]) s.errorStats[correctList[0]] = (s.errorStats[correctList[0]] || 0) + 1;
      const newly = unlockAchievements(u, {
        accuracy: isPerfect ? 100 : accuracy,
        elapsedMs,
        units: p.units,
        pediatricPerfect: isPerfect && c.patient && c.patient.age < 15,
        multiPerfect: isPerfect && correctList.length >= 2,
        fullExamPerfect: isPerfect && p.examined.length >= 4,
      });
      u.__dirty = true;
      statsOut = s;
      if (newly.length) push(p, { t: "achievementUnlocked", newAchievements: newly, stats: s });
    }

    playerResults.push({
      p, u, selected, right, wrong, accuracy,
      bonus: sc.speedBonus, txBonus: sc.txBonus, txRight, txIdx: sub.txIdx,
      penalty: sc.penalty, units: p.units, delta, heartLost, statsOut,
      used: { asked: p.asked.length, examined: p.examined.length, tests: p.ordered.length },
      review: caseReview(c, p, elapsedMs),
    });
  }

  const paths = correctList.map((id) => diagLabelMap.get(id) || id);
  const funnelPaths = correctList.map((id) => leafFunnelPath.get(id)).filter(Boolean);
  const title = paths.join(" / ");

  for (const r of playerResults) {
    if (r.p.isBot) continue;
    const oppRes = playerResults.find((x) => x !== r);
    const rTier = r.u ? getPremTier(r.u) : 0;
    const canSeeTus = rTier > 0 && !!(PREMIUM_TIERS[rTier] && PREMIUM_TIERS[rTier].tus);
    const txResult = {
      correctText: match.firstTx.options[match.firstTx.correctIdx],
      youRight: r.txRight,
      youPicked: r.txIdx !== null && r.txIdx !== undefined && match.firstTx.options[r.txIdx] ? match.firstTx.options[r.txIdx] : "",
      explain: match.firstTx.explain,
    };
    push(r.p, {
      t: "result",
      n: match.round + 1,
      total: match.cases.length,
      title,
      paths,
      funnelPaths,
      correct: correctList,
      explanation: c.explanation || "",
      txResult,
      tusPearl: canSeeTus
        ? c.tusPearl || `TUS Spot: ${title} tanısında ilk basamak klinik değerlendirme ve erken müdahale hayat kurtarıcıdır.`
        : "",
      tusPearlLocked: !canSeeTus,
      stats: r.statsOut,
      you: {
        name: r.p.name, selected: r.selected, right: r.right, wrong: r.wrong, accuracy: r.accuracy,
        bonus: r.bonus, txBonus: r.txBonus, penalty: r.penalty, units: r.units, delta: r.delta,
        heartLost: r.heartLost, used: r.used, review: r.review,
      },
      opp: {
        name: oppRes.p.name, title, selected: oppRes.selected, right: oppRes.right, wrong: oppRes.wrong,
        accuracy: oppRes.accuracy, bonus: oppRes.bonus, txBonus: oppRes.txBonus, penalty: oppRes.penalty,
        units: oppRes.units, delta: oppRes.delta, secs: oppRes.review.secs,
      },
    });
  }
}

async function finishMatch(match, ctx) {
  if (match.finished) return;
  match.finished = true;
  match.phase = "finished";
  for (const p of match.players) {
    if (p.isBot) continue;
    const opp = match.players.find((x) => x !== p);
    const outcome = p.score > opp.score ? "win" : p.score < opp.score ? "lose" : "draw";
    let statsOut = null;
    const u = p.uid ? await ctx.getUser(p.uid) : null;
    if (u) {
      const s = syncHearts(u);
      s.games = (s.games || 0) + 1;
      s.gamesPlayed = (s.gamesPlayed || 0) + 1;
      if (outcome === "win") s.wins = (s.wins || 0) + 1;
      const today = new Date().toISOString().slice(0, 10);
      if (!s.activeDays.includes(today)) s.activeDays.push(today);
      if (s.activeDays.length > 30) s.activeDays = s.activeDays.slice(-30);
      if (s.lastPlayDay !== today) {
        const yest = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        s.streak = s.lastPlayDay === yest ? (s.streak || 0) + 1 : 1;
        s.bestStreak = Math.max(s.bestStreak || 0, s.streak);
        s.lastPlayDay = today;
      }
      const newly = unlockAchievements(u, { won: outcome === "win", botWin: outcome === "win" && opp.isBot });
      u.__dirty = true;
      statsOut = s;
      if (newly.length) push(p, { t: "achievementUnlocked", newAchievements: newly, stats: s });
    }
    if (match.ranked) {
      ctx.lb.push({ name: p.name, score: Math.max(0, p.score), won: outcome === "win", tier: u ? getPremTier(u) : 0 });
    }
    const oppU = !opp.isBot && opp.uid ? await ctx.getUser(opp.uid) : null;
    const oppTier = oppU ? getPremTier(oppU) : 0;
    push(p, {
      t: "end",
      outcome,
      you: p.score,
      opp: opp.score,
      oppName: opp.name,
      oppPremium: oppTier > 0,
      oppPremiumTier: oppTier,
      ranked: match.ranked,
      leaderboard: LB_MARK,
      stats: statsOut,
    });
  }
}

function abandon(match, leaver) {
  match.finished = true;
  match.phase = "finished";
  const opp = match.players.find((x) => x !== leaver);
  push(opp, { t: "opp_left" });
}

// A player's connection is gone (page reloaded or closed): same as the old socket "close".
export function abandonMatch(match, uid) {
  if (match.finished) return false;
  const p = match.players.find((x) => x.uid === uid);
  if (!p) return false;
  abandon(match, p);
  return true;
}

// Runs everything that used to be a server timer: round start, bot answer, delayed lab
// results, round timeout and dropped players. Called on every poll from either player.
export async function tick(match, now, ctx) {
  if (match.finished) return;
  for (const p of match.players) {
    if (!p.isBot && now - p.lastSeen > DISCONNECT_MS) {
      abandon(match, p);
      return;
    }
  }
  if (match.phase === "starting" && now >= match.startAt) sendRound(match, now);
  if (match.phase === "round" && !match.endedRound) {
    const c = match.cases[match.round];
    for (const p of match.players) {
      if (p.isBot) {
        if (!p.submitted && p.botSubmitAt && now >= p.botSubmitAt) botSubmit(match, p, c);
        continue;
      }
      const due = p.pendingLabs.filter((x) => x.readyAt <= now);
      if (due.length) {
        p.pendingLabs = p.pendingLabs.filter((x) => x.readyAt > now);
        for (const item of due) push(p, { t: "labs", items: [buildLabResult(c, item.id, item.label)], budget: budgetOf(p) });
      }
    }
    if (match.players.every((x) => x.submitted) || now >= match.roundStart + ROUND_MS) {
      await resolveRound(match, now, ctx);
    }
  }
}

// One in-match message from player `p`. Returns { direct: [...], detach: boolean }.
export async function handleMatchMessage(match, p, m, now, ctx) {
  const res = { direct: [], detach: false };
  const inRound = !match.finished && match.phase === "round" && !match.endedRound;
  const c = match.cases[match.round];

  switch (m.t) {
    case "ask": {
      if (!inRound || p.submitted || !m.q) break;
      const qMeta = findQuestionMeta(m.q);
      const cost = qMeta ? qMeta.cost || 1 : 1;
      if (!p.asked.includes(m.q)) {
        p.units += cost;
        p.asked.push(String(m.q));
      }
      const text = (c.history && c.history[m.q]) || (qMeta && qMeta.normal) || "Hasta bu konuda ek özellik belirtmiyor.";
      push(p, { t: "answer", q: m.q, text, cost, budget: budgetOf(p) });
      break;
    }
    case "exam": {
      const reqIds = (Array.isArray(m.rows) ? m.rows : m.id ? [m.id] : []).slice(0, 60);
      if (!inRound || p.submitted || !reqIds.length) break;
      const items = [];
      for (const rId of reqIds) {
        const row = findExamRow(rId);
        let text = "";
        if (rId === "vt_tansiyon" || rId === "vt_ates") {
          const wantLabel = rId === "vt_tansiyon" ? "Tansiyon" : "Ateş";
          const v = (c.vitals || []).find((x) => x.label === wantLabel);
          text = v ? `${v.label}: ${v.value}${v.unit ? " " + v.unit : ""}` : (row && row.normal) || "Normal sınırlarda.";
        } else {
          text = (c.exam && c.exam[rId]) || (row && row.normal) || "Doğal muayene bulguları.";
        }
        if (!p.examined.includes(rId)) {
          p.units += row && row.cost ? row.cost : 1;
          p.examined.push(String(rId));
        }
        items.push({ id: rId, text });
      }
      push(p, { t: "findings", items, budget: budgetOf(p) });
      break;
    }
    case "order": {
      const reqTests = (Array.isArray(m.tests) ? m.tests : Array.isArray(m.ids) ? m.ids : []).slice(0, 60);
      if (!inRound || p.submitted || !reqTests.length) break;
      const pending = [];
      for (const id of reqTests) {
        if (p.ordered.includes(id)) continue;
        const meta = findLabMeta(id) || { id, label: id, cost: 1, waitSec: 3 };
        const waitSec = meta.waitSec !== undefined ? Number(meta.waitSec) : 6;
        const waitMs = Math.max(0, Math.min(8000, waitSec * 1000));
        p.units += meta.cost || 1;
        p.ordered.push(String(id));
        pending.push({ id, label: meta.label, waitMs, readyAt: now + waitMs });
      }
      if (!pending.length) break;
      const immediate = pending.filter((x) => x.waitMs === 0);
      const delayed = pending.filter((x) => x.waitMs > 0);
      if (delayed.length) {
        push(p, { t: "labsPending", items: delayed, budget: budgetOf(p) });
        for (const x of delayed) p.pendingLabs.push({ id: x.id, label: x.label, readyAt: x.readyAt });
      }
      if (immediate.length) {
        push(p, { t: "labs", items: immediate.map((x) => buildLabResult(c, x.id, x.label)), budget: budgetOf(p) });
      }
      break;
    }
    case "seniorConsult": {
      if (!inRound || p.submitted || p.seniorUsed) break;
      if (p.asked.length + p.examined.length + p.ordered.length < 1) {
        push(p, { t: "error", msg: "Kıdemli asistana danışmadan önce en az 1 anamnez, muayene veya tetkik bulgusu topla." });
        break;
      }
      p.seniorUsed = true;
      p.seniorPenalty = (p.seniorPenalty || 0) + 7;
      push(p, { t: "seniorConsult", hint: buildSeniorHint(c, p, m.topic), budget: budgetOf(p) });
      break;
    }
    case "select":
    case "submit": {
      if (!inRound || p.submitted) break;
      const data = {
        ids: Array.isArray(m.ids) ? m.ids.slice(0, 40).map(String) : [],
        texts: Array.isArray(m.texts) ? m.texts.slice(0, 20).map((x) => String(x).slice(0, 200)) : [],
        txIdx: typeof m.txIdx === "number" ? m.txIdx : null,
        at: now,
      };
      if (m.t === "select") {
        p.draftSelect = data;
        break;
      }
      p.submitted = true;
      p.submitData = data;
      push(match.players.find((x) => x !== p), { t: "opp" });
      break;
    }
    case "ready": {
      if (match.finished || match.phase !== "result") break;
      p.readyNext = true;
      const opp = match.players.find((x) => x !== p);
      if (opp && opp.isBot) opp.readyNext = true;
      if (match.players.every((x) => x.readyNext)) {
        match.round += 1;
        if (match.round >= match.cases.length) await finishMatch(match, ctx);
        else sendRound(match, now);
      }
      break;
    }
    case "leave": {
      if (!match.finished) {
        abandon(match, p);
        const u = p.uid ? await ctx.getUser(p.uid) : null;
        if (u) res.direct.push({ t: "leftPenalty", stats: loseHeart(u) });
        else res.direct.push({ t: "leftPenalty" });
      }
      res.detach = true;
      break;
    }
  }
  return res;
}
