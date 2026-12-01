// @ts-nocheck -- ported unchanged from the original Node server (reasoning.js)

/* Klinik Akıl Yürütme (Clinical Reasoning) Motoru:
   1) 1A - Direkt Klavye ile Yazarak Tanı Koyma: Türkçe karakter duyarsız + 2-3 harf hatası (Levenshtein <= 3) toleranslı eşleştirme.
   2) 2A - Genelden Özele 5 Basamaklı Daraltma Hunisi:
      Basamak 1: Genel Kategori / Sendromik Sınıflandırma
      Basamak 2: Patofizyolojik / Mekanizma Temelli Sınıflandırma
      Basamak 3: Organ / Sistem Temelli Sınıflandırma
      Basamak 4: Etiyolojik Sınıflandırma
      Basamak 5: Spesifik Hastalık / Tanı (Yaprak düğümler) */

function normTr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/i̇/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (!al) return bl;
  if (!bl) return al;
  if (Math.abs(al - bl) > 5) return Math.abs(al - bl);
  const dp = Array.from({ length: bl + 1 }, (_, i) => i);
  for (let i = 1; i <= al; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= bl; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[bl];
}

// Katalogdaki her ana grup (g_*) için 5 Basamaklı Klinik Akıl Yürütme haritası:
// [1. Genel/Sendromik Kategori, 2. Patofizyolojik Mekanizma, 3. Organ/Sistem Odağı, 4. Etiyolojik Sınıflandırma]
const GROUP_TO_FUNNEL = {
  g_akut_koroner: [
    'Kardiyovasküler ve Hemodinamik Sistem',
    'İskemik / Vasküler Perfüzyon Bozukluğu',
    'Koroner Arterler ve Miyokard Dokusu',
    'Aterosklerotik Plak Rüptürü ve Koroner Tromboz (AKS)'
  ],
  g_ky: [
    'Kardiyovasküler ve Hemodinamik Sistem',
    'Mekanik Pompa Yetmezliği ve Volüm Yüklenmesi',
    'Sol / Sağ Ventrikül Miyokardı ve Pulmoner Yatak',
    'Sistolik / Diyastolik Fonksiyon Bozukluğu ve Dekompansasyon'
  ],
  g_htn: [
    'Kardiyovasküler ve Hemodinamik Sistem',
    'Sistemik Vasküler Direnç ve Basınç Artışı',
    'Sistemik Arteriyel Yatak ve Nörohormonal Aks',
    'Primer (Esansiyel) veya Sekonder Kan Basıncı Yüksekliği'
  ],
  g_kv2: [
    'Kardiyovasküler ve Hemodinamik Sistem',
    'İleti, Kapak, Perikardiyal İnflamasyon veya Damar Patolojisi',
    'Kardiyak İleti Sistemi, Perikard, Kapaklar ve Büyük Damarlar',
    'Aritmik, İnflamatuvar, Valvüler veya Tromboembolik Nedenler'
  ],
  g_astim: [
    'Pulmoner / Solunum Sistemi',
    'Obstrüktif / Hava Yolu Hiperreaktivitesi ve İnflamasyon',
    'Bronşiyal Ağaç ve Küçük Hava Yolları',
    'Reverzibl Bronkospazm ve Alerjik/İnflamatuvar Atak (Astım)'
  ],
  g_koah: [
    'Pulmoner / Solunum Sistemi',
    'Obstrüktif / Kronik Hava Akımı Kısıtlılığı ve Parankim Yıkımı',
    'Bronşlar, Bronşiyoller ve Alveoler Parankim',
    'Kronik İrritan Maruziyeti ve Akut Enfeksiyöz Alevlenme (KOAH)'
  ],
  g_pnomoni: [
    'Pulmoner / Solunum Sistemi',
    'İnflamatuvar / Enfeksiyöz Alveoler Konsolidasyon',
    'Akciğer Parankimi ve Alveoller',
    'Bakteriyel, Atipik veya Viral Patojen İnvazyonu (Pnömoni)'
  ],
  g_pe: [
    'Pulmoner / Solunum Sistemi',
    'İskemik / Tromboembolik Vasküler Tıkanıklık',
    'Pulmoner Arteriyel Yatak',
    'Derin Venöz Sistemden Embolizasyon (Pulmoner Emboli)'
  ],
  g_solunum2: [
    'Pulmoner / Solunum Sistemi',
    'Plevral, Parankimal, İnfiltratif veya Neoplastik Süreç',
    'Plevra Boşluğu, Akciğer Parankimi ve Üst Hava Yolları',
    'Hava/Sıvı Kaçağı, Spesifik Enfeksiyon, Fibrozis veya Malignite'
  ],
  g_dm: [
    'Endokrin, Metabolik ve Sıvı-Elektrolit Sistemi',
    'Metabolik / İnsülin Sekresyon veya Etki Bozukluğu',
    'Endokrin Pankreas (Beta Hücreleri) ve Glukoz-Keton Aksı',
    'Otoimmün İnsülin Eksikliği, İnsülin Direnci veya Akut Metabolik Kriz'
  ],
  g_hipoglisemi: [
    'Endokrin, Metabolik ve Sıvı-Elektrolit Sistemi',
    'Metabolik / Akut Nöroglikopeni ve Kontrregülatuvar Yanıt',
    'Glukoz Homeostazı ve Pankreatik-Adrenal Ekseni',
    'İlaç Kaynaklı (İnsülin/Sülfonilüre), Reaktif veya Açlık Hipoglisemisi'
  ],
  g_hipertiroidi: [
    'Endokrin, Metabolik ve Sıvı-Elektrolit Sistemi',
    'Hormonal Hiperfonksiyon / Aşırı Tiroid Hormon Sentezi veya Salınımı',
    'Tiroid Bezi ve Hipotalamo-Hipofizer-Tiroid Aksı',
    'Otoimmün Reseptör Uyarımı (Graves), Otonom Nodül veya Tiroidit'
  ],
  g_hipotiroidi: [
    'Endokrin, Metabolik ve Sıvı-Elektrolit Sistemi',
    'Hormonal Hipofonksiyon / Yetersiz Tiroid Hormon Üretimi',
    'Tiroid Bezi veya Hipofizer TSH Aksı',
    'Otoimmün Yıkım (Hashimoto), İyot/İlaç Etkisi veya Santral Yetmezlik'
  ],
  g_endokrin2: [
    'Endokrin, Metabolik ve Sıvı-Elektrolit Sistemi',
    'Hormonal Hiper/Hiposekresyon veya Kemik-Mineral Bozukluğu',
    'Adrenal Bez, Hipofiz, Paratiroid ve Gonadal Eksen',
    'Adenoma, Otoimmün Adrenal Yıkım veya Metabolik Sendrom'
  ],
  g_dehid: [
    'Endokrin, Metabolik ve Sıvı-Elektrolit Sistemi',
    'Hemodinamik / Ekstrasellüler Sıvı ve Volüm Kaybı',
    'Vasküler ve İnterstisyel Sıvı Kompartmanı',
    'Yetersiz Alım veya Gastrointestinal/Renal Aşırı Kayıp (Dehidratasyon)'
  ],
  g_elektrolit: [
    'Endokrin, Metabolik ve Sıvı-Elektrolit Sistemi',
    'İyonik Osmolarite ve Asit-Baz Dengesizliği',
    'Renal Tübüler Düzenleme ve Hücre Dışı İyon Dengesi',
    'Sodyum, Potasyum, Kalsiyum veya Bikarbonat/H+ Bozuklukları'
  ],
  g_apandisit: [
    'Gastrointestinal ve Hepatobiliyer Sistem',
    'Akut Lümen Obstrüksiyonu ve İskemik- Süpüratif İnflamasyon',
    'İleoçekal Bölge ve Vermiform Apendiks',
    'Fekalit / Lenfoid Hiperplaziye Bağlı Akut Apandisit'
  ],
  g_gis: [
    'Gastrointestinal ve Hepatobiliyer Sistem',
    'Mukozal Ülserasyon,Safra/Pankreas İnflamasyonu, Obstrüksiyon veya Enfeksiyon',
    'Mide-Barsak Kanalı, Karaciğer, Safra Yolları ve Pankreas',
    'Enfeksiyöz, Taş/Alkol Kaynaklı, Otoimmün veya Mekanik GİS Patolojisi'
  ],
  g_iye: [
    'Renal, Üriner ve Jinekolojik Sistem',
    'İnflamatuvar / Asendan Bakteriyel Ürotelyal Enfeksiyon',
    'Mesane (Alt Üriner) veya Böbrek Pelvis/Parankimi (Üst Üriner)',
    'Üropatojen Bakteriyel Kolonizasyon ve İnvazyon (Sistit / Piyelonefrit)'
  ],
  g_bobrek: [
    'Renal, Üriner ve Jinekolojik Sistem',
    'Glomerüler Filtrasyon Kaybı, Tübüler Hasar veya Üriner Obstrüksiyon',
    'Böbrek Parankimi, Glomerüller ve Üreter-Mesane Çıkışı',
    'Prerenal/Renal/Postrenal ABH, KBH, Nefritik/Nefrotik veya Taş Hastalığı'
  ],
  g_kadin: [
    'Renal, Üriner ve Jinekolojik Sistem',
    'Gebelik Komplikasyonu, Adneksiyal İskemi veya Pelvik İnflamasyon',
    'Uterus, Fallop Tüpleri, Overler ve Plasental Yatak',
    'Ektopik İmplantasyon, Endotelyal Disfonksiyon (Preeklampsi) veya Torsiyon'
  ],
  g_menenjit: [
    'Nörolojik ve Psikiyatrik Sistem',
    'İnflamatuvar / Leptomeningeal ve Subaraknoid Enfeksiyon',
    'Beyin-Omurilik Zarları (Meninksler) ve BOS Alanı',
    'Bakteriyel, Viral veya Tüberküloz Patojen İnvazyonu (Menenjit)'
  ],
  g_noro: [
    'Nörolojik ve Psikiyatrik Sistem',
    'Serebrovasküler İskemi/Kanama, Demiyelinizasyon, Dejenerasyon veya Hipereksitabilite',
    'Serebral Korteks, Serebral Damarlar, Bazal Ganglionlar ve Periferik Sinir-Kas Kavşağı',
    'Tromboembolik/Hemorajik İnme, Epileptik Deşarj, Otoimmün veya Primer Baş Ağrısı'
  ],
  g_psikiyatri: [
    'Nörolojik ve Psikiyatrik Sistem',
    'Nörotransmitter Dengesizliği, Otonom Hiperaktivite veya Akut Konfüzyon',
    'Limbik Sistem, Prefrontal Korteks ve Merkezi Sinir Sistemi',
    'Duygudurum/Anksiyete Bozukluğu, Madde Yoksunluğu veya Deliryum'
  ],
  g_anemi: [
    'Enfeksiyon, Hematolojik, Romatolojik ve Toksikolojik Sistem',
    'Hematopoetik / Eritrosit Yapım Eksikliği, Yıkımı veya Kan Kaybı',
    'Kemik İliği Eritropoezi ve Periferik Eritrosit Havuzu',
    'Demir/B12 Eksikliği, Kronik İnflamasyon, Hemoliz veya Kanama (Anemi)'
  ],
  g_hemato2: [
    'Enfeksiyon, Hematolojik, Romatolojik ve Toksikolojik Sistem',
    'Klonal Hematopoetik Proliferasyon veya Koagülasyon/Trombosit Bozukluğu',
    'Kemik İliği, Lenfoid Doku ve Koagülasyon Kaskadı',
    'Lösemi, Lenfoma, Plazma Hücre Diskrazisi veya Kanama Diyatezi'
  ],
  g_enfeksiyon: [
    'Enfeksiyon, Hematolojik, Romatolojik ve Toksikolojik Sistem',
    'Sistemik İnflamatuvar Yanıt ve Patojen Yayılımı',
    'Sistemik Dolaşım, Retiküloendotelyal Sistem ve Yumuşak Dokular',
    'Bakteriyel, Viral veya Paraziter Sistemik Enfeksiyon ve Sepsis'
  ],
  g_romatoloji: [
    'Enfeksiyon, Hematolojik, Romatolojik ve Toksikolojik Sistem',
    'Otoimmün / Kristal Aracılı Sinovyal ve Bağ Dokusu İnflamasyonu',
    'Eklem Sinovyumu, Bağ Dokusu ve Sistemik Vasküler Yatak',
    'Otoantikor, Kristal Birikimi veya Dejeneratif Eklem Hastalığı'
  ],
  g_acil: [
    'Enfeksiyon, Hematolojik, Romatolojik ve Toksikolojik Sistem',
    'Akut Toksikolojik, Termal veya Sistemik Hipersensitivite Şoku',
    'Çoklu Organ Sistemleri, Hava Yolu ve Sistemik Vasküler Tonus',
    'IgE Aracılı Anafilaksi, İlaç/Gaz Zehirlenmesi veya Çevresel Aciller'
  ]
};

