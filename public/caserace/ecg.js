// Gerçekçi Klinik EKG Osiloskobu ve Pletismograf (SpO₂) Çizici
// Lead II (25 mm/s, 10 mm/mV) fizyolojik P-QRS-T-U morfolojisi, fosfor sönümlenme izi (afterglow),
// parlak lazer tarayıcı kafa (comet head), CRT/OLED vinyetli milimetrik ızgara ve kırmızı/yeşil mod desteği.

// Windows performans ayarlarında 'animasyonları kapat' açık olsa bile tıbbi monitörler her zaman canlı çalışsın:
export const reducedMotion = false;

const gauss = (t, c, w, a) => a * Math.exp(-((t - c) * (t - c)) / (2 * w * w));
const asymGauss = (t, c, wL, wR, a) => {
  const w = t < c ? wL : wR;
  return a * Math.exp(-((t - c) * (t - c)) / (2 * w * w));
};
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Gerçek fizyolojik sürelerle (saniye cinsinden) Lead II P-QRS-T-U dalga formu.
 * @param {number} tau - Kalp atımının başlangıcından itibaren geçen süre (saniye)
 * @param {boolean} st - Akut STEMI (Pardee tipi konveks ST elevasyonu + hiperakut T)
 */
export function waveformTime(tau, st) {
  // P dalgası: atriyal depolarizasyon (~90 ms genişlik, +0.16 mV)
  const pWave = gauss(tau, 0.075, 0.018, 0.16);

  // QRS kompleksi: keskin ve belirgin ventriküler depolarizasyon
  const qWave = gauss(tau, 0.165, 0.0045, -0.13);
  const rWave = gauss(tau, 0.180, 0.0062, 1.18);
  const sWave = gauss(tau, 0.196, 0.0052, -0.28);

  let stT = 0;
  if (st) {
    // Akut STEMI (Pardee konveks ST yükselmesi)
    const stPlateau = 0.42 * (smooth(0.194, 0.212, tau) - smooth(0.36, 0.44, tau));
    const hyperT = asymGauss(tau, 0.315, 0.048, 0.032, 0.44);
    stT = stPlateau + hyperT;
  } else {
    // Normal asimetrik T dalgası + fizyolojik U dalgası
    const tWave = asymGauss(tau, 0.335, 0.038, 0.026, 0.29);
    const uWave = gauss(tau, 0.435, 0.018, 0.024);
    stT = tWave + uWave;
  }

  return pWave + qWave + rWave + sWave + stT;
}

export function waveform(p, st) {
  return waveformTime(p * 0.8, st);
}

/**
 * SpO₂ Pletismograf (arteriyel nabız dalgası - sistolik tepe + dikrotik çentik + diyastolik dalga)
 * @param {number} p - Atım fazı (0..1)
 */
export function plethWaveform(p) {
  const pp = (p + 0.78) % 1;
  const systolic = asymGauss(pp, 0.18, 0.045, 0.075, 0.85);
  const dicroticNotch = gauss(pp, 0.30, 0.018, -0.10);
  const diastolicWave = asymGauss(pp, 0.37, 0.045, 0.095, 0.36);
  return (systolic + dicroticNotch + diastolicWave) - 0.28;
}

const list = new Set();
let raf = 0;
function loop(now) {
  raf = requestAnimationFrame(loop);
  for (const e of list) {
    if (!e.active) continue;
    e.draw(now);
    if (e.onFrame) e.onFrame();
  }
}
function ensureLoop() {
  if (!raf) raf = requestAnimationFrame(loop);
}

// 6 kademeli fosfor sönümlenme (afterglow) bantları: kuyruktan parlak lazer kafaya doğru
const PHOSPHOR_BANDS = [
  { min: 0.00, max: 0.20, alpha: 0.15, widthMul: 0.72, blur: 0, hot: false },
  { min: 0.20, max: 0.42, alpha: 0.30, widthMul: 0.82, blur: 0, hot: false },
  { min: 0.42, max: 0.64, alpha: 0.52, widthMul: 0.94, blur: 3, hot: false },
  { min: 0.64, max: 0.84, alpha: 0.78, widthMul: 1.05, blur: 6, hot: false },
  { min: 0.84, max: 0.95, alpha: 0.96, widthMul: 1.18, blur: 11, hot: false },
  { min: 0.95, max: 1.01, alpha: 1.00, widthMul: 1.34, blur: 16, hot: true }
];

const ECG_PALETTES = {
  green: {
    main: '#2EF596',
    hot: '#D8FFEC',
    bg: '#03100C',
    vig0: 'rgba(46, 245, 150, 0.14)',
    vig1: 'rgba(16, 110, 68, 0.05)',
    gridSm: 'rgba(52, 245, 152, 0.065)',
    gridLg: 'rgba(52, 245, 152, 0.17)',
    cal: 'rgba(124, 240, 200, 0.78)',
    txt: 'rgba(124, 240, 200, 0.75)',
    txtDim: 'rgba(124, 240, 200, 0.50)',
    base: 'rgba(124, 240, 200, 0.08)',
    dotGlow: 'rgba(46, 245, 150, 0.55)'
  },
  yellow: {
    main: '#FBBF24',
    hot: '#FEF3C7',
    bg: '#0E0A02',
    vig0: 'rgba(251, 191, 36, 0.15)',
    vig1: 'rgba(146, 64, 14, 0.05)',
    gridSm: 'rgba(251, 191, 36, 0.065)',
    gridLg: 'rgba(251, 191, 36, 0.17)',
    cal: 'rgba(253, 224, 71, 0.84)',
    txt: 'rgba(253, 224, 71, 0.84)',
    txtDim: 'rgba(253, 224, 71, 0.54)',
    base: 'rgba(251, 191, 36, 0.09)',
    dotGlow: 'rgba(251, 191, 36, 0.58)'
  },
  red: {
    main: '#FF2438',
    hot: '#FFD4D8',
    bg: '#050102',
    vig0: 'rgba(255, 28, 48, 0.12)',
    vig1: 'rgba(120, 10, 20, 0.04)',
    gridSm: 'rgba(255, 56, 76, 0.055)',
    gridLg: 'rgba(255, 56, 76, 0.15)',
    cal: 'rgba(255, 110, 125, 0.80)',
    txt: 'rgba(255, 130, 142, 0.78)',
    txtDim: 'rgba(255, 130, 142, 0.50)',
    base: 'rgba(255, 60, 80, 0.09)',
    dotGlow: 'rgba(255, 36, 56, 0.55)'
  }
};

export class Ecg {
  constructor(canvas, o = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rate = o.rate || 72;
    this.st = !!o.st;
    this.bg = o.bg || null;
    this.theme = (o.theme === 'red' || o.theme === 'yellow') ? o.theme : 'green';
    this.color = o.color || ECG_PALETTES[this.theme].main;
    this.grid = o.grid !== false;
    this.vignette = o.vignette !== false;
    this.pleth = !!o.pleth;
    this.showCal = o.showCal !== false;
    this.region = o.region || null;
    this.overlay = o.overlay || null;
    this.onFrame = o.onFrame || null;
    this.onBeat = o.onBeat || null;
    this.speed = o.speed || 92; // Lazer tarayıcı kafanın ilerleme hızı (px/s)
    this.waveWidth = o.waveWidth || 185; // 1 saniyelik P-QRS-T dalgasının yatay genişliği (ferah R-R aralığı)
    this.flowSpeed = o.flowSpeed !== undefined ? o.flowSpeed : 0;
    this.scale = o.scale || 1;
    this.active = o.active !== false;
    this._lastBeatIdx = -1;
    list.add(this);
    ensureLoop();
  }

  set(rate, st) {
    this.rate = Math.max(35, Math.min(200, Number(rate) || 72));
    this.st = !!st;
  }

  setTheme(theme) {
    this.theme = (theme === 'red' || theme === 'yellow') ? theme : 'green';
    this.color = ECG_PALETTES[this.theme].main;
  }

  resize() {
    const c = this.canvas;
    if (!c || !c.clientWidth || !c.clientHeight) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(c.clientWidth * dpr);
    const h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    this.scale = w / c.clientWidth;
  }

  destroy() {
    list.delete(this);
  }

  sampleEcg(timeSec) {
    const period = 60 / this.rate;
    const tau = ((timeSec % period) + period) % period;
    const timeScale = period < 0.52 ? 0.52 / period : 1;
    return waveformTime(tau * timeScale, this.st);
  }