function collectLeaves(node, out = []) {
  if (!node.children || !node.children.length) {
    out.push({ id: node.id, label: node.label });
    return out;
  }
  for (const c of node.children) {
    if (c.children && c.children.length) {
      for (const gc of c.children) {
        if (!gc.children || !gc.children.length) {
          out.push({ id: gc.id, label: `${c.label} › ${gc.label}` });
        } else {
          collectLeaves(gc, out);
        }
      }
    } else {
      out.push({ id: c.id, label: c.label });
    }
  }
  return out;
}

function buildFunnel(diagnosesTree) {
  const step1Map = new Map();
  const leafFunnelPath = new Map(); // leafId -> [s1, s2, s3, s4, s5]

  let idSeq = 1;
  const getOrMake = (map, label) => {
    if (!map.has(label)) {
      map.set(label, { id: 'f_' + (idSeq++), label, childrenMap: new Map(), leaves: [] });
    }
    return map.get(label);
  };

  for (const topGroup of diagnosesTree) {
    const chain = GROUP_TO_FUNNEL[topGroup.id] || [
      'Diğer Klinik Sistemler',
      'Genel Patofizyolojik Süreç',
      topGroup.label,
      topGroup.label
    ];
    const [s1, s2, s3, s4] = chain;
    const n1 = getOrMake(step1Map, s1);
    const n2 = getOrMake(n1.childrenMap, s2);
    const n3 = getOrMake(n2.childrenMap, s3);
    const n4 = getOrMake(n3.childrenMap, s4);

    const leaves = collectLeaves(topGroup);
    for (const lf of leaves) {
      n4.leaves.push({ id: lf.id, label: lf.label });
      leafFunnelPath.set(lf.id, [s1, s2, s3, s4, lf.label]);
    }
  }

  const serialize = map => [...map.values()].map(n => ({
    id: n.id,
    label: n.label,
    children: n.childrenMap.size ? serialize(n.childrenMap) : undefined,
    leaves: n.leaves && n.leaves.length ? n.leaves : undefined
  }));

  return {
    funnel: serialize(step1Map),
    leafFunnelPath
  };
}

// Kısaltmalar ve yaygın klinik eş anlamlılar (1A klavye ile direkt yazım için)
const CLINICAL_ALIASES = {
  dka: ['dka', 'diyabetik ketoasidoz', 'ketoasidoz', 'diyabetik koma'],
  hhd: ['hhd', 'hiperozmolar hiperglisemik durum', 'hiperozmolar koma', 'hhs'],
  tip1_dm: ['tip 1 dm', 'tip 1 diyabet', 'tip 1 diabetes mellitus', 't1dm'],
  tip2_dm: ['tip 2 dm', 'tip 2 diyabet', 'tip 2 diabetes mellitus', 't2dm'],
  stemi_on: ['stemi', 'on duvar stemi', 'anterior stemi', 'akut miyokard enfarktusu', 'miyokard enfarktusu', 'kalp krizi', 'akut koroner sendrom', 'st yukselmeli mi'],
  stemi_inferior: ['inferior stemi', 'alt duvar stemi'],
  nstemi: ['nstemi', 'non stemi', 'st yukselmesiz miyokard enfarktusu', 'st yukselmesiz mi'],
  kararsiz_anjina: ['kararsiz anjina', 'unstabil anjina', 'ua'],
  htn_esansiyel: ['hipertansiyon', 'esansiyel hipertansiyon', 'primer hipertansiyon', 'ht'],
  iye_sistit: ['sistit', 'akut sistit', 'komplike olmayan sistit', 'idrar yolu enfeksiyonu', 'iye', 'uti'],
  iye_piyelonefrit: ['piyelonefrit', 'akut piyelonefrit', 'ust idrar yolu enfeksiyonu'],
  astim_atak_hafif: ['astim', 'astim atagi', 'akut astim atagi', 'hafif orta astim atagi', 'bronsiyal astim'],
  astim_atak_siddetli: ['siddetli astim atagi', 'agir astim atagi'],
  hipotiroidi_hashimoto: ['hashimoto', 'hasimoto', 'hashimoto tiroiditi', 'primer hipotiroidi', 'hipotiroidi'],
  graves: ['graves', 'graves hastaligi', 'basedow', 'hipertiroidi', 'tirotoksikoz'],
  hipo_ilac: ['hipoglisemi', 'ilaca bagli hipoglisemi', 'insulin hipoglisemisi'],
  pnomoni_tko_tipik: ['pnomoni', 'lobar pnomoni', 'tipik pnomoni', 'toplum kokenli pnomoni', 'bakteriyel pnomoni', 'zaturre'],
  pnomoni_tko_atipik: ['atipik pnomoni'],
  apandisit_basit: ['apandisit', 'akut apandisit', 'komplike olmayan akut apandisit', 'komplike olmayan apandisit'],
  apandisit_perfore: ['perfore apandisit', 'komplike apandisit'],
  anemi_demir: ['demir eksikligi anemisi', 'demir eksikligi', 'dea', 'hipokrom mikrositer anemi'],
  anemi_b12: ['b12 eksikligi anemisi', 'megaloblastik anemi', 'pernisiyoz anemi'],
  ky_akut: ['kalp yetmezligi', 'akut kalp yetmezligi', 'akut dekompanse kalp yetmezligi', 'akut akciger odemi', 'kky'],
  koah_alevlenme: ['koah', 'koah alevlenmesi', 'koah akut alevlenmesi', 'koah atagi'],
  menenjit_bakteriyel: ['menenjit', 'akut bakteriyel menenjit', 'bakteriyel menenjit', 'purulan menenjit'],
  menenjit_viral: ['viral menenjit', 'aseptik menenjit'],
  pe_diger: ['pulmoner emboli', 'akciger embolisi', 'pe', 'pulmoner tromboemboli', 'pte'],
  pe_yuksek: ['masif pulmoner emboli', 'yuksek riskli pulmoner emboli'],
  dehid_hafif: ['dehidratasyon', 'hafif dehidratasyon', 'orta dehidratasyon', 'sivi kaybi'],
  dehid_siddetli: ['siddetli dehidratasyon', 'agir dehidratasyon', 'hipovolemi']
};