  sampleEcgPeakPreserving(t0, t1) {
    const lo = Math.min(t0, t1);
    const hi = Math.max(t0, t1);
    let best = this.sampleEcg(lo);
    let maxDev = Math.abs(best);
    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      const ti = lo + ((hi - lo) * i) / steps;
      const v = this.sampleEcg(ti);
      const dev = Math.abs(v);
      if (dev > maxDev) {
        maxDev = dev;
        best = v;
      }
    }
    return best;
  }

  draw(now) {
    const { ctx, canvas } = this;
    if (!canvas.width && canvas.clientWidth) this.resize();
    const W = canvas.width;
    const H = canvas.height;
    if (!W || !H) return;
    const s = this.scale;
    const pal = ECG_PALETTES[this.theme] || ECG_PALETTES.green;
    const mainColor = pal.main;
    const hotColor = pal.hot;

    const r = this.region ? this.region() : { x: 0, y: 0, w: W, h: H };

    // 0. Arka plan + CRT/OLED osiloskop vinyet ışıması (yeşil / sarı / kırmızı klinik durum modları)
    if (this.bg) {
      ctx.fillStyle = this.bg;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, W, H);
    }

    if (this.vignette) {
      const cx = r.x + r.w * 0.5;
      const cy = r.y + r.h * 0.5;
      const rad = Math.max(r.w, r.h) * 0.62;
      const vig = ctx.createRadialGradient(cx, cy, rad * 0.06, cx, cy, rad);
      vig.addColorStop(0, pal.vig0);
      vig.addColorStop(0.58, pal.vig1);
      vig.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
      ctx.fillStyle = vig;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }

    // 1. Çift kademeli medikal osiloskop ızgarası (1 mm küçük kare + 5 mm büyük kare)
    if (this.grid) {
      const smallG = 5.5 * s;
      const bigG = smallG * 5;

      ctx.strokeStyle = pal.gridSm;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = r.x; x <= r.x + r.w; x += smallG) {
        ctx.moveTo(x, r.y);
        ctx.lineTo(x, r.y + r.h);
      }
      for (let y = r.y; y <= r.y + r.h; y += smallG) {
        ctx.moveTo(r.x, y);
        ctx.lineTo(r.x + r.w, y);
      }
      ctx.stroke();

      ctx.strokeStyle = pal.gridLg;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = r.x; x <= r.x + r.w; x += bigG) {
        ctx.moveTo(x, r.y);
        ctx.lineTo(x, r.y + r.h);
      }
      for (let y = r.y; y <= r.y + r.h; y += bigG) {
        ctx.moveTo(r.x, y);
        ctx.lineTo(r.x + r.w, y);
      }
      ctx.stroke();
    }

    const t = now / 1000;
    const sweepPx = this.speed * s;
    const wavePx = (this.waveWidth || 185) * s;
    const totalX = t * sweepPx;
    const traceStartX = this.showCal ? r.x + 26 * s : r.x;
    const traceW = Math.max(40, r.w - (traceStartX - r.x));
    const cursor = totalX % traceW;
    const gap = Math.min(traceW * 0.14, 34 * s);
    const activeSpan = Math.max(10, traceW - gap);

    // R dalgası tepe vuruşu tespiti (lazer kafa tam R tepesini çizerken senkronize yanıp söner)
    const period = 60 / this.rate;
    const curPhysioT = totalX / wavePx;
    const beatIdx = Math.floor((curPhysioT - 0.18) / period);
    if (beatIdx !== this._lastBeatIdx) {
      this._lastBeatIdx = beatIdx;
      if (this.onBeat) this.onBeat();
    }

    const ecgMid = this.pleth ? r.y + r.h * 0.42 : r.y + r.h * 0.64;
    const ecgAmp = this.pleth ? r.h * 0.31 : r.h * 0.48;

    // Sol başta standart 1 mV kalibrasyon darbesi (┏━┓)
    if (this.showCal) {
      ctx.save();
      ctx.strokeStyle = pal.cal;
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      const cx0 = r.x + 5 * s;
      ctx.moveTo(cx0, ecgMid);
      ctx.lineTo(cx0 + 4 * s, ecgMid);
      ctx.lineTo(cx0 + 4 * s, ecgMid - ecgAmp * 0.86);
      ctx.lineTo(cx0 + 13 * s, ecgMid - ecgAmp * 0.86);
      ctx.lineTo(cx0 + 13 * s, ecgMid);
      ctx.lineTo(cx0 + 18 * s, ecgMid);
      ctx.stroke();

      if (!this.overlay) {
        ctx.fillStyle = pal.txt;
        ctx.font = `700 ${Math.round(9.5 * s)}px system-ui, sans-serif`;
        ctx.fillText('II', r.x + 6 * s, r.y + 12 * s);
        ctx.font = `500 ${Math.round(8 * s)}px system-ui, sans-serif`;
        ctx.fillStyle = pal.txtDim;
        ctx.fillText('25mm/s', r.x + 19 * s, r.y + 12 * s);
      }
      ctx.restore();
    }

    // İzoelektrik bazal çizgi
    ctx.strokeStyle = pal.base;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(traceStartX, ecgMid);
    ctx.lineTo(traceStartX + traceW, ecgMid);
    ctx.stroke();

    // 2. Ana EKG Dalgası: Geniş, ferah R-R aralıklarıyla ızgara üzerinde sabit durur ve lazer kafa sakin hızla çizer
    const step = Math.max(1, Math.round(1.25 * s));
    const waveTimeAt = x => {
      let d = cursor - x;
      if (d < 0) d += traceW;
      return (totalX - d) / wavePx + (this.flowSpeed ? t * this.flowSpeed : 0);
    };

    for (const band of PHOSPHOR_BANDS) {
      ctx.save();
      ctx.beginPath();
      let pen = false;
      for (let x = 0; x <= traceW; x += step) {
        let d = cursor - x;
        if (d < 0) d += traceW;
        if (d > activeSpan) {
          pen = false;
          continue;
        }
        const freshness = 1 - d / activeSpan;
        if (freshness < band.min || freshness > band.max + 0.025) {
          pen = false;
          continue;
        }
        const t0 = waveTimeAt(x - step);
        const t1 = waveTimeAt(x);
        const v = this.sampleEcgPeakPreserving(t0, t1);
        const X = traceStartX + x;
        const Y = ecgMid - v * ecgAmp;
        if (!pen) {
          ctx.moveTo(X, Y);
          pen = true;
        } else {
          ctx.lineTo(X, Y);
        }
      }
      ctx.strokeStyle = band.hot ? hotColor : mainColor;
      ctx.globalAlpha = band.alpha;
      ctx.lineWidth = 2.15 * s * band.widthMul;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if (band.blur > 0) {
        ctx.shadowColor = mainColor;
        ctx.shadowBlur = band.blur * s;
      }
      ctx.stroke();
      ctx.restore();
    }

    // 3. Tarayıcı Lazer Fosfor Kafası (2. GIF'teki parlak beyaz çekirdekli yeşil/kırmızı ışık topu)
    const curV = this.sampleEcg(waveTimeAt(cursor));
    const curX = traceStartX + cursor;
    const curY = ecgMid - curV * ecgAmp;
    const rPeakBoost = Math.max(0, curV) * 0.65; // R tepesinde ekstra parlama

    ctx.save();
    const glowR = (11 + rPeakBoost * 9) * s;
    const dotGrad = ctx.createRadialGradient(curX, curY, 0.5 * s, curX, curY, glowR);
    dotGrad.addColorStop(0, '#FFFFFF');
    dotGrad.addColorStop(0.28, hotColor);
    dotGrad.addColorStop(0.55, pal.dotGlow);
    dotGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = dotGrad;
    ctx.beginPath();
    ctx.arc(curX, curY, glowR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = mainColor;
    ctx.shadowBlur = 12 * s;
    ctx.beginPath();
    ctx.arc(curX, curY, (2.8 + rPeakBoost * 1.2) * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 4. İkinci Kanal: SpO₂ Pletismograf Dalgası (3B hasta başı monitörü için fosfor sönümlenmeli)
    if (this.pleth) {
      const plethMid = r.y + r.h * 0.82;
      const plethAmp = r.h * 0.14;
      const phase = tt => (((tt * this.rate) / 60) % 1 + 1) % 1;

      for (const band of PHOSPHOR_BANDS) {
        ctx.save();
        ctx.beginPath();
        let pPen = false;
        for (let x = 0; x <= traceW; x += step) {
          let d = cursor - x;
          if (d < 0) d += traceW;
          if (d > activeSpan) {
            pPen = false;
            continue;
          }
          const freshness = 1 - d / activeSpan;
          if (freshness < band.min || freshness > band.max + 0.025) {
            pPen = false;
            continue;
          }
          const v = plethWaveform(phase(waveTimeAt(x)));
          const X = traceStartX + x;
          const Y = plethMid - v * plethAmp;
          if (!pPen) {
            ctx.moveTo(X, Y);
            pPen = true;
          } else {
            ctx.lineTo(X, Y);
          }
        }
        ctx.strokeStyle = band.hot ? '#E0F2FE' : '#38BDF8';
        ctx.globalAlpha = band.alpha;
        ctx.lineWidth = 1.9 * s * band.widthMul;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        if (band.blur > 0) {
          ctx.shadowColor = '#38BDF8';
          ctx.shadowBlur = band.blur * 0.8 * s;
        }
        ctx.stroke();
        ctx.restore();
      }

      const pv = plethWaveform(phase(waveTimeAt(cursor)));
      const pCurY = plethMid - pv * plethAmp;
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = '#38BDF8';
      ctx.shadowBlur = 10 * s;
      ctx.beginPath();
      ctx.arc(curX, pCurY, 2.5 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (this.overlay) this.overlay(ctx, W, H, this);
  }
}