function createFuzzyMatcher(diagnosesTree) {
  const leafEntries = []; // { id, label, normFull, candidates: [normStr, ...] }

  (function walk(nodes, trail) {
    for (const n of nodes) {
      const nextTrail = trail.concat(n.label);
      if (n.children && n.children.length) {
        walk(n.children, nextTrail);
      } else {
        const rawLabel = n.label;
        const noParen = rawLabel.replace(/\([^)]*\)/g, '').trim();
        const parenMatch = rawLabel.match(/\(([^)]+)\)/);
        const inParen = parenMatch ? parenMatch[1] : '';
        const parentLabel = trail.length ? trail[trail.length - 1] : '';
        const candidates = new Set([
          normTr(rawLabel),
          normTr(noParen),
          normTr(`${parentLabel} ${rawLabel}`),
          normTr(`${parentLabel} ${noParen}`)
        ]);
        if (inParen) candidates.add(normTr(inParen));
        if (CLINICAL_ALIASES[n.id]) {
          for (const a of CLINICAL_ALIASES[n.id]) candidates.add(normTr(a));
        }
        leafEntries.push({
          id: n.id,
          label: rawLabel,
          candidates: [...candidates].filter(Boolean)
        });
      }
    }
  })(diagnosesTree, []);

  function matchSingleText(rawText, caseAnswers = []) {
    const q = normTr(rawText);
    if (!q || q.length < 2) return null;

    // 1. Önce vakadaki doğru cevaplar arasında tam veya 1-3 harf toleranslı eşleşme var mı kontrol et
    const caseSet = new Set(caseAnswers);
    const prioritized = [
      ...leafEntries.filter(e => caseSet.has(e.id)),
      ...leafEntries.filter(e => !caseSet.has(e.id))
    ];

    // Tam eşleşme
    for (const entry of prioritized) {
      if (entry.candidates.includes(q)) return entry.id;
    }

    // 1-3 harf hatası toleransı (Levenshtein 1..3), ancak rastgele / alakasız kelimeler kesinlikle reddedilir!
    let bestId = null;
    let bestDist = Infinity;

    for (const entry of prioritized) {
      for (const cand of entry.candidates) {
        // Kısa kısaltmalarda (<=3 harf) yalnızca tam eşleşme kabul edilir (yukarıda kontrol edildi);
        // 4-5 harfli kelimelerde en fazla 1 harf, 6-8 harflilerde en fazla 2 harf, 9+ harflilerde en fazla 3 harf hata payı:
        if (cand.length <= 3 || q.length <= 3) continue;
        const maxAllowed = Math.min(
          3,
          q.length <= 5 ? 1 : q.length <= 8 ? 2 : 3,
          Math.floor(cand.length * 0.34)
        );
        if (maxAllowed < 1) continue;

        if (Math.abs(q.length - cand.length) <= maxAllowed) {
          const d = levenshtein(q, cand);
          // İlk harfin veya son harfin ya da kelime kökünün uyuşması şartı + hata oranı <= %34
          const charOverlap = q[0] === cand[0] || q.slice(-2) === cand.slice(-2) || d <= 2;
          if (d <= maxAllowed && charOverlap && (d / Math.max(q.length, cand.length)) <= 0.35) {
            const score = d - (caseSet.has(entry.id) ? 0.25 : 0);
            if (score < bestDist) {
              bestDist = score;
              bestId = entry.id;
            }
          }
        }

        // Kullanıcı çok kelimeli bir tanının anlamlı anahtar kelimesini (en az 5 harfli) tam veya 1-2 harf hatasıyla yazmış olabilir
        const candWords = cand.split(/\s+/).filter(w => w.length >= 5);
        const qWords = q.split(/\s+/).filter(Boolean);
        if (qWords.length === 1 && q.length >= 5 && candWords.length >= 1) {
          for (const cw of candWords) {
            const wMax = cw.length <= 6 ? 1 : 2;
            const wd = levenshtein(q, cw);
            if (wd <= wMax && q[0] === cw[0]) {
              const score = wd + 0.35 - (caseSet.has(entry.id) ? 0.25 : 0);
              if (score < bestDist) {
                bestDist = score;
                bestId = entry.id;
              }
            }
          }
        }
      }
    }

    return bestId;
  }

  return { matchSingleText };
}

export { buildFunnel, createFuzzyMatcher, normTr, levenshtein };
