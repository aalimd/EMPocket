/* Cardiac Vector & POCUS Lab (The EM Pocket) — 3D electromechanical heart, AHA 17-segment LV + RV
 * perfusion model, Einthoven/Goldberger 12-lead + V4R/V7-V9 synthesizer, B-mode TTE, and 5 EM modules.
 * Educational simulation only; not a diagnostic instrument or patient record. */
(function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const gauss = (x, mu, sig) => Math.exp(-0.5 * ((x - mu) / sig) ** 2);
  const effectiveLayer = st => (st && st.heartLayer) || ((st && (st.xray || st.showBloodFlow)) ? 'flow' : ((st && st.showConduction) ? 'electrical' : 'coronary'));

  /* ── 1. AHA 17-Segment LV + 2 RV Supply Model ──
   * Coordinates follow clinical heart axes: +x = left, +y = superior, +z = anterior. */
  const SEGMENTS = [
    { id: 1,  name: 'Basal anterior',       region: 'anterior',  ring: 'basal',  a0: -120, a1: -60,  dir: [0.18, 0.72, 0.67] },
    { id: 2,  name: 'Basal anteroseptal',   region: 'septal',    ring: 'basal',  a0: -180, a1: -120, dir: [-0.58, 0.56, 0.59] },
    { id: 3,  name: 'Basal inferoseptal',   region: 'septal',    ring: 'basal',  a0: 120,  a1: 180,  dir: [-0.68, -0.52, -0.52] },
    { id: 4,  name: 'Basal inferior',       region: 'inferior',  ring: 'basal',  a0: 60,   a1: 120,  dir: [-0.08, -0.78, -0.62] },
    { id: 5,  name: 'Basal inferolateral',  region: 'posterior', ring: 'basal',  a0: 0,    a1: 60,   dir: [0.58, -0.30, -0.76] },
    { id: 6,  name: 'Basal anterolateral',  region: 'lateral',   ring: 'basal',  a0: -60,  a1: 0,    dir: [0.76, 0.58, 0.29] },
    { id: 7,  name: 'Mid anterior',         region: 'anterior',  ring: 'mid',    a0: -120, a1: -60,  dir: [0.14, 0.42, 0.90] },
    { id: 8,  name: 'Mid anteroseptal',     region: 'septal',    ring: 'mid',    a0: -180, a1: -120, dir: [-0.52, 0.26, 0.81] },
    { id: 9,  name: 'Mid inferoseptal',     region: 'septal',    ring: 'mid',    a0: 120,  a1: 180,  dir: [-0.58, -0.66, -0.48] },
    { id: 10, name: 'Mid inferior',         region: 'inferior',  ring: 'mid',    a0: 60,   a1: 120,  dir: [-0.04, -0.92, -0.39] },
    { id: 11, name: 'Mid inferolateral',    region: 'posterior', ring: 'mid',    a0: 0,    a1: 60,   dir: [0.68, -0.25, -0.69] },
    { id: 12, name: 'Mid anterolateral',    region: 'lateral',   ring: 'mid',    a0: -60,  a1: 0,    dir: [0.84, 0.44, 0.32] },
    { id: 13, name: 'Apical anterior',      region: 'apical',    ring: 'apical', a0: -135, a1: -45,  dir: [0.28, -0.04, 0.96] },
    { id: 14, name: 'Apical septal',        region: 'apical',    ring: 'apical', a0: 135,  a1: 225,  dir: [-0.24, -0.18, 0.95] },
    { id: 15, name: 'Apical inferior',      region: 'apical',    ring: 'apical', a0: 45,   a1: 135,  dir: [0.16, -0.92, 0.35] },
    { id: 16, name: 'Apical lateral',       region: 'apical',    ring: 'apical', a0: -45,  a1: 45,   dir: [0.86, -0.14, 0.49] },
    { id: 17, name: 'Apex',                 region: 'apical',    ring: 'apex',   a0: 0,    a1: 360,  dir: [0.42, -0.28, 0.86] },
    { id: 18, name: 'RV anterior wall',     region: 'rv',        ring: 'rv',     a0: -180, a1: -126, dir: [-0.74, 0.10, 0.66] },
    { id: 19, name: 'RV inferior free wall',region: 'rv',        ring: 'rv',     a0: 126,  a1: 180,  dir: [-0.66, -0.58, 0.48] }
  ];

  const CULPRITS = {
    none:        { id: 'none',        vessel: 'none', tag: 'Patent', label: 'Unobstructed coronary circulation', short: 'No occlusion', level: 0 },
    lm:          { id: 'lm',          vessel: 'lm',   tag: 'LM',     label: 'Left main coronary artery (total occlusion)', short: 'Left main', level: 1 },
    'lad-prox':  { id: 'lad-prox',    vessel: 'lad',  tag: 'pLAD',   label: 'Proximal LAD, before first septal (S1)', short: 'Proximal LAD', level: 2 },
    'lad-mid-s1':{ id: 'lad-mid-s1',  vessel: 'lad',  tag: 'S1–D1',  label: 'Proximal LAD, between S1 and D1', short: 'LAD post-S1', level: 3 },
    'lad-mid':   { id: 'lad-mid',     vessel: 'lad',  tag: 'mLAD',   label: 'Mid LAD, after first diagonal (D1)', short: 'Mid LAD', level: 4 },
    'lad-dist':  { id: 'lad-dist',    vessel: 'lad',  tag: 'dLAD',   label: 'Distal LAD, after D2', short: 'Distal LAD', level: 5 },
    s1:          { id: 's1',          vessel: 's1',   tag: 'S1',     label: 'First septal perforator (S1)', short: 'Septal (S1)', level: 3 },
    d1:          { id: 'd1',          vessel: 'd1',   tag: 'D1',     label: 'First diagonal branch (D1)', short: 'First diagonal (D1)', level: 4 },
    ramus:       { id: 'ramus',       vessel: 'ramus',tag: 'Ramus',  label: 'Ramus intermedius branch', short: 'Ramus intermedius', level: 2 },
    'lcx-prox':  { id: 'lcx-prox',    vessel: 'lcx',  tag: 'pLCx',   label: 'Proximal LCx, before OM1', short: 'Proximal LCx', level: 2 },
    om1:         { id: 'om1',         vessel: 'om1',  tag: 'OM1',    label: 'First obtuse marginal (OM1)', short: 'Obtuse marginal (OM1)', level: 3 },
    'lcx-dist':  { id: 'lcx-dist',    vessel: 'lcx',  tag: 'dLCx',   label: 'Distal LCx (posterolateral / AV groove)', short: 'Distal LCx', level: 4 },
    'rca-prox':  { id: 'rca-prox',    vessel: 'rca',  tag: 'pRCA',   label: 'Proximal RCA, before RV marginal branch', short: 'Proximal RCA', level: 1 },
    'rv-branch': { id: 'rv-branch',   vessel: 'rv',   tag: 'RV br',  label: 'Right ventricular acute marginal branch', short: 'RV branch', level: 2 },
    'rca-mid':   { id: 'rca-mid',     vessel: 'rca',  tag: 'mRCA',   label: 'Mid RCA, after RV marginal branch', short: 'Mid RCA', level: 3 },
    'rca-dist':  { id: 'rca-dist',    vessel: 'rca',  tag: 'dRCA',   label: 'Distal RCA, before the crux (PDA + PL)', short: 'Distal RCA', level: 4 },
    pda:         { id: 'pda',         vessel: 'pda',  tag: 'PDA',    label: 'Posterior descending artery (PDA)', short: 'PDA', level: 5 }
  };

  const PROX_DIST_CHAINS = {
    lm: ['lm', 'lad-prox', 'lad-mid-s1', 'lad-mid', 'lad-dist'],
    lad: ['lm', 'lad-prox', 'lad-mid-s1', 'lad-mid', 'lad-dist'],
    d1: ['lad-prox', 'd1'],
    s1: ['lad-prox', 's1'],
    ramus: ['lm', 'ramus'],
    lcx: ['lm', 'lcx-prox', 'lcx-dist'],
    om1: ['lcx-prox', 'om1'],
    rca: ['rca-prox', 'rca-mid', 'rca-dist', 'pda'],
    rv: ['rca-prox', 'rv-branch'],
    pda: ['rca-dist', 'pda']
  };

  function arteryChainFor(culpritId, anatomy) {
    const id = culpritId || 'none';
    if (id === 'none' || !CULPRITS[id]) return { trunk: 'none', steps: [] };
    const v = CULPRITS[id].vessel;
    if (v === 'lm' || v === 'lad' || v === 'd1' || v === 's1' || v === 'ramus') {
      const steps = ['lm', 'lad-prox', 'lad-mid-s1', 'lad-mid', 'lad-dist', 's1', 'd1'];
      if (anatomy?.ramus || id === 'ramus') steps.push('ramus');
      return { trunk: 'lad', steps };
    }
    if (v === 'lcx' || v === 'om1') {
      return { trunk: 'lcx', steps: ['lm', 'lcx-prox', 'om1', 'lcx-dist'] };
    }
    if (v === 'rca' || v === 'rv' || v === 'pda') {
      return { trunk: 'rca', steps: ['rca-prox', 'rv-branch', 'rca-mid', 'rca-dist', 'pda'] };
    }
    return { trunk: 'none', steps: [] };
  }

  function segmentSupplyShare(segId, anatomy) {
    const dom = anatomy.dominance || 'right';
    const wrap = anatomy.wraparound !== false;
    const ram = !!anatomy.ramus;
    const s = {};
    // Build per-segment arterial shares (fraction of perfusion owned by named terminal trunks).
    if (segId === 1) { s['lad-prox'] = 0.80; s.d1 = 0.20; }
    else if (segId === 2) { s['lad-prox'] = 0.50; s.s1 = 0.50; }
    else if (segId === 7) { s['lad-mid'] = 0.72; s.d1 = 0.28; }
    else if (segId === 8) { s['lad-mid'] = 0.72; s.s1 = 0.28; }
    else if (segId === 13) { s['lad-dist'] = 0.90; s['lad-mid'] = 0.10; }
    else if (segId === 14) { s['lad-dist'] = 0.75; s.s1 = 0.25; }
    else if (segId === 17) {
      if (wrap) { s['lad-dist'] = 0.90; s.pda = 0.10; }
      else { s['lad-dist'] = 0.68; s.pda = 0.32; }
    }
    else if (segId === 15) {
      if (wrap) { s['lad-dist'] = 0.78; s.pda = 0.22; }
      else { s['lad-dist'] = 0.22; s.pda = 0.78; }
    }
    else if (segId === 16) { s['lad-dist'] = 0.62; s.d1 = 0.14; s.om1 = 0.24; }
    else if (segId === 6) { s.d1 = ram ? 0.20 : 0.68; s.ramus = ram ? 0.68 : 0; s.om1 = ram ? 0.12 : 0.20; s['lcx-prox'] = ram ? 0 : 0.12; }
    else if (segId === 12) { s.d1 = ram ? 0.24 : 0.60; s.ramus = ram ? 0.56 : 0; s.om1 = ram ? 0.20 : 0.30; }
    else if (segId === 5) {
      if (dom === 'left') { s['lcx-dist'] = 0.65; s.om1 = 0.35; }
      else if (dom === 'co') { s['lcx-dist'] = 0.45; s.om1 = 0.30; s['rca-dist'] = 0.25; }
      else { s['lcx-dist'] = 0.48; s.om1 = 0.22; s['rca-dist'] = 0.30; }
    }
    else if (segId === 11) {
      if (dom === 'left') { s['lcx-dist'] = 0.60; s.om1 = 0.40; }
      else if (dom === 'co') { s['lcx-dist'] = 0.40; s.om1 = 0.38; s['rca-dist'] = 0.22; }
      else { s['lcx-dist'] = 0.38; s.om1 = 0.38; s['rca-dist'] = 0.24; }
    }
    else if (segId === 3) { s.pda = 0.85; s.s1 = 0.15; }
    else if (segId === 9) { s.pda = 0.80; s.s1 = 0.20; }
    else if (segId === 4) { s.pda = 0.90; s['rca-dist'] = 0.10; }
    else if (segId === 10) { s.pda = 0.90; s['rca-dist'] = 0.10; }
    else if (segId === 18) { s['rv-branch'] = 0.72; s['rca-prox'] = 0.28; }
    else if (segId === 19) { s['rv-branch'] = 0.65; s['rca-mid'] = 0.35; }

    // Map terminal PDA ownership to RCA vs LCx by coronary dominance, while preserving direct 'pda' trunk.
    const out = Object.assign({}, s);
    if (s.pda) {
      if (dom === 'left') { out['lcx-dist'] = (out['lcx-dist'] || 0) + s.pda * 0.85; out['rca-dist'] = (out['rca-dist'] || 0) + s.pda * 0.15; }
      else if (dom === 'co') { out['lcx-dist'] = (out['lcx-dist'] || 0) + s.pda * 0.45; out['rca-dist'] = (out['rca-dist'] || 0) + s.pda * 0.55; }
      else { out['rca-dist'] = (out['rca-dist'] || 0) + s.pda; }
    }
    return out;
  }

  function occludedSet(culpritId, dom = 'right') {
    const map = {
      none: [],
      lm: ['lm', 'lad-prox', 'lad-mid-s1', 'lad-mid', 'lad-dist', 's1', 'd1', 'ramus', 'lcx-prox', 'om1', 'lcx-dist'],
      'lad-prox': ['lad-prox', 'lad-mid-s1', 'lad-mid', 'lad-dist', 's1', 'd1'],
      'lad-mid-s1': ['lad-mid-s1', 'lad-mid', 'lad-dist', 'd1'],
      'lad-mid': ['lad-mid', 'lad-dist'],
      'lad-dist': ['lad-dist'],
      s1: ['s1'],
      d1: ['d1'],
      ramus: ['ramus'],
      'lcx-prox': ['lcx-prox', 'om1', 'lcx-dist'],
      om1: ['om1'],
      'lcx-dist': ['lcx-dist'],
      'rca-prox': ['rca-prox', 'rv-branch', 'rca-mid', 'rca-dist'],
      'rv-branch': ['rv-branch'],
      'rca-mid': ['rca-mid', 'rca-dist'],
      'rca-dist': ['rca-dist'],
      pda: ['pda']
    };
    const set = new Set(map[culpritId] || []);
    if (dom === 'left' && (culpritId === 'lcx-prox' || culpritId === 'lcx-dist' || culpritId === 'lm')) set.add('pda');
    else if (dom !== 'left' && (culpritId === 'rca-prox' || culpritId === 'rca-mid' || culpritId === 'rca-dist')) set.add('pda');
    return set;
  }

  function computeModel(state) {
    const mimic = state.mimic || 'none';
    const anatomy = state.anatomy || { dominance: 'right', wraparound: true, ramus: false };
    const occ = mimic !== 'none' ? new Set() : occludedSet(state.culprit || 'lad-prox', anatomy.dominance || 'right');
    const phase = clamp(state.phase ?? 0.38, 0, 1);
    const repState = state.reperfusion || 'occluded'; // 'occluded' | 'rep-early' | 'rep-late'
    const subendo = clamp(state.subendocardial || 0, 0, 1.5);

    const segStates = SEGMENTS.map(seg => {
      let loss = 0;
      if (mimic === 'takotsubo') {
        loss = (seg.ring === 'mid' || seg.ring === 'apical' || seg.ring === 'apex') ? 0.92 : 0;
      } else if (mimic === 'aneurysm') {
        loss = ([7, 8, 13, 14, 15, 16, 17].includes(seg.id)) ? 0.90 : 0;
      } else if (mimic === 'none') {
        const shares = segmentSupplyShare(seg.id, anatomy);
        for (const [k, v] of Object.entries(shares)) {
          if (k === 'pda') continue;
          if (occ.has(k)) loss += v;
        }
        // Direct isolated PDA occlusion captures 100% of s.pda territory regardless of upstream dominance.
        if (state.culprit === 'pda' && shares.pda) {
          loss = Math.max(loss, shares.pda);
        }
        loss = clamp(loss, 0, 1);
      }
      // RWMA grade: 'normal' | 'hyperkinetic' | 'hypokinetic' | 'akinetic' | 'dyskinetic'
      let motion = 'normal';
      if (mimic === 'takotsubo') {
        if (['apical', 'apex'].includes(seg.ring)) motion = 'dyskinetic';
        else if (loss >= 0.65) motion = 'akinetic';
        else if (seg.id <= 17 && loss < 0.05) motion = 'hyperkinetic';
      } else if (mimic === 'none' && occ.size === 0 && subendo >= 0.45 && seg.id <= 17) {
        motion = 'hypokinetic';
      } else if (loss >= 0.65) {
        motion = (mimic === 'aneurysm' || (phase >= 0.78 && repState === 'occluded' && ['apical', 'apex'].includes(seg.ring))) ? 'dyskinetic'
          : (repState === 'occluded' ? (phase >= 0.18 ? 'akinetic' : 'hypokinetic') : 'hypokinetic');
      } else if (loss >= 0.22) {
        motion = 'hypokinetic';
      } else if (mimic === 'none' && subendo >= 0.45 && seg.id <= 17) {
        motion = 'hypokinetic';
      } else if (occ.size > 0) {
        motion = (seg.id <= 17 && loss < 0.05) ? 'hyperkinetic' : 'normal';
      }
      return { seg, loss, motion };
    });

    // Regional % at risk across named territories
    const regionAcc = {};
    for (const s of segStates) {
      const r = s.seg.region;
      if (!regionAcc[r]) regionAcc[r] = { sum: 0, max: 0, n: 0 };
      regionAcc[r].sum += s.loss;
      regionAcc[r].n += 1;
    }
    const territories = Object.entries(regionAcc)
      .map(([region, a]) => ({ region, pct: Math.round((a.sum / a.n) * 100) }))
      .filter(t => t.pct >= 10)
      .sort((a, b) => b.pct - a.pct);

    // WMSI & LVEF across 17 LV segments (ASE/EACVI: normal & hyperkinetic = 1)
    const lvSegs = segStates.slice(0, 17);
    const scoreOf = m => m === 'dyskinetic' ? 4 : m === 'akinetic' ? 3 : m === 'hypokinetic' ? 2 : 1;
    const wmsi = lvSegs.reduce((acc, s) => acc + scoreOf(s.motion), 0) / 17;
    const lvef = clamp(Math.round(64 - (wmsi - 1) * 26), 15, 64);

    // Injury vector across ischemic segments
    let vx = 0, vy = 0, vz = 0, totalLoss = 0;
    for (const s of segStates) {
      if (s.loss <= 0.05) continue;
      vx += s.loss * s.seg.dir[0];
      vy += s.loss * s.seg.dir[1];
      vz += s.loss * s.seg.dir[2];
      totalLoss += s.loss;
    }
    if (subendo > 0.01) {
      vx += subendo * (-1.35);
      vy += subendo * (2.25);
      vz += subendo * (-0.55);
    }
    // Morphology rotation overrides (S1 -> precordial swirl shifts anterior vector rightward/septally to oppose V5–V6)
    if (state.swirl && totalLoss > 0 && ['lad-prox', 'lad-mid-s1', 'lm'].includes(state.culprit)) {
      vx = -1.65; vy = 0.65; vz = 0.85;
    } else if (state.culprit === 'lad-dist' && anatomy.wraparound !== false && mimic === 'none') {
      // Type III wraparound LAD directs apical vector slightly further inferiorly so II, III, aVF all elevate cleanly
      vx *= 0.65; vy -= 0.45;
    }

    const vLen = Math.hypot(vx, vy, vz);
    return { occ, segStates, territories, wmsi: +wmsi.toFixed(2), lvef, vector: [vx, vy, vz], vLen, totalLoss };
  }

  /* ── 2. Exact Einthoven/Goldberger + Precordial Proximity ECG Synthesizer ── */
  const CHEST_LEADS_VECTORS = {
    V1:  { x: -0.44, y: 0.14,  z: 0.46, proxPosterior: -0.68, proxRV: 0.56, proxBasalSept: 0.92, proxHighLat: 0.00 },
    V2:  { x: -0.10, y: 0.10,  z: 0.99, proxPosterior: -0.78, proxRV: 0.06, proxBasalSept: 0.34, proxHighLat: 0.48 },
    V3:  { x:  0.26, y: -0.06, z: 0.96, proxPosterior: -0.65, proxRV: 0.00, proxBasalSept: 0.08, proxHighLat: -0.52 },
    V4:  { x:  0.60, y: -0.20, z: 0.77, proxPosterior: -0.38, proxRV: 0.00, proxBasalSept: 0.00, proxHighLat: -0.64 },
    V5:  { x:  0.84, y: -0.14, z: 0.52, proxPosterior: -0.12, proxRV: 0.00, proxBasalSept: 0.00, proxHighLat: -0.72 },
    V6:  { x:  0.96, y: -0.08, z: 0.25, proxPosterior:  0.14, proxRV: 0.00, proxBasalSept: 0.00, proxHighLat: -0.70 },
    V4R: { x: -0.68, y:  0.04, z: 0.18, proxPosterior: -0.18, proxRV: 0.95, proxBasalSept: 0.10, proxHighLat: 0.00 },
    V7:  { x:  0.82, y: -0.12, z: -0.56, proxPosterior: 0.68, proxRV: 0.00, proxBasalSept: 0.00, proxHighLat: 0.10 },
    V8:  { x:  0.46, y: -0.14, z: -0.88, proxPosterior: 0.84, proxRV: 0.00, proxBasalSept: 0.00, proxHighLat: 0.00 },
    V9:  { x:  0.10, y: -0.12, z: -0.99, proxPosterior: 0.88, proxRV: 0.00, proxBasalSept: 0.00, proxHighLat: 0.00 }
  };

  function limbFromIandII(lead, vI, vII) {
    if (lead === 'I') return vI;
    if (lead === 'II') return vII;
    if (lead === 'III') return vII - vI;
    if (lead === 'aVR') return -(vI + vII) / 2;
    if (lead === 'aVL') return vI - vII / 2;
    if (lead === 'aVF') return vII - vI / 2;
    return 0;
  }

  function systolicCutoff(rate = 74) {
    // Electromechanical systole occupies a larger share of the cardiac cycle during tachycardia as diastole shortens disproportionately.
    return clamp(0.38 + (clamp(rate, 40, 160) - 74) * 0.0016, 0.31, 0.50);
  }

  function systolicFraction(tPhase, rate = 74) {
    const ph = ((tPhase % 1) + 1) % 1;
    const cut = systolicCutoff(rate);
    return ph < cut ? Math.sin((ph / cut) * Math.PI) : 0;
  }

  function computeCardiacCycleSnapshot(tPhase, state, model, ecg) {
    const ph = ((tPhase % 1) + 1) % 1;
    const rate = clamp(ecg?.rate || 74, 36, 170);
    const rrMs = 60000 / rate;
    const cut = systolicCutoff(rate);
    const prMs = ecg?.prMs || 160;
    const qrsMs = ecg?.qrsMs || 90;
    const cond = (state && state.conduction) || (ecg && ecg.cond) || 'normal';
    const mimic = (state && state.mimic) || 'none';
    const isHyperK = mimic === 'hyperk';

    // Asymmetric brisk ventricular ejection curve (preserving systolicCutoff window)
    const ventCurve = u => {
      const p = ((u % 1) + 1) % 1;
      if (p >= cut) return 0;
      return clamp(Math.sin(Math.pow(p / cut, 0.78) * Math.PI), 0, 1);
    };

    const beatLV = cond === 'lbbb' ? ventCurve(ph - 0.068) : ventCurve(ph);
    const beatRV = (cond === 'rbbb' || cond === 'bifasc') ? ventCurve(ph - 0.062) : ventCurve(ph + (cond === 'lbbb' ? 0.014 : 0.008));

    // Atrial kick anchored to actual PR interval before QRS at ph = 0 (or independent sinus rate during 3° Complete AVB)
    const avCompleteBlock = cond === 'av-complete';
    const atrialRate = avCompleteBlock ? (ecg?.atrialRate || 76) : rate;
    const aPh = avCompleteBlock ? (((ph * (atrialRate / Math.max(30, rate))) % 1 + 1) % 1) : ph;
    const prFrac = clamp((prMs + 28) / rrMs, 0.14, 0.42);
    const pStart = avCompleteBlock ? 0.10 : (1 - prFrac);
    const pWin = avCompleteBlock ? 0.24 : Math.max(0.06, (0.985 - pStart) * 0.56);
    const pPeakT = pStart + pWin * 0.5;
    let beatAtria = 0;
    if (aPh >= pStart && aPh < pStart + pWin * 1.15) {
      beatAtria = Math.sin(clamp((aPh - pStart) / (pWin * 1.15), 0, 1) * Math.PI);
    }

    // Stroke factors from model hemodynamics
    const segStates = (model && model.segStates) || [];
    const rvLoss = segStates.length >= 19
      ? clamp(((segStates[17]?.loss || 0) + (segStates[18]?.loss || 0)) * 0.5, 0, 1)
      : 0;
    const lvStroke = clamp(((model && model.lvef) ?? 62) / 60, 0.38, 1.05);
    const rvStroke = clamp(1 - rvLoss * 0.55, 0.42, 1.0);

    // 4 anatomical heart valves: inlet (TV/MV) & outlet (PV/AoV) never open simultaneously
    const ivcEnd = 0.045;
    const ivrEnd = cut + 0.035;
    const aoOpen = (ph >= ivcEnd && ph < cut - 0.01)
      ? clamp(Math.sin(Math.pow((ph - ivcEnd) / Math.max(0.06, cut - ivcEnd - 0.01), 0.72) * Math.PI) * (0.65 + 0.35 * lvStroke), 0, 1)
      : 0;
    const pvShift = (cond === 'rbbb' || cond === 'bifasc') ? 0.04 : 0;
    const pvStart = ivcEnd + pvShift;
    const pvEnd = Math.min(cut + pvShift * 0.65, ivrEnd - 0.01);
    const pvOpen = (ph >= pvStart && ph < pvEnd)
      ? clamp(Math.sin(Math.pow((ph - pvStart) / Math.max(0.06, pvEnd - pvStart), 0.72) * Math.PI) * (0.68 + 0.32 * rvStroke), 0, 1)
      : 0;

    let mvOpen = 0, tvOpen = 0;
    if (ph >= ivrEnd && ph < 0.985) {
      const fillFrac = (ph - ivrEnd) / Math.max(0.10, 0.985 - ivrEnd);
      const eWave = Math.sin(clamp(fillFrac / 0.48, 0, 1) * Math.PI);
      const aWave = beatAtria * 0.92;
      const fusion = clamp((rate - 90) / 50, 0, 1);
      mvOpen = clamp(0.10 + Math.max(eWave * 0.90, aWave) + eWave * aWave * 0.18 * fusion, 0.08, 1);
      tvOpen = clamp(0.12 + Math.max(eWave * 0.88, aWave * 0.94) + eWave * aWave * 0.16 * fusion, 0.10, 1);
    }

    // Windkessel great-vessel compliance pulses
    const aortaPulse = (ph >= 0.05 && ph < cut + 0.12)
      ? Math.sin(Math.pow((ph - 0.05) / (cut + 0.07), 0.76) * Math.PI) * clamp(lvStroke, 0.45, 1.05)
      : (ph >= cut + 0.12 ? 0.22 * Math.exp(-(ph - cut - 0.12) * 5.0) * lvStroke : 0);
    const paPulse = (ph >= 0.04 + pvShift && ph < cut + 0.11 + pvShift * 0.5)
      ? Math.sin(Math.pow((ph - 0.04 - pvShift) / Math.max(0.08, cut + 0.07), 0.76) * Math.PI) * rvStroke
      : 0;

    // Intramural coronary flow: LCA is diastolic-predominant; RCA persists through systole
    const corFlowLeft = clamp(lerp(0.98, 0.16, Math.max(beatLV, aoOpen * 0.6)), 0.12, 1);
    const corFlowRight = clamp(lerp(0.94, 0.56, beatRV), 0.45, 1);

    const sysBP = Math.round(lerp(80, 124, lvStroke) - (rvLoss >= 0.65 ? 16 : 0));
    const diaBP = Math.round(lerp(52, 78, lvStroke) - (rvLoss >= 0.65 ? 8 : 0));
    const lvPressure = Math.round(lerp(8, sysBP, clamp(Math.max(beatLV, aoOpen * 0.9), 0, 1)));
    const rvPeak = rvLoss >= 0.6 ? 21 : 26;
    const rvPressure = Math.round(lerp(4, rvPeak, clamp(Math.max(beatRV, pvOpen * 0.9), 0, 1)));

    // Electrical depolarization cycle (SA -> Atria -> AV node delay -> His -> LBB/RBB -> Purkinje -> T repol)
    const saGlow = Math.exp(-0.5 * Math.pow(wrapAngleDiff((aPh - (pStart - 0.01)) * Math.PI * 2, 0) / 0.24, 2));
    const atrialSweep = (aPh >= pStart - 0.01 && aPh < pPeakT + pWin * 0.75)
      ? clamp((aPh - (pStart - 0.01)) / Math.max(0.05, pWin * 1.15), 0, 1)
      : -1;
    const avStart = pPeakT;
    const avStalled = avCompleteBlock || prMs >= 210 || cond === 'av-delay';
    const avGlow = avCompleteBlock
      ? Math.max(0.35, Math.exp(-0.5 * Math.pow(wrapAngleDiff((aPh - (avStart + 0.08)) * Math.PI * 2, 0) / 0.28, 2)))
      : ((ph >= avStart && ph < 0.025 + (avStalled ? 0.025 : 0)) || ph >= avStart
        ? Math.exp(-0.5 * Math.pow(((ph < 0.25 ? ph + 1 : ph) - (avStart + (1 - avStart) * (avStalled ? 0.52 : 0.58))) / clamp(prMs / rrMs * (avStalled ? 0.62 : 0.46), 0.03, 0.22), 2))
        : 0);
    const condScale = isHyperK ? 1.42 : (['lbbb', 'rbbb', 'bifasc', 'av-complete'].includes(cond) ? 1.25 : 1.0);
    const hisGlow = ph < 0.055 * condScale ? Math.sin(clamp(ph / (0.055 * condScale), 0, 1) * Math.PI) : 0;
    const bbWin = 0.085 * condScale;
    const rawBB = ph >= 0.018 && ph <= 0.018 + bbWin * 1.4 ? clamp((ph - 0.018) / bbWin, 0, 1) : -1;
    const lbbStalled = cond === 'lbbb';
    const rbbStalled = cond === 'rbbb' || cond === 'bifasc';
    const lafStalled = cond === 'lbbb' || cond === 'bifasc';
    const lbbSweep = rawBB < 0 ? -1 : (lbbStalled ? Math.min(0.24, rawBB * 1.4) : rawBB);
    const rbbSweep = rawBB < 0 ? -1 : (rbbStalled ? Math.min(0.26, rawBB * 1.4) : rawBB);
    const purkEnd = 0.065 + 0.12 * condScale;
    const purkGlow = (ph >= 0.045 && ph <= purkEnd)
      ? Math.sin(((ph - 0.045) / (purkEnd - 0.045)) * Math.PI)
      : 0;
    const repolGlow = (ph >= cut * 0.52 && ph <= cut + 0.10)
      ? Math.sin(((ph - cut * 0.52) / (cut * 0.48 + 0.10)) * Math.PI)
      : 0;

    let stageLabel = 'Diastolic Passive Filling';
    let ecgWaveTag = 'Baseline · TP';
    if (avCompleteBlock) {
      stageLabel = ph < cut ? 'Ventricular Escape Systole (3° AVB)' : 'AV Dissociation · P marches independently';
      ecgWaveTag = '3° CHB';
    } else if (ph >= pStart && ph < avStart + 0.02) {
      stageLabel = 'Atrial Kick (LA/RA Contraction)';
      ecgWaveTag = 'P wave';
    } else if (ph >= avStart + 0.02 && ph <= 0.995) {
      stageLabel = avStalled ? 'Prolonged AV Nodal Delay' : 'AV Nodal Delay';
      ecgWaveTag = `PR (${prMs} ms)`;
    } else if (ph < ivcEnd) {
      stageLabel = 'Isovolumetric Contraction (S1)';
      ecgWaveTag = `QRS (${qrsMs} ms)`;
    } else if (ph < cut * 0.65) {
      stageLabel = 'Ventricular Ejection (ST)';
      ecgWaveTag = 'QRS–ST';
    } else if (ph < cut) {
      stageLabel = 'Repolarization & Ejection End';
      ecgWaveTag = 'T wave';
    } else if (ph < ivrEnd) {
      stageLabel = 'Isovolumetric Relaxation (S2)';
      ecgWaveTag = 'T end';
    } else if (ph < ivrEnd + (1 - ivrEnd) * 0.45) {
      stageLabel = 'Early Ventricular Fill · Peak Cor Flow';
      ecgWaveTag = 'Diastole';
    }

    const occCount = (model && model.occ) ? model.occ.size : 0;
    const corStatus = (state && state.mimic !== 'none')
      ? (state.mimic === 'takotsubo' ? 'Unobstructed · Stress Injury' : 'Coronaries Patent')
      : occCount === 0
        ? ((state && (state.subendocardial || 0) >= 0.4) ? 'Subendocardial Supply–Demand' : 'Patent · Diastolic Peak')
        : (state && state.reperfusion && state.reperfusion !== 'occluded')
          ? 'TIMI 3 Restored'
          : 'TIMI 0 · Distal Stasis';

    return {
      ph, rate, cut, prMs, qrsMs, cond,
      beatLV, beatRV, beatAtria,
      mvOpen, tvOpen, aoOpen, pvOpen,
      aortaPulse, paPulse,
      corFlowLeft, corFlowRight,
      sysBP, diaBP, lvPressure, rvPressure,
      saGlow, atrialSweep, avGlow, avStalled, avCompleteBlock, hisGlow, lbbSweep, rbbSweep,
      lbbStalled, rbbStalled, lafStalled, purkGlow, repolGlow,
      stageLabel, ecgWaveTag, corStatus
    };
  }

  function ecgForState(state, model) {
    const mimic = state.mimic || 'none';
    const phase = clamp(state.phase ?? 0.38, 0, 1);
    const repState = state.reperfusion || 'occluded';
    const cond = state.conduction || 'normal';
    const anatomy = state.anatomy || { dominance: 'right', wraparound: true, ramus: false };
    const subendo = clamp(state.subendocardial || 0, 0, 1.5);
    const [vx, vy, vz] = model.vector;

    // Phase-dependent multipliers (acute ST amplitude peaks near phase 0.36; T peaks hyperacutely near 0.12, then inverts; Q grows in completed)
    let stGain = 0, tGain = 0, tDir = 1, qLossFrac = 0, prShift = 0, rate = 74, prMs = 160, qrsMs = 90;
    let repPhaseMode = 'normal'; // 'normal' | 'hyperacute' | 'acute' | 'evolving' | 'completed' | 'wellens-a' | 'wellens-b'
    if (cond === 'rbbb') qrsMs = 140;
    if (cond === 'bifasc') qrsMs = 144;
    if (cond === 'lbbb') qrsMs = 150;
    if (cond === 'av-delay') {
      prMs = 280;
      if (model.totalLoss === 0 && mimic === 'none') rate = 58;
    }
    if (cond === 'av-complete') {
      qrsMs = 136;
      prMs = 0;
    }

    if (mimic !== 'none') {
      if (mimic === 'pericarditis') { rate = 102; prShift = -0.055; }
      else if (mimic === 'earlyrep') { rate = 58; }
      else if (mimic === 'lvh') { rate = 76; }
      else if (mimic === 'hyperk') { rate = 70; prMs = 220; qrsMs = 132; }
      else if (mimic === 'aneurysm') { rate = 74; qLossFrac = 0.88; }
      else if (mimic === 'takotsubo') { rate = 98; }
    } else if (model.totalLoss > 0 || subendo > 0) {
      // Rate & AV conduction coupling: large anterior/LM territory triggers sinus tachycardia; proximal RCA or left-dom LCx causes bradycardia / 1st-degree AV block
      const largeAnt = ['lm', 'lad-prox', 'lad-mid-s1'].includes(state.culprit) && repState === 'occluded';
      const avNodalAtRisk = (anatomy.dominance === 'right' && ['rca-prox', 'rca-mid', 'rca-dist'].includes(state.culprit))
        || (anatomy.dominance === 'left' && ['lcx-prox', 'lcx-dist'].includes(state.culprit));
      if (largeAnt && model.totalLoss >= 4.0) rate = 104;
      else if (avNodalAtRisk && repState === 'occluded') { rate = 54; prMs = 260; }
      else if (model.totalLoss >= 3.0) rate = 88;

      if (repState === 'rep-early') {
        repPhaseMode = 'wellens-a';
        stGain = 0.04;
        tGain = 0.34;
        tDir = -1;
      } else if (repState === 'rep-late') {
        repPhaseMode = 'wellens-b';
        stGain = 0.01;
        tGain = 0.78;
        tDir = -1;
        qLossFrac = 0;
      } else {
        if (phase < 0.20) {
          repPhaseMode = 'hyperacute';
          stGain = lerp(0.03, 0.14, phase / 0.20);
          tGain = 0.68;
          tDir = 1;
        } else if (phase < 0.55) {
          repPhaseMode = 'acute';
          stGain = lerp(0.24, 0.34, Math.sin(((phase - 0.20) / 0.35) * Math.PI));
          tGain = 0.48;
          tDir = 1;
        } else if (phase < 0.80) {
          repPhaseMode = 'evolving';
          stGain = lerp(0.25, 0.11, (phase - 0.55) / 0.25);
          tGain = 0.56;
          tDir = -0.82;
          qLossFrac = lerp(0.2, 0.65, (phase - 0.55) / 0.25);
        } else {
          repPhaseMode = 'completed';
          stGain = 0.06;
          tGain = 0.68;
          tDir = -1;
          qLossFrac = 0.85;
        }
      }
    }
    if (cond === 'av-delay') prMs = Math.max(prMs, 280);
    if (cond === 'av-complete') { rate = 38; prMs = 0; }

    // Limb injury field synthesized solely in I and II -> derived across III, aVR, aVL, aVF
    const normDiv = Math.max(1.2, model.totalLoss * 0.48 + subendo * 0.65);
    const ux = vx / normDiv, uy = vy / normDiv, uz = vz / normDiv;
    const limbScale = Math.min(1.15, (model.totalLoss * 0.26 + subendo * 0.55) * 0.42);
    let lStI  = ux * stGain * limbScale;
    let lStII = (0.5 * ux - 0.8660254 * uy) * stGain * limbScale;
    let lTI   = ux * tGain * tDir * limbScale * 1.15;
    let lTII  = (0.5 * ux - 0.8660254 * uy) * tGain * tDir * limbScale * 1.15;
    // LBBB limb discordance & isolated high-lateral D1/ramus tilt keep III/aVL/aVR/aVF Einthoven/Goldberger exact.
    if (state.culprit === 'd1' && repState === 'occluded') { lStI += 0.015; lStII += -0.025; }
    else if (state.culprit === 'ramus' && repState === 'occluded') { lStI += 0.048; lStII += -0.045; }
    if (cond === 'lbbb') { lStI += -0.07; lStII += 0.02; lTI += -0.28; }

    // Mimics adjust limb base shifts while maintaining exact Einthoven identity
    let mStI = 0, mStII = 0, mTI = 0, mTII = 0;
    if (mimic === 'pericarditis') { mStI = 0.15; mStII = 0.20; mTI = 0.14; mTII = 0.18; }
    else if (mimic === 'earlyrep') { mStI = 0.04; mStII = 0.08; mTI = 0.08; mTII = 0.14; }
    else if (mimic === 'lvh') { mStI = -0.09; mStII = -0.06; mTI = -0.26; mTII = -0.14; }
    else if (mimic === 'aneurysm') { mStI = 0.02; mStII = 0.01; mTI = -0.06; mTII = -0.02; }
    else if (mimic === 'hyperk') { mStI = 0.01; mStII = 0.02; mTI = 0.16; mTII = 0.24; }
    else if (mimic === 'takotsubo') { mStI = 0.05; mStII = 0.13; mTI = -0.20; mTII = -0.26; }

    // Regional proximity drivers (posterior basal/mid, RV free wall, high lateral D1/ramus, basal septal S1)
    const lossMap = Object.fromEntries(model.segStates.map(s => [s.seg.id, s.loss]));
    const postLoss = ((lossMap[5] || 0) + (lossMap[11] || 0) + (lossMap[4] || 0) * 0.4) / 2.4;
    const rvLoss   = ((lossMap[18] || 0) + (lossMap[19] || 0)) / 2;
    const d1Loss   = ((lossMap[6] || 0) + (lossMap[12] || 0)) / 2;
    const basalSeptLoss = (lossMap[2] || 0);

    const leads = {};
    const allLeads = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V4R', 'V7', 'V8', 'V9'];
    const baseChestR = { V1: 0.22, V2: 0.42, V3: 0.72, V4: 1.15, V5: 1.40, V6: 1.12, V4R: 0.16, V7: 0.46, V8: 0.34, V9: 0.24 };
    const baseChestS = { V1: -0.92, V2: -0.82, V3: -0.45, V4: -0.22, V5: -0.12, V6: -0.08, V4R: -0.42, V7: -0.12, V8: -0.10, V9: -0.08 };
    const baseChestT = { V1: -0.04, V2: 0.34, V3: 0.48, V4: 0.52, V5: 0.40, V6: 0.30, V4R: 0.12, V7: 0.26, V8: 0.22, V9: 0.18 };
    const NORMAL_T_LIMB_I = 0.24, NORMAL_T_LIMB_II = 0.36;
    const axisDeg = cond === 'bifasc' ? -60 : (cond === 'lbbb' ? -15 : 45);
    const limbR = l => {
      const ang = (axisDeg - { I: 0, II: 60, III: 120, aVR: 210, aVL: 330, aVF: 90 }[l]) * Math.PI / 180;
      const len = l.startsWith('a') ? Math.sqrt(3) / 2 : 1;
      return 1.18 * len * Math.cos(ang);
    };

    for (const l of allLeads) {
      const isLimb = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF'].includes(l);
      let st = 0, tDelta = 0, tShape = 'normal', rAmp = 0, sAmp = 0, qDepth = 0, baseT = 0, notch = false, terminalDistort = false, pr = 0;

      if (isLimb) {
        st = limbFromIandII(l, lStI + mStI, lStII + mStII);
        baseT = limbFromIandII(l, NORMAL_T_LIMB_I, NORMAL_T_LIMB_II);
        tDelta = limbFromIandII(l, lTI + mTI, lTII + mTII);
        rAmp = limbR(l);
        if (mimic === 'lvh' && ['I', 'aVL'].includes(l)) rAmp *= 1.45;
        if (mimic === 'pericarditis') pr = limbFromIandII(l, -0.05, -0.05);
        if (mimic === 'hyperk') tShape = 'peaked';
        if (state.deWinter && model.totalLoss > 0) {
          st = limbFromIandII(l, -0.08, -0.09);
          tDelta = limbFromIandII(l, -0.10, -0.12);
        }
        if (qLossFrac > 0.1 && (lossMap[3] || 0) + (lossMap[4] || 0) + (lossMap[10] || 0) > 1.2) {
          qDepth = limbFromIandII(l, 0.02, -0.34 * qLossFrac);
        }
      } else {
        const cv = CHEST_LEADS_VECTORS[l];
        rAmp = baseChestR[l];
        sAmp = baseChestS[l];
        baseT = baseChestT[l];
        const dot = (ux * cv.x + uy * cv.y + uz * cv.z);
        const chestGain = clamp(0.22 + model.totalLoss * 0.14, 0.28, 0.86);
        const latShift = ['d1', 'ramus'].includes(state.culprit) ? cv.proxHighLat : Math.max(0, cv.proxHighLat);
        let proj = dot * chestGain
          + postLoss * cv.proxPosterior * 0.44
          + rvLoss * cv.proxRV * 0.58
          + basalSeptLoss * cv.proxBasalSept * 0.56
          + d1Loss * latShift * (['d1', 'ramus'].includes(state.culprit) ? 0.68 : 0.44);
        if (state.culprit === 'd1' && ['V3', 'V4', 'V5', 'V6'].includes(l)) proj *= 0.28;
        // Posterior OMI also increases R-wave amplitude in V1–V3
        if (postLoss > 0.35 && ['V1', 'V2', 'V3'].includes(l)) rAmp += postLoss * 0.45;

        st = proj * stGain;
        tDelta = proj * tGain * tDir;
        if (mimic === 'none' && qLossFrac > 0.1 && dot > 0.25 && ['V1', 'V2', 'V3', 'V4', 'V5'].includes(l)) {
          qDepth = -Math.min(0.45, qLossFrac * dot * 0.55);
          rAmp *= Math.max(0.28, 1 - qLossFrac * dot * 0.7);
        }
        if (state.deWinter && ['V2', 'V3', 'V4', 'V5', 'V6'].includes(l) && model.totalLoss > 0) {
          st = -0.17; tDelta = 0.68; tShape = 'dewinter';
        } else if (state.deWinter && l === 'V1' && model.totalLoss > 0) {
          st = 0.06;
          tDelta = Math.max(tDelta, 0.14);
        } else if (state.deWinter && ['V7', 'V8', 'V9'].includes(l) && model.totalLoss > 0) {
          st = 0; tDelta = 0;
        }
        if (repPhaseMode === 'wellens-a' && proj > 0.22 && ['V2', 'V3', 'V4'].includes(l)) tShape = 'biphasic';
        if ((repPhaseMode === 'wellens-b' || repPhaseMode === 'completed') && postLoss > 0.35 && ['V1', 'V2', 'V3'].includes(l)) {
          // Posterior reperfusion upright tall T waves in anterior V1-V3!
          tDelta = postLoss * 0.45;
          tShape = 'normal';
        }
        if (cond === 'normal' && repPhaseMode === 'acute' && st >= 0.22 && ['V2', 'V3'].includes(l)) terminalDistort = true;

        // Mimic precordial fields
        if (mimic === 'pericarditis') {
          st = (l === 'V1' || l === 'V4R') ? 0.0 : (['V3', 'V4', 'V5', 'V6'].includes(l) ? 0.18 : l === 'V2' ? 0.11 : 0.04);
          tDelta = l === 'V4R' ? 0.04 : 0.16;
          pr = l === 'V1' ? 0.035 : (['V2', 'V3', 'V4', 'V5', 'V6'].includes(l) ? -0.055 : 0);
        } else if (mimic === 'earlyrep') {
          const isAntBer = ['V2', 'V3', 'V4'].includes(l);
          const isLatBer = ['V5', 'V6'].includes(l);
          st = isAntBer ? 0.18 : isLatBer ? 0.07 : 0.0;
          tDelta = isAntBer || isLatBer ? 0.24 : 0.06;
          rAmp *= 1.25;
          notch = isAntBer;
        }
        else if (mimic === 'lvh') {
          if (['V1', 'V2'].includes(l)) { sAmp = -1.85; st = 0.16; tDelta = 0.20; }
          else if (l === 'V3') { sAmp = -1.25; st = 0.08; tDelta = 0.08; }
          else if (l === 'V4') { rAmp = 1.65; sAmp = -0.45; st = -0.04; tDelta = -0.15; }
          else if (['V5', 'V6'].includes(l)) { rAmp = 1.92; st = -0.14; tDelta = -0.45; baseT = -0.15; }
        } else if (mimic === 'hyperk') {
          st = ['V1', 'V2'].includes(l) ? 0.12 : 0.02;
          baseT = 0.15; tDelta = ['V2', 'V3', 'V4'].includes(l) ? 0.92 : 0.58; tShape = 'peaked';
        } else if (mimic === 'aneurysm') {
          if (['V1', 'V2', 'V3', 'V4'].includes(l)) { rAmp = 0; sAmp = -1.15; qDepth = 0; st = 0.18; baseT = 0.04; tDelta = -0.08; }
        } else if (mimic === 'takotsubo') {
          if (['V2', 'V3', 'V4', 'V5'].includes(l)) { st = 0.16; tDelta = -0.78; }
          else if (l === 'V6') { tDelta = -0.55; }
          if (l === 'V1') st = 0.0;
        }

        // LBBB / RBBB precordial rules
        if (cond === 'lbbb') {
          if (['V1', 'V2', 'V3'].includes(l)) {
            rAmp = 0.12;
            sAmp = l === 'V3' ? -1.65 : -1.90;
            st = (l === 'V3' ? 0.12 : 0.14) + proj * stGain * 0.95;
            baseT = 0.24;
          } else if (l === 'V4') {
            rAmp = 0.42;
            sAmp = -0.95;
            st = 0.04 + proj * stGain * 0.90;
          } else if (['V5', 'V6'].includes(l)) {
            rAmp = 1.60;
            sAmp = 0.0;
            st = -0.09 + proj * stGain * 0.90;
            baseT = -0.22;
          }
        }
        if ((cond === 'rbbb' || cond === 'bifasc') && ['V1', 'V2'].includes(l)) {
          baseT = -0.18; st += -0.04;
        }
      }

      if (tDelta > 0.30 && repPhaseMode === 'hyperacute') tShape = 'broad';
      leads[l] = {
        lead: l, st: +st.toFixed(3), stMm: +(st * 10).toFixed(1),
        tAmp: +(baseT + tDelta).toFixed(3), tShape, rAmp, sAmp, qDepth, notch, terminalDistort, pr,
        stShape: state.deWinter && ['V2', 'V3', 'V4', 'V5', 'V6'].includes(l)
          ? 'upsloping'
          : (mimic === 'pericarditis' || mimic === 'earlyrep') ? 'concave' : 'convex',
        cond
      };
    }

    // Lead classifications for summary badges (respecting expected discordant LBBB ST offsets)
    const prof = PATIENT_PROFILES[state.patientProfile || 'male40'] || PATIENT_PROFILES.male40;
    const v23ThreshMv = (prof.v23Mm || 2.0) / 10;
    const ste = [], minor = [], std = [];
    for (const l of allLeads) {
      const ld = leads[l];
      const val = ld.st;
      if (cond === 'lbbb') {
        const netPos = (ld.rAmp + ld.sAmp) >= 0;
        const sAbs = Math.abs(ld.sAmp);
        if ((netPos && val >= 0.10) || (!netPos && sAbs > 0 && (val / sAbs) >= 0.25)) ste.push(l);
        else if (!netPos && sAbs > 0 && (val / sAbs) >= 0.15) minor.push(l);
        else if ((['V1', 'V2', 'V3'].includes(l) && val <= -0.10) || (!netPos && val <= -0.10) || (netPos && val <= -0.12)) std.push(l);
      } else {
        const threshold = ['V2', 'V3'].includes(l) ? v23ThreshMv : (['V4R', 'V7', 'V8', 'V9'].includes(l) ? 0.05 : 0.10);
        if (val >= threshold) ste.push(l);
        else if (val >= 0.04) minor.push(l);
        else if (val <= -0.05) std.push(l);
      }
    }

    const autoRate = rate;
    const hasOverride = state.rateOverride !== null && state.rateOverride !== undefined && state.rateOverride !== '' && Number.isFinite(Number(state.rateOverride));
    if (hasOverride) rate = clamp(Math.round(Number(state.rateOverride)), 36, 160);

    const pMult = mimic === 'hyperk' ? 0.25 : 1;
    const avDissociated = cond === 'av-complete';
    return { rate, autoRate, atrialRate: avDissociated ? 76 : rate, avDissociated, isCustomRate: hasOverride && rate !== autoRate, prMs, qrsMs, pMult, cond, repPhaseMode, mimic, leads, ste, minor, std, terminalQrsDistortion: ['V2', 'V3'].some(l => leads[l].terminalDistort) };
  }

  function stSegmentSample(st, dt, qrs, stShape) {
    if (!st) return 0;
    const aj = dt - qrs;
    if (aj < 0) return st * Math.exp(-0.5 * (aj / 4.2) ** 2);
    if (stShape === 'upsloping') {
      return st * Math.max(0, 1 - aj / 138);
    }
    if (stShape === 'concave') {
      return st * (0.72 * Math.exp(-aj / 52) + 0.28 * Math.exp(-0.5 * ((aj - 18) / 30) ** 2) / Math.exp(-0.5 * (18 / 30) ** 2));
    }
    if (st < 0) {
      // Horizontal / planar ischemic STD shelf across ST segment
      const plateau = aj <= 68 ? (0.98 + 0.04 * Math.sin((aj / 68) * Math.PI)) : Math.exp(-0.5 * ((aj - 68) / 34) ** 2);
      return st * (aj < 10 ? lerp(1.0, plateau, aj / 10) : plateau);
    }
    // Acute convex / coved STEMI Pardee dome starting cleanly at J-point without amplitude overshoot
    return st * (aj <= 46 ? 1 + 0.06 * Math.sin((aj / 46) * Math.PI) : Math.exp(-0.5 * ((aj - 46) / 36) ** 2));
  }

  function tWaveSample(tA, dtT, qt, qrs, tShape, baselineOnly) {
    const tPeak = Math.max(115, qt - qrs - 120);
    if (!baselineOnly && tShape === 'biphasic') return 0.26 * gauss(dtT, 125, 22) - 0.42 * gauss(dtT, 182, 24);
    if (!baselineOnly && tShape === 'peaked') return tA * gauss(dtT, Math.min(165, Math.max(110, tPeak - 5)), 17);
    if (!baselineOnly && tShape === 'dewinter') return tA * gauss(dtT, Math.min(150, Math.max(110, tPeak - 15)), 33);
    if (!baselineOnly && tShape === 'broad') return tA * gauss(dtT, Math.max(120, tPeak), dtT < Math.max(120, tPeak) ? 48 : 38);
    return tA * gauss(dtT, tPeak, dtT < tPeak ? 42 : 28);
  }

  function limbBaseSample(baseLead, spec, ecgSpec, baselineOnly) {
    const rr = 60000 / (baselineOnly ? 72 : ecgSpec.rate);
    const beatT = ((spec.tMs % rr) + rr) % rr;
    const avDissoc = !baselineOnly && !!ecgSpec.avDissociated;
    const pr = baselineOnly ? 160 : (avDissoc ? 160 : ecgSpec.prMs);
    const qrs = baselineOnly ? 90 : (ecgSpec.qrsMs || 90);
    const baseQt = 380 + Math.max(0, qrs - 90) * 0.65;
    const qt = baselineOnly ? 380 : clamp(Math.round(baseQt * Math.cbrt(rr / 833)), 250, Math.max(250, rr - pr * 0.55 - 35));
    const dt = beatT - (pr + 40);
    const pAmp = (baselineOnly ? 1 : ecgSpec.pMult) * 0.12;
    let v = 0;
    if (avDissoc) {
      const atrialRR = 60000 / (ecgSpec.atrialRate || 76);
      const pT = ((spec.tMs + 160) % atrialRR + atrialRR) % atrialRR;
      v = pAmp * gauss(pT, 90, 16);
    } else {
      v = pAmp * gauss(dt, -pr + 42, 16);
    }
    if (!baselineOnly && spec.pr) v += spec.pr * gauss(dt, -pr * 0.45, 22);
    const r = spec.rAmp;
    const s = baselineOnly ? -0.14 : spec.sAmp;
    const st = baselineOnly ? 0 : spec.st;
    const tA = baselineOnly ? 0.26 : spec.tAmp;
    const q = baselineOnly ? 0 : spec.qDepth;
    const cond = baselineOnly ? 'normal' : ecgSpec.cond;
    const isRbbbLike = cond === 'rbbb' || cond === 'bifasc';
    if (cond === 'lbbb' && baseLead === 'I') {
      v += 0.96 * gauss(dt, qrs * 0.28, qrs * 0.105) + 0.90 * gauss(dt, qrs * 0.58, qrs * 0.105);
    } else if (cond === 'lbbb' && baseLead === 'II') {
      v += r * gauss(dt, qrs * 0.36, qrs * 0.14) + s * gauss(dt, qrs * 0.66, qrs * 0.13);
    } else {
      if (q) v += q * gauss(dt, 18, 8.5);
      v += r * gauss(dt, qrs * 0.42, Math.max(9, qrs * 0.11));
      v += s * gauss(dt, qrs * 0.72, isRbbbLike && baseLead === 'I' ? 18 : 9);
    }
    v += stSegmentSample(st, dt, qrs, spec.stShape);
    v += tWaveSample(tA, dt - qrs, qt, qrs, spec.tShape, baselineOnly);
    return v;
  }

  function leadWaveformSample(leadSpec, tMs, ecgSpec, baselineOnly = false) {
    // Limb leads synthesize I & II independently and derive III, aVR, aVL, aVF algebraically at every sample.
    if (['I', 'II', 'III', 'aVR', 'aVL', 'aVF'].includes(leadSpec.lead)) {
      const sI = ecgSpec.leads.I, sII = ecgSpec.leads.II;
      const vI = limbBaseSample('I', Object.assign({ tMs }, sI), ecgSpec, baselineOnly);
      if (leadSpec.lead === 'I') return vI;
      const vII = limbBaseSample('II', Object.assign({ tMs }, sII), ecgSpec, baselineOnly);
      if (leadSpec.lead === 'II') return vII;
      if (leadSpec.lead === 'III') return vII - vI;
      if (leadSpec.lead === 'aVR') return -(vI + vII) / 2;
      if (leadSpec.lead === 'aVL') return vI - vII / 2;
      return vII - vI / 2;
    }

    const rr = 60000 / (baselineOnly ? 72 : ecgSpec.rate);
    const beatT = ((tMs % rr) + rr) % rr;
    const avDissoc = !baselineOnly && !!ecgSpec.avDissociated;
    const pr = baselineOnly ? 160 : (avDissoc ? 160 : ecgSpec.prMs);
    const qrs = baselineOnly ? 90 : (ecgSpec.qrsMs || 90);
    const baseQt = 380 + Math.max(0, qrs - 90) * 0.65;
    const qt = baselineOnly ? 380 : clamp(Math.round(baseQt * Math.cbrt(rr / 833)), 250, Math.max(250, rr - pr * 0.55 - 35));
    const qOn = pr + 40;
    const dt = beatT - qOn;

    const pMult = baselineOnly ? 1 : ecgSpec.pMult;
    let v = 0;
    if (avDissoc) {
      const atrialRR = 60000 / (ecgSpec.atrialRate || 76);
      const pT = ((tMs + 160) % atrialRR + atrialRR) % atrialRR;
      v = leadSpec.lead === 'V1'
        ? pMult * (0.05 * gauss(pT, 82, 12) - 0.04 * gauss(pT, 106, 12))
        : pMult * 0.06 * gauss(pT, 90, 16);
    } else {
      v = leadSpec.lead === 'V1'
        ? pMult * (0.05 * gauss(dt, -pr + 34, 12) - 0.04 * gauss(dt, -pr + 58, 12))
        : pMult * 0.06 * gauss(dt, -pr + 42, 16);
    }
    if (!baselineOnly && leadSpec.pr) v += leadSpec.pr * gauss(dt, -pr * 0.45, 22);

    const r = baselineOnly ? ({ V1: 0.22, V2: 0.42, V3: 0.72, V4: 1.15, V5: 1.40, V6: 1.12, V4R: 0.16, V7: 0.46, V8: 0.34, V9: 0.24 }[leadSpec.lead]) : leadSpec.rAmp;
    const s = baselineOnly ? ({ V1: -0.92, V2: -0.82, V3: -0.45, V4: -0.22, V5: -0.12, V6: -0.08, V4R: -0.42, V7: -0.12, V8: -0.10, V9: -0.08 }[leadSpec.lead]) : leadSpec.sAmp;
    const st = baselineOnly ? 0 : leadSpec.st;
    const tA = baselineOnly ? (leadSpec.lead === 'V1' ? -0.04 : 0.36) : leadSpec.tAmp;
    const q = baselineOnly ? 0 : leadSpec.qDepth;

    // QRS depolarization wave
    const cond = baselineOnly ? 'normal' : ecgSpec.cond;
    const isRbbbLike = cond === 'rbbb' || cond === 'bifasc';
    if (cond === 'lbbb' && ['V1', 'V2', 'V3'].includes(leadSpec.lead)) {
      v += 0.12 * gauss(dt, 14, 6) + (s || -1.80) * gauss(dt, qrs * 0.44, qrs * 0.125);
    } else if (cond === 'lbbb' && leadSpec.lead === 'V4') {
      v += 0.38 * gauss(dt, qrs * 0.24, qrs * 0.10) + (s || -0.95) * gauss(dt, qrs * 0.56, qrs * 0.13);
    } else if (cond === 'lbbb' && ['V5', 'V6'].includes(leadSpec.lead)) {
      v += 0.96 * gauss(dt, qrs * 0.28, qrs * 0.105) + 0.90 * gauss(dt, qrs * 0.58, qrs * 0.105);
    } else if (isRbbbLike && ['V1', 'V2'].includes(leadSpec.lead)) {
      v += 0.34 * gauss(dt, qrs * 0.16, 8) - 0.52 * gauss(dt, qrs * 0.36, 9.5) + 0.92 * gauss(dt, qrs * 0.64, 12.5);
    } else {
      if (q) v += q * gauss(dt, 18, 8.5);
      v += r * gauss(dt, qrs * 0.42, Math.max(9, qrs * 0.11));
      const sVal = leadSpec.terminalDistort ? s * 0.15 : s;
      v += sVal * gauss(dt, qrs * 0.72, isRbbbLike && ['V5', 'V6'].includes(leadSpec.lead) ? 18 : 9);
    }

    // J-point early repol fishhook notch placed just on terminal R downstroke before J-point
    if (!baselineOnly && leadSpec.notch) v += 0.14 * gauss(dt, qrs - 12, 3.5);

    // ST segment elevation / depression & T wave
    v += stSegmentSample(st, dt, qrs, leadSpec.stShape);
    v += tWaveSample(tA, dt - qrs, qt, qrs, leadSpec.tShape, baselineOnly);

    return v;
  }

  /* ── 3. Curated Presets (All 29 Clinical Culprit Scenarios) & Guided Content ── */
  const PRESET_GROUPS = [
    {
      title: 'Primary coronary territories',
      items: [
        { id: 'lad-prox', name: 'Proximal LAD', sub: 'Pre-S1 proximal LAD trunk', culprit: 'lad-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'right', wraparound: true },
        { id: 'lad-mid', name: 'Mid LAD', sub: 'Distal to D1 · spares apex', culprit: 'lad-mid', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'right', wraparound: false },
        { id: 'wraparound', name: 'Wraparound LAD', sub: 'Type III apical wraparound', culprit: 'lad-dist', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'right', wraparound: true },
        { id: 'rca-prox', name: 'Proximal RCA', sub: 'RV free-wall preload risk', culprit: 'rca-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'right', wraparound: true },
        { id: 'rca-dist', name: 'Distal RCA', sub: 'Inferoposterior · spares RV', culprit: 'rca-dist', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'right', wraparound: true },
        { id: 'lcx-prox', name: 'Circumflex', sub: 'Posterolateral circumflex', culprit: 'lcx-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'right', wraparound: true },
        { id: 'dom-lcx', name: 'Dominant circumflex', sub: 'LCx supplies PDA & inf wall', culprit: 'lcx-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'left', wraparound: true },
        { id: 'left-main', name: 'Left main', sub: 'Critical bifurcation trunk', culprit: 'lm', phase: 0.38, reperfusion: 'occluded', mimic: 'none', dominance: 'right', wraparound: true }
      ]
    },
    {
      title: 'STEMI-negative OMI patterns',
      items: [
        { id: 'hyperacute-lad', name: 'Hyperacute T waves', sub: 'Ultra-early anterior occlusion', culprit: 'lad-prox', phase: 0.12, reperfusion: 'occluded', mimic: 'none' },
        { id: 'earliest-inf', name: 'Earliest inferior OMI', sub: 'Subtle early reciprocal aVL', culprit: 'rca-mid', phase: 0.11, reperfusion: 'occluded', mimic: 'none' },
        { id: 'south-african', name: 'South African flag', sub: 'High-lateral D1 branch', culprit: 'd1', phase: 0.36, reperfusion: 'occluded', mimic: 'none' },
        { id: 'ramus', name: 'Ramus intermedius', sub: 'LM trifurcation high-lateral', culprit: 'ramus', phase: 0.36, reperfusion: 'occluded', mimic: 'none', ramus: true },
        { id: 'aslanger', name: 'Aslanger pattern', sub: 'Focal PDA + diffuse demand', culprit: 'pda', phase: 0.38, reperfusion: 'occluded', mimic: 'none', subendocardial: 0.75 },
        { id: 'dewinter', name: 'de Winter T waves', sub: 'STD-to-tall-T LAD equivalent', culprit: 'lad-prox', phase: 0.34, reperfusion: 'occluded', mimic: 'none', deWinter: true },
        { id: 'swirl', name: 'Precordial swirl', sub: 'Septal V1–V2 STE + lat STD', culprit: 'lad-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', swirl: true },
        { id: 'om1', name: 'Obtuse marginal', sub: 'Lateral ECG-occult lesion', culprit: 'om1', phase: 0.36, reperfusion: 'occluded', mimic: 'none' },
        { id: 'lbbb-omi', name: 'LBBB + OMI', sub: 'Discordance rule in LBBB', culprit: 'lad-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', conduction: 'lbbb' },
        { id: 'rbbb-lad', name: 'New RBBB + LAD', sub: 'Proximal septal RBB block', culprit: 'lad-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', conduction: 'rbbb' }
      ]
    },
    {
      title: 'Evolution, reperfusion & demand',
      items: [
        { id: 'wellens-a', name: 'Wellens A', sub: 'Biphasic V2–V4 T-wave shift', culprit: 'lad-prox', phase: 0.45, reperfusion: 'rep-early', mimic: 'none' },
        { id: 'wellens-b', name: 'Wellens B', sub: 'Deep symmetric TWI V2–V4', culprit: 'lad-prox', phase: 0.65, reperfusion: 'rep-late', mimic: 'none' },
        { id: 'post-rep', name: 'Posterior reperfusion', sub: 'Tall reciprocal T in V1–V3', culprit: 'lcx-prox', phase: 0.65, reperfusion: 'rep-late', mimic: 'none' },
        { id: 'completed-ant', name: 'Completed anterior MI', sub: 'Established Q waves & TWI', culprit: 'lad-prox', phase: 0.90, reperfusion: 'occluded', mimic: 'none' },
        { id: 'subendo', name: 'Subendocardial ischaemia', sub: 'Diffuse STD + aVR elevation', culprit: 'none', phase: 0.38, reperfusion: 'occluded', mimic: 'none', subendocardial: 1.0 }
      ]
    },
    {
      title: 'Structural & metabolic mimics',
      items: [
        { id: 'pericarditis', name: 'Pericarditis', sub: 'PR-depressed concavities', culprit: 'none', mimic: 'pericarditis' },
        { id: 'earlyrep', name: 'Early repolarisation', sub: 'Benign terminal J-notching', culprit: 'none', mimic: 'earlyrep' },
        { id: 'lvh', name: 'LVH with strain', sub: 'Hypertrophy voltage strain', culprit: 'none', mimic: 'lvh' },
        { id: 'hyperk', name: 'Hyperkalaemia', sub: 'Symmetric narrow tented T', culprit: 'none', mimic: 'hyperk' },
        { id: 'aneurysm', name: 'LV aneurysm', sub: 'Chronic dyskinetic apex', culprit: 'none', mimic: 'aneurysm' },
        { id: 'takotsubo', name: 'Takotsubo', sub: 'Circumferential stress ballooning', culprit: 'none', mimic: 'takotsubo' }
      ]
    }
  ];
  const ALL_PRESETS = PRESET_GROUPS.flatMap(g => g.items);

  const NARRATIVES = {
    lm: {
      summary: 'Total left main occlusion compromises both the LAD and circumflex territories simultaneously: widespread anterior/lateral STE with reciprocal inferior STD and marked cardiogenic shock risk.',
      pearls: [['LM total occlusion vs subtotal LM/3VD', 'Complete left main occlusion creates transmural anterolateral STE (V2–V6, I, aVL). Contrast with subtotal LM or multivessel subendocardial ischaemia, which produces diffuse STD with maximal STE in aVR.']],
      emLinks: [['#chest-pain', 'Chest Pain pathway'], ['#ecg~step-omi-equivalents', 'OMI Equivalents']]
    },
    'lad-prox': {
      summary: 'Occlusion before the first septal (S1) and first diagonal (D1) puts the anterior wall, septum, and high-lateral wall at risk. Expect STE across V1–V5 plus I/aVL, with reciprocal STD in III and aVF.',
      pearls: [
        ['Proximal LAD pattern (pre-S1 & pre-D1)', 'STE in V1 (septal via S1) + STE in I/aVL with reciprocal III/aVF STD (high lateral via D1) identifies proximal LAD occlusion with large territory at risk.'],
        ['Fifth UDMI & 2025 ACS sex/age V2–V3 cutoffs', 'V2–V3 require ≥2.5 mm (men <40), ≥2.0 mm (men ≥40), or ≥1.5 mm (women); terminal QRS distortion (loss of S & J wave in V2–V3) catches subtle LAD OMI even below millimeter cutoffs.']
      ],
      emLinks: [['#ecg~step-ischemia-map', 'Fifth UDMI Criteria'], ['#ecg-explorer~anterior-stemi', 'Explorer Anterior Case']]
    },
    'lad-mid-s1': {
      summary: 'Occlusion between S1 and D1 spares the basal septum (muted V1 STE) while keeping D1 ischemic, so high-lateral STE in aVL/I and reciprocal III/aVF depression remain present.',
      pearls: [['Spared S1 sign', 'V1 ST segment drops back toward baseline once the clot sits distal to the first septal perforator.']]
    },
    'lad-mid': {
      summary: 'Mid-LAD occlusion after D1 spares the high-lateral wall. STE focuses on V2–V5 without I/aVL elevation or inferior reciprocal STD; if LAD does not wrap the apex, II/III/aVF stay quiet.',
      pearls: [['Mid-LAD without wrap', 'Absence of inferior reciprocal depression does NOT reduce urgency; D1 simply originates upstream of the clot.']]
    },
    'lad-dist': {
      summary: 'When a Type III wraparound LAD supplies the inferior apex, distal occlusion produces simultaneous anterior (V3–V6) and inferior (II, III, aVF) STE without reciprocal aVL depression.',
      pearls: [['Wraparound LAD vs pericarditis', 'Coexisting anterior + inferior STE is often mislabeled pericarditis: focal apical/inferior akinesis on POCUS, broad hyperacute T symmetry, and absent PR depression favor OMI.']],
      emLinks: [['#ecg-explorer~wraparound-lad', 'Wraparound LAD in Explorer']]
    },
    d1: {
      summary: 'First diagonal occlusion affects the high-lateral myocardium, raising ST segments in aVL, I, and V2 with reciprocal depression in III and aVF — the classic “South African flag” geometry on a 3×4 printout.',
      pearls: [['South African flag (OMI STEMI-Equivalent)', 'Frequently misses “2 contiguous lead” rules because I/aVL sit apart from V2 on a 3×4 printout. Any new aVL STE with reciprocal III STD requires urgent reperfusion.']],
      emLinks: [['#ecg-explorer~south-african-flag', 'Flag Sign in Explorer']]
    },
    ramus: {
      summary: 'Ramus intermedius occlusion affects a small high-lateral territory and is frequently electrically subtle — minor or sub-threshold shifts in I/aVL with reciprocal STD in III and focal anterolateral hypokinesis on POCUS.',
      pearls: [['Silent high-lateral OMI', 'Reciprocal depression or T-wave flattening in lead III plus persistent ischaemic pain or bedside POCUS RWMA uncovers ramus/OM occlusions.']]
    },
    'lcx-prox': {
      summary: 'Circumflex occlusion targets the posterior (inferolateral) and lateral walls facing away from standard anterior leads. Expect maximal horizontal STD in V1–V3 with upright T waves, STE in V7–V9, and II ≥ III if dominant.',
      pearls: [
        ['Posterior OMI — 2025 ACC/AHA STEMI-Equivalent', 'Horizontal STD maximal in V1–V4 with upright T waves is mirror-image posterior occlusion. Posterior leads V7–V9 (STE ≥0.5 mm; ≥1.0 mm in men <40 per Fourth UDMI 2018, retained in common practice) confirm primary PCI activation.'],
        ['LCx vs RCA in inferior MI', 'In inferior STE, II ≥ III and upright/isoelectric Lead I favor circumflex culpability; III > II with STD in I favors RCA.']
      ],
      emLinks: [['#ecg-explorer~posterior-omi', 'Posterior OMI Case']]
    },
    om1: {
      summary: 'Obtuse marginal (OM1) occlusion is a classic “electrically silent” OMI: standard leads often fall below 1 mm criteria. Bedside POCUS (inferolateral/anterolateral RWMA), V7–V9, and ongoing symptoms guide activation.',
      pearls: [['Silent posterolateral OMI', 'A substantial proportion of acute circumflex/OM occlusions lack classic 1 mm STE on initial ECG; repeat serial tracings every 10–15 min and scan PSAX/A4C.']]
    },
    'lcx-dist': {
      summary: 'Distal LCx occlusion affects the posterolateral / basal lateral LV wall, producing posterior mirror depression in V1–V3 with V7–V9 elevation and lateral V5–V6 STE (more pronounced in left-dominant hearts).',
      pearls: [['Posterior + lateral overlap', 'Check V7–V9 whenever V1–V3 show horizontal STD, even if standard lateral leads only show subtle shifts.']]
    },
    'rca-prox': {
      summary: 'Proximal RCA occlusion (before RV marginal branch) jeopardizes the inferior LV AND right ventricle, and frequently affects the AV nodal artery. Expect III > II STE, STD I/aVL, V4R/V1 STE discordant with V2 STD, and nodal bradycardia.',
      pearls: [
        ['Right ventricular infarction (2025 ACS Guardrail)', 'V4R STE ≥1 mm (≥0.5 mm per Fourth UDMI 2018 V4R threshold, retained in common practice) or V1 STE discordant with V2 STD signals preload-dependent RVMI: avoid nitrates/diuretics and support BP with small crystalloid aliquots if hypotensive.'],
        ['Type A Aortic Dissection & PE Exclusion', 'Stanford Type A dissection can dissect into the RCA ostium (III > II inferior STEMI!) where anticoagulation/lysis can be catastrophic — check pulse/BP deficits and aortic root on PLAX. McConnell’s sign (RV free-wall hypokinesis with preserved RV apical contraction) suggests acute RV pressure overload such as PE; do not confuse it with inferior/RV infarction.']
      ],
      emLinks: [['#ecg-explorer~rv-infarction', 'RV Infarction Case']]
    },
    'rca-mid': {
      summary: 'Mid RCA occlusion (after the RV marginal branch) spares the RV free wall while injuring the inferior LV: III > II STE, reciprocal STD in I and aVL, and posterior V7–V9 involvement if dominant.',
      pearls: [['Watch Lead aVL', 'Reciprocal ST depression or T-wave inversion in aVL is often the earliest, most sensitive clue to inferior RCA OMI before II/III/aVF reach 1 mm.']]
    },
    'rv-branch': {
      summary: 'Isolated RV acute marginal branch occlusion causes focal RV free-wall hypokinesis with STE in V4R and V1 (often discordant with V2) while sparing the inferior LV.',
      pearls: [['Preload sensitivity', 'Even isolated RV branch ischemia can cause severe nitrate-induced hypotension; record V4R and assess IVC/RV on POCUS.']]
    },
    s1: {
      summary: 'First septal perforator (S1) occlusion targets the basal interventricular septum, producing localized V1–V2 STE and conduction-system risk (new RBBB or fascicular/AV block) while sparing lateral I/aVL.',
      pearls: [['Septal conduction risk', 'S1 supplies the proximal His-Purkinje system; watch closely for new RBBB or high-grade AV block.']]
    },
    none: {
      summary: 'Unobstructed epicardial coronary circulation with normal baseline repolarization and preserved global wall thickening.',
      pearls: [['Normal baseline vs dynamic change', 'A single normal ECG never excludes ACS; repeat tracings if ischaemic symptoms persist.']]
    },
    'rca-dist': {
      summary: 'Distal RCA (crux) occlusion spares RV free-wall STE (V1 joins V2–V3 in posterior STD) while producing inferior STE (III > II) with reciprocal I/aVL STD and V7–V9 posterior elevation.',
      pearls: [['Spared RV, true inferoposterior', 'Once past the RV marginal branch, V1 loses RV elevation and instead reveals mirror posterior depression alongside V2–V3.']]
    },
    pda: {
      summary: 'Isolated PDA occlusion affects inferior/inferoseptal segments; combined with diffuse subendocardial ischaemia it generates the Aslanger pattern (isolated III STE without II/aVF ≥1 mm + V4–V6 STD + ST V1 > V2).',
      pearls: [['Aslanger Pattern Criteria', 'Three criteria pinpoint acute inferior OMI with multivessel subendocardial ischemia: (1) STE in lead III only (absent in II and aVF), (2) V4–V6 STD with upright/terminal-positive T waves, and (3) ST V1 > ST V2.']],
      emLinks: [['#ecg-explorer~aslanger', 'Aslanger Pattern in Explorer']]
    },
    subendo: {
      summary: 'Diffuse subendocardial ischaemia (shock, severe anaemia, hypoxia, tachyarrhythmia — Fifth UDMI Secondary MI — or subtotal LM/3VD stenosis) aims the ST vector toward the LV cavity and aVR: aVR STE + diffuse multilead STD (V4–V6).',
      pearls: [['Secondary MI / Subtotal LM Workup (2025 ACS)', 'Correct physiologic supply–demand triggers (hypoxia, hemorrhage, sepsis) urgently and arrange early angiography; avoid blind single-vessel fibrinolysis or premature upstream P2Y12 loading before anatomy is clear if bleeding/CABG risk is high.']]
    },
    pericarditis: {
      summary: 'Diffuse epicardial inflammation raises ST segments across multiple leads with II > III, classic PR-segment depression (PR elevation in aVR), and no reciprocal STD outside aVR/V1. Bedside POCUS preserves global systolic wall motion.',
      pearls: [['Spodick / aVL Reciprocity Rule', 'Concave ST morphology alone NEVER excludes LAD OMI. Absence of reciprocal aVL STD plus PR depression and brisk normal PSAX wall thickening support pericarditis (2025 ESC myocarditis/pericarditis guidance).']],
      emLinks: [['#chest-pain', 'Chest Pain / Pericarditis']]
    },
    earlyrep: {
      summary: 'Benign early repolarisation displays J-point notching/slurring (fishhook) in V2–V4, tall QRS height, resting sinus bradycardia, and no reciprocal STD or POCUS RWMA. Compare with prior ECGs.',
      pearls: [['Differentiate from subtle LAD OMI', 'Smith formula reminds us that low precordial R-wave height, flat/bulky T waves, and terminal QRS distortion (no S or J-notch) point to LAD OMI instead of BER.']]
    },
    lvh: {
      summary: 'Left ventricular hypertrophy produces deep S waves in V1–V3 with proportional discordant STE and lateral “strain” (downsloping STD + asymmetric TWI in I, aVL, V5–V6). Judge ST shift relative to QRS depth.',
      pearls: [['LVH vs OMI', 'Concentric thickened walls with preserved systolic thickening on PLAX/PSAX favor chronic LVH strain; dynamic serial shifts or focal hypokinesis still require ACS workup.']]
    },
    hyperk: {
      summary: 'Severe hyperkalaemia produces tall, narrow-based, symmetrically tented T waves, flat/absent P waves, PR/QRS prolongation, and benign-looking pseudo-STE in V1–V2. Always check K⁺ and stabilize myocardium immediately with IV calcium.',
      pearls: [['Calcium FIRST (Membrane Stabilization)', 'Give Calcium gluconate 10% 30 mL (3 g) IV over ~10 min (UK Kidney Association), or calcium chloride 10% 10 mL via a large/central vein; repeat if ECG changes persist. In cardiac arrest AHA 2025 rates IV calcium Class 2b. Shift K⁺ with insulin/dextrose.']]
    },
    aneurysm: {
      summary: 'Chronic LV aneurysm leaves persistent anterior QS waves and convex STE from scarred dyskinetic apex with small T waves (Max T/QRS < 0.36 AND Summed ΣT/ΣQRS ≤ 0.22 across V1–V4). Old ECG comparison is essential.',
      pearls: [['Smith Single & Summed T/QRS Rules', 'Acute re-occlusion over scar typically shows any lead V1–V4 T/QRS ≥ 0.36 OR summed V1–V4 ΣT / ΣQRS > 0.22.']]
    },
    takotsubo: {
      summary: 'Stress cardiomyopathy mimics anterior+inferior STEMI on ECG, yet bedside POCUS is classic: circumferential mid-apical akinesis/ballooning crossing ALL three coronary territories with hyperkinetic basal sparing.',
      pearls: [['Angiography Mandatory & LVOTO Trap', '2025 ACS & InterTAK consensus: 12-lead ECG cannot safely rule out LAD OMI — proceed with urgent angiography, and check PLAX/A4C for SAM / LVOT obstruction before giving catecholamines or nitrates.']]
    },
    'earliest-inf': {
      summary: 'Earliest inferior OMI (mid RCA): subtle inferior STE / hyperacute T waves in II, III, aVF with reciprocal ST depression or T-wave flattening/inversion in aVL before 1 mm STEMI cutoffs are met.',
      pearls: [['Earliest clue in Lead aVL', 'Any reciprocal ST depression in aVL alongside subtle inferior hyperacute T waves is an early OMI signal — repeat serial ECGs every 10–15 min and scan the inferior wall on POCUS.']]
    },
    'hyperacute-lad': {
      summary: 'Hyperacute LAD OMI (minutes after occlusion): broad, bulky, symmetric anterior T waves with minimal or sub-threshold J-point STE. Classic STEMI millimeter cutoffs are not yet met.',
      pearls: [['Hyperacute T waves (Fifth UDMI Table 5)', 'Broad-based tall T waves localized to V1–V4 with anterior/apical RWMA on POCUS represent acute LAD occlusion before full ST elevation develops.']]
    },
    dewinter: {
      summary: 'de Winter T-wave pattern (proximal LAD equivalent): 1–3 mm upsloping J-point ST depression in V2–V6 leading into tall, symmetric, hyperacute T waves (often with slight aVR STE) — an acute occlusion equivalent without classic anterior STE.',
      pearls: [['2025 ACS / Fifth UDMI Equivalent', 'Do NOT treat upsloping V2–V6 STD as subendocardial ischemia: de Winter indicates acute proximal LAD occlusion requiring emergent primary PCI.']]
    },
    swirl: {
      summary: 'Precordial swirl (proximal LAD): ST elevation in V1–V2 and aVR paired with reciprocal ST depression in V5–V6 — an anteroseptal OMI pattern that frequently fails standard contiguous-lead cutoffs.',
      pearls: [['V1/aVR up + V5–V6 down', 'Distinguish from diffuse subendocardial ischemia by focal anteroseptal RWMA on POCUS and disproportionate V1/V2 STE.']]
    },
    'lbbb-omi': {
      summary: 'Left bundle branch block with acute OMI: baseline LBBB causes secondary discordant ST shifts, so apply the 3 Smith-Modified Sgarbossa criteria across all 12 leads rather than treating LBBB itself as diagnostic.',
      pearls: [['Smith-Modified Sgarbossa (2025 ACC/AHA)', 'Positive if ANY lead has concordant STE ≥1 mm (positive QRS), V1–V3 has concordant STD ≥1 mm, or any negative-QRS lead has discordant STE ≥1 mm AND ≥25% of the preceding S-wave depth.']]
    },
    'rbbb-lad': {
      summary: 'New RBBB with proximal LAD occlusion: S1 supplies the right bundle branch, so new RBBB + anterior STE signals a large proximal LAD territory at risk of cardiogenic shock and high-grade AV block.',
      pearls: [['Do not let RBBB mask anterior STE', 'In RBBB, V1–V2 normally show downsloping STD/TWI — any ST elevation in V1–V3 with new RBBB indicates acute anteroseptal OMI.']]
    },
    'wellens-a': {
      summary: 'Wellens Type A (early spontaneous reperfusion of critical proximal–mid LAD stenosis): ST segments have largely resolved and V2–V3 show biphasic (+/−) T waves. Patient is often pain-free.',
      pearls: [['Critical LAD stenosis — NO stress test', 'Biphasic T waves evolve into deep symmetric TWI (Type B) or re-occlude into massive anterior STEMI. Admit for urgent angiography; NEVER perform a stress test.']]
    },
    'wellens-b': {
      summary: 'Wellens Type B (later spontaneous reperfusion of critical proximal–mid LAD stenosis): deep, symmetric T-wave inversion in V2–V4 without active ST elevation. High risk of impending re-occlusion.',
      pearls: [['Urgent angiography indicated', 'Treat as high-risk unstable proximal–mid LAD lesion with DAPT/anticoagulation and urgent inpatient angiography; avoid stress testing.']]
    },
    'post-rep': {
      summary: 'Posterior reperfusion (reperfused LCx / inferoposterior OMI): prior V1–V3 ST depression has settled, leaving prominent tall upright anterior T waves (mirror image of posterior T-wave inversion).',
      pearls: [['Mirror-image posterior Wellens', 'Just like anterior Wellens, resolved STD with tall upright V1–V3 T waves after chest pain points to a critical reperfused circumflex lesion — arrange urgent angiography.']]
    },
    'completed-ant': {
      summary: 'Completed / evolved anterior infarction (late presentation): deep anterior Q/QS waves, settled ST segments, and T-wave inversion reflecting completed necrosis rather than hyperacute occlusion.',
      pearls: [['Correlate with symptom duration & prior ECG', 'Reperfusion is indicated only if ongoing ischemia or within guideline time windows; avoid mistaking an evolved or chronic infarct for a hyperacute OMI trap.']]
    },
    'dom-lcx': {
      summary: 'Left-dominant circumflex occlusion jeopardizes both the posterior/lateral walls AND the inferior wall (PDA): expect II ≥ III inferior STE, V1–V4 horizontal STD, and prominent V7–V9 STE.',
      pearls: [['Large territory in left dominance', 'Left-dominant LCx mimics a combined infero-posterolateral infarction; watch for papillary muscle dysfunction and mitral regurgitation on POCUS.']]
    },
    'left-main': {
      summary: 'Total left main occlusion compromises both the LAD and circumflex territories simultaneously: widespread anterolateral STE (V2–V6, I, aVL) with reciprocal inferior STD and high cardiogenic shock risk.',
      pearls: [['Total LM vs subtotal LM', 'Complete LM occlusion often lacks aVR STE (unlike subtotal LM / 3VD subendocardial ischemia). Prepare defibrillator pads and hemodynamic support immediately.']]
    },
    wraparound: {
      summary: 'Type III wraparound distal LAD occlusion injures both the anterior and inferior apex: simultaneous V3–V6 and II/III/aVF STE without reciprocal aVL depression.',
      pearls: [['Wraparound LAD vs pericarditis', 'Focal apical/inferior akinesis on POCUS and absent PR depression distinguish wraparound LAD from acute pericarditis.']]
    },
    'south-african': {
      summary: 'First diagonal (D1) occlusion produces the South African flag pattern: STE in I, aVL, and V2 with reciprocal STD in III and aVF across non-adjacent boxes on a 3×4 ECG.',
      pearls: [['High-lateral OMI equivalent', 'Any new aVL STE with reciprocal Lead III STD warrants emergent reperfusion even if contiguous-lead rules appear borderline.']]
    },
    aslanger: {
      summary: 'Aslanger pattern (inferior OMI + multivessel subendocardial ischemia): isolated STE in Lead III (II & aVF <1 mm) + V4–V6 STD with upright/terminal-positive T waves + ST V1 > ST V2.',
      pearls: [['3-part Aslanger criteria', 'Recognize isolated Lead III STE paired with multivessel STD as an acute inferior OMI requiring emergent cath-lab activation.']]
    }
  };

  /* ── 4. Course, Timed Shift Cases & Challenge Content ── */
  const COURSE_MODULES = [
    { id: 'c1', title: '1 · Leads are cameras', meta: '6 core concepts · Frontal & horizontal vectors', summary: 'How a 3D myocardial injury dipole produces STE facing the injured wall and exact reciprocal STD opposite it (III = II − I).', state: { culprit: 'rca-dist', phase: 0.38, reperfusion: 'occluded', mimic: 'none' }, checkQ: 'If Lead II shows +1.5 mm STE and Lead I shows −0.8 mm STD, what MUST Lead III show mathematically?', opts: ['+0.7 mm STE', '+2.3 mm STE', '−0.7 mm STD'], ans: 1, exp: 'Einthoven’s law mandates III = II − I = (+1.5) − (−0.8) = +2.3 mm (III > II favors RCA!).' },
    { id: 'c2', title: '2 · Territories & branch points', meta: 'LAD pre-S1 vs post-D1 · Proximal vs Distal RCA', summary: 'See how moving an occlusion downstream past S1, D1, or the RV marginal branch switches V1, aVL, and V4R on and off.', state: { culprit: 'lad-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none' }, checkQ: 'Which ECG leads typically go silent when an LAD clot sits just distal to S1 and D1?', opts: ['V1 and I/aVL (+ III/aVF STD)', 'V3 and V4', 'V5 and V6'], ans: 0, exp: 'Once downstream of S1 (septum) and D1 (high lateral), V1 and I/aVL lose STE along with inferior reciprocal STD.' },
    { id: 'c3', title: '3 · Anatomical variants', meta: 'Dominance · Wraparound LAD · Ramus', summary: 'Compare Right (~70%) vs Left (~10%) dominance and Type III wraparound LAD without reciprocal aVL depression.', state: { culprit: 'lad-dist', wraparound: true, phase: 0.38, reperfusion: 'occluded', mimic: 'none' }, checkQ: 'An anterior + inferior STE ECG lacks reciprocal STD in aVL. Which culprit pattern explains this without pericarditis?', opts: ['Proximal RCA', 'Type III wraparound LAD', 'First diagonal (D1)'], ans: 1, exp: 'Wraparound LAD injures both anterior and inferior apex, pointing the net vector inferior-anteriorly without opposing aVL.' },
    { id: 'c4', title: '4 · Subtle & STEMI-negative OMI', meta: 'Flag · Swirl · Aslanger · de Winter · Sgarbossa', summary: 'Master high-risk STEMI-equivalents recognized under the 2025 ACC/AHA ACS Guideline & Fifth UDMI (2026).', state: { culprit: 'd1', phase: 0.36, reperfusion: 'occluded', mimic: 'none' }, checkQ: 'Isolated STE in III (not II/aVF) + V4–V6 STD (+terminal T) + ST V1 > V2 describes which pattern?', opts: ['de Winter', 'Aslanger pattern', 'South African flag'], ans: 1, exp: 'Aslanger combines an inferior OMI vector with diffuse subendocardial ischemia pointing toward aVR.' },
    { id: 'c5', title: '5 · Evolution & reperfusion', meta: 'Hyperacute → Acute → Wellens A/B → Completed', summary: 'Track hyperacute T waves before STE, terminal QRS distortion, and painless Wellens reperfusion T waves.', state: { culprit: 'lad-prox', phase: 0.45, reperfusion: 'rep-early', mimic: 'none' }, checkQ: 'A chest-pain patient becomes pain-free and V2–V3 show biphasic (+/−) T waves (Wellens A). Next step?', opts: ['Discharge for outpatient exercise stress test', 'Urgent ACS care & angiography; no stress test', 'Routine troponin in 12 h only'], ans: 1, exp: 'Wellens indicates critical LAD stenosis after transient reperfusion; stress testing risks fatal re-occlusion.' },
    { id: 'c6', title: '6 · OMI mimics & bedside POCUS', meta: 'Pericarditis · BER · LVH · HyperK · Takotsubo', summary: 'Pair ECG ratios (aVL reciprocity, PR depression, T/QRS rules) with rapid bedside echo RWMA checks.', state: { culprit: 'none', mimic: 'pericarditis' }, checkQ: 'Apical + mid-ventricular circumferential akinesis with hyperkinetic base across all coronary territories suggests?', opts: ['Proximal RCA MI', 'Takotsubo stress cardiomyopathy', 'Benign early repolarization'], ans: 1, exp: 'RWMA crossing multiple coronary territories with basal sparing is classic for Takotsubo (though urgent angiography excludes LAD OMI).' }
  ];

  const SHIFT_CASES = [
    { id: 'sc1', age: '58M', story: 'Crushing retrosternal pressure 70 min, diaphoretic, vomiting.', vitals: 'HR 52 · BP 86/54 · SpO₂ 95%', truth: 'proximal-rca', culpritName: 'Proximal RCA + RV Infarction', isOmi: true,
      initial: { culprit: 'rca-prox', phase: 0.30, reperfusion: 'occluded', mimic: 'none', rateOverride: 52 },
      evolved: { culprit: 'rca-prox', phase: 0.42, reperfusion: 'occluded', mimic: 'none', rateOverride: 52 },
      echoNote: 'Inferior akinesis + RV free-wall hypokinesis (TAPSE 13 mm), intact Ao root (no dissection flap), LVEF 44%. Avoid nitrates!',
      trop: 'Initial hs-cTnI: mildly elevated (still early). Waiting 45 min delayed RV resuscitation & cath.',
      pearl: 'III > II + STD I/aVL + V4R STE = proximal RCA with RV infarction. Treat hypotension with cautious crystalloid, not GTN.' },
    { id: 'sc2', age: '61M', story: '45 min epigastric heaviness thought to be indigestion; pain ongoing 7/10.', vitals: 'HR 66 · BP 138/82 · SpO₂ 97%', truth: 'south-african', culpritName: 'First Diagonal (D1) — South African Flag', isOmi: true,
      initial: { culprit: 'd1', phase: 0.16, reperfusion: 'occluded', mimic: 'none', rateOverride: 66 },
      evolved: { culprit: 'd1', phase: 0.38, reperfusion: 'occluded', mimic: 'none', rateOverride: 66 },
      echoNote: 'Basal/mid anterolateral hypokinesis, LVEF 52%.',
      trop: 'hs-cTnI rises sharply; early ECG already showed hyperacute aVL/V2 T + III STD.',
      pearl: 'D1 occlusion produces aVL + I + V2 STE and reciprocal III STD across non-adjacent 3×4 boxes.' },
    { id: 'sc3', age: '64F', story: '1 h interscapular & substernal chest discomfort with nausea.', vitals: 'HR 78 · BP 126/78 · SpO₂ 97%', truth: 'lcx-post', culpritName: 'Circumflex — Isolated Posterior OMI', isOmi: true,
      initial: { culprit: 'lcx-prox', phase: 0.35, reperfusion: 'occluded', mimic: 'none', rateOverride: 78 },
      evolved: { culprit: 'lcx-prox', phase: 0.44, reperfusion: 'occluded', mimic: 'none', rateOverride: 78 },
      echoNote: 'Inferolateral (posterior) akinesis, LVEF 48%.',
      trop: 'Initial hs-cTnI rising. Posterior V7–V9 immediately shows STE ≥0.5 mm (2025 ACC/AHA STEMI-Equivalent).',
      pearl: 'Horizontal STD maximal in V1–V4 with upright T waves = posterior OMI. Don’t label it “anterior ischemia” and hold for troponin!' },
    { id: 'sc4', age: '47M', story: '3 h severe chest pressure earlier today, now completely pain-free in ED.', vitals: 'HR 70 · BP 134/80 · SpO₂ 99%', truth: 'wellens-a', culpritName: 'Critical Proximal–Mid LAD (Wellens Type A)', isOmi: true, urgentAngioPreferred: true,
      initial: { culprit: 'lad-prox', phase: 0.45, reperfusion: 'rep-early', mimic: 'none', rateOverride: 70 },
      evolved: { culprit: 'lad-prox', phase: 0.40, reperfusion: 'occluded', mimic: 'none', rateOverride: 70 },
      echoNote: 'Mid/apical anterior hypokinesis (stunned myocardium), LVEF 50%.',
      trop: 'Mildly elevated hs-cTnI; repeat ECG after recurrent pain pseudonormalizes → acute anterior STE!',
      pearl: 'Wellens means critical stenosis with transient reperfusion. Admit urgently for angiography (not necessarily immediate STEMI activation while pain-free, though emergent cath if pain recurs) and NEVER stress test.' },
    { id: 'sc5', age: '69M', story: '2 h chest pain with known HTN/multivessel risk; persistent discomfort.', vitals: 'HR 92 · BP 114/70 · SpO₂ 95%', truth: 'aslanger', culpritName: 'Aslanger Pattern (PDA OMI + Multivessel)', isOmi: true,
      initial: { culprit: 'pda', phase: 0.36, reperfusion: 'occluded', mimic: 'none', subendocardial: 0.75, rateOverride: 92 },
      evolved: { culprit: 'pda', phase: 0.46, reperfusion: 'occluded', mimic: 'none', subendocardial: 0.75, rateOverride: 92 },
      echoNote: 'Inferior akinesis + mild global hypokinesis, LVEF 38%.',
      trop: 'Rising hs-cTnI; misses 2-lead inferior STEMI criteria yet represents acute inferior OMI.',
      pearl: 'Isolated III STE (without II/aVF ≥1 mm) + V4–V6 STD + ST V1 > V2 = Aslanger pattern (urgent cath lab!).' },
    { id: 'sc6', age: '28M', story: '2 d sharp pleuritic chest pain worse supine, better leaning forward, post-URI.', vitals: 'HR 102 · BP 122/74 · T 37.7°C', truth: 'pericarditis', culpritName: 'Acute Pericarditis (Mimic — No OMI)', isOmi: false,
      initial: { culprit: 'none', mimic: 'pericarditis', rateOverride: 102 },
      evolved: { culprit: 'none', mimic: 'pericarditis', rateOverride: 102 },
      echoNote: 'Normal vigorous global wall motion (WMSI 1.00, LVEF 64%) with small anechoic pericardial effusion.',
      trop: 'hs-cTnI within normal range (exclude myopericarditis if elevated).',
      pearl: 'Diffuse STE with II > III, PR depression / aVR PR elevation, no aVL reciprocal STD, and normal POCUS wall motion distinguish pericarditis.' },
    { id: 'sc7', age: '63M', story: 'Dialysis patient missed 2 sessions; progressive weakness and chest heaviness.', vitals: 'HR 58 · BP 118/72 · SpO₂ 96%', truth: 'hyperk', culpritName: 'Severe Hyperkalaemia (Pseudo-STEMI Mimic)', isOmi: false, calciumBenefit: true,
      initial: { culprit: 'none', mimic: 'hyperk', rateOverride: 58 },
      evolved: { culprit: 'none', mimic: 'hyperk', rateOverride: 58 },
      echoNote: 'Global preserved systolic thickening (LVEF 58%, no focal coronary territory RWMA).',
      trop: 'Point-of-care K⁺ 7.8 mmol/L; IV Calcium Gluconate 3 g narrows QRS within minutes.',
      pearl: 'Peaked narrow-based T waves + wide QRS + flattened P waves with pseudo-STE in V1–V2 = give IV Calcium gluconate 10% 30 mL (3 g) over ~10 min (UK Kidney Association; AHA 2025 rates IV calcium Class 2b in arrest).' }
  ];

  const PATIENT_PROFILES = {
    male40:    { id: 'male40',    label: 'Male ≥40 y', v23Mm: 2.0 },
    maleYoung: { id: 'maleYoung', label: 'Male <40 y', v23Mm: 2.5 },
    female:    { id: 'female',    label: 'Female',     v23Mm: 1.5 }
  };

  const CAM_GANTRY_NOTES = {
    ap:      'AP Frontal · overall silhouette & precordial vector relationship',
    lao:     'LAO · opens LM, proximal LAD vs LCx AV groove & RCA loop',
    rao:     'RAO · elongates entire LAD course along anterior interventricular sulcus',
    cranial: 'LAO Cranial · separates mid-LAD from D1/D2 diagonals & septals',
    spider:  'Spider (LAO Caudal) · optimal view of LM bifurcation, pLAD, Ramus & pLCx',
    inf:     'Inferior Diaphragmatic · aligns PDA & posterolateral crux anatomy',
    post:    'Posterior LAO/PA · reveals obtuse marginal (OM1), dLCx & posterior wall'
  };

  const LEAD_MIRRORS = {
    I: ['III', 'aVF'], II: ['aVL', 'aVR'], III: ['aVL', 'I'],
    aVL: ['III', 'aVF'], aVR: ['II', 'V5', 'V6'], aVF: ['aVL', 'I'],
    V1: ['V7', 'V8', 'V9'], V2: ['V7', 'V8', 'V9'], V3: ['V7', 'V8', 'V9'],
    V4: ['V8', 'V9'], V5: ['V1', 'V4R'], V6: ['V1', 'V4R'],
    V4R: ['V5', 'V6'], V7: ['V1', 'V2', 'V3'], V8: ['V1', 'V2', 'V3'], V9: ['V1', 'V2', 'V3']
  };

  /* Which AHA/RV segments each lead faces — drives the ECG + Echo together view
   * (tap a lead, its wall lights up; tap a segment, its leads light up). */
  const LEAD_SEGMENTS = {
    I: [6, 12, 16], II: [4, 10, 15], III: [3, 4, 9, 10], aVR: [2, 18],
    aVL: [6, 12, 16], aVF: [3, 4, 9, 10, 15],
    V1: [2, 8, 18], V2: [2, 8, 14], V3: [7, 8, 13, 14], V4: [7, 13, 17],
    V5: [12, 16], V6: [6, 12, 16], V4R: [18, 19], V7: [5, 11], V8: [5, 11], V9: [5, 11]
  };
  const SEGMENT_LEADS = {};
  for (const [lead, segs] of Object.entries(LEAD_SEGMENTS)) {
    for (const id of segs) (SEGMENT_LEADS[id] = SEGMENT_LEADS[id] || []).push(lead);
  }
  const TOGETHER_LEADS = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
  /* Calm default lead for the together view: the lead with the largest |ST| shift. */
  function togetherLeadFor(ecg, preferred) {
    if (preferred && ecg.leads[preferred]) return preferred;
    let best = 'II', bestAbs = -1;
    for (const l of TOGETHER_LEADS) {
      const a = Math.abs(ecg.leads[l]?.stMm || 0);
      if (a > bestAbs) { bestAbs = a; best = l; }
    }
    return best;
  }
  /* Calm default echo window: PLAX for inferior/posterior/RV territories, else A4C. */
  const ECHO_VIEWS = ['PLAX', 'PSAX', 'A4C', 'A2C', 'SUBC', 'IVC', 'PSAX-B', 'PSAX-A'];
  const ECHO_VIEW_LABELS = { PLAX: 'PLAX', PSAX: 'PSAX mid', A4C: 'A4C', A2C: 'A2C', SUBC: 'Subcostal', IVC: 'IVC', 'PSAX-B': 'PSAX base', 'PSAX-A': 'PSAX apex' };
  function togetherViewFor(state, preferred) {
    if (ECHO_VIEWS.includes(preferred)) return preferred;
    return ['rca-prox', 'rca-mid', 'rca-dist', 'rv-branch', 'pda', 'lcx-prox', 'lcx-dist', 'om1'].includes(state.culprit) ? 'PLAX' : 'A4C';
  }
  /* Chamber label anchors (canvas 320x240) per echo window, where the chamber is in plane. */
  const ECHO_CHAMBER_LABELS = {
    PLAX: [['RV', 118, 64], ['LV', 118, 120], ['LA', 214, 136]],
    PSAX: [['RV', 110, 120], ['LV', 173, 138]],
    A4C: [['RV', 116, 112], ['RA', 116, 180], ['LV', 176, 108], ['LA', 176, 180]],
    A2C: [['LV', 156, 112], ['LA', 156, 180]],
    SUBC: [['Liver', 148, 27], ['RV', 116, 112], ['RA', 116, 180], ['LV', 176, 108], ['LA', 176, 180]],
    IVC: [['Liver', 112, 70], ['IVC', 118, 136], ['RA', 254, 104]],
    'PSAX-B': [['RV', 110, 120], ['LV', 173, 138], ['MV', 173, 116]],
    'PSAX-A': [['RV', 118, 122], ['LV', 173, 138]]
  };
  /* Approximate canvas zones per segment per window, for lead->wall highlighting. */
  const ECHO_SEG_ZONES = {
    PLAX: { 18: [58, 40, 124, 24], 8: [58, 64, 62, 52], 2: [120, 64, 68, 52], 11: [58, 116, 62, 64], 5: [120, 116, 68, 64] },
    A4C: { 19: [68, 56, 56, 62], 18: [68, 118, 56, 48], 14: [128, 62, 34, 34], 9: [128, 96, 34, 36], 3: [128, 132, 34, 32], 17: [114, 32, 74, 34], 16: [182, 62, 42, 34], 12: [182, 96, 42, 36], 6: [182, 132, 42, 32] },
    A2C: { 15: [88, 62, 54, 34], 10: [88, 96, 54, 36], 4: [88, 132, 54, 32], 17: [118, 32, 76, 36], 13: [172, 62, 54, 34], 7: [172, 96, 54, 36], 1: [172, 132, 54, 32] }
  };
  ECHO_SEG_ZONES.SUBC = ECHO_SEG_ZONES.A4C; // subcostal 4-chamber cuts the same walls as A4C

  const ECHO_WINDOW_SEGMENTS = {
    PLAX: { label: 'PLAX · Anteroseptal & Inferolateral', segs: [2, 8, 5, 11, 18] },
    PSAX: { label: 'PSAX mid · Circumferential LV', segs: [7, 8, 9, 10, 11, 12] },
    A4C: { label: 'A4C · Septum, Apex, Lateral & RV', segs: [3, 9, 14, 17, 16, 12, 6, 18, 19] },
    A2C: { label: 'A2C · Anterior & Inferior Walls', segs: [1, 7, 13, 17, 15, 10, 4] },
    SUBC: { label: 'Subcostal · 4-Chamber & Pericardium', segs: [3, 9, 14, 17, 16, 12, 6, 18, 19] },
    IVC: { label: 'IVC · Preload & RV Screen', segs: [18, 19] }
  };

  function echoWindowCorrelation(view, model, ecg, opts = {}) {
    const spec = ECHO_WINDOW_SEGMENTS[view] || ECHO_WINDOW_SEGMENTS.A4C;
    const stdOrder = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
    const byId = Object.fromEntries((model?.segStates || []).map(s => [s.seg.id, s]));
    const winStates = spec.segs.map(id => byId[id]).filter(Boolean);
    const abnormalSegs = winStates.filter(s => ['dyskinetic', 'akinetic', 'hypokinetic'].includes(s.motion));
    const hasDeficit = abnormalSegs.length > 0;
    const sourceSegs = hasDeficit ? abnormalSegs : winStates;
    const leadSet = new Set();
    sourceSegs.forEach(s => (SEGMENT_LEADS[s.seg.id] || []).forEach(l => leadSet.add(l)));
    const leads = stdOrder.filter(l => leadSet.has(l));
    const hasRv = abnormalSegs.some(s => s.seg.id === 18 || s.seg.id === 19);
    const hasPost = abnormalSegs.some(s => s.seg.id === 5 || s.seg.id === 11);
    const extras = [];
    if (hasRv) extras.push('V4R');
    if (hasPost) extras.push('V7–V9');
    const watchStr = leads.concat(extras).join(', ');
    if (view === 'IVC') {
      const note = hasRv
        ? 'IVC / RV Screen: Dilated or poorly collapsing IVC fits RV/preload compromise → Record V4R & hold nitrates.'
        : 'IVC / Preload Screen: Evaluate respiratory collapse alongside V4R & inferior leads (II, III, aVF) before preload reduction.';
      return { view, viewLabel: spec.label, abnormalSegs, leads, hasDeficit, note };
    }
    if (opts.hideDx) {
      const note = hasDeficit
        ? `${ECHO_VIEW_LABELS[view] || view}: Regional wall deficit in this plane → Watch ${watchStr}`
        : `${ECHO_VIEW_LABELS[view] || view}: Preserved wall thickening in this plane (${leads.join(', ')})`;
      return { view, viewLabel: spec.label, abnormalSegs, leads, hasDeficit, note };
    }
    if (hasDeficit) {
      const wallNames = abnormalSegs.slice(0, 3).map(s => s.seg.name).join(', ');
      return {
        view,
        viewLabel: spec.label,
        abnormalSegs,
        leads,
        hasDeficit,
        note: `${ECHO_VIEW_LABELS[view] || view}: ${wallNames}${abnormalSegs.length > 3 ? '…' : ''} deficit → Watch ${watchStr}`
      };
    }
    return {
      view,
      viewLabel: spec.label,
      abnormalSegs,
      leads,
      hasDeficit,
      note: `${spec.label}: Preserved contraction — correlates with ${leads.join(', ')}`
    };
  }

  function expectedSelfCall(state, model, ecg, alertInfo) {
    if (state.mimic && state.mimic !== 'none') return 'mimic';
    if (model.occ.size === 0 && (state.subendocardial || 0) < 0.45) return 'mimic';
    if (state.reperfusion !== 'occluded' || ecg?.repPhaseMode === 'completed' || state.phase >= 0.80) return 'serial';
    if (model.occ.size === 0 && (state.subendocardial || 0) >= 0.45) return 'serial';
    return 'cath';
  }

  function territoryConductionLink(culpritId, anatomy) {
    const id = culpritId || 'none';
    const dom = anatomy?.dominance || 'right';
    const links = {
      lm: 'Global LV · Shock risk · Threatens RBB + LBB',
      'lad-prox': 'Anterior + Septal + Apex · Supplies RBB & LAF (S1)',
      'lad-mid-s1': 'Anterior + Apex + D1 · Post-S1 spares proximal RBB',
      'lad-mid': 'Mid-Anterior + Apex · Beyond S1 & D1',
      'lad-dist': 'Apical Cap (wrap-around reaches inferior apex)',
      s1: 'Basal Septum · Direct RBB / His-Purkinje supply',
      d1: 'High Lateral (I, aVL) · Easily mimics benign early repol',
      ramus: 'High Lateral (I, aVL) · May mimic isolated lateral OMI',
      'lcx-prox': dom === 'left' ? 'Lateral + Posterior + Inferior · AV node risk (left dom)' : 'Lateral + Posterior (OM1 + V7–V9)',
      om1: 'Lateral Wall (I, aVL, V5–V6)',
      'lcx-dist': 'Posterolateral Wall · Check V7–V9',
      'rca-prox': dom === 'left' ? 'Inferior + RV Free Wall · Check V4R' : 'Inferior + RV · Supplies AV Node (~85%)',
      'rv-branch': 'Isolated RV Free Wall · Preload sensitive (V4R)',
      'rca-mid': dom === 'left' ? 'Inferior LV · Post-RV branch' : 'Inferior LV · AV Node at risk (~85%)',
      'rca-dist': dom === 'left' ? 'Inferoposterior Crux' : 'Inferior + Posterior Crux · AV Nodal branch',
      pda: 'Inferior LV + Inferoseptum (II, III, aVF)'
    };
    return links[id] || '';
  }

  function conductionClinicalSummary(state, model, ecg) {
    const cond = (state && state.conduction) || 'normal';
    const prMs = ecg?.prMs || 160;
    const qrsMs = ecg?.qrsMs || 90;
    if (cond === 'av-complete') {
      return {
        activeId: 'av-complete',
        statusLabel: `3° Complete AVB · Escape ${ecg?.rate || 38} bpm`,
        badgeTone: 'danger',
        cue: 'Total AV block (P waves dissociated from QRS) · Transcutaneous pace / atropine (RCA) — pads NOW',
        arterialLink: 'RCA AV nodal artery (narrow/junctional) or Proximal LAD (wide infranodal)'
      };
    }
    if (cond === 'bifasc') {
      return {
        activeId: 'bifasc',
        statusLabel: `Bifascicular (RBBB + LAFB) · QRS ${qrsMs} ms`,
        badgeTone: 'danger',
        cue: 'RBB + LAF both blocked — only LPF left! Proximal LAD high-risk warning for sudden 3° AVB',
        arterialLink: 'Proximal LAD (S1 septal perforators)'
      };
    }
    if (cond === 'lbbb') {
      return {
        activeId: 'lbbb',
        statusLabel: `LBB Blocked · QRS ${qrsMs} ms`,
        badgeTone: 'danger',
        cue: 'RV fires first (septal flash) · Classic STE masked — apply Modified Sgarbossa',
        arterialLink: 'Dual supply (LAD septal + RCA AV nodal)'
      };
    }
    if (cond === 'rbbb') {
      return {
        activeId: 'rbbb',
        statusLabel: `RBB Blocked · QRS ${qrsMs} ms`,
        badgeTone: 'danger',
        cue: 'RV activation delayed (rsR′ V1) · New RBBB + anterior STE = proximal LAD (pre-S1)',
        arterialLink: 'Proximal LAD (1st septal perforator S1)'
      };
    }
    if (cond === 'av-delay' || prMs >= 210) {
      return {
        activeId: 'av-delay',
        statusLabel: `AV Nodal Delay · PR ${prMs} ms`,
        badgeTone: 'warn',
        cue: state?.mimic === 'hyperk'
          ? 'Hyperkalaemia slows AV & His-Purkinje conduction · Give IV Calcium first'
          : 'Impulse stalls at AV node · RCA supplies AV nodal artery (~85%) — watch for 2°/3° AVB',
        arterialLink: 'AV nodal artery (RCA in ~85%, LCx in ~15%)'
      };
    }
    return {
      activeId: 'normal',
      statusLabel: `Normal Sinus · PR ${prMs} · QRS ${qrsMs} ms`,
      badgeTone: 'ok',
      cue: 'SA → AV → His → RBB/LBB/LAF intact · Switch to Electrical layer to tap nodes',
      arterialLink: ''
    };
  }

  function criticalSafetyFlag(state, model, ecg, alertInfo) {
    const mimic = state.mimic || 'none';
    if (mimic === 'hyperk') return { label: '⚠ IV Calcium First', tone: 'danger' };
    if (state.conduction === 'av-complete') return { label: '⚠ 3° AV Block · Pace / Pads Now', tone: 'danger' };
    if (mimic === 'pericarditis') return { label: '⚠ Avoid Lysis · Screen Effusion', tone: 'warn' };
    if (mimic === 'takotsubo') return { label: '⚠ Angio Required · Caution Inotropes', tone: 'warn' };
    if (mimic !== 'none') return null;
    const lossMap = Object.fromEntries((model?.segStates || []).map(s => [s.seg.id, s.loss]));
    const rvAtRisk = ((lossMap[18] || 0) + (lossMap[19] || 0)) / 2 >= 0.35;
    if (rvAtRisk) return { label: '⚠ Hold Nitrates · Check V4R', tone: 'danger' };
    if (['lm', 'lad-prox'].includes(state.culprit) && model.totalLoss >= 4 && state.reperfusion === 'occluded' && state.phase < 0.80) {
      return { label: '⚠ Shock Risk · Defib Pads', tone: 'danger' };
    }
    if (state.conduction === 'bifasc') return { label: '⚠ Bifascicular Block · Impending CHB · Pads', tone: 'danger' };
    if (state.conduction === 'av-delay' || (ecg?.prMs || 160) >= 240) {
      return { label: '⚠ AV Nodal Block Risk · Pads Ready', tone: 'warn' };
    }
    return null;
  }

  /* ── EM Pocket Clinical Triage: Fifth UDMI (2026) Cutoffs vs 2025 ACS / OMI Physics & Drug Guardrails ── */
  function evaluateClinicalAlert(state, model, ecg) {
    const L = ecg.leads;
    const prof = PATIENT_PROFILES[state.patientProfile || 'male40'] || PATIENT_PROFILES.male40;
    const steAt = (l, mm) => L[l] && L[l].stMm >= mm;
    const v23Thresh = prof.v23Mm;
    const meetsV23 = steAt('V2', v23Thresh) && steAt('V3', v23Thresh);
    const meetsOther = [['I', 'aVL'], ['II', 'aVF'], ['III', 'aVF'], ['II', 'III'], ['V1', 'V2'], ['V3', 'V4'], ['V4', 'V5'], ['V5', 'V6']]
      .some(([a, b]) => steAt(a, ['V2', 'V3'].includes(a) ? v23Thresh : 1.0) && steAt(b, ['V2', 'V3'].includes(b) ? v23Thresh : 1.0));
    const omiMath = computeOmiMetrics(ecg, state);
    const meetsStemi = state.conduction === 'lbbb' ? omiMath.sgarbossaMet : (meetsV23 || meetsOther);

    const mimic = state.mimic || 'none';
    const subendo = state.subendocardial || 0;
    const lossMap = Object.fromEntries(model.segStates.map(s => [s.seg.id, s.loss]));
    const rvAtRisk = ((lossMap[18] || 0) + (lossMap[19] || 0)) / 2 >= 0.35;
    const drugs = [];

    if (mimic !== 'none') {
      const mTitles = {
        pericarditis: 'Diffuse Inflammation · Check PR & Normal POCUS',
        earlyrep: 'Benign Early Repolarisation · Compare Prior ECG',
        lvh: 'LVH Strain Pattern · Proportional Discordant ST Shift',
        hyperk: 'Electrolyte Emergency · Stabilize Membrane First',
        aneurysm: 'Scarred LV Aneurysm · Smith Single (<0.36) & Summed (≤0.22) Rules',
        takotsubo: 'Apical Ballooning · Crosses Coronary Territories'
      };
      if (mimic === 'hyperk') drugs.push({ label: 'IV Calcium Gluconate 3 g (30 mL 10% over ~10 min, UKKA)', warn: true }, { label: 'Insulin + Dextrose / Salbutamol (AHA 2025: IV Ca 2b in arrest)', warn: false });
      else if (mimic === 'pericarditis') drugs.push({ label: 'NSAIDs + Colchicine (once AMI excluded)', warn: false }, { label: 'Screen Effusion / Tamponade', warn: false });
      else if (mimic === 'takotsubo') drugs.push({ label: 'Urgent Angio Still Required', warn: true }, { label: 'Caution Inotropes if LVOTO', warn: false });
      else drugs.push({ label: 'Compare Old ECGs & POCUS RWMA', warn: false });
      return {
        cssClass: 'is-mimic',
        stemiLabel: mimic === 'hyperk' ? 'NON-OMI METABOLIC EMERGENCY' : 'NON-OMI MIMIC ACTIVE',
        stemiTitle: mTitles[mimic] || 'Non-Occlusion ECG Pattern',
        stemiDetail: mimic === 'takotsubo' ? 'Mimics anterior/inferior STEMI; echo shows circumferential mid-apical akinesis once emergent angio excludes LAD.' : 'Absent culprit-territory reciprocal progression or preserved B-mode contraction argues against acute focal OMI.',
        drugs
      };
    }

    if (model.occ.size === 0 && subendo >= 0.45) {
      drugs.push({ label: 'Treat Shock / Hypoxia / Anemia (Fifth UDMI Secondary MI)', warn: true }, { label: 'Hold Blind Lysis / Wait Angio Before Routine P2Y12', warn: false });
      return {
        cssClass: 'is-trap',
        stemiLabel: 'DIFFUSE SUBENDOCARDIAL VECTOR',
        stemiTitle: 'Supply–Demand Ischemia / LM Sub-total Physiology',
        stemiDetail: 'Global vector aims toward aVR causing widespread STD (V4–V6) + aVR STE rather than single-territory transmural OMI.',
        drugs
      };
    }

    if (model.occ.size === 0) {
      return {
        cssClass: 'is-clear',
        stemiLabel: 'PATENT CORONARY TREE',
        stemiTitle: 'Baseline Equilibrium — Click Any Vessel or Syndrome',
        stemiDetail: 'Tap a coronary branch on the 3D heart or pick an OMI trap / mimic from the EM library.',
        drugs: [{ label: state.conduction === 'lbbb' ? 'Baseline LBBB · No Sgarbossa OMI Trigger' : '12-Lead + V4R/V7–V9 Ready', warn: false }]
      };
    }

    if (state.reperfusion && state.reperfusion !== 'occluded') {
      drugs.push({ label: 'NO Exercise / Pharmacologic Stress Test', warn: true }, { label: 'Admit Urgent Angiography (DAPT + Heparin)', warn: false });
      return {
        cssClass: 'is-rep',
        stemiLabel: 'REPERFUSED CRITICAL STENOSIS',
        stemiTitle: state.reperfusion === 'rep-early' ? 'Wellens Type A (High-Risk Impending Re-Occlusion)' : 'Wellens Type B / Posterior Reperfusion',
        stemiDetail: 'ST segments settled after spontaneous clot lysis; biphasic/deeply inverted T waves carry massive re-infarction risk.',
        drugs
      };
    }

    const hasPostStd = (L.V1 && L.V1.stMm <= -0.5) || (L.V2 && L.V2.stMm <= -0.5) || (L.V3 && L.V3.stMm <= -0.5);
    if (rvAtRisk) drugs.push({ label: 'HOLD Nitrates / Morphine (RV infarction, hypotension, or preload dependence; record V4R in every inferior MI)', warn: true }, { label: 'Small Fluid Bolus if Hypotensive', warn: true });
    if (['lm', 'lad-prox'].includes(state.culprit) && model.totalLoss >= 4) drugs.push({ label: 'Defib Pads + Shock Preparedness', warn: true }, { label: 'Caution Beta-Blockers in Low Output', warn: false });
    if (omiMath.maxPost >= 0.5 && hasPostStd && !rvAtRisk) drugs.push({ label: 'V7–V9 ≥0.5 mm Confirms Posterior OMI', warn: false });
    if (state.conduction === 'lbbb') drugs.push({ label: 'Apply Smith-Modified Sgarbossa (2025 ACS)', warn: true });
    if (state.conduction === 'rbbb' || state.conduction === 'bifasc') drugs.push({ label: 'New RBBB/Bifascicular block with anterior OMI = proximal LAD; watch for sudden CHB', warn: true });
    if (state.conduction === 'av-complete') drugs.push({ label: '3° AV Block: Place transcutaneous pacing pads; atropine may help RCA nodal block', warn: true });
    if (ecg.repPhaseMode === 'completed') {
      drugs.push({ label: 'Correlate with Symptom Duration & Prior ECG', warn: true }, { label: 'Reperfusion Only if Ongoing Ischemia / Guideline Window', warn: false });
      return {
        cssClass: 'is-rep',
        stemiLabel: 'COMPLETED / EVOLVED INFARCTION',
        stemiTitle: 'Evolved Infarction Pattern (' + (CULPRITS[state.culprit]?.short || state.culprit) + ')',
        stemiDetail: 'Q waves and T-wave inversion reflect late/evolved necrosis rather than hyperacute occlusion. Correlate with symptom duration, prior ECG, and ongoing ischemia before emergent activation.',
        drugs
      };
    }
    drugs.push({ label: 'Aspirin 162–325 mg chewed + P2Y12 / Anticoagulant per Cath-Lab Protocol', warn: false }, { label: 'Emergent Reperfusion (Primary PCI)', warn: true });

    if (meetsStemi) {
      return {
        cssClass: 'is-stemi',
        stemiLabel: 'CLASSIC STEMI MET · OMI POSITIVE',
        stemiTitle: (CULPRITS[state.culprit]?.short || 'Coronary OMI') + ' — Urgent Reperfusion',
        stemiDetail: `Meets Fifth UDMI thresholds (${prof.label} V2–V3 ≥${v23Thresh} mm) AND shows localized territory injury on B-mode POCUS.`,
        drugs
      };
    }

    return {
      cssClass: 'is-trap',
      stemiLabel: 'STEMI CRITERIA MISSED — OMI TRAP!',
      stemiTitle: 'STEMI-Negative OMI / 2025 STEMI-Equivalent (' + (CULPRITS[state.culprit]?.short || state.culprit) + ')',
      stemiDetail: 'Falls below legacy 2-lead millimeter cutoffs (de Winter, Flag, Aslanger, Posterior/OM1, or Hyperacute phase) yet represents acute occlusion!',
      drugs
    };
  }

  const LOOKALIKES = {
    'lad-prox':       { targetId: 'earlyrep',    title: 'Benign Early Repolarisation', cue: 'BER keeps II/V6 free of reciprocal STD, shows J-point fishhook notching, and preserves brisk systolic septal/apical thickening on PLAX & A4C.' },
    'lad-mid-s1':     { targetId: 'earlyrep',    title: 'Benign Early Repolarisation', cue: 'Look for Smith 4-variable / terminal QRS distortion in V2–V3 and apical septum hypokinesia to exclude benign J-point elevation.' },
    'lad-mid':        { targetId: 'aneurysm',    title: 'Chronic LV Aneurysm',         cue: 'Acute LAD shows single T/QRS ≥0.36 (or summed >0.22) and reciprocal STD; old LV aneurysm shows deep QS waves with thin dyskinetic scar.' },
    'lad-dist':       { targetId: 'takotsubo',   title: 'Takotsubo Cardiomyopathy',    cue: 'Takotsubo balloons mid-to-apical segments circumferentially beyond one artery with deep diffuse TWI and hypercontractile bases.' },
    'hyperacute-lad': { targetId: 'hyperk',      title: 'Hyperkalaemia Pseudo-STEMI',  cue: 'Hyperacute OMI T waves are broad, asymmetric, and localized to anterior territory with regional RWMA; hyperkalaemia has narrow symmetric tented T waves & global contraction.' },
    dewinter:         { targetId: 'hyperk',      title: 'Hyperkalaemia Peaked T Waves',cue: 'de Winter (2025 STEMI-equivalent) shows 1–3 mm upsloping J-point STD before tall symmetric V2–V6 T waves and LAD akinesia.' },
    swirl:            { targetId: 'pericarditis',title: 'Acute Pericarditis',          cue: 'Precordial swirl pairs V1/aVR STE with V5–V6 reciprocal STD, whereas pericarditis spares V1 and has no reciprocal lateral STD.' },
    d1:               { targetId: 'pericarditis',title: 'Acute Pericarditis',          cue: 'High-lateral D1 South African Flag pairs I/aVL/V2 STE with inferior Lead III reciprocal STD; pericarditis elevates II > III without aVL STD.' },
    ramus:            { targetId: 'pericarditis',title: 'Acute Pericarditis',          cue: 'Ramus OMI drives reciprocal inferior STD (III/aVF) unlike diffuse pericardial inflammation.' },
    'lcx-prox':       { targetId: 'lvh',         title: 'LVH with Lateral Strain',     cue: 'LCx/Posterior OMI depresses V1–V4 horizontally (with V7–V9 ≥0.5 mm & PW akinesia on PLAX) vs voltage-driven lateral TWI with thick hyper-contracting walls.' },
    om1:              { targetId: 'lvh',         title: 'LVH Strain Pattern',          cue: 'OM1 creates focal inferolateral akinesia and isolated I/aVL/V6 changes vs concentric hypertrophy across all basal walls.' },
    'rca-prox':       { targetId: 'pericarditis',title: 'Acute Pericarditis',          cue: 'Inferior RCA OMI always yields III > II and reciprocal aVL STD (often with V1/V4R STE); pericarditis gives II > III, PR depression, and normal POCUS.' },
    'rca-mid':        { targetId: 'pericarditis',title: 'Acute Pericarditis',          cue: 'Check Lead aVL carefully: reciprocal ST depression rules out uncomplicated acute pericarditis (also exclude Type A dissection if tearing back pain).' },
    'rca-dist':       { targetId: 'lcx-prox',    title: 'Left Circumflex OMI',         cue: 'RCA inferior OMI typically shows III > II and deep aVL STD; LCx inferior-posterior OMI trends toward II ≥ III with tall V7–V9 STE.' },
    pda:              { targetId: 'aslanger',    title: 'Aslanger Pattern',            cue: 'PDA + diffuse subendocardial ischaemia leaves isolated Lead III STE (II & aVF <1 mm) + V4–V6 STD + ST V1 > V2.' },
    pericarditis:     { targetId: 'rca-prox',    title: 'Inferior RCA STEMI/OMI',      cue: 'Switch to pRCA to contrast reciprocal Lead aVL ST depression + III > II against diffuse II > III PR depression.' },
    earlyrep:         { targetId: 'hyperacute-lad', title: 'Hyperacute Anterior OMI',  cue: 'Compare the benign fishhook V3 J-point notch against broad hyperacute T waves and true apical hypokinesia.' },
    lvh:              { targetId: 'lcx-prox',    title: 'Posterior-Lateral LCx OMI',   cue: 'LVH increases wall thickness and voltage with preserved EF; LCx OMI causes focal V7–V9 STE and inferolateral RWMA.' },
    hyperk:           { targetId: 'dewinter',    title: 'de Winter Anterior OMI',      cue: 'Both show prominent precordial T waves — check for upsloping V2–V6 STD and proximal LAD wall-motion loss.' },
    aneurysm:         { targetId: 'lad-prox',    title: 'Acute Anterior OMI',          cue: 'Acute LAD drives Single T/QRS ≥0.36 & Summed >0.22 with tall dynamic T waves vs fixed QS blunted T/QRS in chronic aneurysm.' },
    takotsubo:        { targetId: 'lad-prox',    title: 'Proximal LAD OMI',            cue: 'Compare circumferential apical ballooning across all 3 coronary territories against localized LAD-territory hypokinesia.' }
  };

  function findLookalike(state) {
    if (state.mimic !== 'none' && LOOKALIKES[state.mimic]) return LOOKALIKES[state.mimic];
    if (state.activePreset && LOOKALIKES[state.activePreset]) return LOOKALIKES[state.activePreset];
    if (state.deWinter) return LOOKALIKES.dewinter;
    if (state.swirl) return LOOKALIKES.swirl;
    return LOOKALIKES[state.culprit] || LOOKALIKES['lad-prox'];
  }

  function computeOmiMetrics(ecg, state) {
    const g = l => ecg.leads[l] || { stMm: 0, tAmp: 0, rAmp: 0.5, sAmp: -0.2 };
    const maxV1V4 = Math.max(g('V1').stMm, g('V2').stMm, g('V3').stMm, g('V4').stMm);
    const maxPost = Math.max(g('V7').stMm, g('V8').stMm, g('V9').stMm);
    const ii = g('II').stMm, iii = g('III').stMm, avl = g('aVL').stMm;
    const iiiOverIi = (ii > 0.2 || iii > 0.2) ? (iii / Math.max(0.25, ii)).toFixed(2) : '—';
    const v1 = g('V1').stMm, v2 = g('V2').stMm;

    let sumTMm = 0, sumQrsMm = 0;
    const tQrsList = ['V1', 'V2', 'V3', 'V4'].map(k => {
      const ld = g(k);
      const tAbs = Math.abs(ld.tAmp * 10);
      const qrsMm = Math.max(2, Math.abs((ld.rAmp - ld.sAmp) * 10));
      sumTMm += tAbs;
      sumQrsMm += qrsMm;
      return tAbs / qrsMm;
    });
    const maxTQrs = Math.max(...tQrsList);
    const sumTQrs = sumQrsMm > 0 ? sumTMm / sumQrsMm : 0;

    let sgarbossa = null, sgarbossaMet = false, sgarbossaRule = '';
    if (state.conduction === 'lbbb') {
      const stdLeads12 = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
      let concSteLead = null, concStdLead = null, bestDiscRatio = 0, bestDiscLead = null;
      for (const k of stdLeads12) {
        const ld = g(k);
        const netPosQrs = (ld.rAmp + ld.sAmp) >= 0;
        if (netPosQrs && ld.stMm >= 1.0 && !concSteLead) concSteLead = k;
        if (['V1', 'V2', 'V3'].includes(k) && ld.stMm <= -1.0 && !concStdLead) concStdLead = k;
        if (!netPosQrs && ld.stMm >= 1.0) {
          const sDepthMm = Math.abs(ld.sAmp * 10);
          if (sDepthMm > 0) {
            const ratio = ld.stMm / sDepthMm;
            if (ratio > bestDiscRatio) { bestDiscRatio = ratio; bestDiscLead = k; }
          }
        }
      }
      sgarbossa = bestDiscRatio;
      if (concSteLead) { sgarbossaMet = true; sgarbossaRule = `Concordant STE ≥1 mm (${concSteLead})`; }
      else if (concStdLead) { sgarbossaMet = true; sgarbossaRule = `Concordant V1–V3 STD ≥1 mm (${concStdLead})`; }
      else if (bestDiscRatio >= 0.25) { sgarbossaMet = true; sgarbossaRule = `Smith Discordant STE/|S| ≥25% (${bestDiscLead})`; }
      else { sgarbossaRule = 'No Sgarbossa trigger'; }
    }
    return {
      maxV1V4: +maxV1V4.toFixed(1),
      maxPost: +maxPost.toFixed(1),
      iiiOverIi,
      avlSt: +avl.toFixed(1),
      v1VsV2: `${v1 >= 0 ? '+' : ''}${v1.toFixed(1)} / ${v2 >= 0 ? '+' : ''}${v2.toFixed(1)}`,
      maxTQrs: +maxTQrs.toFixed(2),
      sumTQrs: +sumTQrs.toFixed(2),
      sgarbossa: sgarbossa !== null ? +sgarbossa.toFixed(2) : null,
      sgarbossaMet,
      sgarbossaRule
    };
  }

  function computeSalvageInfo(state, model) {
    if (state.mimic !== 'none') return { pct: null, label: 'Myocardium intact (non-ischemic mimic · assess underlying driver)', color: '#16a34a' };
    if (model.occ.size === 0) return { pct: null, label: 'Patent circulation · viable myocardium', color: '#16a34a' };
    if (state.reperfusion === 'rep-early' || state.reperfusion === 'rep-late') {
      return { pct: null, label: 'Reperfused critical stenosis — high risk of re-occlusion; urgent angiography', color: '#7c3aed' };
    }
    const p = clamp(state.phase ?? 0.38, 0, 1);
    if (p >= 0.80) {
      return { pct: null, label: 'Illustrative myocardium-at-risk (teaching only): Completed / evolved phase — correlate with symptom duration & prior ECG', color: '#64748b' };
    }
    const pct = Math.round(92 - 80 * Math.pow(p, 0.85));
    const col = pct >= 65 ? '#22c55e' : pct >= 35 ? '#f59e0b' : '#dc2626';
    const band = p < 0.2 ? 'Golden hyperacute window' : p < 0.55 ? 'Time-critical PCI window' : 'Ongoing wavefront necrosis';
    return { pct, label: `Illustrative myocardium-at-risk (teaching only): ${band}`, color: col };
  }

  function getTraineeLens(level, state, model, ecg, alertInfo, omiMath) {
    const culName = state.mimic !== 'none' ? (presetsByIdMap(state.activePreset) || state.mimic.toUpperCase()) : (CULPRITS[state.culprit]?.short || 'Coronary Tree');
    if (level === 'novice') {
      if (state.mimic !== 'none') return { title: 'Core Concept (Clerkship / Medic)', copy: `${culName} alters baseline repolarization without blocking a single coronary artery. Always ask: do these ST changes line up with one vascular wall on echo?` };
      if (model.occ.size === 0) return { title: 'Core Concept (Clerkship / Medic)', copy: 'Click any red coronary artery on the 3D heart to simulate a blood clot and watch facing ECG leads rise while opposite mirror leads drop.' };
      return {
        title: 'Bedside Action (Clerkship / Medic)',
        copy: `The blocked ${culName} starves ${model.territories.map(t => t.region).join(' & ') || 'myocardial'} walls. Facing leads show ST elevation (${ecg.ste.join(', ') || 'subtle'}), opposite mirror leads dip down (${ecg.std.join(', ') || 'none'}), and those same walls stop squeezing on POCUS. Key drug check: ${alertInfo.drugs[0]?.label || 'rapid reperfusion'}.`
      };
    }
    if (level === 'fellow') {
      if (state.conduction === 'lbbb') {
        return { title: 'Mastery Math (OMI Fellow)', copy: `2025 ACC/AHA confirms LBBB alone is non-diagnostic. Check all 3 Smith-Modified rules: ${omiMath.sgarbossaRule} (max |ST/QRS| ratio ${omiMath.sgarbossa}). Always inspect Concordant STE ≥1 mm & V1–V3 STD ≥1 mm.` };
      }
      if (state.mimic === 'aneurysm' || (state.culprit.startsWith('lad') && state.phase >= 0.7)) {
        const isComp = ecg.repPhaseMode === 'completed';
        return { title: 'Mastery Math (OMI Fellow)', copy: `LV Aneurysm vs Acute LAD discriminators: Single Max T/QRS = ${omiMath.maxTQrs} (acute ≥0.36) & Summed V1–V4 ΣT/ΣQRS = ${omiMath.sumTQrs} (acute >0.22).${isComp ? ' In evolved/completed infarction, correlate Q waves and TWI with symptom duration and prior ECGs.' : ' Terminal QRS distortion further supports acute LAD OMI.'}` };
      }
      return {
        title: 'Vector & Hemodynamic Synthesis (OMI Fellow)',
        copy: `ST vector length ${model.vLen.toFixed(2)} | Max V1–V4: ${omiMath.maxV1V4} mm | III/II: ${omiMath.iiiOverIi} | aVL: ${omiMath.avlSt} mm. Note: ${state.anatomy?.dominance}-dominant PDA & Type ${state.anatomy?.wraparound ? 'III wrap' : 'II non-wrap'} reshape inferior-apical vectors.`
      };
    }
    return null; // EM Resident uses main cards directly without redundant duplication
  }

  function presetsByIdMap(id) {
    const p = PRESET_GROUPS.flatMap(g => g.items).find(x => x.id === id);
    return p ? p.name : '';
  }

  const presetsById = Object.fromEntries(ALL_PRESETS.map(p => [p.id, p]));

  /* One Depth concept drives every pool: 'novice' (Medic) = core, 'resident' = core
     culprits + expanded signs, 'fellow' = advanced. Legacy 'core'/'advanced' accepted. */
  function buildChallengeSet(level, types = ['culprit', 'place', 'predict', 'sign']) {
    const enabled = (types && types.length) ? types : ['culprit', 'place', 'predict', 'sign'];
    const advanced = level === 'fellow' || level === 'advanced';
    const culpritPool = advanced
      ? PRESET_GROUPS[0].items.concat([presetsById['ramus'], presetsById['rv-branch'], presetsById['pda']]).filter(p => p && p.culprit && p.culprit !== 'none')
      : PRESET_GROUPS[0].items.filter(p => p && p.culprit && p.culprit !== 'none');
    const signPool = (advanced
      ? ['hyperacute-lad', 'dewinter', 'swirl', 'south-african', 'aslanger', 'wellens-a', 'wellens-b', 'lbbb-omi', 'subendo', 'pericarditis', 'hyperk', 'takotsubo']
      : level === 'resident'
        ? ['south-african', 'dewinter', 'wellens-a', 'wellens-b', 'subendo', 'pericarditis', 'earlyrep', 'hyperk', 'aneurysm', 'hyperacute-lad']
        : ['south-african', 'dewinter', 'wellens-a', 'subendo', 'pericarditis', 'earlyrep', 'hyperk', 'aneurysm'])
      .map(id => presetsById[id]).filter(Boolean);
    const mixedPool = culpritPool.concat(signPool);
    const shufflePick = arr => arr[Math.floor(Math.random() * arr.length)];
    const qs = [];
    for (let i = 0; i < 10; i++) {
      const kind = enabled[i % enabled.length];
      const src = (kind === 'place' || kind === 'predict') ? culpritPool : kind === 'sign' ? signPool : mixedPool;
      const target = src[(i * 3 + Math.floor(Math.random() * src.length)) % src.length];
      const choices = [target];
      if (kind === 'culprit' || kind === 'sign') {
        let guard = 0;
        while (choices.length < Math.min(4, src.length) && guard++ < 40) {
          const cand = shufflePick(src);
          if (!choices.some(c => c.id === cand.id)) choices.push(cand);
        }
        choices.sort(() => Math.random() - 0.5);
      }
      const promptTitle = kind === 'place' ? 'Mark the occluded segment on the 3D coronary tree'
        : kind === 'predict' ? 'Score the expected 12-lead ST shifts for this lesion'
        : kind === 'sign' ? 'Identify the high-risk OMI signature or mimic'
        : 'Localize the culprit artery from this 12-lead ECG';
      qs.push({ kind, type: promptTitle, target, choices });
    }
    return qs;
  }

  /* ── 5. Anatomical WebGL 3D Beating Heart + GPU Vessel Picking & HUD ── */
  const CAMS = {
    ap:      { yaw: -0.18, pitch: 0.08 },
    lao:     { yaw:  0.75, pitch: 0.10 },
    rao:     { yaw: -0.95, pitch: 0.12 },
    cranial: { yaw: -0.15, pitch: 0.85 },
    spider:  { yaw:  0.65, pitch: -0.78 },
    inf:     { yaw: -0.10, pitch: -1.10 },
    post:    { yaw:  Math.PI - 0.15, pitch: 0.08 }
  };

  function rotate3D(p, yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x1 = p[0] * cy - p[2] * sy;
    const z1 = p[0] * sy + p[2] * cy;
    const y2 = p[1] * cp - z1 * sp;
    const z2 = p[1] * sp + z1 * cp;
    return [x1, y2, z2];
  }

  function makeCardioMVP(yaw, pitch, zoom, aspect) {
    const camDist = 5.35 / clamp(zoom || 1, 0.55, 2.2);
    const f = 1 / Math.tan(18.5 * Math.PI / 180); // 37 deg FOV
    const near = 0.4, far = 20.0;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // Rotation R = Rx(pitch) * Ry(yaw) matching rotate3D
    const r00 = cy,      r01 = 0,   r02 = -sy;
    const r10 = -sp * sy, r11 = cp, r12 = -sp * cy;
    const r20 = cp * sy,  r21 = sp, r22 = cp * cy;
    // Frame supra-aortic arch trunks cleanly below top HUD pills & apex above clot bar
    const tx = 0, ty = -0.06, tz = -camDist;
    const sx = f / Math.max(0.25, aspect);
    const syP = f;
    const nf = 1 / (near - far);
    const p22 = (far + near) * nf;
    const p32 = 2 * far * near * nf;

    // Column-major WebGL 4x4 MVP: P * T * R
    const mvp = new Float32Array(16);
    mvp[0]  = r00 * sx;  mvp[1]  = r10 * syP; mvp[2]  = r20 * p22; mvp[3]  = -r20;
    mvp[4]  = r01 * sx;  mvp[5]  = r11 * syP; mvp[6]  = r21 * p22; mvp[7]  = -r21;
    mvp[8]  = r02 * sx;  mvp[9]  = r12 * syP; mvp[10] = r22 * p22; mvp[11] = -r22;
    mvp[12] = tx * sx;   mvp[13] = ty * syP;  mvp[14] = tz * p22 + p32; mvp[15] = -tz;
    return { mvp, rot: [r00, r01, r02, r10, r11, r12, r20, r21, r22], camDist };
  }

  function projectWithMVP(pt, mvpObj, w, h) {
    const m = mvpObj.mvp;
    const x = pt[0], y = pt[1], z = pt[2];
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    const invW = cw > 0.001 ? 1 / cw : 1;
    const ndcX = cx * invW, ndcY = cy * invW;
    // World rotated depth (+ = closer to camera)
    const r = mvpObj.rot;
    const rz = r[6] * x + r[7] * y + r[8] * z;
    return [(ndcX * 0.5 + 0.5) * w, (0.5 - ndcY * 0.5) * h, rz, invW];
  }

  // Sculpted biventricular cardiac surface parameterized by u (0=apex -> 1=AV base) & th (-PI..PI)
  function ventSpine(u) {
    const cx = lerp(0.42, -0.09, u) - 0.09 * Math.sin(Math.PI * u);
    const cy = lerp(-0.98, 0.44, u);
    const cz = lerp(0.32, -0.02, u) + 0.13 * Math.sin(Math.PI * u);
    return [cx, cy, cz];
  }

  function wrapAngleDiff(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function ventPoint(u, th, extraOut = 0) {
    const uu = clamp(u, 0, 1);
    const c = ventSpine(uu);
    if (uu <= 0.001) return [c[0], c[1] - extraOut * 0.85, c[2] + extraOut * 0.52];
    // Blunt organic ellipsoid apex growing into asymmetric LV obtuse dome & RV acute margin + RVOT infundibulum
    const env = Math.sqrt(uu) * (1.06 - 0.19 * uu * uu) * (1 - 0.085 * Math.pow(Math.max(0, (uu - 0.86) / 0.14), 1.6));
    const lvWeight = Math.max(0, Math.cos(wrapAngleDiff(th, -0.18)));
    const rvLobe = 0.25 * Math.exp(-0.5 * Math.pow(wrapAngleDiff(th, -2.18) / 0.70, 2)) * Math.pow(uu, 0.76);
    // Subtle acute right margin ridge & infundibular outflow bulge toward pulmonary trunk
    const acuteRidge = 0.045 * Math.exp(-0.5 * Math.pow(wrapAngleDiff(th, -2.84) / 0.26, 2)) * Math.sin(uu * Math.PI * 0.92);
    const rvotBulge = 0.082 * Math.exp(-0.5 * Math.pow(wrapAngleDiff(th, -1.92) / 0.34, 2)) * Math.pow(Math.max(0, (uu - 0.55) / 0.45), 1.3);
    // Anterior and posterior interventricular sulci (anatomical grooves cradling LAD & PDA)
    const aivAngle = -1.62 + 0.14 * (1 - uu);
    const pivAngle = 1.64 - 0.08 * (1 - uu);
    const aivGroove = 0.088 * Math.exp(-0.5 * Math.pow(wrapAngleDiff(th, aivAngle) / 0.18, 2)) * Math.sin(uu * Math.PI);
    const pivGroove = 0.072 * Math.exp(-0.5 * Math.pow(wrapAngleDiff(th, pivAngle) / 0.20, 2)) * Math.sin(uu * Math.PI);
    // Diaphragmatic inferior flattening + AV sulcus collar
    const diagFlat = 0.082 * Math.exp(-0.5 * Math.pow(wrapAngleDiff(th, 1.40) / 0.62, 2)) * (1 - 0.30 * uu);
    const avWaist = 0.072 * Math.pow(Math.max(0, (uu - 0.84) / 0.16), 2);

    const rx = (0.76 + 0.085 * lvWeight + rvLobe + acuteRidge - aivGroove - pivGroove - avWaist) * env + extraOut;
    const rz = (0.64 + 0.14 * rvLobe + rvotBulge - aivGroove * 1.12 - pivGroove - diagFlat - avWaist) * env + extraOut;
    // Physiological helical apical twist
    const tw = th + 0.15 * (1 - uu);
    const lx = Math.cos(tw) * rx;
    const lz = -Math.sin(tw) * rz; // th=-PI/2 -> +z anterior; th=+PI/2 -> -z posterior; th=0 -> +x left
    // Tilt base upward-posterior relative to apex
    const tiltY = lz * 0.20 + lx * 0.12;
    return [c[0] + lx, c[1] + tiltY - extraOut * 0.12 * (1 - uu), c[2] + lz];
  }

  function catmullRomSpline(pts, stepsPerSeg) {
    if (pts.length < 2) return pts.slice();
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const n = (i === pts.length - 2) ? stepsPerSeg + 1 : stepsPerSeg;
      for (let s = 0; s < n; s++) {
        const t = (i === pts.length - 2 && s === n - 1) ? 1 : s / stepsPerSeg;
        const t2 = t * t, t3 = t2 * t;
        out.push([
          0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
          0.5 * ((2 * p1[2]) + (-p0[2] + p2[2]) * t + (2 * p0[2] - 5 * p1[2] + 4 * p2[2] - p3[2]) * t2 + (-p0[2] + 3 * p1[2] - 3 * p2[2] + p3[2]) * t3)
        ]);
      }
    }
    return out;
  }

  function sampleCoronaryNodes(dominance, wraparound) {
    // Parameterized [u, th, extraOut] paths resting natively inside the sculpted epicardial sulci!
    const v = (u, th, out = 0.020) => ventPoint(u, th, out);
    const wrapEnd = wraparound !== false
      ? [v(0.18, -1.35, 0.022), v(0.015, -1.25, 0.024), v(0.14, 1.55, 0.022), v(0.30, 1.58, 0.020)]
      : [v(0.22, -1.38, 0.022), v(0.06, -1.10, 0.022)];

    const pdaStart = dominance === 'left' ? v(0.90, 1.58, 0.024) : v(0.88, 1.62, 0.024);
    // LM arises from left aortic sinus behind/left of PA trunk and bifurcates under left auricle
    const lmOst = [0.07, 0.51, 0.14];
    const bifurc = v(0.95, -1.26, 0.025);
    const ladMid1 = v(0.78, -1.52, 0.022);
    const ladD1Origin = v(0.62, -1.50, 0.022);
    const ladMidEnd = v(0.38, -1.46, 0.022);
    const lcxOm1Origin = v(0.93, 0.06, 0.024);
    // RCA arises from right anterior aortic sinus & hugs right AV groove beneath right auricle
    const rcaOrigin = [-0.14, 0.49, 0.23];
    const rcaRvOrigin = v(0.86, -2.56, 0.024);
    const rcaMidEnd = v(0.86, 2.38, 0.024);

    return {
      lm:          [lmOst, [0.11, 0.48, 0.29], bifurc],
      'lad-prox':  [bifurc, v(0.87, -1.45, 0.023), ladMid1],
      'lad-mid-s1':[ladMid1, v(0.70, -1.51, 0.023), ladD1Origin],
      'lad-mid':   [ladD1Origin, v(0.50, -1.48, 0.022), ladMidEnd],
      'lad-dist':  [ladMidEnd, ...wrapEnd],
      s1:          [ladMid1, v(0.73, -1.59, 0.014), [-0.02, 0.14, 0.40], [-0.04, -0.08, 0.18]], // dives along muscular IV septum
      d1:          [ladD1Origin, v(0.54, -0.96, 0.022), v(0.42, -0.48, 0.021), v(0.28, -0.14, 0.020)],
      ramus:       [bifurc, v(0.82, -0.82, 0.022), v(0.64, -0.44, 0.021), v(0.44, -0.18, 0.020)],
      'lcx-prox':  [bifurc, v(0.96, -0.78, 0.024), v(0.95, -0.32, 0.024), lcxOm1Origin],
      om1:         [lcxOm1Origin, v(0.72, 0.02, 0.022), v(0.48, -0.06, 0.021), v(0.26, -0.08, 0.020)],
      'lcx-dist':  dominance === 'left'
        ? [lcxOm1Origin, v(0.92, 0.58, 0.024), v(0.91, 1.12, 0.024), pdaStart]
        : [lcxOm1Origin, v(0.91, 0.58, 0.024), v(0.85, 1.04, 0.022), v(0.68, 1.32, 0.020)],
      'rca-prox':  [rcaOrigin, v(0.96, -2.30, 0.024), v(0.92, -2.80, 0.024), rcaRvOrigin],
      'rv-branch': [rcaRvOrigin, v(0.64, -2.42, 0.022), v(0.42, -2.26, 0.021), v(0.24, -2.02, 0.020)],
      'rca-mid':   [rcaRvOrigin, v(0.86, -3.02, 0.024), v(0.87, 2.78, 0.024), rcaMidEnd],
      'rca-dist':  dominance === 'left'
        ? [rcaMidEnd, v(0.87, 2.04, 0.022), v(0.84, 1.78, 0.020)]
        : [rcaMidEnd, v(0.88, 1.98, 0.024), pdaStart],
      pda:         [pdaStart, v(0.68, 1.62, 0.022), v(0.46, 1.59, 0.021), v(0.24, 1.56, 0.020)]
    };
  }

  function norm3(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function cross3(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }

  function buildCulpritHeartGeometry(dominance, wraparound) {
    // Vertex packing: [px, py, pz, nx, ny, nz, partId, uVal, vesselId]
    const verts = [];
    const tris = [];
    const pushV = (p, n, part, uVal, vId) => {
      const idx = verts.length / 9;
      verts.push(p[0], p[1], p[2], n[0], n[1], n[2], part, uVal, vId);
      return idx;
    };
    const pushTri = (a, b, c) => { tris.push(a, b, c); };
    const pushTriOut = (a, b, c, outDir) => {
      const ia = a * 9, ib = b * 9, ic = c * 9;
      const e1x = verts[ib] - verts[ia], e1y = verts[ib + 1] - verts[ia + 1], e1z = verts[ib + 2] - verts[ia + 2];
      const e2x = verts[ic] - verts[ia], e2y = verts[ic + 1] - verts[ia + 1], e2z = verts[ic + 2] - verts[ia + 2];
      const fnx = e1y * e2z - e1z * e2y;
      const fny = e1z * e2x - e1x * e2z;
      const fnz = e1x * e2y - e1y * e2x;
      if (fnx * outDir[0] + fny * outDir[1] + fnz * outDir[2] < 0) tris.push(a, c, b);
      else tris.push(a, b, c);
    };
    const computeSmoothNormals = (vStart, tStart, tEnd) => {
      for (let i = vStart; i < verts.length; i += 9) { verts[i + 3] = 0; verts[i + 4] = 0; verts[i + 5] = 0; }
      for (let t = tStart; t < tEnd; t += 3) {
        const ia = tris[t] * 9, ib = tris[t + 1] * 9, ic = tris[t + 2] * 9;
        const ax = verts[ia], ay = verts[ia + 1], az = verts[ia + 2];
        const e1x = verts[ib] - ax, e1y = verts[ib + 1] - ay, e1z = verts[ib + 2] - az;
        const e2x = verts[ic] - ax, e2y = verts[ic + 1] - ay, e2z = verts[ic + 2] - az;
        const fnx = e1y * e2z - e1z * e2y;
        const fny = e1z * e2x - e1x * e2z;
        const fnz = e1x * e2y - e1y * e2x;
        for (const k of [ia, ib, ic]) { verts[k + 3] += fnx; verts[k + 4] += fny; verts[k + 5] += fnz; }
      }
      for (let i = vStart; i < verts.length; i += 9) {
        const l = Math.hypot(verts[i + 3], verts[i + 4], verts[i + 5]) || 1;
        verts[i + 3] /= l; verts[i + 4] /= l; verts[i + 5] /= l;
      }
    };

    // 1) Sculpted Biventricular Myocardium (part = 0)
    const vStartVent = verts.length, tStartVent = tris.length;
    const NU = 34, NT = 56;
    const apexIdx = pushV(ventPoint(0, 0), [0.35, -0.82, 0.44], 0, 0, 0);
    const baseCapCenter = pushV([-0.10, 0.44, -0.02], [-0.15, 0.96, 0.22], 0, 1, 0);
    const ventRings = [];
    for (let i = 1; i <= NU; i++) {
      const u = i / NU;
      const ring = [];
      for (let j = 0; j < NT; j++) {
        const th = -Math.PI + (j / NT) * Math.PI * 2;
        ring.push(pushV(ventPoint(u, th), [0, 0, 1], 0, u, 0));
      }
      ventRings.push(ring);
    }
    // Apex fan (verify outward winding against apical-inferior outward direction)
    const ventCtr = [0.06, -0.24, 0.08];
    const triOutFromCenter = (a, b, c, ctr) => {
      const ia = a * 9, ib = b * 9, ic = c * 9;
      pushTriOut(a, b, c, [
        (verts[ia] + verts[ib] + verts[ic]) / 3 - ctr[0],
        (verts[ia + 1] + verts[ib + 1] + verts[ic + 1]) / 3 - ctr[1],
        (verts[ia + 2] + verts[ib + 2] + verts[ic + 2]) / 3 - ctr[2]
      ]);
    };
    for (let j = 0; j < NT; j++) {
      const j1 = (j + 1) % NT;
      triOutFromCenter(apexIdx, ventRings[0][j], ventRings[0][j1], ventCtr);
    }
    for (let i = 0; i < NU - 1; i++) {
      const uMid = (i + 1) / NU;
      const cMid = ventSpine(uMid);
      for (let j = 0; j < NT; j++) {
        const j1 = (j + 1) % NT;
        const a = ventRings[i][j], b = ventRings[i][j1], c = ventRings[i + 1][j1], d = ventRings[i + 1][j];
        triOutFromCenter(a, b, c, cMid);
        triOutFromCenter(a, c, d, cMid);
      }
    }
    // Base top closure under atria
    const topRing = ventRings[NU - 1];
    for (let j = 0; j < NT; j++) {
      const j1 = (j + 1) % NT;
      pushTriOut(topRing[j], topRing[j1], baseCapCenter, [-0.12, 1.0, 0.15]);
    }
    computeSmoothNormals(vStartVent, tStartVent, tris.length);

    // Helper for anatomical deformed ellipsoids (Atria, Auricles, Sinuses, Thrombus)
    const addChamber = (center, rx, ry, rz, yawRot, tiltZ, deformFn, part) => {
      const nLat = 16, nLon = 26;
      const v0 = verts.length, t0 = tris.length;
      const cy = Math.cos(yawRot), sy = Math.sin(yawRot), cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);
      const xform = p => {
        const px = p[0] * cz - p[1] * sz, py = p[0] * sz + p[1] * cz;
        return [center[0] + px * cy - p[2] * sy, center[1] + py, center[2] + px * sy + p[2] * cy];
      };
      const grid = [];
      for (let i = 0; i <= nLat; i++) {
        const phi = -Math.PI * 0.5 + (i / nLat) * Math.PI;
        const row = [];
        for (let j = 0; j < nLon; j++) {
          const th = (j / nLon) * Math.PI * 2;
          let lx = Math.cos(phi) * Math.cos(th) * rx;
          let ly = Math.sin(phi) * ry;
          let lz = Math.cos(phi) * Math.sin(th) * rz;
          if (deformFn) { const d = deformFn(lx, ly, lz, phi, th); lx = d[0]; ly = d[1]; lz = d[2]; }
          row.push(pushV(xform([lx, ly, lz]), [0, 1, 0], part, 0.9, 0));
        }
        grid.push(row);
      }
      for (let i = 0; i < nLat; i++) {
        for (let j = 0; j < nLon; j++) {
          const j1 = (j + 1) % nLon;
          triOutFromCenter(grid[i][j], grid[i][j1], grid[i + 1][j1], center);
          triOutFromCenter(grid[i][j], grid[i + 1][j1], grid[i + 1][j], center);
        }
      }
      computeSmoothNormals(v0, t0, tris.length);
    };

    // Helper for smooth parallel-transport Bishop frame tubes (Great Vessels + Coronary Branches)
    const addTube = (ctrlPts, rStart, rEnd, stepsPerSeg, radialSegs, part, vId, bulgeFn, capEnd) => {
      const pts = catmullRomSpline(ctrlPts, stepsPerSeg);
      const n = pts.length;
      if (n < 2) return;
      let T = norm3(sub3(pts[1], pts[0]));
      let N = Math.abs(T[1]) < 0.88 ? cross3(T, [0, 1, 0]) : cross3(T, [1, 0, 0]);
      N = norm3(N);
      let B = cross3(T, N);
      const rings = [];
      const uMid = part === 5 ? 0.85 : 1.0;
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1);
        if (i > 0 && i < n - 1) T = norm3(sub3(pts[i + 1], pts[i - 1]));
        else if (i === n - 1) T = norm3(sub3(pts[n - 1], pts[n - 2]));
        const projN = T[0] * N[0] + T[1] * N[1] + T[2] * N[2];
        N = norm3([N[0] - T[0] * projN, N[1] - T[1] * projN, N[2] - T[2] * projN]);
        B = cross3(T, N);
        const baseR = lerp(rStart, rEnd, f) * (bulgeFn ? bulgeFn(f) : 1);
        const r = Math.max(0.005, baseR);
        const ring = [];
        for (let j = 0; j < radialSegs; j++) {
          const a = (j / radialSegs) * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          const nx = ca * N[0] + sa * B[0], ny = ca * N[1] + sa * B[1], nz = ca * N[2] + sa * B[2];
          ring.push(pushV([pts[i][0] + nx * r, pts[i][1] + ny * r, pts[i][2] + nz * r], [nx, ny, nz], part, uMid, vId));
        }
        rings.push(ring);
      }
      for (let i = 0; i < n - 1; i++) {
        const segMid = [(pts[i][0] + pts[i + 1][0]) * 0.5, (pts[i][1] + pts[i + 1][1]) * 0.5, (pts[i][2] + pts[i + 1][2]) * 0.5];
        for (let j = 0; j < radialSegs; j++) {
          const j1 = (j + 1) % radialSegs;
          triOutFromCenter(rings[i][j], rings[i + 1][j], rings[i + 1][j1], segMid);
          triOutFromCenter(rings[i][j], rings[i + 1][j1], rings[i][j1], segMid);
        }
      }
      if (capEnd) {
        const Tlast = norm3(sub3(pts[n - 1], pts[n - 2]));
        const cEnd = pushV(pts[n - 1], Tlast, part, uMid, vId);
        for (let j = 0; j < radialSegs; j++) {
          pushTriOut(rings[n - 1][j], cEnd, rings[n - 1][(j + 1) % radialSegs], Tlast);
        }
      }
    };

    // 2) Atria & Auricular Appendages (part = 1)
    // Right Atrium + Right Auricle (pectinate dome & anterior medial hook roofing proximal RCA)
    addChamber([-0.54, 0.58, -0.06], 0.34, 0.33, 0.30, 0.25, -0.15, (x, y, z) => {
      const pect = 1 + 0.045 * Math.sin(Math.atan2(z, x) * 6) * Math.exp(-y * y * 8);
      return [x * pect, y, z * pect];
    }, 1);
    addChamber([-0.33, 0.65, 0.22], 0.16, 0.13, 0.21, -0.60, 0.20, (x, y, z) => {
      const tip = z > 0 ? (1 - 0.38 * (z / 0.21)) : 1;
      return [x * tip, y * tip + (z > 0 ? 0.03 * z : 0), z];
    }, 1);
    // Left Atrium (broad posterior dome) + Left Auricle (scalloped LAA peeking left of PA trunk)
    addChamber([0.20, 0.61, -0.40], 0.38, 0.26, 0.28, -0.15, 0.08, null, 1);
    addChamber([0.46, 0.60, 0.14], 0.14, 0.12, 0.20, 0.72, -0.25, (x, y, z) => {
      const sc = 1 + 0.085 * Math.sin(z * 16);
      return [x * sc, y * (1 - Math.max(0, z) * 1.4), z];
    }, 1);

    // 3) Aorta: Sinus of Valsalva -> Ascending -> Aortic Arch -> Descending + 3 Supra-aortic Trunks (part = 2)
    addTube([
      [0.02, 0.44, 0.06],
      [-0.02, 0.72, 0.14],
      [-0.08, 1.04, 0.12],
      [0.04, 1.32, -0.04],
      [0.24, 1.32, -0.32],
      [0.32, 0.94, -0.54],
      [0.24, 0.22, -0.62],
      [0.14, -0.64, -0.62]
    ], 0.23, 0.165, 8, 20, 2, 0, f => (f < 0.17 ? 1 + 0.20 * Math.sin((f / 0.17) * Math.PI) : 1), true);
    // Brachiocephalic, Left Common Carotid, Left Subclavian Arteries
    addTube([[-0.03, 1.28, 0.02], [-0.14, 1.54, 0.02], [-0.20, 1.72, -0.02]], 0.075, 0.058, 4, 12, 2, 0, null, true);
    addTube([[0.09, 1.34, -0.12], [0.10, 1.62, -0.14], [0.10, 1.76, -0.16]], 0.054, 0.046, 4, 12, 2, 0, null, true);
    addTube([[0.21, 1.29, -0.26], [0.29, 1.56, -0.32], [0.36, 1.70, -0.36]], 0.058, 0.046, 4, 12, 2, 0, null, true);

    // 4) Pulmonary Trunk (rising smoothly from RVOT conus) + LPA + RPA (part = 3)
    addTube([
      [-0.22, 0.34, 0.43],
      [-0.14, 0.64, 0.38],
      [-0.02, 0.92, 0.24],
      [0.06, 1.02, -0.02]
    ], 0.205, 0.172, 6, 18, 3, 0, f => (f < 0.20 ? 1 + 0.10 * Math.sin((f / 0.20) * Math.PI) : 1), false);
    addTube([[0.04, 1.00, 0.00], [0.30, 1.03, -0.10], [0.64, 1.02, -0.22]], 0.145, 0.115, 5, 14, 3, 0, null, true);
    addTube([[0.04, 0.99, -0.02], [-0.26, 0.98, -0.16], [-0.66, 0.96, -0.28]], 0.140, 0.110, 5, 14, 3, 0, null, true);

    // 5) Systemic, Pulmonary & Epicardial Cardiac Veins (SVC, IVC, 4 PVs, GCV + Coronary Sinus + MCV, part = 4)
    addTube([[-0.52, 0.68, -0.12], [-0.48, 1.08, -0.14], [-0.46, 1.56, -0.16]], 0.145, 0.13, 5, 14, 4, 0, null, true);
    addTube([[-0.50, 0.34, -0.28], [-0.48, 0.06, -0.38], [-0.46, -0.36, -0.44]], 0.155, 0.145, 4, 14, 4, 0, null, true);
    addTube([[0.46, 0.66, -0.36], [0.78, 0.72, -0.38]], 0.062, 0.056, 3, 10, 4, 0, null, true);
    addTube([[0.44, 0.48, -0.42], [0.76, 0.46, -0.44]], 0.060, 0.054, 3, 10, 4, 0, null, true);
    addTube([[-0.08, 0.66, -0.44], [-0.36, 0.70, -0.48]], 0.058, 0.052, 3, 10, 4, 0, null, true);
    addTube([[-0.08, 0.48, -0.48], [-0.34, 0.46, -0.52]], 0.058, 0.052, 3, 10, 4, 0, null, true);
    // Great Cardiac Vein (AIV groove beside LAD) -> Coronary Sinus (posterior AV groove -> RA) + Middle Cardiac Vein
    addTube([
      ventPoint(0.45, -1.56, 0.014),
      ventPoint(0.76, -1.56, 0.015),
      ventPoint(0.95, -0.88, 0.015),
      ventPoint(0.96, 0.08, 0.016),
      ventPoint(0.95, 0.92, 0.020),
      ventPoint(0.93, 1.48, 0.024),
      [-0.42, 0.46, -0.24]
    ], 0.014, 0.036, 5, 10, 4, 0, null, false);
    addTube([
      ventPoint(0.32, 1.66, 0.014),
      ventPoint(0.64, 1.68, 0.016),
      ventPoint(0.90, 1.68, 0.020)
    ], 0.013, 0.022, 4, 8, 4, 0, null, false);

    // 6) 16 Clickable Epicardial Coronary Artery Branches + Distal Micro-Arterioles (part = 5, vesselId = 1..16)
    const nodes = sampleCoronaryNodes(dominance || 'right', wraparound);
    const vesselList = [
      ['lm', 0.044, 0.040], ['lad-prox', 0.038, 0.034], ['lad-mid-s1', 0.034, 0.031],
      ['lad-mid', 0.031, 0.027], ['lad-dist', 0.027, 0.018], ['s1', 0.023, 0.015],
      ['d1', 0.025, 0.016], ['ramus', 0.024, 0.015], ['lcx-prox', 0.036, 0.031],
      ['om1', 0.026, 0.016], ['lcx-dist', 0.030, 0.020], ['rca-prox', 0.038, 0.034],
      ['rv-branch', 0.023, 0.015], ['rca-mid', 0.034, 0.030], ['rca-dist', 0.030, 0.025],
      ['pda', 0.025, 0.016]
    ];
    const anchors = {};
    const midPts = {};
    vesselList.forEach(([key, r0, r1], idx) => {
      const pts = nodes[key];
      anchors[key] = pts[0];
      midPts[key] = pts[Math.floor(pts.length / 2)];
      addTube(pts, r0, r1, 6, 10, 5, idx + 1, null, true);
    });
    // Sub-epicardial terminal arteriole twigs inheriting parent vesselId so distal ischemia darkens the full vascular bed
    const vEpi = (u, th) => ventPoint(u, th, 0.017);
    const twigs = [
      [4, [nodes['lad-mid'][1], vEpi(0.41, -1.24), vEpi(0.32, -1.04)]],
      [5, [nodes['lad-dist'][1], vEpi(0.14, -1.16), vEpi(0.08, -0.92)]],
      [5, [nodes['lad-dist'][1], vEpi(0.16, -1.78), vEpi(0.11, -2.02)]],
      [7, [nodes.d1[1], vEpi(0.42, -0.68), vEpi(0.24, -0.44)]],
      [10, [nodes.om1[1], vEpi(0.54, 0.16), vEpi(0.32, 0.42)]],
      [13, [nodes['rv-branch'][1], vEpi(0.46, -2.56), vEpi(0.28, -2.82)]],
      [16, [nodes.pda[1], vEpi(0.52, 1.36), vEpi(0.30, 1.12)]]
    ];
    twigs.forEach(([vId, pts]) => addTube(pts, 0.012, 0.005, 3, 6, 5, vId, null, true));

    // 7) 4 Anatomical Heart Valve Rings & Cusp Leaflets (part = 7, vesselId = 1:TV, 2:PV, 3:MV, 4:AoV)
    const addValve = (ctr, flowDir, rad, nCusps, vId) => {
      const f = norm3(flowDir);
      const uAx = norm3(cross3(f, Math.abs(f[1]) < 0.85 ? [0, 1, 0] : [1, 0, 0]));
      const vAx = norm3(cross3(f, uAx));
      // Fibrous valve ring (aU = 0)
      const ringPts = [];
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ringPts.push([
          ctr[0] + (uAx[0] * Math.cos(a) + vAx[0] * Math.sin(a)) * rad,
          ctr[1] + (uAx[1] * Math.cos(a) + vAx[1] * Math.sin(a)) * rad,
          ctr[2] + (uAx[2] * Math.cos(a) + vAx[2] * Math.sin(a)) * rad
        ]);
      }
      addTube(ringPts, 0.013, 0.013, 2, 6, 7, vId, null, false);
      // Dynamic leaflet cusps anchored at annulus (aU=0) extending inward to coaptation tip (aU=1)
      for (let c = 0; c < nCusps; c++) {
        const aMid = (c / nCusps) * Math.PI * 2 + 0.35;
        const aHalf = (Math.PI / nCusps) * 0.88;
        const rIn = 0.016;
        const baseA = [
          ctr[0] + (uAx[0] * Math.cos(aMid - aHalf) + vAx[0] * Math.sin(aMid - aHalf)) * rad,
          ctr[1] + (uAx[1] * Math.cos(aMid - aHalf) + vAx[1] * Math.sin(aMid - aHalf)) * rad,
          ctr[2] + (uAx[2] * Math.cos(aMid - aHalf) + vAx[2] * Math.sin(aMid - aHalf)) * rad
        ];
        const baseB = [
          ctr[0] + (uAx[0] * Math.cos(aMid + aHalf) + vAx[0] * Math.sin(aMid + aHalf)) * rad,
          ctr[1] + (uAx[1] * Math.cos(aMid + aHalf) + vAx[1] * Math.sin(aMid + aHalf)) * rad,
          ctr[2] + (uAx[2] * Math.cos(aMid + aHalf) + vAx[2] * Math.sin(aMid + aHalf)) * rad
        ];
        const tip = [
          ctr[0] + (uAx[0] * Math.cos(aMid) + vAx[0] * Math.sin(aMid)) * rIn + f[0] * 0.026,
          ctr[1] + (uAx[1] * Math.cos(aMid) + vAx[1] * Math.sin(aMid)) * rIn + f[1] * 0.026,
          ctr[2] + (uAx[2] * Math.cos(aMid) + vAx[2] * Math.sin(aMid)) * rIn + f[2] * 0.026
        ];
        const ia = pushV(baseA, f, 7, 0.0, vId);
        const ib = pushV(baseB, f, 7, 0.0, vId);
        const ic = pushV(tip, f, 7, 1.0, vId);
        pushTri(ia, ib, ic);
        pushTri(ia, ic, ib);
      }
    };
    addValve([-0.36, 0.36, 0.04], [0.08, -0.92, 0.38], 0.145, 3, 1);  // Tricuspid (TV)
    addValve([-0.21, 0.38, 0.41], [0.16, 0.94, -0.28], 0.125, 3, 2);  // Pulmonary (PV)
    addValve([0.24, 0.42, -0.10], [0.22, -0.88, 0.42], 0.140, 2, 3);  // Mitral (MV)
    addValve([0.01, 0.48, 0.08],  [-0.08, 0.96, 0.22], 0.130, 3, 4);  // Aortic (AoV)

    // 8) Pericardial Effusion Translucent Outer Sac Envelope (part = 8, toggled via uEffusion)
    const nEffU = 18, nEffT = 30;
    const effApex = pushV(ventPoint(0, 0, 0.10), [0.35, -0.82, 0.44], 8, 0, 0);
    const effRings = [];
    for (let i = 1; i <= nEffU; i++) {
      const u = i / nEffU;
      const ring = [];
      for (let j = 0; j < nEffT; j++) {
        const th = -Math.PI + (j / nEffT) * Math.PI * 2;
        const pt = ventPoint(u, th, 0.085);
        ring.push(pushV(pt, norm3(sub3(pt, [0.06, -0.20, 0.06])), 8, u, 0));
      }
      effRings.push(ring);
    }
    for (let j = 0; j < nEffT; j++) {
      triOutFromCenter(effApex, effRings[0][j], effRings[0][(j + 1) % nEffT], [0.06, -0.20, 0.06]);
    }
    for (let i = 0; i < nEffU - 1; i++) {
      for (let j = 0; j < nEffT; j++) {
        const j1 = (j + 1) % nEffT;
        triOutFromCenter(effRings[i][j], effRings[i][j1], effRings[i + 1][j1], [0.06, -0.20, 0.06]);
        triOutFromCenter(effRings[i][j], effRings[i + 1][j1], effRings[i + 1][j], [0.06, -0.20, 0.06]);
      }
    }

    // 8b) Anatomical Internal Interventricular & Interatrial Septum Plane (part = 9, visible in translucent modes)
    const sepU = 10, sepV = 8, sepGrid = [];
    for (let i = 0; i <= sepU; i++) {
      const uu = 0.06 + (i / sepU) * 0.90;
      const c = ventSpine(uu);
      const row = [];
      for (let j = 0; j <= sepV; j++) {
        const s = -1 + (j / sepV) * 2;
        const spanZ = lerp(0.18, 0.44, Math.sin(uu * Math.PI * 0.85));
        const sx = c[0] - 0.03 * Math.sin(uu * Math.PI);
        const sy = c[1] + s * spanZ * 0.14;
        const sz = c[2] + s * spanZ;
        row.push(pushV([sx, sy, sz], [-0.94, 0.14, 0.30], 9, uu, 0));
      }
      sepGrid.push(row);
    }
    for (let i = 0; i < sepU; i++) {
      for (let j = 0; j < sepV; j++) {
        pushTri(sepGrid[i][j], sepGrid[i + 1][j], sepGrid[i + 1][j + 1]);
        pushTri(sepGrid[i][j], sepGrid[i + 1][j + 1], sepGrid[i][j + 1]);
      }
    }

    // 9) Thrombus / Occlusion Clot Sphere unit template translated in Shader via uClotPos (part = 6)
    addChamber([0, 0, 0], 0.072, 0.072, 0.072, 0, 0, (x, y, z) => {
      const bump = 1 + 0.14 * Math.sin(x * 38) * Math.cos(z * 38);
      return [x * bump, y * bump, z * bump];
    }, 6);

    return {
      verts: new Float32Array(verts),
      tris: new Uint16Array(tris),
      vesselList,
      anchors,
      midPts,
      nodes
    };
  }

  function createCulpritHeartEngine(canvas, hudCanvas) {
    if (!canvas) return null;
    let gl = null;
    try {
      gl = canvas.getContext('webgl', { alpha: true, antialias: true, preserveDrawingBuffer: false }) ||
           canvas.getContext('experimental-webgl', { alpha: true, antialias: true });
    } catch (_) { gl = null; }
    if (!gl) return null;

    const vsSrc = `
      precision highp float;
      attribute vec3 aPos;
      attribute vec3 aNorm;
      attribute float aPart;
      attribute float aU;
      attribute float aVessel;
      uniform mat4 uMVP;
      uniform mat3 uRot;
      uniform float uBeatRV;
      uniform float uBeatLV;
      uniform float uBeatAtria;
      uniform float uAortaPulse;
      uniform float uPaPulse;
      uniform vec4 uValveOpen;   // TV, PV, MV, AoV
      uniform float uEffusion;
      uniform float uLvh;
      uniform mediump float uPickMode;
      uniform float uShowRamus;
      uniform float uSelectedSeg;
      uniform vec3 uClotPos;
      uniform float uHasClot;
      uniform mediump float uHoveredVessel;
      uniform mediump float uCulpritVessel;
      uniform vec4 uSegInfo[19]; // xyz = dir, w = loss + motion*10.0
      varying vec3 vNorm;
      varying vec3 vPos;
      varying vec3 vRawPos;
      varying float vPart;
      varying float vLoss;
      varying float vVessel;
      varying float vSel;
      void main() {
        vec3 p = aPos;
        vec3 n = aNorm;
        float lossOut = 0.0;
        float selGlow = 0.0;
        bool isClot = aPart > 5.5 && aPart < 6.5;
        bool isValve = aPart > 6.5 && aPart < 7.5;
        bool isEff = aPart > 7.5 && aPart < 8.5;
        bool isSeptum = aPart > 8.5;

        if ((isEff && (uEffusion < 0.5 || uPickMode > 0.5)) || ((isValve || isSeptum) && uPickMode > 0.5)) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vPart = aPart; vVessel = aVessel; vLoss = 0.0; vSel = 0.0; vNorm = n; vPos = p; vRawPos = aPos;
          return;
        }
        if (isClot) {
          if (uHasClot < 0.5 || uPickMode > 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vPart = aPart; vVessel = 0.0; vLoss = 0.0; vSel = 0.0; vNorm = n; vPos = p; vRawPos = aPos;
            return;
          }
        } else if (aPart > 4.5 && aPart < 5.5 && aVessel > 7.5 && aVessel < 8.5 && uShowRamus < 0.5) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vPart = aPart; vVessel = aVessel; vLoss = 0.0; vSel = 0.0; vNorm = n; vPos = p; vRawPos = aPos;
          return;
        }

        // Compute myocardial ischemia + regional systolic wall motion over ventricles (and pull attached coronaries + thrombus with beat!)
        vec3 ctr = vec3(0.08, -0.22, 0.06);
        float wSum = 0.0, motSum = 0.0, maxDot = -2.0;
        float rvMix = 0.0;
        if (aPart < 0.5 || (aPart > 4.5 && aPart < 5.5)) {
          vec3 dir = normalize(p - ctr);
          rvMix = smoothstep(-0.22, 0.32, -dir.x);
          if (aPart < 0.5 && uLvh > 0.5) p += n * (0.042 * uLvh * (1.0 - rvMix));
          for (int i = 0; i < 19; i++) {
            float d = dot(dir, normalize(uSegInfo[i].xyz));
            float w = pow(max(0.0001, d + 0.18), 8.0);
            float encoded = uSegInfo[i].w;
            float mBin = floor(encoded * 0.1 + 0.05);
            float mot = mBin > 3.5 ? 1.55 : (mBin > 2.5 ? 1.0 : (mBin > 1.5 ? 0.42 : (mBin > 0.5 ? 0.0 : -0.48)));
            float lss = fract(encoded);
            lossOut += w * lss;
            motSum += w * mot;
            wSum += w;
            if (d > maxDot) {
              maxDot = d;
              if (abs(float(i + 1) - uSelectedSeg) < 0.3) selGlow = 1.0; else selGlow = 0.0;
            }
          }
          if (wSum > 0.0001) {
            lossOut /= wSum;
            motSum /= wSum;
          }
        }

        float localBeat = mix(uBeatLV, uBeatRV, rvMix);
        if (isClot) {
          float clotRvMix = smoothstep(-0.22, 0.32, -normalize(uClotPos - ctr).x);
          localBeat = mix(uBeatLV, uBeatRV, clotRvMix);
        }

        if (aPart < 0.5 || (aPart > 4.5 && aPart < 6.5)) {
          // Ventricles + Coronaries + Clot: physiological radial squeeze + atrial pre-stretch + AV annular descent + helical apex twist
          float uEff = isClot ? 0.85 : clamp(aU, 0.0, 1.0);
          vec3 targetP = isClot ? uClotPos : p;
          float envU = sin(uEff * 3.14159);
          float motScale = aPart < 0.5 ? motSum : 0.72;
          float contract = (0.098 * localBeat - 0.022 * uBeatAtria) * envU * motScale;
          vec3 radial = vec3(targetP.x - ctr.x, (targetP.y - ctr.y) * 0.42, targetP.z - ctr.z);
          targetP -= radial * contract;
          targetP.y -= 0.062 * uEff * localBeat * max(0.25, abs(motScale));
          float tw = 0.085 * localBeat * (1.0 - uEff) * envU;
          float cx = targetP.x - ctr.x, cz = targetP.z - ctr.z;
          targetP.x = ctr.x + cx * cos(tw) - cz * sin(tw);
          targetP.z = ctr.z + cx * sin(tw) + cz * cos(tw);
          p = isClot ? (targetP + aPos * (0.94 + 0.28 * localBeat)) : targetP;
        } else if (aPart > 0.5 && aPart < 1.5) {
          // Atria & Auricles: active P-wave contraction inward + slight passive systolic expansion during venous return
          vec3 aCtr = aPos.x < -0.05 ? vec3(-0.48, 0.58, -0.04) : vec3(0.24, 0.59, -0.28);
          float aSq = 0.105 * uBeatAtria - 0.028 * uBeatLV;
          p -= (p - aCtr) * aSq;
        } else if (aPart > 1.5 && aPart < 2.5) {
          // Aorta Windkessel elastic systolic distension
          p += n * (0.022 * uAortaPulse);
        } else if (aPart > 2.5 && aPart < 3.5) {
          // Pulmonary Trunk Windkessel systolic distension
          p += n * (0.024 * uPaPulse);
        } else if (isValve) {
          // 4 Anatomical Valves: cusp leaflets hinge cleanly open along chamber inflow/outflow stream
          vec3 vCtr = aVessel < 1.5 ? vec3(-0.36, 0.36, 0.04) : (aVessel < 2.5 ? vec3(-0.21, 0.38, 0.41) : (aVessel < 3.5 ? vec3(0.24, 0.42, -0.10) : vec3(0.01, 0.48, 0.08)));
          vec3 vFlow = aVessel < 1.5 ? normalize(vec3(0.08, -0.92, 0.38)) : (aVessel < 2.5 ? normalize(vec3(0.16, 0.94, -0.28)) : (aVessel < 3.5 ? normalize(vec3(0.22, -0.88, 0.42)) : normalize(vec3(-0.08, 0.96, 0.22))));
          float vOpen = aVessel < 1.5 ? uValveOpen.x : (aVessel < 2.5 ? uValveOpen.y : (aVessel < 3.5 ? uValveOpen.z : uValveOpen.w));
          vec3 radOut = normalize(p - vCtr + vFlow * 0.001);
          p += (vFlow * 0.105 + radOut * 0.068) * clamp(aU, 0.0, 1.0) * vOpen;
          if (aVessel < 1.5 || (aVessel > 2.5 && aVessel < 3.5)) {
            p.y -= 0.052 * (aVessel < 1.5 ? uBeatRV : uBeatLV);
          }
        } else if (isEff) {
          // Gentle respiratory/pericardial fluid wall sway
          p += n * (0.008 * uBeatLV);
        } else if (isSeptum) {
          // Subtle interventricular septal excursion (with early septal flash when RV precedes LV in LBBB)
          float sepFlash = (uBeatRV - uBeatLV) * 0.055;
          p.x += sepFlash * sin(clamp(aU, 0.0, 1.0) * 3.14159);
          p.y -= 0.042 * clamp(aU, 0.0, 1.0) * mix(uBeatLV, uBeatRV, 0.5);
        }

        // Subtle arterial pulse on open coronaries & fat picking radius
        if (aPart > 4.5 && aPart < 5.5) {
          float pulse = uPickMode > 0.5 ? 0.024 : (abs(aVessel - uHoveredVessel) < 0.3 || abs(aVessel - uCulpritVessel) < 0.3 ? 0.011 : 0.005 * uAortaPulse);
          p += n * pulse;
        }
        vNorm = normalize(uRot * n);
        vPos = uRot * p;
        vRawPos = aPos;
        vPart = aPart;
        vLoss = clamp(lossOut, 0.0, 1.0);
        vVessel = aVessel;
        vSel = selGlow;
        gl_Position = uMVP * vec4(p, 1.0);
      }
    `;

    const fsSrc = `
      precision mediump float;
      uniform mediump float uPickMode;
      uniform float uBodyAlpha; // 1.0 opaque, 0.22..0.32 translucent X-ray/internal physiology mode
      uniform float uPass;      // 0 = opaque single pass, 1 = translucent shells, 2 = solid internal (coronaries/clot/valves), 3 = pericardial effusion sac
      uniform float uRepMode;   // 0=occluded, 1=reperfusion, 2=scar/aneurysm
      uniform float uVesselOcc[16];
      uniform mediump float uHoveredVessel;
      uniform mediump float uCulpritVessel;
      varying vec3 vNorm;
      varying vec3 vPos;
      varying vec3 vRawPos;
      varying float vPart;
      varying float vLoss;
      varying float vVessel;
      varying float vSel;
      void main() {
        if (uPickMode > 0.5) {
          if (vPart > 4.5 && vPart < 5.5 && vVessel > 0.5) {
            gl_FragColor = vec4((floor(vVessel + 0.5) * 12.0 + 4.0) / 255.0, 0.35, 0.65, 1.0);
          } else {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          }
          return;
        }
        if (uPass < 0.5 && vPart > 7.5) discard;
        if (uPass > 0.5 && uPass < 1.5 && (vPart > 4.5 && vPart < 7.5)) discard;
        if (uPass > 1.5 && uPass < 2.5 && (vPart < 4.5 || vPart > 7.5)) discard;
        if (uPass > 2.5 && (vPart < 7.5 || vPart > 8.5)) discard;

        vec3 N = normalize(gl_FrontFacing ? vNorm : -vNorm);
        vec3 V = normalize(vec3(0.0, 0.0, 4.5) - vPos);
        vec3 L1 = normalize(vec3(-0.42, 0.72, 0.85));
        vec3 L2 = normalize(vec3(0.75, -0.25, 0.45));
        float diff1 = max(dot(N, L1), 0.0);
        float diff2 = max(dot(N, L2), 0.0) * 0.28;
        float rim = pow(1.0 - max(dot(N, V), 0.0), 2.1);
        vec3 H1 = normalize(L1 + V);
        float spec = pow(max(dot(N, H1), 0.0), 38.0);
        float fiber = sin(vRawPos.x * 28.0 + vRawPos.y * 20.0 + vRawPos.z * 22.0) * 0.025;

        vec3 baseCol = vec3(0.74, 0.20, 0.23);
        float glassAlpha = uBodyAlpha < 0.9 ? clamp(uBodyAlpha * (0.20 + 1.35 * rim), 0.05, 0.56) : 1.0;
        float alpha = glassAlpha;

        if (vPart < 0.5) {
          // Ventricles: high-contrast Rose-Pink Healthy vs Deep Hypoxic Indigo-Plum Ischemic Bordered by Vivid Crimson
          vec3 ischCol = uRepMode > 1.5 ? vec3(0.42, 0.47, 0.58) : (uRepMode > 0.5 ? vec3(0.92, 0.56, 0.14) : vec3(0.28, 0.12, 0.50));
          vec3 borderTint = uRepMode > 0.5 ? ischCol : vec3(0.95, 0.26, 0.20);
          float lw = smoothstep(0.08, 0.82, vLoss);
          float avFat = exp(-pow(abs(vRawPos.y - 0.34) * 5.2, 2.0)) * 0.40;
          float aivFat = exp(-pow(abs(vRawPos.x - 0.01) * 9.0, 2.0)) * smoothstep(-0.1, 0.55, vRawPos.z) * smoothstep(-0.6, 0.3, vRawPos.y) * 0.32;
          vec3 healthy = mix(vec3(0.74, 0.25, 0.31), vec3(0.36, 0.70, 0.66), 0.12 * rim) + vec3(avFat + aivFat) * 0.16;
          baseCol = mix(healthy, mix(borderTint, ischCol, lw), lw);
          baseCol *= (1.0 + fiber);
          if (uBodyAlpha < 0.9) alpha = clamp(uBodyAlpha * (0.20 + 1.42 * rim) + lw * 0.22, 0.06, 0.68);
          if (vSel > 0.5) baseCol = mix(baseCol, vec3(0.16, 0.86, 0.72), 0.38 + 0.24 * rim);
          spec *= 0.34;
        } else if (vPart < 1.5) {
          // Atria & Auricles
          baseCol = vec3(0.50, 0.21, 0.31) * (1.0 + fiber * 0.8);
          spec *= 0.28;
        } else if (vPart < 2.5) {
          // Aorta + Arch + 3 Supra-Aortic Trunks
          baseCol = vec3(0.83, 0.32, 0.32);
          if (uBodyAlpha < 0.9) alpha = clamp(uBodyAlpha * (0.24 + 1.32 * rim), 0.07, 0.62);
          spec *= 0.45;
        } else if (vPart < 3.5) {
          // Pulmonary Trunk & Bifurcation
          baseCol = vec3(0.30, 0.49, 0.70);
          if (uBodyAlpha < 0.9) alpha = clamp(uBodyAlpha * (0.24 + 1.32 * rim), 0.07, 0.62);
          spec *= 0.38;
        } else if (vPart < 4.5) {
          // SVC / IVC / Pulmonary Veins / Great Cardiac Vein & Coronary Sinus
          baseCol = vec3(0.24, 0.35, 0.58);
          if (uBodyAlpha < 0.9) alpha = clamp(uBodyAlpha * (0.22 + 1.25 * rim), 0.07, 0.58);
          spec *= 0.35;
        } else if (vPart < 5.5) {
          // Coronary Arteries + Distal Arterioles
          float occ = 0.0;
          int idx = int(floor(vVessel + 0.5)) - 1;
          for (int k = 0; k < 16; k++) {
            if (k == idx) occ = uVesselOcc[k];
          }
          baseCol = mix(vec3(0.98, 0.20, 0.23), vec3(0.24, 0.32, 0.44), occ);
          if (abs(vVessel - uCulpritVessel) < 0.35) baseCol = vec3(0.99, 0.78, 0.18);
          else if (abs(vVessel - uHoveredVessel) < 0.35) baseCol = vec3(0.20, 0.92, 0.80);
          alpha = 1.0;
          spec *= 0.68;
        } else if (vPart < 6.5) {
          // Clot Thrombus Sphere
          baseCol = vec3(0.98, 0.78, 0.18);
          alpha = 1.0;
          spec *= 0.88;
        } else if (vPart < 7.5) {
          // 4 Anatomical Valves (TV, PV, MV, AoV distinct chordal-fibrous sheen)
          baseCol = vVessel < 1.5 ? vec3(0.82, 0.94, 0.96) : (vVessel < 2.5 ? vec3(0.78, 0.90, 0.98) : (vVessel < 3.5 ? vec3(0.96, 0.88, 0.92) : vec3(0.99, 0.92, 0.78)));
          alpha = 0.96;
          spec *= 0.55;
        } else if (vPart < 8.5) {
          // Pericardial Effusion Fluid Halo
          baseCol = vec3(0.26, 0.72, 0.86);
          alpha = 0.18 + 0.12 * rim;
          spec *= 0.95;
        } else {
          // Translucent Septum Sheet dividing RV & LV cleanly
          baseCol = vec3(0.58, 0.22, 0.28);
          alpha = 0.13 + 0.10 * rim;
          spec *= 0.20;
        }

        vec3 sss = vPart < 1.5 ? vec3(0.32, 0.05, 0.06) * rim * 0.42 : vec3(0.0);
        vec3 col = baseCol * (0.29 + 0.75 * diff1 + diff2) + vec3(1.0, 0.94, 0.90) * spec + baseCol * rim * 0.22 + sss;
        if ((vPart > 5.5 && vPart < 6.5) || (vPart > 4.5 && vPart < 5.5 && abs(vVessel - uHoveredVessel) < 0.35)) col += vec3(0.20, 0.16, 0.04);
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
      }
    `;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc), fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

    const loc = name => gl.getUniformLocation(prog, name);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    const aNorm = gl.getAttribLocation(prog, 'aNorm');
    const aPart = gl.getAttribLocation(prog, 'aPart');
    const aU = gl.getAttribLocation(prog, 'aU');
    const aVessel = gl.getAttribLocation(prog, 'aVessel');

    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    let geoKey = '';
    let geo = null;

    const ensureGeo = anatomy => {
      const key = `${anatomy?.dominance || 'right'}|${anatomy?.wraparound !== false}`;
      if (key === geoKey && geo) return;
      geoKey = key;
      geo = buildCulpritHeartGeometry(anatomy?.dominance || 'right', anatomy?.wraparound !== false);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, geo.verts, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.tris, gl.STATIC_DRAW);
    };

    const bindAttribs = () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      const stride = 9 * 4;
      gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(aNorm); gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(aPart); gl.vertexAttribPointer(aPart, 1, gl.FLOAT, false, stride, 24);
      gl.enableVertexAttribArray(aU); gl.vertexAttribPointer(aU, 1, gl.FLOAT, false, stride, 28);
      gl.enableVertexAttribArray(aVessel); gl.vertexAttribPointer(aVessel, 1, gl.FLOAT, false, stride, 32);
    };

    let lastMVP = null;
    let lastState = null;
    let lastModel = null;
    let lastCyc = null;
    let flowClock = 0;
    let lastCondTargets = [];
    let lastVesselPills = [];

    // Anatomically anchored 3D cardiac landmarks + conduction pathways + circulatory streamlines
    const COND_NET = {
      sa: [-0.44, 0.72, -0.06],
      av: [-0.12, 0.44, -0.08],
      hisStart: [-0.12, 0.44, -0.08],
      his: [[-0.12, 0.44, -0.08], [-0.07, 0.37, 0.01], [-0.03, 0.29, 0.08]],
      bachmann: [[-0.44, 0.72, -0.06], [-0.26, 0.74, 0.12], [-0.04, 0.68, -0.10], [0.24, 0.63, -0.26]],
      internodal1: [[-0.44, 0.72, -0.06], [-0.36, 0.62, 0.05], [-0.24, 0.52, 0.00], [-0.12, 0.44, -0.08]],
      internodal2: [[-0.44, 0.72, -0.06], [-0.46, 0.56, -0.18], [-0.28, 0.48, -0.16], [-0.12, 0.44, -0.08]],
      rbb: [[-0.03, 0.29, 0.08], [-0.08, 0.12, 0.18], [-0.14, -0.12, 0.22], [-0.19, -0.34, 0.18], [-0.28, -0.44, 0.12]],
      lbbTrunk: [[-0.03, 0.29, 0.08], [0.05, 0.22, 0.06]],
      laf: [[0.05, 0.22, 0.06], [0.15, 0.04, 0.25], [0.26, -0.22, 0.34], [0.34, -0.52, 0.27]],
      lpf: [[0.05, 0.22, 0.06], [0.16, -0.04, -0.12], [0.28, -0.30, -0.14], [0.38, -0.58, 0.04]],
      purkLV1: [[0.34, -0.52, 0.27], [0.48, -0.28, 0.22], [0.54, -0.02, 0.14]],
      purkLV2: [[0.38, -0.58, 0.04], [0.54, -0.26, -0.12], [0.52, 0.02, -0.18]],
      purkLVAp: [[0.34, -0.52, 0.27], [0.40, -0.74, 0.24], [0.38, -0.88, 0.28]],
      purkRV: [[-0.28, -0.44, 0.12], [-0.44, -0.24, 0.08], [-0.48, 0.04, 0.04]]
    };

    const FLOW_PATHS = {
      svc: [[-0.47, 1.46, -0.15], [-0.48, 0.98, -0.12], [-0.46, 0.56, -0.06]],
      ivc: [[-0.46, -0.30, -0.42], [-0.48, 0.20, -0.22], [-0.46, 0.56, -0.06]],
      raToRv: [[-0.44, 0.52, -0.04], [-0.36, 0.36, 0.04], [-0.31, 0.08, 0.16], [-0.18, -0.24, 0.24]],
      rvToPa: [[-0.18, -0.24, 0.24], [-0.22, 0.16, 0.34], [-0.21, 0.38, 0.41], [-0.12, 0.72, 0.32], [0.05, 1.00, -0.01], [0.56, 1.01, -0.20]],
      paLeft: [[0.04, 0.99, -0.02], [-0.28, 0.98, -0.16], [-0.62, 0.96, -0.26]],
      pvRight: [[0.72, 0.70, -0.38], [0.42, 0.64, -0.38], [0.18, 0.57, -0.34]],
      pvLeft: [[-0.32, 0.68, -0.48], [-0.04, 0.62, -0.44], [0.18, 0.57, -0.34]],
      laToLv: [[0.18, 0.54, -0.30], [0.24, 0.42, -0.10], [0.30, 0.06, 0.08], [0.32, -0.46, 0.20]],
      lvToAo: [[0.32, -0.46, 0.20], [0.12, -0.02, 0.14], [0.01, 0.48, 0.08], [-0.05, 0.98, 0.12], [0.16, 1.32, -0.18], [0.30, 0.88, -0.54], [0.16, -0.56, -0.62]],
      aoBrach: [[-0.03, 1.24, 0.02], [-0.13, 1.50, 0.02], [-0.19, 1.70, -0.02]]
    };

    const samplePolyline = (pts, frac) => {
      if (!pts || pts.length < 2) return pts ? pts[0] : [0, 0, 0];
      const f = clamp(frac, 0, 1);
      const segs = pts.length - 1;
      const x = f * segs;
      const i = Math.min(segs - 1, Math.floor(x));
      const t = x - i;
      return [
        lerp(pts[i][0], pts[i + 1][0], t),
        lerp(pts[i][1], pts[i + 1][1], t),
        lerp(pts[i][2], pts[i + 1][2], t)
      ];
    };

    const deformPoint3D = (pt, cyc, zone = 'vent') => {
      if (!cyc) return pt;
      const x = pt[0], y = pt[1], z = pt[2];
      if (zone === 'atria') {
        const ax = x < -0.05 ? -0.48 : 0.24, ay = x < -0.05 ? 0.58 : 0.59, az = x < -0.05 ? -0.04 : -0.28;
        const aSq = 0.105 * (cyc.beatAtria || 0) - 0.028 * (cyc.beatLV || 0);
        return [x - (x - ax) * aSq, y - (y - ay) * aSq, z - (z - az) * aSq];
      }
      if (zone === 'vessel') {
        return [x, y, z];
      }
      const ctr = [0.08, -0.22, 0.06];
      const dx = x - ctr[0], dy = y - ctr[1], dz = z - ctr[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const rvMix = clamp((-(dx / len) + 0.22) / 0.54, 0, 1);
      const b = lerp(cyc.beatLV || 0, cyc.beatRV || 0, rvMix);
      const uApprox = clamp((y + 0.98) / 1.42, 0, 1);
      const envU = Math.sin(uApprox * Math.PI);
      const contract = 0.088 * b * envU;
      return [x - dx * contract, y - dy * 0.42 * contract - 0.048 * uApprox * b, z - dz * contract];
    };

    const isTranslucentView = st => {
      const layer = effectiveLayer(st);
      return !!(st.xray || layer === 'electrical' || layer === 'flow');
    };

    const uploadUniforms = (state, model, cyc, pickMode, w, h) => {
      const c = cyc || {};
      const mvpObj = makeCardioMVP(state.yaw, state.pitch, state.zoom, w / Math.max(1, h));
      lastMVP = mvpObj;
      gl.useProgram(prog);
      gl.uniformMatrix4fv(loc('uMVP'), false, mvpObj.mvp);
      gl.uniformMatrix3fv(loc('uRot'), false, new Float32Array(mvpObj.rot));
      gl.uniform1f(loc('uBeatRV'), c.beatRV || 0);
      gl.uniform1f(loc('uBeatLV'), c.beatLV || 0);
      gl.uniform1f(loc('uBeatAtria'), c.beatAtria || 0);
      gl.uniform1f(loc('uAortaPulse'), c.aortaPulse || 0);
      gl.uniform1f(loc('uPaPulse'), c.paPulse || 0);
      gl.uniform4f(loc('uValveOpen'), c.tvOpen || 0, c.pvOpen || 0, c.mvOpen || 0, c.aoOpen || 0);
      gl.uniform1f(loc('uEffusion'), state.mimic === 'pericarditis' ? 1 : 0);
      gl.uniform1f(loc('uLvh'), state.mimic === 'lvh' ? 1 : 0);
      const layer = effectiveLayer(state);
      gl.uniform1f(loc('uBodyAlpha'), state.xray || layer === 'flow' ? 0.20 : (layer === 'electrical' ? 0.21 : 1.0));
      gl.uniform1f(loc('uPickMode'), pickMode ? 1 : 0);
      gl.uniform1f(loc('uShowRamus'), state.anatomy?.ramus ? 1 : 0);
      gl.uniform1f(loc('uSelectedSeg'), state.selectedSeg || 0);
      const repMode = state.mimic === 'aneurysm' || (state.phase >= 0.75 && state.reperfusion === 'occluded') ? 2 : (state.reperfusion !== 'occluded' ? 1 : 0);
      gl.uniform1f(loc('uRepMode'), repMode);

      const segFlat = new Float32Array(19 * 4);
      for (let i = 0; i < 19; i++) {
        const st = model.segStates[i];
        const mIdx = !st ? 3 : (st.motion === 'hyperkinetic' ? 4 : st.motion === 'normal' ? 3 : st.motion === 'hypokinetic' ? 2 : st.motion === 'akinetic' ? 1 : 0);
        let lss = st ? clamp(st.loss, 0, 0.999) : 0;
        if (st && st.motion === 'hypokinetic' && lss < 0.30 && (state.subendocardial || 0) >= 0.45 && i < 17) lss = 0.36;
        segFlat[i * 4] = SEGMENTS[i].dir[0];
        segFlat[i * 4 + 1] = SEGMENTS[i].dir[1];
        segFlat[i * 4 + 2] = SEGMENTS[i].dir[2];
        segFlat[i * 4 + 3] = mIdx * 10 + lss;
      }
      gl.uniform4fv(loc('uSegInfo[0]'), segFlat);

      const occArr = new Float32Array(16);
      let culIdx = 0, hovIdx = 0;
      geo.vesselList.forEach(([key], i) => {
        occArr[i] = model.occ.has(key) ? 1 : 0;
        if (state.culprit === key) culIdx = i + 1;
        if (state.hoveredVessel === key) hovIdx = i + 1;
      });
      gl.uniform1fv(loc('uVesselOcc[0]'), occArr);
      gl.uniform1f(loc('uHoveredVessel'), hovIdx);
      gl.uniform1f(loc('uCulpritVessel'), culIdx);

      const clotPt = (state.mimic === 'none' && geo.anchors[state.culprit]) ? geo.anchors[state.culprit] : [0, 0, 0];
      gl.uniform1f(loc('uHasClot'), state.mimic === 'none' && geo.anchors[state.culprit] ? 1 : 0);
      gl.uniform3fv(loc('uClotPos'), new Float32Array(clotPt));
      return mvpObj;
    };

    const drawHudOverlay = (state, model, cyc, mvpObj, cssW, cssH, dpr) => {
      if (!hudCanvas) return;
      if (hudCanvas.width !== Math.round(cssW * dpr) || hudCanvas.height !== Math.round(cssH * dpr)) {
        hudCanvas.width = Math.round(cssW * dpr);
        hudCanvas.height = Math.round(cssH * dpr);
      }
      const ctx = hudCanvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      const c = cyc || {};
      const proj = p => projectWithMVP(p, mvpObj, cssW, cssH);
      const projDef = (p, zone = 'vent') => proj(deformPoint3D(p, c, zone));
      const hudPlaced = [];
      lastCondTargets = [];
      lastVesselPills = [];

      const collides = (x, y, w, h) => hudPlaced.some(p => x < p.x + p.w + 4 && x + w + 4 > p.x && y < p.y + p.h + 3 && y + h + 3 > p.y);
      const placeHudBox = (ax, ay, w, h, prefLeft = false) => {
        const candidates = prefLeft
          ? [[-w - 14, -h * 0.5], [-w - 18, -h - 8], [-w - 18, 8], [-w - 30, -h * 0.5], [14, -h * 0.5], [16, -h - 8], [16, 8], [-w * 0.5, -h - 18], [-w * 0.5, 18]]
          : [[14, -h * 0.5], [18, -h - 8], [18, 8], [30, -h * 0.5], [-w - 14, -h * 0.5], [-w - 16, -h - 8], [-w - 16, 8], [-w * 0.5, -h - 18], [-w * 0.5, 18]];
        let bx = clamp(ax + (prefLeft ? -w - 14 : 14), 4, cssW - w - 4);
        const maxY = Math.max(8, cssH - h - 22);
        let by = clamp(ay - h * 0.5, 4, maxY);
        let found = false;
        for (const [ox, oy] of candidates) {
          const tx = clamp(ax + ox, 4, cssW - w - 4);
          const ty = clamp(ay + oy, 4, maxY);
          if (!collides(tx, ty, w, h)) { bx = tx; by = ty; found = true; break; }
        }
        if (!found) {
          for (let step = 1; step <= 8 && collides(bx, by, w, h); step++) {
            const tyUp = clamp(by - step * 16, 4, maxY);
            const tyDn = clamp(by + step * 16, 4, maxY);
            if (!collides(bx, tyUp, w, h)) { by = tyUp; break; }
            if (!collides(bx, tyDn, w, h)) { by = tyDn; break; }
          }
        }
        hudPlaced.push({ x: bx, y: by, w, h });
        return { bx, by };
      };

      if (geo && state.mimic === 'none' && !state.hideDx && geo.anchors[state.culprit]) {
        const cp = projDef(geo.anchors[state.culprit], 'vent');
        hudPlaced.push({ x: cp[0] - 13, y: cp[1] - 13, w: 26, h: 26 });
      }

      // 1) Streamlined Hemodynamic Circulation (Venous Cyan/Blue + Arterial Ruby/Red + Gentle Directional Chevrons)
      if (state.showBloodFlow && geo) {
        const strokeStream = (pts, col, glowCol, zone, flowRate, count, subtle = false) => {
          const p2 = pts.map(pt => projDef(pt, zone));
          ctx.save();
          ctx.beginPath();
          p2.forEach(([x, y], idx) => idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
          ctx.strokeStyle = glowCol;
          ctx.lineWidth = subtle ? 1.05 : 1.45;
          ctx.lineCap = 'round';
          ctx.stroke();

          if (flowRate > 0.04 && count > 0) {
            const speed = (0.20 + flowRate * 0.55);
            for (let k = 0; k < count; k++) {
              const t = ((flowClock * speed + k / count) % 1 + 1) % 1;
              const pPrev = projDef(samplePolyline(pts, Math.max(0, t - 0.055)), zone);
              const pCur = projDef(samplePolyline(pts, t), zone);
              const dx = pCur[0] - pPrev[0], dy = pCur[1] - pPrev[1];
              const segLen = Math.hypot(dx, dy);
              const alpha = clamp((subtle ? 0.26 : 0.38) + 0.50 * flowRate + (pCur[2] > 0 ? 0.08 : -0.14), 0.16, 0.90);
              ctx.globalAlpha = alpha;
              ctx.beginPath();
              ctx.moveTo(pPrev[0], pPrev[1]);
              ctx.lineTo(pCur[0], pCur[1]);
              ctx.strokeStyle = col;
              ctx.lineWidth = (subtle ? 1.3 : 1.75) + flowRate * 1.05;
              ctx.stroke();
              if (segLen > 0.6) {
                const ang = Math.atan2(dy, dx);
                const tip = (subtle ? 2.8 : 3.4) + flowRate * 1.3;
                ctx.beginPath();
                ctx.moveTo(pCur[0] + Math.cos(ang) * 1.6, pCur[1] + Math.sin(ang) * 1.6);
                ctx.lineTo(pCur[0] - Math.cos(ang - 0.56) * tip, pCur[1] - Math.sin(ang - 0.56) * tip);
                ctx.lineTo(pCur[0] - Math.cos(ang) * (tip * 0.42), pCur[1] - Math.sin(ang) * (tip * 0.42));
                ctx.lineTo(pCur[0] - Math.cos(ang + 0.56) * tip, pCur[1] - Math.sin(ang + 0.56) * tip);
                ctx.closePath();
                ctx.fillStyle = '#f8fafc';
                ctx.fill();
              }
            }
          }
          ctx.restore();
        };

        const venousFlow = clamp(0.46 + (c.beatAtria || 0) * 0.42, 0.40, 1);
        const rvIn = clamp(0.16 + (c.tvOpen || 0) * 0.90, 0.06, 1);
        const rvOut = clamp(0.08 + (c.pvOpen || 0) * 1.00, 0.06, 1);
        const pulmRet = clamp(0.44 + (c.mvOpen || 0) * 0.32, 0.40, 1);
        const lvIn = clamp(0.14 + (c.mvOpen || 0) * 0.95, 0.06, 1);
        const lvOut = clamp(0.08 + (c.aoOpen || 0) * 1.05, 0.06, 1);

        strokeStream(FLOW_PATHS.svc, '#38bdf8', 'rgba(56, 189, 248, 0.11)', 'vessel', venousFlow, 2);
        strokeStream(FLOW_PATHS.ivc, '#38bdf8', 'rgba(56, 189, 248, 0.09)', 'vessel', venousFlow, 1, true);
        strokeStream(FLOW_PATHS.raToRv, '#22d3ee', 'rgba(34, 211, 238, 0.14)', 'vent', rvIn, 2);
        strokeStream(FLOW_PATHS.rvToPa, '#38bdf8', 'rgba(56, 189, 248, 0.13)', 'vessel', rvOut, 3);
        strokeStream(FLOW_PATHS.paLeft, '#38bdf8', 'rgba(56, 189, 248, 0.08)', 'vessel', rvOut, 1, true);

        strokeStream(FLOW_PATHS.pvRight, '#fb7185', 'rgba(251, 113, 133, 0.09)', 'vessel', pulmRet, 1, true);
        strokeStream(FLOW_PATHS.pvLeft, '#fb7185', 'rgba(251, 113, 133, 0.09)', 'vessel', pulmRet, 1, true);
        strokeStream(FLOW_PATHS.laToLv, '#f43f5e', 'rgba(244, 63, 94, 0.15)', 'vent', lvIn, 2);
        strokeStream(FLOW_PATHS.lvToAo, '#fb7185', 'rgba(251, 113, 133, 0.16)', 'vessel', lvOut, 3);

        // Clean diastolic flow droplets on primary epicardial trunks + amber clot stasis on occluded culprit
        for (const vKey of ['lad-mid', 'lcx-prox', 'rca-mid']) {
          const pts = geo.nodes[vKey];
          if (!pts || pts.length < 2) continue;
          const isRca = vKey.startsWith('rca');
          const baseCorFlow = isRca ? (c.corFlowRight ?? 0.8) : (c.corFlowLeft ?? 0.7);
          const isOcc = model.occ.has(vKey);
          if (isOcc && (!state.reperfusion || state.reperfusion === 'occluded')) continue;
          const pPos = projDef(samplePolyline(pts, (flowClock * (0.28 + baseCorFlow * 0.52)) % 1), 'vent');
          ctx.beginPath(); ctx.arc(pPos[0], pPos[1], 1.65 + baseCorFlow * 0.55, 0, Math.PI * 2);
          ctx.fillStyle = isOcc ? '#fbbf24' : '#fda4af';
          ctx.fill();
        }
      }

      // 1b) High-Clarity Coronary Occlusion / Reperfusion Target Beacon + Upstream Arrested Flow Droplets
      let beaconDrawnFor = '';
      const layer = effectiveLayer(state);
      const showFlowDrops = layer === 'coronary' || layer === 'flow';
      if (geo && showFlowDrops && !state.hideDx) {
        const isOccluded = !state.reperfusion || state.reperfusion === 'occluded';
        for (const vKey of ['lad-prox', 'lad-mid', 'lcx-prox', 'rca-prox', 'rca-mid']) {
          const pts = geo.nodes[vKey];
          if (!pts || pts.length < 2) continue;
          const isRca = vKey.startsWith('rca');
          const baseCorFlow = isRca ? (c.corFlowRight ?? 0.8) : (c.corFlowLeft ?? 0.7);
          const isOcc = model.occ.has(vKey);
          if (isOcc && isOccluded) continue;
          const pPos = projDef(samplePolyline(pts, (flowClock * (0.34 + baseCorFlow * 0.48)) % 1), 'vent');
          ctx.beginPath();
          ctx.arc(pPos[0], pPos[1], layer === 'coronary' ? 2.2 : 1.75, 0, Math.PI * 2);
          ctx.fillStyle = isOcc ? '#6ee7b7' : '#fda4af';
          ctx.fill();
        }
        if (state.mimic === 'none' && state.culprit !== 'none' && isOccluded && geo.nodes[state.culprit]?.length >= 2) {
          const cPts = geo.nodes[state.culprit];
          for (const dOff of [0, 0.5]) {
            const frac = ((flowClock * 0.55 + dOff) % 1) * 0.26;
            const dPt = projDef(samplePolyline(cPts.slice(0, 2), frac), 'vent');
            ctx.beginPath();
            ctx.arc(dPt[0], dPt[1], 2.5, 0, Math.PI * 2);
            ctx.fillStyle = '#fde047';
            ctx.fill();
          }
        }
      }
      if (geo && state.mimic === 'none' && state.culprit !== 'none' && !state.hideDx && geo.anchors[state.culprit]) {
        const isOccluded = !state.reperfusion || state.reperfusion === 'occluded';
        const cPts = geo.nodes[state.culprit];
        if (isOccluded && cPts && cPts.length >= 2) {
          ctx.save();
          ctx.beginPath();
          cPts.forEach((pt, idx) => {
            const pr = projDef(pt, 'vent');
            if (idx === 0) ctx.moveTo(pr[0], pr[1]);
            else ctx.lineTo(pr[0], pr[1]);
          });
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(248, 113, 113, 0.65)';
          ctx.lineWidth = 2.4;
          ctx.stroke();
          ctx.restore();
        }
        const cp = projDef(geo.anchors[state.culprit], 'vent');
        ctx.save();
        if (isOccluded) {
          for (const off of [0, 0.5]) {
            const p = (flowClock * 0.95 + off) % 1;
            ctx.beginPath();
            ctx.arc(cp[0], cp[1], 8 + p * 17, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(239, 68, 68, ${((1 - p) * 0.78).toFixed(2)})`;
            ctx.lineWidth = 1.9;
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(cp[0], cp[1], 6.8, 0, Math.PI * 2);
          ctx.fillStyle = '#dc2626';
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#fde047';
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cp[0] - 2.6, cp[1] - 2.6); ctx.lineTo(cp[0] + 2.6, cp[1] + 2.6);
          ctx.moveTo(cp[0] + 2.6, cp[1] - 2.6); ctx.lineTo(cp[0] - 2.6, cp[1] + 2.6);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(cp[0], cp[1], 8.5, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
        const culTag = CULPRITS[state.culprit]?.tag || state.culprit;
        const callout = isOccluded ? `BLOCKED · ${culTag} · TIMI 0` : `REPERFUSED · ${culTag} · TIMI 3`;
        ctx.font = '800 9.5px sans-serif';
        const tw = ctx.measureText(callout).width + 12;
        const th = 17;
        const { bx, by } = placeHudBox(cp[0], cp[1], tw, th, cp[0] < cssW * 0.48);
        const ax = clamp(cp[0], bx, bx + tw);
        const ay = clamp(cp[1], by, by + th);
        ctx.beginPath();
        ctx.moveTo(cp[0], cp[1]);
        ctx.lineTo(ax, ay);
        ctx.strokeStyle = isOccluded ? 'rgba(253, 224, 71, 0.9)' : 'rgba(52, 211, 153, 0.9)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = isOccluded ? 'rgba(153, 27, 27, 0.94)' : 'rgba(6, 78, 59, 0.92)';
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(bx, by, tw, th, 5) : ctx.rect(bx, by, tw, th);
        ctx.fill();
        ctx.strokeStyle = isOccluded ? '#fde047' : '#34d399';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(callout, bx + 6, by + 11.8);
        lastVesselPills.push({ key: state.culprit, x: bx, y: by, w: tw, h: th, cx: cp[0], cy: cp[1] });
        beaconDrawnFor = state.culprit;
        ctx.restore();
      }

      // 2) Interactive Electrical Conduction System (SA -> AV -> His -> RBB/LBB/LAF -> Purkinje)
      const showCondOverlay = layer === 'electrical' || state.showConduction || (state.conduction && state.conduction !== 'normal');
      if (showCondOverlay) {
        const condFull = layer === 'electrical' || !!state.showConduction;
        const drawCondWire = (pts, zone, baseCol, activeFrac, width = 1.3, pulseCol = '#fef08a', stalled = false) => {
          const p2 = pts.map(pt => projDef(pt, zone));
          ctx.save();
          ctx.beginPath();
          p2.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
          ctx.strokeStyle = stalled ? 'rgba(248, 113, 113, 0.62)' : baseCol;
          ctx.lineWidth = stalled ? width + 0.6 : width;
          ctx.lineCap = 'round';
          if (stalled) ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          if (activeFrac >= 0 && activeFrac <= 1) {
            const headPt = projDef(samplePolyline(pts, activeFrac), zone);
            const tailPt = projDef(samplePolyline(pts, Math.max(0, activeFrac - 0.34)), zone);
            const g = ctx.createLinearGradient(tailPt[0], tailPt[1], headPt[0], headPt[1]);
            g.addColorStop(0, 'rgba(254, 240, 138, 0)');
            g.addColorStop(1, pulseCol);
            ctx.beginPath();
            ctx.moveTo(tailPt[0], tailPt[1]);
            ctx.lineTo(headPt[0], headPt[1]);
            ctx.strokeStyle = g;
            ctx.lineWidth = width + 3.0;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(headPt[0], headPt[1], 3.7, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
          }
          ctx.restore();
        };

        if (condFull) {
          const purkCol = (c.purkGlow || 0) > 0.1 ? `rgba(250, 204, 21, ${(0.24 + c.purkGlow * 0.72).toFixed(2)})` : 'rgba(250, 204, 21, 0.16)';
          drawCondWire(COND_NET.bachmann, 'atria', 'rgba(251, 191, 36, 0.22)', c.atrialSweep, 1.2);
          drawCondWire(COND_NET.internodal1, 'atria', 'rgba(251, 191, 36, 0.24)', c.atrialSweep, 1.25);
          drawCondWire(COND_NET.his, 'vent', 'rgba(250, 204, 21, 0.34)', (c.hisGlow || 0) > 0.05 ? clamp(c.hisGlow, 0, 1) : -1, 1.75);
          drawCondWire(COND_NET.rbb, 'vent', 'rgba(56, 189, 248, 0.28)', c.rbbSweep, 1.55, '#7dd3fc', !!c.rbbStalled);
          drawCondWire(COND_NET.lbbTrunk, 'vent', 'rgba(250, 204, 21, 0.32)', c.lbbSweep >= 0 ? Math.min(1, c.lbbSweep * 3) : -1, 1.65, '#fef08a', !!c.lbbStalled);
          drawCondWire(COND_NET.laf, 'vent', purkCol, (c.lbbStalled || c.lafStalled) ? -1 : c.lbbSweep, 1.35, '#fef08a', !!(c.lbbStalled || c.lafStalled));
          drawCondWire(COND_NET.lpf, 'vent', purkCol, c.lbbStalled ? -1 : c.lbbSweep, 1.35, '#fef08a', !!c.lbbStalled);
          drawCondWire(COND_NET.purkLV1, 'vent', purkCol, -1, 1.05, '#fef08a', !!c.lbbStalled);
          drawCondWire(COND_NET.purkLV2, 'vent', purkCol, -1, 1.05, '#fef08a', !!c.lbbStalled);
          drawCondWire(COND_NET.purkRV, 'vent', 'rgba(56, 189, 248, 0.20)', -1, 1.05, '#7dd3fc', !!c.rbbStalled);
        }

        const dom = state.anatomy?.dominance || 'right';
        const isOcc = state.mimic === 'none' && (!state.reperfusion || state.reperfusion === 'occluded');
        const avAtRiskFromCor = isOcc && ((dom !== 'left' && ['rca-prox', 'rca-mid', 'rca-dist'].includes(state.culprit)) || (dom === 'left' && ['lcx-prox', 'lcx-dist', 'lm'].includes(state.culprit)));
        const bundleAtRiskFromCor = isOcc && ['lm', 'lad-prox', 's1'].includes(state.culprit);

        const drawInteractiveCondNode = (id, pt3d, zone, opts = {}) => {
          const isBlocked = !!opts.blocked;
          const isDelayed = !!opts.delayed;
          if (!condFull && !isBlocked && !isDelayed) return;
          const pr = projDef(pt3d, zone);
          hudPlaced.push({ x: pr[0] - 9, y: pr[1] - 9, w: 18, h: 18 });
          const isHov = state.hoveredCond === id;
          ctx.save();
          if (opts.atRisk && !isBlocked && !isDelayed && !state.hideDx) {
            ctx.save();
            ctx.setLineDash([2.5, 2.5]);
            ctx.beginPath();
            ctx.arc(pr[0], pr[1], opts.radius + 5.5, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(251, 146, 60, 0.85)';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.restore();
          }
          if (isBlocked || isDelayed) {
            const p = (flowClock * 0.9 + (id === 'rbb' ? 0.35 : 0)) % 1;
            ctx.beginPath();
            ctx.arc(pr[0], pr[1], 7 + p * 14, 0, Math.PI * 2);
            ctx.strokeStyle = isBlocked
              ? `rgba(239, 68, 68, ${((1 - p) * 0.80).toFixed(2)})`
              : `rgba(249, 115, 22, ${((1 - p) * 0.80).toFixed(2)})`;
            ctx.lineWidth = 1.9;
            ctx.stroke();
          }
          if ((opts.glow || 0) > 0.08 && !isBlocked) {
            ctx.beginPath();
            ctx.arc(pr[0], pr[1], opts.radius + opts.glow * 8, 0, Math.PI * 2);
            ctx.fillStyle = opts.coreCol.replace('1)', `${(0.28 * opts.glow).toFixed(2)})`);
            ctx.fill();
          }
          if (isHov) {
            ctx.beginPath();
            ctx.arc(pr[0], pr[1], (isBlocked ? 10 : opts.radius + 4), 0, Math.PI * 2);
            ctx.strokeStyle = '#5eead4';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
          if (isBlocked) {
            ctx.beginPath();
            ctx.arc(pr[0], pr[1], 7.4, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(220, 38, 38, 0.95)';
            ctx.fill();
            ctx.strokeStyle = '#fecaca';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.9;
            ctx.beginPath();
            ctx.moveTo(pr[0] - 3, pr[1] - 3); ctx.lineTo(pr[0] + 3, pr[1] + 3);
            ctx.moveTo(pr[0] + 3, pr[1] - 3); ctx.lineTo(pr[0] - 3, pr[1] + 3);
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(pr[0], pr[1], opts.radius + (opts.glow || 0) * 1.6, 0, Math.PI * 2);
            ctx.fillStyle = (opts.glow || 0) > 0.25 ? '#ffffff' : opts.coreCol;
            ctx.fill();
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = isDelayed ? '#fed7aa' : opts.coreCol;
            ctx.stroke();
          }

          let pillBox = null;
          if ((state.showLabels || isBlocked || isDelayed || isHov) && opts.tag) {
            ctx.font = (isBlocked || isDelayed) ? '800 9px sans-serif' : '800 8.5px sans-serif';
            const tw = ctx.measureText(opts.tag).width + (isBlocked || isDelayed ? 10 : 7);
            const th = (isBlocked || isDelayed) ? 14 : 12;
            const { bx, by } = placeHudBox(pr[0], pr[1], tw, th, !!opts.preferLeft);
            pillBox = { x: bx, y: by, w: tw, h: th };
            ctx.fillStyle = isBlocked ? 'rgba(185, 28, 28, 0.92)'
              : isDelayed ? 'rgba(194, 65, 12, 0.92)'
              : isHov ? 'rgba(15, 118, 110, 0.92)'
              : 'rgba(15, 23, 42, 0.80)';
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(bx, by, tw, th, 4) : ctx.rect(bx, by, tw, th);
            ctx.fill();
            ctx.strokeStyle = isBlocked ? '#fecaca' : isDelayed ? '#fed7aa' : (isHov ? '#5eead4' : 'rgba(250, 204, 21, 0.38)');
            ctx.lineWidth = (isBlocked || isDelayed || isHov) ? 1.1 : 0.75;
            ctx.stroke();
            ctx.fillStyle = (isBlocked || isDelayed || isHov) ? '#ffffff' : (opts.tagCol || '#fde047');
            ctx.fillText(opts.tag, bx + ((isBlocked || isDelayed) ? 5 : 3.5), by + (th === 14 ? 10 : 9));
          }
          ctx.restore();

          if (!state.hideDx && condFull) {
            lastCondTargets.push({
              id,
              x: pr[0],
              y: pr[1],
              r: 18,
              box: pillBox,
              label: opts.tag,
              actionHint: opts.actionHint
            });
          }
        };

        drawInteractiveCondNode('sa', COND_NET.sa, 'atria', {
          glow: c.saGlow || 0,
          radius: 4.3,
          coreCol: 'rgba(250, 204, 21, 1)',
          tag: 'SA',
          preferLeft: true,
          actionHint: `SA Node (${ecgRateForHint(lastState, lastModel)} bpm) · Click to restore normal sinus conduction`
        });
        const avWarn = !!c.avStalled;
        const avChb = !!c.avCompleteBlock;
        drawInteractiveCondNode('av', COND_NET.av, 'atria', {
          glow: c.avGlow || 0,
          radius: 4.2,
          coreCol: avChb ? 'rgba(220, 38, 38, 1)' : (avWarn ? 'rgba(249, 115, 22, 1)' : 'rgba(251, 191, 36, 1)'),
          blocked: avChb,
          delayed: avWarn && !avChb,
          atRisk: avAtRiskFromCor,
          tag: avChb ? '✕ 3° AV BLOCK' : (avWarn ? `AV DELAY · ${c.prMs}ms` : (avAtRiskFromCor ? 'AV (Ischemic Risk)' : 'AV')),
          preferLeft: true,
          actionHint: avChb
            ? 'AV Node TOTAL BLOCK (3° CHB · AV Dissociation) · Click to reset to normal'
            : avWarn
              ? `AV Node DELAYED (PR ${c.prMs} ms) · Click to escalate to 3° Complete AVB`
              : 'AV Node · Click to cycle 1° AV Delay → 3° Complete AVB → Normal'
        });
        drawInteractiveCondNode('rbb', COND_NET.rbb[1], 'vent', {
          glow: c.rbbSweep >= 0 && !c.rbbStalled ? 0.55 : 0,
          radius: 3.8,
          coreCol: 'rgba(56, 189, 248, 1)',
          tagCol: '#7dd3fc',
          blocked: !!c.rbbStalled,
          atRisk: bundleAtRiskFromCor,
          tag: c.rbbStalled ? '✕ RBBB BLOCK' : (bundleAtRiskFromCor ? 'RBB (S1 Risk)' : 'RBB'),
          preferLeft: true,
          actionHint: c.rbbStalled
            ? 'RBB BLOCKED (RBBB, QRS 140+ ms) · Click to restore RBB conduction'
            : 'Right Bundle (RBB) · Click to simulate RBBB block'
        });
        drawInteractiveCondNode('lbb', COND_NET.lbbTrunk[1], 'vent', {
          glow: c.lbbSweep >= 0 && !c.lbbStalled ? 0.55 : 0,
          radius: 3.8,
          coreCol: 'rgba(250, 204, 21, 1)',
          tagCol: '#fde047',
          blocked: !!c.lbbStalled,
          tag: c.lbbStalled ? '✕ LBBB BLOCK' : 'LBB',
          preferLeft: false,
          actionHint: c.lbbStalled
            ? 'LBB BLOCKED (LBBB dyssynchrony, QRS 150 ms) · Click to restore LBB'
            : 'Left Bundle (LBB) · Click to simulate LBBB block'
        });
        drawInteractiveCondNode('laf', COND_NET.laf[1], 'vent', {
          glow: c.lbbSweep >= 0 && !c.lbbStalled && !c.lafStalled ? 0.45 : 0,
          radius: 3.3,
          coreCol: 'rgba(250, 204, 21, 1)',
          tagCol: '#fde047',
          blocked: !!c.lafStalled && !c.lbbStalled,
          atRisk: bundleAtRiskFromCor,
          tag: (c.lafStalled && !c.lbbStalled) ? '✕ LAFB (Bifasc)' : 'LAF',
          preferLeft: false,
          actionHint: state.conduction === 'bifasc'
            ? 'Bifascicular Block (RBBB + LAFB) · Click to restore normal'
            : 'Left Anterior Fascicle (LAF) · Click to simulate Bifascicular Block (RBBB + LAFB)'
        });

        // Clean top-left ECG wave-to-3D impulse badge inside Electrical mode
        if (condFull && !state.hideDx && c.ecgWaveTag) {
          ctx.save();
          const phaseTxt = c.avCompleteBlock ? '3° CHB · Atria 76 vs Vent 38 bpm' : `${c.ecgWaveTag} · ${c.stageLabel}`;
          ctx.font = '700 10px sans-serif';
          const pw = Math.min(cssW - 16, ctx.measureText(phaseTxt).width + 16);
          ctx.fillStyle = c.avCompleteBlock ? 'rgba(153, 27, 27, 0.88)' : 'rgba(15, 23, 42, 0.82)';
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(8, 8, pw, 20, 6) : ctx.rect(8, 8, pw, 20);
          ctx.fill();
          ctx.strokeStyle = c.avCompleteBlock ? '#fca5a5' : 'rgba(250, 204, 21, 0.45)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = c.avCompleteBlock ? '#ffffff' : '#fef08a';
          ctx.fillText(phaseTxt, 16, 21);
          ctx.restore();
        }
      }

      // 3) Subtle 4-Chamber Anatomical Watermarks in Cutaway Modes + Hexaxial Lead Compass
      if (isTranslucentView(state) && state.showLabels) {
        ctx.save();
        ctx.font = '800 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const [tag, pt, zone, col] of [
          ['RA', [-0.46, 0.56, -0.06], 'atria', 'rgba(125, 211, 252, 0.62)'],
          ['RV', [-0.24, 0.04, 0.22], 'vent', 'rgba(125, 211, 252, 0.62)'],
          ['LA', [0.18, 0.56, -0.34], 'atria', 'rgba(253, 164, 175, 0.62)'],
          ['LV', [0.34, -0.05, 0.14], 'vent', 'rgba(253, 164, 175, 0.62)']
        ]) {
          const pr = projDef(pt, zone);
          hudPlaced.push({ x: pr[0] - 11, y: pr[1] - 7, w: 22, h: 14 });
          ctx.fillStyle = col;
          ctx.fillText(tag, pr[0], pr[1]);
        }
        ctx.restore();
      }

      if (state.showAxes) {
        const cx = cssW * 0.5, cy = cssH * 0.51;
        const sc = Math.min(cssW, cssH) * 0.34 * (state.zoom || 1);
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, sc * 1.18, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.22)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '700 9.5px sans-serif';
        ctx.fillStyle = 'rgba(134, 239, 172, 0.82)';
        ctx.textAlign = 'center';
        for (const [deg, tag] of [[0, '0° I'], [60, '+60° II'], [90, '+90° aVF'], [120, '+120° III'], [-30, '−30° aVL'], [-150, '−150° aVR']]) {
          const rad = (deg * Math.PI) / 180;
          const r = sc * 1.24;
          ctx.fillText(tag, cx + Math.cos(rad) * r, cy + Math.sin(rad) * r);
        }
        for (const [label, dir] of [['I', [1, 0, 0]], ['II', [0.5, -0.866, 0]], ['aVL', [0.866, 0.5, 0]], ['aVF', [0, -1, 0]], ['V2', [-0.14, 0.06, 0.99]], ['V5', [0.84, -0.14, 0.52]]]) {
          const [x1, y1] = proj([0.04, -0.08, 0.04]);
          const [x2, y2] = proj([dir[0] * 1.28 + 0.04, dir[1] * 1.28 - 0.08, dir[2] * 1.28 + 0.04]);
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
          ctx.strokeStyle = label === state.focusedLead ? '#5eead4' : 'rgba(148,197,225,0.42)';
          ctx.lineWidth = label === state.focusedLead ? 2.4 : 1.1;
          ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
          ctx.font = '700 10px sans-serif'; ctx.fillStyle = label === state.focusedLead ? '#5eead4' : '#bfe3f7';
          ctx.textAlign = 'left';
          ctx.fillText(label, x2 + 4, y2 + 3);
        }
        ctx.restore();
      }

      // 4) Focused, minimal AABB coronary labels (clean trunks in Coronary/Electrical; full tree under X-Ray/Flow)
      if (state.showLabels && geo && (layer !== 'electrical' || state.hoveredVessel)) {
        const showFullTree = !!(state.xray || layer === 'flow');
        const coreLabels = new Set(layer === 'electrical' ? [] : ['lm', 'lad-prox', 'lcx-prox', 'rca-prox', 'pda']);
        const items = geo.vesselList
          .filter(([k]) => (k !== 'ramus' || state.anatomy?.ramus) && k !== beaconDrawnFor && (showFullTree || k === state.culprit || k === state.hoveredVessel || coreLabels.has(k)))
          .map(([key]) => {
            const pt = geo.midPts[key];
            const pr = projDef(pt, 'vent');
            return { key, pr };
          })
          .filter(it => showFullTree || it.key === state.culprit || it.key === state.hoveredVessel || it.pr[2] > 0.02)
          .sort((a, b) => (b.key === state.culprit ? 1 : 0) - (a.key === state.culprit ? 1 : 0) || b.pr[2] - a.pr[2]);

        ctx.font = '700 9px sans-serif';
        for (const it of items) {
          const isCul = state.culprit === it.key;
          const isHov = state.hoveredVessel === it.key;
          const tag = CULPRITS[it.key]?.tag || it.key;
          const tw = ctx.measureText(tag).width + 9;
          const th = 14;
          const { bx, by } = placeHudBox(it.pr[0], it.pr[1], tw, th, it.pr[0] < cssW * 0.48);

          const anchorX = clamp(it.pr[0], bx, bx + tw);
          const anchorY = clamp(it.pr[1], by, by + th);
          if (Math.hypot(anchorX - it.pr[0], anchorY - it.pr[1]) > 7) {
            ctx.beginPath();
            ctx.moveTo(it.pr[0], it.pr[1]);
            ctx.lineTo(anchorX, anchorY);
            ctx.strokeStyle = isCul ? 'rgba(253, 224, 71, 0.85)' : 'rgba(148, 163, 184, 0.42)';
            ctx.lineWidth = 0.85;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(it.pr[0], it.pr[1], 1.7, 0, Math.PI * 2);
            ctx.fillStyle = isCul ? '#fde047' : '#cbd5e1';
            ctx.fill();
          }

          ctx.fillStyle = isCul ? '#dc2626' : (isHov ? '#0f766e' : 'rgba(9, 19, 30, 0.72)');
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(bx, by, tw, th, 4) : ctx.rect(bx, by, tw, th);
          ctx.fill();
          ctx.strokeStyle = isCul ? '#fde047' : (isHov ? '#5eead4' : 'rgba(148, 163, 184, 0.24)');
          ctx.lineWidth = isCul ? 1.3 : 0.75;
          ctx.stroke();
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(tag, bx + 4.5, by + 10.5);
          lastVesselPills.push({ key: it.key, x: bx, y: by, w: tw, h: th, cx: it.pr[0], cy: it.pr[1] });
        }
      }

      // 5) 3D ST Injury Vector Arrow
      if (state.showVector && model.vLen > 0.12) {
        const [ox, oy] = proj([0.06, -0.10, 0.04]);
        const vn = model.vector.map(v => v / model.vLen);
        const [tx, ty] = proj([vn[0] * 1.05 + 0.06, vn[1] * 1.05 - 0.10, vn[2] * 1.05 + 0.04]);
        ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(tx, ty);
        ctx.strokeStyle = '#fde047'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.stroke();
        const ang = Math.atan2(ty - oy, tx - ox);
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - 11 * Math.cos(ang - 0.45), ty - 11 * Math.sin(ang - 0.45));
        ctx.lineTo(tx - 11 * Math.cos(ang + 0.45), ty - 11 * Math.sin(ang + 0.45));
        ctx.closePath(); ctx.fillStyle = '#fde047'; ctx.fill();
      }
      ctx.restore();
    };

    function draw(state, model, cycOrBeat, flowDt = 0) {
      if (!state || !model) return;
      const cyc = (cycOrBeat && typeof cycOrBeat === 'object') ? cycOrBeat : { beatLV: cycOrBeat || 0, beatRV: cycOrBeat || 0 };
      if (!state.echoPaused && flowDt > 0) flowClock += flowDt;
      lastState = state; lastModel = model; lastCyc = cyc;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(240, Math.round(rect.width || 480));
      const h = Math.max(220, Math.round(rect.height || 360));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ensureGeo(state.anatomy);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.depthMask(true);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      const mvpObj = uploadUniforms(state, model, cyc, false, w, h);
      bindAttribs();
      const uPassLoc = loc('uPass');
      if (isTranslucentView(state)) {
        // Two-pass internal reveal: translucent chamber/vessel shells, then solid coronaries, clot, & 4 moving 3D valves
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.enable(gl.CULL_FACE);
        gl.uniform1f(uPassLoc, 1.0);
        gl.cullFace(gl.FRONT);
        gl.drawElements(gl.TRIANGLES, geo.tris.length, gl.UNSIGNED_SHORT, 0);
        gl.cullFace(gl.BACK);
        gl.drawElements(gl.TRIANGLES, geo.tris.length, gl.UNSIGNED_SHORT, 0);

        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.uniform1f(uPassLoc, 2.0);
        gl.drawElements(gl.TRIANGLES, geo.tris.length, gl.UNSIGNED_SHORT, 0);
      } else {
        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.uniform1f(uPassLoc, 0.0);
        gl.drawElements(gl.TRIANGLES, geo.tris.length, gl.UNSIGNED_SHORT, 0);
        if (state.mimic === 'pericarditis') {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.uniform1f(uPassLoc, 3.0);
          gl.drawElements(gl.TRIANGLES, geo.tris.length, gl.UNSIGNED_SHORT, 0);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
        }
      }
      drawHudOverlay(state, model, cyc, mvpObj, w, h, dpr);
    }

    function ecgRateForHint(st, mdl) {
      if (!st || !mdl) return 60;
      const rateOv = st.rateOverride;
      if (rateOv !== null && rateOv !== undefined && Number.isFinite(Number(rateOv))) return clamp(Math.round(Number(rateOv)), 40, 160);
      return ecgForState(st, mdl).rate;
    }

    function hitConductionAt(cssX, cssY) {
      if (!lastCondTargets.length) return null;
      let best = null, bestD = Infinity;
      for (const t of lastCondTargets) {
        if (t.box && cssX >= t.box.x - 4 && cssX <= t.box.x + t.box.w + 4 && cssY >= t.box.y - 4 && cssY <= t.box.y + t.box.h + 4) {
          return t;
        }
        const d = Math.hypot(cssX - t.x, cssY - t.y);
        if (d <= t.r && d < bestD) { bestD = d; best = t; }
      }
      return best;
    }

    function pickAt(cssX, cssY, opts = {}) {
      if (!geo || !lastState || !lastModel) return null;
      if (!lastState.hideDx) {
        for (let i = lastVesselPills.length - 1; i >= 0; i--) {
          const p = lastVesselPills[i];
          if (cssX >= p.x - 3 && cssX <= p.x + p.w + 3 && cssY >= p.y - 3 && cssY <= p.y + p.h + 3) return p.key;
        }
      }
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = Math.round(cssX * dpr);
      const py = canvas.height - Math.round(cssY * dpr);
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return null;

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.disable(gl.DITHER);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      uploadUniforms(lastState, lastModel, lastCyc, true, Math.max(1, rect.width), Math.max(1, rect.height));
      gl.uniform1f(loc('uPass'), 0.0);
      bindAttribs();
      gl.drawElements(gl.TRIANGLES, geo.tris.length, gl.UNSIGNED_SHORT, 0);

      const readKeyAt = (rx, ry) => {
        if (rx < 0 || ry < 0 || rx >= canvas.width || ry >= canvas.height) return null;
        const b = new Uint8Array(4);
        gl.readPixels(rx, ry, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b);
        const id = b[0] < 10 ? 0 : Math.floor((b[0] + 2) / 12);
        return (id > 0 && id <= geo.vesselList.length) ? geo.vesselList[id - 1][0] : null;
      };
      let picked = readKeyAt(px, py);
      if (!picked && opts.generous) {
        const step = Math.max(2, Math.round(4 * dpr));
        for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
          picked = readKeyAt(px + dx, py + dy);
          if (picked) break;
        }
      }
      gl.enable(gl.DITHER);
      // Immediately restore normal color frame
      draw(lastState, lastModel, lastCyc, 0);
      return picked;
    }

    function hitPhysiologyAt(cssX, cssY) {
      if (!lastMVP || !lastState || !lastModel || (!lastState.showConduction && !lastState.showBloodFlow && !lastState.xray)) return '';
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, rect.width), h = Math.max(1, rect.height);
      const c = lastCyc || {};
      const ecg = ecgForState(lastState, lastModel);
      const pts = [];
      if (lastState.showConduction) {
        pts.push(
          { p: deformPoint3D(COND_NET.sa, c, 'atria'), msg: `SA Node · ${ecg.rate} bpm intrinsic sinus pacemaker (fires P wave)` },
          { p: deformPoint3D(COND_NET.av, c, 'atria'), msg: `AV Node · PR ${ecg.prMs} ms${ecg.prMs >= 210 ? ' (1st-deg AV delay from nodal ischemia)' : ' physiological pause'}` },
          { p: deformPoint3D(COND_NET.his[1], c, 'vent'), msg: 'Bundle of His · Rapid AV-to-ventricular electrical relay' },
          { p: deformPoint3D(COND_NET.rbb[1], c, 'vent'), msg: `Right Bundle (RBB) · ${c.rbbStalled ? 'BLOCKED (RBBB lag)' : 'Depolarizes RV myocardium'}` },
          { p: deformPoint3D(COND_NET.laf[1], c, 'vent'), msg: `Left Bundle (LBB) · ${c.lbbStalled ? 'BLOCKED (LBBB dyssynchrony)' : 'Fast Purkinje activation of LV'}` }
        );
      }
      if (lastState.showBloodFlow || lastState.xray) {
        pts.push(
          { p: deformPoint3D([0.01, 0.48, 0.08], c, 'vessel'), msg: `Aortic Valve (AoV) · ${(c.aoOpen || 0) > 0.15 ? 'OPEN · Systolic LV ejection' : 'CLOSED · Diastolic coronary fill'}` },
          { p: deformPoint3D([0.24, 0.42, -0.10], c, 'vent'), msg: `Mitral Valve (MV) · ${(c.mvOpen || 0) > 0.15 ? 'OPEN · Diastolic LV filling' : 'CLOSED · Systolic seal'}` },
          { p: deformPoint3D([-0.36, 0.36, 0.04], c, 'vent'), msg: `Tricuspid Valve (TV) · ${(c.tvOpen || 0) > 0.15 ? 'OPEN · RA to RV fill' : 'CLOSED · RV ejection'}` },
          { p: deformPoint3D([-0.21, 0.38, 0.41], c, 'vessel'), msg: `Pulmonary Valve (PV) · ${(c.pvOpen || 0) > 0.15 ? 'OPEN · RV to PA ejection' : 'CLOSED'}` }
        );
      }
      let best = '', bestD = 18;
      for (const item of pts) {
        const pr = projectWithMVP(item.p, lastMVP, w, h);
        const d = Math.hypot(cssX - pr[0], cssY - pr[1]);
        if (d < bestD) { bestD = d; best = item.msg; }
      }
      return best;
    }

    return {
      draw,
      pickAt,
      hitConductionAt,
      hitPhysiologyAt,
      isWebGL: true,
      getProjectedVesselHits: () => []
    };
  }

  function renderHeartCanvas(canvas, state, model, hitListOut) {
    // 2D fallback when WebGL context is unavailable
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.round(rect.width || 480)), h = Math.max(220, Math.round(rect.height || 360));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    const mvpObj = makeCardioMVP(state.yaw, state.pitch, state.zoom, w / Math.max(1, h));
    const proj = pt => projectWithMVP(pt, mvpObj, w, h);
    const nodes = sampleCoronaryNodes(state.anatomy?.dominance || 'right', state.anatomy?.wraparound !== false);
    const keys = Object.keys(nodes).filter(k => k !== 'ramus' || state.anatomy?.ramus);
    hitListOut.length = 0;
    for (const k of keys) {
      const pts = nodes[k].map(proj);
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.strokeStyle = model.occ.has(k) ? '#64748b' : '#ef4444';
      ctx.lineWidth = k === 'lm' ? 6 : 4;
      ctx.lineCap = 'round';
      ctx.stroke();
      hitListOut.push({ key: k, pts });
    }
    ctx.restore();
  }

  /* ── 6. Photorealistic Curved B-Mode 4-View POCUS Echo Synthesizer ── */
  let cachedSpeckleCanvas = null;
  function getEchoSpeckleCanvas() {
    if (cachedSpeckleCanvas || typeof document === 'undefined') return cachedSpeckleCanvas;
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 240;
    const c = cv.getContext('2d');
    if (c) {
      // Anisotropic lateral-axial ultrasound speckle noise for genuine tissue grain
      const hash = (ix, iy) => {
        let h = (ix * 374761393 + iy * 668265263) ^ 0x5bf03635;
        h = (h ^ (h >> 13)) * 1274126177;
        return ((h ^ (h >> 16)) >>> 0) / 4294967295;
      };
      const vnoise = (x, y) => {
        const ix = Math.floor(x), iy = Math.floor(y);
        const fx = x - ix, fy = y - iy;
        const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
        const a = hash(ix, iy), b = hash(ix + 1, iy), d = hash(ix, iy + 1), e = hash(ix + 1, iy + 1);
        return lerp(lerp(a, b, ux), lerp(d, e, ux), uy);
      };
      const img = c.createImageData(320, 240);
      const d = img.data;
      for (let y = 0; y < 240; y++) {
        for (let x = 0; x < 320; x++) {
          const i = (y * 320 + x) * 4;
          const dx = x - 160, dy = y - 14;
          const rad = Math.hypot(dx, dy);
          const ang = Math.atan2(dy, dx);
          // Broad lateral transducer beam lobes + fine axial myofibril specular grain
          const n1 = vnoise(x / 4.8, y / 2.0);
          const n2 = vnoise(x / 2.1 + 19, y / 1.2 + 7);
          const n3 = vnoise(x / 8.5 + 41, y / 4.5 + 13);
          const ray = 0.5 + 0.5 * Math.sin(ang * 58 + n1 * 2.4);
          const tgc = 0.88 + 0.20 * Math.exp(-Math.pow((rad - 115) / 72, 2));
          const contrast = Math.pow(clamp(0.18 + 0.42 * n1 + 0.24 * n2 + 0.16 * n3 + 0.10 * ray, 0, 1), 0.92);
          const val = clamp(contrast * tgc * 255, 18, 250);
          d[i] = d[i + 1] = d[i + 2] = val;
          d[i + 3] = 255;
        }
      }
      c.putImageData(img, 0, 0);
    }
    cachedSpeckleCanvas = cv;
    return cv;
  }

  function addSmoothCurveSubpath(ctx, pts) {
    if (!pts.length) return;
    const n = pts.length;
    ctx.moveTo((pts[n - 1][0] + pts[0][0]) * 0.5, (pts[n - 1][1] + pts[0][1]) * 0.5);
    for (let i = 0; i < n; i++) {
      const p = pts[i], nxt = pts[(i + 1) % n];
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + nxt[0]) * 0.5, (p[1] + nxt[1]) * 0.5);
    }
    ctx.closePath();
  }

  function traceSmoothClosed(ctx, pts) {
    if (!pts.length) return;
    ctx.beginPath();
    addSmoothCurveSubpath(ctx, pts);
  }

  function traceSmoothOpen(ctx, pts) {
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) * 0.5, (pts[i][1] + pts[i + 1][1]) * 0.5);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
  }

  /* Echo image-quality helpers (pure, unit-tested). Gain/depth are teaching
   * display controls; Doppler below encodes flow DIRECTION and timing only —
   * never a velocity or measurement. */
  const echoGainClamp = g => clamp(Number.isFinite(+g) ? +g : 1, 0.55, 1.55);
  const echoDepthClamp = d => clamp(Number.isFinite(+d) ? +d : 16, 11, 21);
  const echoDepthScale = d => 16 / echoDepthClamp(d);
  /* Speckle grains ride the wall: each quadrant's grain field is displaced
   * toward the cavity centre in proportion to systolic fraction and mean
   * segment excursion, so texture moves WITH the muscle instead of sliding
   * over it. Zero at end-diastole, maximal at end-systole. */
  function echoSpeckleOffset(qx, qy, sysFrac, meanExc) {
    const amp = clamp(sysFrac, 0, 1) * clamp(meanExc, 0, 0.4) * 14;
    return [(qx === 0 ? 1 : -1) * amp * 0.72, (qy === 0 ? 1 : -1) * amp * 0.55];
  }
  /* Valve-flow timing from the same phase clock as the B-mode frame:
   * MV/TV inflow is diastolic (E then A), aortic ejection is systolic. */
  function dopplerFlowAt(ph, rate = 74) {
    const u = ((ph % 1) + 1) % 1;
    const cut = systolicCutoff(rate);
    const diast = Math.max(0.24, 1 - cut);
    const fusion = clamp((rate - 90) / 55, 0, 1);
    const eEnd = Math.min(0.95, cut + diast * lerp(0.46, 0.84, fusion));
    const e = u >= cut && u < eEnd ? Math.sin(((u - cut) / Math.max(0.08, eEnd - cut)) * Math.PI) : 0;
    const aStart = lerp(cut + diast * 0.65, cut + diast * 0.25, fusion);
    const a = u >= aStart && u < 0.97 ? Math.sin(((u - aStart) / Math.max(0.06, 0.97 - aStart)) * Math.PI) * 0.72 : 0;
    const aoEnd = Math.max(0.18, cut - 0.02);
    const ao = u >= 0.04 && u < aoEnd ? Math.sin(((u - 0.04) / (aoEnd - 0.04)) * Math.PI) : 0;
    return { mv: clamp(e + a * 0.8, 0, 1), tv: clamp((e + a * 0.8) * 0.85, 0, 1), ao: clamp(ao, 0, 1), e: clamp(e, 0, 1), a: clamp(a, 0, 1), fusion };
  }
  /* M-mode trace sample at cycle phase u: septal/posterior wall depth and
   * mitral leaflet excursion, normalised 0..1, from the same timing model. */
  function mmodeSample(u, rate = 74, meanExc = 0.25) {
    const ph = ((u % 1) + 1) % 1;
    const sys = systolicFraction(ph, rate);
    const flow = dopplerFlowAt(ph, rate);
    const excN = clamp(meanExc, 0, 0.4) / 0.25;
    return {
      septum: 0.34 + sys * 0.10 * excN,
      posterior: 0.78 - sys * 0.12 * excN,
      leaflet: 0.56 - flow.mv * 0.16 + sys * 0.05
    };
  }

  /* Per-segment speckle: grain displacement follows the segment's own motion
   * grade toward the cavity (dyskinetic moves outward, akinetic barely
   * moves), so texture itself teaches the wall-motion grade. */
  const ECHO_EXCURSION = { dyskinetic: -0.085, akinetic: 0.010, hypokinetic: 0.11, hyperkinetic: 0.34, normal: 0.25 };
  function echoSpeckleSegmentOffset(motion, sysFrac, dirX, dirY) {
    const len = Math.hypot(dirX, dirY) || 1;
    const amp = clamp(sysFrac, 0, 1) * (ECHO_EXCURSION[motion] ?? 0.25) * 16;
    return [(dirX / len) * amp, (dirY / len) * amp];
  }
  /* Spectral Doppler SHAPE sample (illustrative envelope only — no velocity
   * scale exists in this model and none is displayed): MV inflow E/A above
   * the baseline, LVOT ejection below it, from the same phase clock. */
  function spectralDopplerSample(u, rate = 74) {
    const f = dopplerFlowAt(u, rate);
    return { e: f.e, a: f.a, mv: f.mv, lvot: f.ao, fusion: f.fusion };
  }
  /* IVC diameter factor over one breath: inspiratory collapse is a teaching
   * dial (percent), plethoric states (effusion / RV strain / low EF) start
   * wider and collapse less in the drawing. Illustrative, not a measurement. */
  function ivcDiameterFactor(respPhase, collapsePct, plethoric) {
    const resp = 0.5 - 0.5 * Math.cos((((respPhase % 1) + 1) % 1) * Math.PI * 2); // 0 end-exp, 1 peak inspiration
    const dial = clamp(Number.isFinite(+collapsePct) ? +collapsePct : 45, 0, 90) / 100;
    const eff = plethoric ? dial * 0.35 : dial;
    return clamp((plethoric ? 1.18 : 1) * (1 - eff * resp), 0.25, 1.25);
  }

  function drawEchoView(canvas, viewName, model, tPhase, state, rate = 74, ecgSpec = null, opts = {}) {
    if (!canvas) return;
    const w = 320, h = 240;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const byId = Object.fromEntries(model.segStates.map(s => [s.seg.id, s]));
    const sp = getEchoSpeckleCanvas();
    const gain = echoGainClamp(state.echoGain);
    const depthCm = echoDepthClamp(state.echoDepth);
    const depthScale = echoDepthScale(depthCm);

    // Realistic cardiac cycle mechanics adapting to heart rate: diastole compresses at higher HR causing physiological E/A fusion
    const ph = ((tPhase % 1) + 1) % 1;
    const cut = systolicCutoff(rate);
    const sys = systolicFraction(ph, rate);
    const isLbbb = state.conduction === 'lbbb';
    const sysSep = isLbbb
      ? clamp(sys * 0.72 + (ph < 0.14 ? Math.sin((ph / 0.14) * Math.PI) * 0.65 : 0), 0, 1.15)
      : sys;
    const sysLat = isLbbb ? systolicFraction(ph - 0.08, rate) : sys;
    const diast = Math.max(0.24, 1 - cut);
    const fusion = clamp((rate - 90) / 55, 0, 1);
    const eEnd = Math.min(0.95, cut + diast * lerp(0.46, 0.84, fusion));
    const eWave = ph >= cut && ph < eEnd ? Math.sin(((ph - cut) / Math.max(0.08, eEnd - cut)) * Math.PI) : 0;
    const aStart = lerp(cut + diast * 0.65, cut + diast * 0.25, fusion);
    const aWave = ph >= aStart && ph < 0.97 ? Math.sin(((ph - aStart) / Math.max(0.06, 0.97 - aStart)) * Math.PI) * 0.72 : 0;
    const mvOpen = clamp(0.06 + eWave * 0.92 + aWave * 0.78, 0.05, 1);
    const aoEnd = Math.max(0.18, cut - 0.02);
    const aoOpen = clamp(ph >= 0.04 && ph < aoEnd ? Math.sin(((ph - 0.04) / (aoEnd - 0.04)) * Math.PI) : 0, 0, 1);

    const isLvh = state.mimic === 'lvh';
    const isEff = state.mimic === 'pericarditis';
    const isScar = state.mimic === 'aneurysm' || (state.phase >= 0.78 && state.reperfusion === 'occluded' && model.totalLoss > 0);
    const wallMult = isLvh ? 1.42 : 1.0;

    const strainColor = (m, alpha = 0.34) => !state.highlightRwma ? null
      : m === 'akinetic' ? `rgba(239,68,68,${alpha})`
      : m === 'dyskinetic' ? `rgba(192,132,252,${alpha})`
      : m === 'hypokinetic' ? `rgba(245,158,11,${alpha})`
      : m === 'hyperkinetic' ? `rgba(34,197,94,${alpha * 0.68})` : null;
    const exc = m => ECHO_EXCURSION[m] ?? 0.25;
    const segData = id => {
      const st = byId[id];
      return { motion: st?.motion || 'normal', loss: st?.loss || 0 };
    };
    const thickOf = (m, base, s = sys, loss = 0) => {
      const scarThin = (isScar || m === 'dyskinetic') ? -Math.min(4.2, loss * 4.4) : 0;
      const gain = m === 'akinetic' ? -1.4 : m === 'dyskinetic' ? -2.8 : m === 'hypokinetic' ? s * 1.1 : s * (m === 'hyperkinetic' ? 4.8 : 3.7);
      return Math.max(4.8, (base * wallMult) + scarThin + gain);
    };

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#020407';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    // Phased-array 86-degree acoustic sector clip
    const cxP = w * 0.5, cyP = 11, Rcone = 228;
    ctx.beginPath();
    ctx.moveTo(cxP, cyP);
    ctx.arc(cxP, cyP, Rcone, 0.66, Math.PI - 0.66);
    ctx.closePath();
    ctx.clip();
    // Depth: deeper display depth shrinks the heart in the sector (and the
    // reverse), exactly as on a real scanner; strip/telemetry stay unscaled.
    ctx.translate(160, 122); ctx.scale(depthScale, depthScale); ctx.translate(-160, -122);

    // TGC blood pool background with delicate ultrasonic clutter
    const bgGrad = ctx.createRadialGradient(cxP, cyP + 16, 10, cxP, cyP + 126, Rcone);
    bgGrad.addColorStop(0, '#0a1016');
    bgGrad.addColorStop(0.28, '#0e161e');
    bgGrad.addColorStop(0.84, '#070c12');
    bgGrad.addColorStop(1, '#03060a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Core continuous B-mode renderer: fills unified evenodd tissue geometry, clips high-contrast speckle inside muscle, & softens specular margins
    const renderSpeckledTissue = (tracePathFn, baseGrad, strainZonesFn, endocardialStrokesFn, speckleZones) => {
      ctx.beginPath();
      tracePathFn();
      ctx.fillStyle = baseGrad;
      ctx.fill('evenodd');

      // Clip anisotropic B-mode ultrasound grain strictly inside the myocardium!
      ctx.save();
      ctx.beginPath();
      tracePathFn();
      ctx.clip('evenodd');
      if (sp) {
        ctx.globalCompositeOperation = 'overlay';
        ctx.globalAlpha = clamp(0.72 * gain, 0.3, 0.95);
        // Quadrant-displaced grain: speckle rides the contracting wall
        // (4 cached drawImage calls, no per-frame regeneration).
        const meanExc = model.segStates.reduce((a, x) => a + Math.abs(exc(x.motion)), 0) / Math.max(1, model.segStates.length);
        for (let qy = 0; qy < 2; qy++) for (let qx = 0; qx < 2; qx++) {
          const [odx, ody] = echoSpeckleOffset(qx, qy, sys, meanExc);
          ctx.save();
          ctx.beginPath(); ctx.rect(qx * w / 2, qy * h / 2, w / 2, h / 2); ctx.clip();
          ctx.drawImage(sp, odx, ody, w, h);
          ctx.restore();
        }
        // Per-segment grain: each wall zone's texture is displaced by its own
        // motion grade toward the cavity, over the quadrant base layer.
        if (speckleZones && speckleZones.length) {
          ctx.globalAlpha = clamp(0.55 * gain, 0.25, 0.8);
          for (const z of speckleZones) {
            const zcx = z[0] + z[2] / 2, zcy = z[1] + z[3] / 2;
            const [sdx, sdy] = echoSpeckleSegmentOffset(z[4], sys, 160 - zcx, 124 - zcy);
            ctx.save();
            ctx.beginPath(); ctx.rect(z[0], z[1], z[2], z[3]); ctx.clip();
            ctx.drawImage(sp, sdx, sdy, w, h);
            ctx.restore();
          }
          ctx.globalAlpha = clamp(0.72 * gain, 0.3, 0.95);
        }
      }
      if (state.highlightRwma && strainZonesFn) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        strainZonesFn();
      }
      ctx.restore();

      if (endocardialStrokesFn) endocardialStrokesFn();
    };

    const drawCurvedLeaflet = (p0, ctrl, p1, width = 2.1) => {
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.quadraticCurveTo(ctrl[0], ctrl[1], p1[0], p1[1]);
      ctx.strokeStyle = 'rgba(232,243,252,0.88)';
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.stroke();
    };

    // Large effusion: the heart swings inside the fluid (illustrative sway,
    // phase-locked so it reads as motion within an anechoic space).
    ctx.save();
    if (isEff && viewName !== 'IVC') ctx.translate(Math.sin(ph * Math.PI * 2) * 2.4, Math.cos(ph * Math.PI * 2) * 1.4);

    if (viewName === 'PLAX') {
      // PLAX cuts basal & mid anteroseptum (2, 8), basal & mid inferolateral (5, 11), and anterior RVOT (18)
      const sSepBas = segData(2), sSepMid = segData(8);
      const sPostBas = segData(5), sPostMid = segData(11);
      const sRV = segData(18);
      const dSepBas = exc(sSepBas.motion) * sysSep * 25;
      const dSepMid = exc(sSepMid.motion) * sysSep * 28;
      const dPostBas = exc(sPostBas.motion) * sysLat * 25;
      const dPostMid = exc(sPostMid.motion) * sysLat * 28;
      const dRV = exc(sRV.motion) * sys * 15;
      const thSepBas = thickOf(sSepBas.motion, 12.8, sysSep, sSepBas.loss);
      const thSepMid = thickOf(sSepMid.motion, 12.4, sysSep, sSepMid.loss);
      const thPostBas = thickOf(sPostBas.motion, 12.8, sysLat, sPostBas.loss);
      const thPostMid = thickOf(sPostMid.motion, 12.4, sysLat, sPostMid.loss);
      const thRV = thickOf(sRV.motion, 7.2, sys, sRV.loss);
      const eff = isEff ? 10 : 0;

      // Clean dark chamber backdrop inside PLAX heart
      ctx.fillStyle = '#020508';
      traceSmoothClosed(ctx, [[56, 48], [248, 46], [258, 114], [244, 158], [184, 156], [56, 166]]);
      ctx.fill();

      const plaxGrad = ctx.createLinearGradient(160, 44, 160, 172);
      plaxGrad.addColorStop(0, '#828e99');
      plaxGrad.addColorStop(0.35, '#9eaab5');
      plaxGrad.addColorStop(0.75, '#7c8894');
      plaxGrad.addColorStop(1, '#98a4b0');

      const ySepBotMid = 82 + dSepMid, ySepBotBas = 84 + dSepBas * 0.72;
      const ySepTopMid = ySepBotMid - thSepMid, ySepTopBas = ySepBotBas - thSepBas;
      const yRVTop = Math.max(46, 52 + dRV - thRV), yRVBot = yRVTop + thRV;
      const yPostTopMid = 152 - dPostMid, yPostTopBas = 148 - dPostBas * 0.78;
      const yPostBotMid = yPostTopMid + thPostMid, yPostBotBas = yPostTopBas + thPostBas;

      const tracePlax = () => {
        // RVOT Anterior free wall (seg 18)
        addSmoothCurveSubpath(ctx, [[62, yRVTop], [122, yRVTop], [176, 49], [176, 56], [122, yRVBot], [62, yRVBot]]);
        // Continuous Mid -> Basal Anteroseptum flowing into Anterior Aortic Root (segs 8 -> 2)
        addSmoothCurveSubpath(ctx, [
          [62, ySepTopMid], [116, lerp(ySepTopMid, ySepTopBas, 0.45)], [174, ySepTopBas],
          [206, 72], [242, 66], [242, 74], [206, 80],
          [178, ySepBotBas], [116, lerp(ySepBotMid, ySepBotBas, 0.45) + 2], [62, ySepBotMid]
        ]);
        // Posterior Aortic Wall -> LA Anterior Ridge
        addSmoothCurveSubpath(ctx, [[178, 118], [208, 112], [242, 105], [242, 113], [208, 120], [178, 126]]);
        // Continuous Mid -> Basal Inferolateral Posterior Wall flowing into LA Posterior Wall (segs 11 -> 5)
        addSmoothCurveSubpath(ctx, [
          [62, yPostTopMid], [118, lerp(yPostTopMid, yPostTopBas, 0.45) - 2], [178, yPostTopBas - 4],
          [214, 146], [244, 142], [244, 150], [214, 154],
          [178, yPostBotBas - 3], [118, lerp(yPostBotMid, yPostBotBas, 0.45) - 2], [62, yPostBotMid]
        ]);
      };

      renderSpeckledTissue(tracePlax, plaxGrad, () => {
        const scRV = strainColor(sRV.motion, 0.34);
        const scSM = strainColor(sSepMid.motion, 0.34), scSB = strainColor(sSepBas.motion, 0.34);
        const scPM = strainColor(sPostMid.motion, 0.34), scPB = strainColor(sPostBas.motion, 0.34);
        if (scRV) { ctx.fillStyle = scRV; ctx.fillRect(58, 40, 124, 24); }
        if (scSM) { ctx.fillStyle = scSM; ctx.fillRect(58, 64, 62, 52); }
        if (scSB) { ctx.fillStyle = scSB; ctx.fillRect(120, 64, 68, 52); }
        if (scPM) { ctx.fillStyle = scPM; ctx.fillRect(58, 116, 62, 64); }
        if (scPB) { ctx.fillStyle = scPB; ctx.fillRect(120, 116, 68, 64); }
      }, () => {
        ctx.save();
        ctx.strokeStyle = 'rgba(225,238,248,0.62)'; ctx.lineWidth = 1.4;
        traceSmoothOpen(ctx, [[64, ySepBotMid], [116, lerp(ySepBotMid, ySepBotBas, 0.45) + 2], [178, ySepBotBas], [206, 80], [240, 74]]); ctx.stroke();
        traceSmoothOpen(ctx, [[64, yPostTopMid], [118, lerp(yPostTopMid, yPostTopBas, 0.45) - 2], [178, yPostTopBas - 4]]); ctx.stroke();
        ctx.restore();
      }, [[58, 40, 124, 24, sRV.motion], [58, 64, 62, 52, sSepMid.motion], [120, 64, 68, 52, sSepBas.motion], [58, 116, 62, 64, sPostMid.motion], [120, 116, 68, 64, sPostBas.motion]]);

      // Coapting AoV leaflets (closed cusp coaptation at [217, 100], symmetric systolic opening) + E/A Mitral leaflets
      drawCurvedLeaflet([190, 82], [204, 94 - aoOpen * 10], [217, 100 - aoOpen * 15.5], 2.0);
      drawCurvedLeaflet([190, 118], [204, 106 + aoOpen * 10], [217, 100 + aoOpen * 15.5], 2.0);
      const annDesc = sys * 4; // mitral annulus descends toward apex in systole
      drawCurvedLeaflet([180, 122 + annDesc], [164 - mvOpen * 9, 125 - mvOpen * 18 + annDesc * 0.5], [148 - mvOpen * 14, 127 - mvOpen * 23], 2.2);
      drawCurvedLeaflet([178, yPostTopBas - 4 + annDesc], [166 - mvOpen * 5, yPostTopBas - 9 + mvOpen * 5 + annDesc * 0.5], [154 - mvOpen * 8, yPostTopBas - 13 + mvOpen * 10], 1.8);
      // Chordae tendineae fanning from leaflet tips to papillary muscle heads
      ctx.save(); ctx.strokeStyle = 'rgba(214,232,245,0.5)'; ctx.lineWidth = 0.9;
      for (const [tx, ty, px, py] of [[148 - mvOpen * 14, 127 - mvOpen * 23, 96, 108], [148 - mvOpen * 14, 127 - mvOpen * 23, 100, 142], [154 - mvOpen * 8, yPostTopBas - 13 + mvOpen * 10, 100, 142], [154 - mvOpen * 8, yPostTopBas - 13 + mvOpen * 10, 96, 108]]) {
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.quadraticCurveTo((tx + px) / 2, (ty + py) / 2 + 3, px, py); ctx.stroke();
      }
      ctx.restore();

      // Coronary Sinus dot at posterior AV groove + Descending Thoracic Aorta behind LA + Hyperechoic Pericardium
      ctx.beginPath(); ctx.arc(182, 160, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#020407'; ctx.fill();
      ctx.strokeStyle = 'rgba(218,236,248,0.65)'; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.beginPath(); ctx.arc(198, 175, 10.5, 0, Math.PI * 2);
      ctx.fillStyle = '#020407'; ctx.fill();
      ctx.strokeStyle = 'rgba(218,236,248,0.68)'; ctx.lineWidth = 1.8; ctx.stroke();
      if (eff) {
        ctx.fillStyle = '#010305';
        traceSmoothClosed(ctx, [[60, yPostBotMid - 1], [124, lerp(yPostBotMid, yPostBotBas, 0.5) - 2], [184, yPostBotBas - 3], [184, yPostBotBas - 1 + eff], [124, lerp(yPostBotMid, yPostBotBas, 0.5) + eff], [60, yPostBotMid + 1 + eff]]);
        ctx.fill();
      }
      traceSmoothOpen(ctx, [[60, yPostBotMid + eff], [124, lerp(yPostBotMid, yPostBotBas, 0.5) - 2 + eff], [194, yPostBotBas - 3 + eff], [238, 152 + eff]]);
      ctx.strokeStyle = 'rgba(238,248,255,0.88)'; ctx.lineWidth = 2.4; ctx.stroke();

    } else if (viewName.startsWith('PSAX')) {
      // PSAX levels: basal (1..6, mitral fish-mouth), mid-papillary (7..12),
      // apical (13..16 + apex). RV free/inferior (18, 19) + D-sign at all levels.
      const psaxLevel = viewName === 'PSAX-B' ? 'basal' : viewName === 'PSAX-A' ? 'apical' : 'mid';
      const cx = w * 0.54, cy = h * 0.56, R = psaxLevel === 'basal' ? 54 : psaxLevel === 'apical' ? 34 : 50;
      const midIds = psaxLevel === 'basal' ? [1, 6, 5, 4, 3, 2] : psaxLevel === 'apical' ? [13, 16, 15, 14] : [7, 12, 11, 10, 9, 8];
      const segAngleCtrs = midIds.map((id, i) => ({
        id,
        mot: segData(id).motion,
        loss: segData(id).loss,
        ang: -Math.PI * 0.5 + (i * Math.PI * 2) / midIds.length
      }));
      const sRV18 = segData(18), sRV19 = segData(19);
      const rvMot = (sRV18.loss >= sRV19.loss ? sRV18.motion : sRV19.motion);
      const rvStress = clamp((sRV18.loss + sRV19.loss) * 0.65, 0, 1);

      // RV Crescent anterior-right chamber + free wall
      const eff = isEff ? 9 : 0;
      traceSmoothClosed(ctx, [[cx - 56, cy - 42], [cx - 72, cy - 18], [cx - 64, cy + 12], [cx - 32, cy + 28], [cx - 36, cy - 26]]);
      ctx.fillStyle = '#020508'; ctx.fill();
      const dRV = exc(rvMot) * sys * 14;
      const traceRvPsax = () => {
        addSmoothCurveSubpath(ctx, [
          [cx - 54, cy - 46], [cx - 76, cy - 20], [cx - 68, cy + 14],
          [cx - 60 + dRV, cy + 12], [cx - 66 + dRV, cy - 18], [cx - 50 + dRV, cy - 40]
        ]);
      };
      renderSpeckledTissue(traceRvPsax, '#7b8793', () => {
        const sc18 = strainColor(sRV18.motion, 0.34), sc19 = strainColor(sRV19.motion, 0.34);
        if (sc18) { ctx.fillStyle = sc18; ctx.fillRect(0, 0, w, cy); }
        if (sc19) { ctx.fillStyle = sc19; ctx.fillRect(0, cy, w, h - cy); }
      });

      ctx.beginPath(); ctx.arc(cx, cy, R + 16 + eff, 0, Math.PI * 2);
      ctx.fillStyle = eff ? '#010305' : '#020508'; ctx.fill();
      ctx.strokeStyle = 'rgba(236,246,255,0.86)'; ctx.lineWidth = 2.4; ctx.stroke();

      const N = 40;
      const outPts = [], inPts = [];
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        let wSum = 0, rInAcc = 0, thAcc = 0;
        for (const s of segAngleCtrs) {
          let da = a - s.ang;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          const wt = Math.exp(-0.5 * Math.pow(da / 0.62, 2));
          wSum += wt;
          rInAcc += wt * R * (1 - exc(s.mot) * sys * 1.12);
          thAcc += wt * thickOf(s.mot, 14, sys, s.loss);
        }
        const thLocal = thAcc / (wSum || 1);
        let rInLocal = Math.max(13, (R + 13) - thLocal - (R - rInAcc / (wSum || 1)));
        const papAL = psaxLevel === 'mid' ? Math.exp(-0.5 * Math.pow(wrapAngleDiff(a, 0.68) / 0.24, 2)) : 0;
        const papPM = psaxLevel === 'mid' ? Math.exp(-0.5 * Math.pow(wrapAngleDiff(a, 2.28) / 0.26, 2)) : 0;
        rInLocal -= (10.5 * papAL + 11.5 * papPM);
        // D-sign septal flattening under RV volume/pressure overload
        const sepFlat = rvStress > 0.3 ? Math.exp(-0.5 * Math.pow(wrapAngleDiff(a, Math.PI) / 0.58, 2)) * 9.5 * rvStress : 0;
        const rOutLocal = R + 14.5 - sepFlat;
        rInLocal = Math.max(12, rInLocal - sepFlat);
        outPts.push([cx + Math.cos(a) * rOutLocal, cy + Math.sin(a) * rOutLocal]);
        inPts.push([cx + Math.cos(a) * rInLocal, cy + Math.sin(a) * rInLocal]);
      }

      const tracePsaxRing = () => {
        addSmoothCurveSubpath(ctx, outPts);
        addSmoothCurveSubpath(ctx, inPts.slice().reverse());
      };
      const myoGrad = ctx.createRadialGradient(cx, cy, R * 0.45, cx, cy, R + 16);
      myoGrad.addColorStop(0, '#9eaab5');
      myoGrad.addColorStop(0.55, '#7a8591');
      myoGrad.addColorStop(1, '#94a0ac');

      renderSpeckledTissue(tracePsaxRing, myoGrad, () => {
        segAngleCtrs.forEach((seg, i) => {
          const sCol = strainColor(seg.mot, 0.34);
          if (!sCol) return;
          const stepA = (Math.PI * 2) / segAngleCtrs.length;
          const a0 = -Math.PI * 0.5 + i * stepA - stepA / 2, a1 = a0 + stepA;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R + 18, a0, a1); ctx.closePath();
          ctx.fillStyle = sCol; ctx.fill();
        });
      }, () => {
        traceSmoothClosed(ctx, inPts);
        ctx.strokeStyle = 'rgba(228,241,250,0.68)'; ctx.lineWidth = 1.4; ctx.stroke();
      }, segAngleCtrs.map(seg => [cx + Math.cos(seg.ang) * (R - 6) - 23, cy + Math.sin(seg.ang) * (R - 6) - 23, 46, 46, seg.mot]));
      if (psaxLevel === 'basal') {
        // Mitral fish-mouth: leaflets part in diastole, coapt in systole
        const openW = 4 + mvOpen * 30, openH = 3 + mvOpen * 13;
        ctx.save();
        ctx.beginPath(); ctx.ellipse(cx, cy, openW, openH, -0.35, 0, Math.PI * 2);
        ctx.fillStyle = '#020508'; ctx.fill();
        ctx.strokeStyle = 'rgba(232,243,252,0.9)'; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx - openW * 0.92, cy + openW * 0.32); ctx.quadraticCurveTo(cx, cy + (1 - mvOpen) * 3, cx + openW * 0.92, cy - openW * 0.32);
        ctx.strokeStyle = 'rgba(232,243,252,0.75)'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.restore();
      } else if (psaxLevel === 'apical') {
        // Apical cap: near-obliteration in systole when the apex contracts
        const sAp2 = segData(17);
        const capR = Math.max(3, 15 - exc(sAp2.motion) * sys * 34);
        ctx.beginPath(); ctx.arc(cx, cy, capR, 0, Math.PI * 2);
        ctx.fillStyle = '#020508'; ctx.fill();
        ctx.strokeStyle = 'rgba(228,241,250,0.6)'; ctx.lineWidth = 1.3; ctx.stroke();
      }

    } else if (viewName === 'A4C' || viewName === 'SUBC') {
      // A4C: RV (18 bas, 19 mid/inf), Septum (3 bas, 9 mid, 14 ap), Apex (17), Lateral (16 ap, 12 mid, 6 bas)
      const sRV18 = segData(18), sRV19 = segData(19);
      const sS3 = segData(3), sS9 = segData(9), sS14 = segData(14);
      const sAp = segData(17);
      const sL16 = segData(16), sL12 = segData(12), sL6 = segData(6);

      const dRVb = exc(sRV18.motion) * sys * 14, dRVm = exc(sRV19.motion) * sys * 17;
      const dS3 = exc(sS3.motion) * sysSep * 11, dS9 = exc(sS9.motion) * sysSep * 14, dS14 = exc(sS14.motion) * sysSep * 13;
      const dAp = exc(sAp.motion) * sys * 16;
      const dL16 = exc(sL16.motion) * sysLat * 18, dL12 = exc(sL12.motion) * sysLat * 22, dL6 = exc(sL6.motion) * sysLat * 18;

      const balloon = state.mimic === 'takotsubo' ? -8 : 0;
      const lvhAdd = isLvh ? 4 : 0;
      const scarAp = (isScar && sAp.loss > 0.5) ? -3.5 : 0;
      const scarSep = (isScar && (sS9.loss + sS14.loss) > 1.0) ? -2.5 : 0;
      const scarLat = (isScar && (sL12.loss + sL6.loss) > 1.0) ? -2.5 : 0;
      const eff = isEff ? 7 : 0;

      // Closed outer pericardial silhouette
      const outerA4C = [[150, 38], [186, 48], [212, 92], [218, 146], [208, 198], [176, 206], [148, 204], [116, 206], [84, 198], [76, 150], [88, 96], [114, 52]];
      if (eff) {
        const periA4C = outerA4C.map(([x, y]) => [x + (x - 148) * 0.09, y + (y - 122) * 0.08]);
        ctx.fillStyle = '#010305';
        traceSmoothClosed(ctx, periA4C);
        ctx.fill();
        ctx.strokeStyle = 'rgba(238,248,255,0.84)'; ctx.lineWidth = 2.0; ctx.stroke();
      }
      // Inner RV + RA cavity (18 basal + 19 mid free wall + right-sided septum)
      const cavRV = [
        [137, 60], [114, 86], [96 + dRVm * 0.85, 118], [92 + dRVb * 0.55, 148],
        [93, 192], [118, 197], [140, 194],
        [141, 156], [139 + dS9 * 0.35 - scarSep, 114], [139 + dS14 * 0.3 - scarSep, 78]
      ];
      // Inner LV + LA cavity interpolating apical (14/17/16) -> mid (9/12) -> basal (3/6)
      const cavLV = [
        [154, 54 + dAp - scarAp + lvhAdd * 0.5],
        [176 - dL16 * 0.65 - balloon * 0.6 - lvhAdd + scarLat, 68 + dAp * 0.35],
        [198 - dL12 - balloon - lvhAdd + scarLat, 108],
        [197 - dL6 * 0.72 - lvhAdd + scarLat * 0.6, 146],
        [194, 193], [174, 197], [154, 194],
        [154 + dS3 * 0.45, 148],
        [155 + dS9 * 0.8 + lvhAdd * 0.6 + scarSep, 114],
        [154 + dS14 * 0.65 + lvhAdd * 0.5 + scarSep, 76]
      ];

      ctx.fillStyle = '#020508';
      traceSmoothClosed(ctx, outerA4C);
      ctx.fill();

      const a4cGrad = ctx.createRadialGradient(152, 90, 18, 152, 128, 118);
      a4cGrad.addColorStop(0, '#9ba7b3');
      a4cGrad.addColorStop(0.55, '#76828e');
      a4cGrad.addColorStop(1, '#8c98a4');

      const traceA4C = () => {
        addSmoothCurveSubpath(ctx, outerA4C);
        addSmoothCurveSubpath(ctx, cavRV.slice().reverse());
        addSmoothCurveSubpath(ctx, cavLV.slice().reverse());
      };

      const zA4C = [
        [68, 56, 56, 62, sRV19.motion], [68, 118, 56, 48, sRV18.motion],
        [128, 62, 34, 34, sS14.motion], [128, 96, 34, 36, sS9.motion], [128, 132, 34, 32, sS3.motion],
        [114, 32, 74, 34, sAp.motion],
        [182, 62, 42, 34, sL16.motion], [182, 96, 42, 36, sL12.motion], [182, 132, 42, 32, sL6.motion]
      ];
      renderSpeckledTissue(traceA4C, a4cGrad, () => {
        for (const [rx, ry, rw, rh, mot] of zA4C) {
          const sc = strainColor(mot, 0.36);
          if (sc) { ctx.fillStyle = sc; ctx.fillRect(rx, ry, rw, rh); }
        }
      }, () => {
        ctx.save();
        ctx.strokeStyle = 'rgba(226,240,250,0.64)'; ctx.lineWidth = 1.3;
        traceSmoothClosed(ctx, cavRV); ctx.stroke();
        traceSmoothClosed(ctx, cavLV); ctx.stroke();
        ctx.restore();
      }, zA4C);

      // Oblique RV Moderator band + Apically displaced TV (146) vs basal MV (155)
      ctx.beginPath(); ctx.moveTo(100, 102); ctx.quadraticCurveTo(118, 94, 139, 86);
      ctx.strokeStyle = 'rgba(205,222,235,0.52)'; ctx.lineWidth = 1.7; ctx.stroke();
      const annDesc4 = sys * 5;
      drawCurvedLeaflet([152, 155 + annDesc4], [161, 147 - mvOpen * 14 + annDesc4 * 0.5], [170, 151 - mvOpen * 22], 2.1);
      drawCurvedLeaflet([200, 155 + annDesc4], [192, 148 - mvOpen * 13 + annDesc4 * 0.5], [184, 151 - mvOpen * 20], 2.1);
      drawCurvedLeaflet([143, 146 + annDesc4 * 0.8], [134, 138 - mvOpen * 12], [125, 141 - mvOpen * 18], 1.8);
      drawCurvedLeaflet([91, 146 + annDesc4 * 0.8], [100, 140 - mvOpen * 11], [110, 142 - mvOpen * 16], 1.8);
      // Chordae from MV/TV tips to papillary heads; fibrin strands in effusion
      ctx.save(); ctx.strokeStyle = 'rgba(214,232,245,0.45)'; ctx.lineWidth = 0.9;
      for (const [tx, ty, px, py] of [[170, 151 - mvOpen * 22, 190, 112], [184, 151 - mvOpen * 20, 190, 112], [170, 151 - mvOpen * 22, 164, 104], [125, 141 - mvOpen * 18, 104, 108], [110, 142 - mvOpen * 16, 104, 108]]) {
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.quadraticCurveTo((tx + px) / 2, (ty + py) / 2 + 2, px, py); ctx.stroke();
      }
      if (eff) {
        ctx.strokeStyle = 'rgba(226,242,255,0.4)';
        for (const [fx, fy] of [[86, 128], [214, 120], [120, 202], [188, 200]]) {
          ctx.beginPath(); ctx.moveTo(fx, fy); ctx.quadraticCurveTo(fx + 6, fy + 8, fx + 2, fy + 15); ctx.stroke();
        }
      }
      ctx.restore();
      if (viewName === 'SUBC') {
        // Liver window: homogeneous near-field liver above the diaphragm line
        const livGrad = ctx.createLinearGradient(0, 0, 0, 40);
        livGrad.addColorStop(0, '#7d8a84'); livGrad.addColorStop(1, '#5d6a64');
        ctx.fillStyle = livGrad; ctx.fillRect(34, 6, 252, 31);
        if (sp) { ctx.save(); ctx.globalAlpha = clamp(0.5 * gain, 0.2, 0.75); ctx.globalCompositeOperation = 'overlay'; ctx.beginPath(); ctx.rect(34, 6, 252, 31); ctx.clip(); ctx.drawImage(sp, 0, -60, w, h); ctx.restore(); }
        ctx.beginPath(); ctx.moveTo(34, 37); ctx.quadraticCurveTo(160, 31, 286, 37);
        ctx.strokeStyle = 'rgba(238,248,255,0.9)'; ctx.lineWidth = 2.2; ctx.stroke();
      }

    } else if (viewName === 'IVC') {
      // Longitudinal IVC through liver into RA: respiratory collapse is a
      // teaching dial; plethoric states (effusion, RV strain, low EF) draw
      // wider and collapse less. Illustrative only — never a measurement.
      const rvLossIvc = ((segData(18).loss || 0) + (segData(19).loss || 0)) / 2;
      const plethoric = isEff || rvLossIvc > 0.35 || (model.lvef ?? 60) < 35;
      const respPh = Number.isFinite(opts.respPhase) ? opts.respPhase : (ph * 0.25);
      const diaF = ivcDiameterFactor(respPh, state.echoIvcCollapse, plethoric);
      const halfW = 13.5 * diaF;
      // Liver parenchyma fills the window
      const livGrad2 = ctx.createLinearGradient(0, 30, 0, 210);
      livGrad2.addColorStop(0, '#77837c'); livGrad2.addColorStop(0.6, '#5f6d66'); livGrad2.addColorStop(1, '#4c5852');
      renderSpeckledTissue(() => { addSmoothCurveSubpath(ctx, [[38, 40], [282, 40], [282, 206], [38, 206]]); }, livGrad2, null, null, []);
      // Hepatic vein tributary joining the IVC
      ctx.save();
      ctx.strokeStyle = '#020508'; ctx.lineCap = 'round';
      ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(96, 66); ctx.quadraticCurveTo(122, 96, 138, 122); ctx.stroke();
      ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(196, 58); ctx.quadraticCurveTo(190, 88, 186, 112); ctx.stroke();
      ctx.restore();
      // IVC lumen: gently curved tube from lower-left to the RA on the right
      const ivcTop = [[44, 150 - halfW], [110, 138 - halfW], [176, 126 - halfW * 0.92], [228, 114 - halfW * 0.8]];
      const ivcBot = [[228, 114 + halfW * 0.8], [176, 126 + halfW * 0.92], [110, 138 + halfW], [44, 150 + halfW]];
      ctx.fillStyle = '#020508';
      traceSmoothClosed(ctx, [...ivcTop, ...ivcBot]);
      ctx.fill();
      ctx.save();
      ctx.strokeStyle = 'rgba(232,243,252,0.85)'; ctx.lineWidth = 1.8;
      traceSmoothOpen(ctx, ivcTop); ctx.stroke();
      traceSmoothOpen(ctx, ivcBot); ctx.stroke();
      // Eustachian valve flap at the RA junction, fluttering with inflow
      drawCurvedLeaflet([224, 114 + halfW * 0.7], [236, 108 + mvOpen * 4], [244, 100 + mvOpen * 7], 1.6);
      ctx.restore();
      // RA cavity with tricuspid leaflets; effusion ring + RA compression cue
      if (isEff) {
        ctx.fillStyle = '#010305';
        ctx.beginPath(); ctx.ellipse(256, 104, 34, 44, 0.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(238,248,255,0.8)'; ctx.lineWidth = 1.8; ctx.stroke();
      }
      ctx.fillStyle = '#020508';
      ctx.beginPath(); ctx.ellipse(254, 104, isEff ? 24 : 28, 36, 0.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(226,240,250,0.65)'; ctx.lineWidth = 1.4; ctx.stroke();
      drawCurvedLeaflet([238, 128], [248, 118 - mvOpen * 8], [256, 112 - mvOpen * 12], 1.8);
      drawCurvedLeaflet([272, 124], [264, 116 - mvOpen * 7], [258, 112 - mvOpen * 11], 1.8);
      // Respiratory phase cue: sniff arrow grows toward peak inspiration
      const respAmt = 0.5 - 0.5 * Math.cos((((respPh % 1) + 1) % 1) * Math.PI * 2);
      ctx.save();
      ctx.font = '700 10px monospace'; ctx.fillStyle = 'rgba(190,242,255,0.92)';
      ctx.fillText(plethoric ? 'plethoric · little collapse (illustrative)' : 'inspiratory collapse ' + Math.round(clamp(state.echoIvcCollapse ?? 45, 0, 90)) + '% dial (illustrative)', 44, 196);
      ctx.strokeStyle = 'rgba(94,234,212,0.9)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(52, 182); ctx.lineTo(52 + 10 + respAmt * 26, 182); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(62 + respAmt * 26, 177); ctx.lineTo(70 + respAmt * 26, 182); ctx.lineTo(62 + respAmt * 26, 187); ctx.stroke();
      ctx.restore();
    } else { // A2C: Inferior [left] (4 bas, 10 mid, 15 ap) -> Apex (17) -> Anterior [right] (13 ap, 7 mid, 1 bas)
      const sI4 = segData(4), sI10 = segData(10), sI15 = segData(15);
      const sAp = segData(17);
      const sA13 = segData(13), sA7 = segData(7), sA1 = segData(1);

      const dI4 = exc(sI4.motion) * sys * 18, dI10 = exc(sI10.motion) * sys * 22, dI15 = exc(sI15.motion) * sys * 18;
      const dAp = exc(sAp.motion) * sys * 16;
      const dA13 = exc(sA13.motion) * sys * 18, dA7 = exc(sA7.motion) * sys * 22, dA1 = exc(sA1.motion) * sys * 18;
      const balloon = state.mimic === 'takotsubo' ? -8 : 0;
      const lvhAdd = isLvh ? 4 : 0;
      const scarAp = (isScar && sAp.loss > 0.5) ? -3.5 : 0;
      const eff = isEff ? 7 : 0;

      const outerA2C = [[156, 38], [192, 54], [216, 104], [212, 158], [200, 200], [156, 205], [112, 200], [98, 158], [94, 104], [118, 54]];
      if (eff) {
        const periA2C = outerA2C.map(([x, y]) => [x + (x - 156) * 0.10, y + (y - 122) * 0.08]);
        ctx.fillStyle = '#010305';
        traceSmoothClosed(ctx, periA2C);
        ctx.fill();
        ctx.strokeStyle = 'rgba(238,248,255,0.84)'; ctx.lineWidth = 2.0; ctx.stroke();
      }
      const cavA2C = [
        [156, 54 + dAp - scarAp + lvhAdd * 0.5],
        [180 - dA13 * 0.65 - balloon * 0.6 - lvhAdd, 68 + dAp * 0.35],
        [198 - dA7 - balloon - lvhAdd, 114],
        [196 - dA1 * 0.72 - lvhAdd, 152],
        [192, 193], [156, 196], [120, 193],
        [115 + dI4 * 0.72 + lvhAdd, 152],
        [112 + dI10 + balloon + lvhAdd, 114],
        [130 + dI15 * 0.65 + balloon * 0.6 + lvhAdd, 68 + dAp * 0.35]
      ];

      ctx.fillStyle = '#020508';
      traceSmoothClosed(ctx, outerA2C);
      ctx.fill();

      const a2cGrad = ctx.createRadialGradient(156, 92, 18, 156, 128, 112);
      a2cGrad.addColorStop(0, '#9ba7b3');
      a2cGrad.addColorStop(0.55, '#76828e');
      a2cGrad.addColorStop(1, '#8c98a4');

      const traceA2C = () => {
        addSmoothCurveSubpath(ctx, outerA2C);
        addSmoothCurveSubpath(ctx, cavA2C.slice().reverse());
      };

      const zA2C = [
        [88, 62, 54, 34, sI15.motion], [88, 96, 54, 36, sI10.motion], [88, 132, 54, 32, sI4.motion],
        [118, 32, 76, 36, sAp.motion],
        [172, 62, 54, 34, sA13.motion], [172, 96, 54, 36, sA7.motion], [172, 132, 54, 32, sA1.motion]
      ];
      renderSpeckledTissue(traceA2C, a2cGrad, () => {
        for (const [rx, ry, rw, rh, mot] of zA2C) {
          const sc = strainColor(mot, 0.36);
          if (sc) { ctx.fillStyle = sc; ctx.fillRect(rx, ry, rw, rh); }
        }
      }, () => {
        ctx.save();
        ctx.strokeStyle = 'rgba(226,240,250,0.64)'; ctx.lineWidth = 1.4;
        traceSmoothClosed(ctx, cavA2C); ctx.stroke();
        ctx.restore();
      }, zA2C);

      // Circular coronary sinus below inferior AV groove + dynamic MV leaflets
      ctx.beginPath(); ctx.arc(100, 166, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#020407'; ctx.fill();
      ctx.strokeStyle = 'rgba(205,222,235,0.65)'; ctx.lineWidth = 1.2; ctx.stroke();
      drawCurvedLeaflet([111, 154], [126, 146 - mvOpen * 14], [140, 149 - mvOpen * 22], 2.1);
      drawCurvedLeaflet([199, 154], [184, 146 - mvOpen * 14], [170, 149 - mvOpen * 22], 2.1);
    }

    ctx.restore(); // effusion sway

    // Subtle sector-wide intracavity ultrasonic speckle haze so blood pools feel alive
    if (sp) {
      ctx.globalAlpha = clamp(0.08 * gain, 0.02, 0.16);
      ctx.drawImage(sp, 0, 0, w, h);
      ctx.globalAlpha = 1;
    }

    // Colour Doppler (illustrative direction + timing only, no velocity):
    // red = toward the probe, blue = away, gated by the phase clock.
    if (state.echoDoppler) {
      const flow = dopplerFlowAt(ph, rate);
      const jet = (x0, y0, x1, y1, width, rgb, intensity, seed) => {
        if (intensity <= 0.03) return;
        const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, `rgba(${rgb},${0.55 * intensity})`);
        grad.addColorStop(1, `rgba(${rgb},0)`);
        ctx.beginPath();
        ctx.moveTo(x0 + nx * width * 0.32, y0 + ny * width * 0.32);
        ctx.lineTo(x1 + nx * width, y1 + ny * width);
        ctx.lineTo(x1 - nx * width, y1 - ny * width);
        ctx.lineTo(x0 - nx * width * 0.32, y0 - ny * width * 0.32);
        ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
        // Moving colour speckles inside the jet, phase-advanced
        for (let i = 0; i < 26; i++) {
          const t = ((i * 0.618 + seed + ph * 1.7) % 1);
          const spread = Math.sin(i * 12.9898 + seed * 40) * width * (0.25 + t * 0.7);
          const px = x0 + dx * t + nx * spread, py = y0 + dy * t + ny * spread;
          ctx.beginPath(); ctx.arc(px, py, 1.6, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb},${0.75 * intensity * (1 - t * 0.6)})`; ctx.fill();
        }
      };
      if (viewName === 'A4C' || viewName === 'SUBC') {
        jet(176, 176, 172, 108, 17, '239,68,68', flow.mv, 0.13);   // MV inflow toward apex/probe
        jet(116, 172, 116, 112, 15, '239,68,68', flow.tv, 0.47);   // TV inflow
      } else if (viewName === 'A2C') {
        jet(156, 176, 156, 106, 18, '239,68,68', flow.mv, 0.29);
      } else if (viewName === 'PLAX') {
        jet(182, 140, 150, 104, 15, '239,68,68', flow.mv, 0.61);   // MV inflow
        jet(198, 100, 246, 92, 13, '59,130,246', flow.ao, 0.83);   // AoV ejection away
      }
      else if (viewName === 'PSAX-B') {
        // Basal level cuts the mitral valve: diastolic inflow blob in plane.
        if (flow.mv > 0.03) {
          ctx.beginPath(); ctx.ellipse(173, 134, 26 * flow.mv + 6, 15 * flow.mv + 4, 0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(239,68,68,${0.42 * flow.mv})`; ctx.fill();
        }
      }
      // PSAX mid/apical levels have no valve in plane: no colour, by design.
    }

    // Hard acoustic window (opt-in teaching artefact): rib shadows, lung
    // reverberation and a dropout wedge, directionally realistic, never on
    // by default so the core lesson stays clean.
    if (state.echoHardWindow) {
      for (const sx of [86, 128, 206]) {
        const sh = ctx.createLinearGradient(sx, 18, sx + 14, 230);
        sh.addColorStop(0, 'rgba(2,6,10,0.88)');
        sh.addColorStop(1, 'rgba(2,6,10,0.42)');
        ctx.beginPath();
        ctx.moveTo(sx, 16); ctx.lineTo(sx + 15, 16); ctx.lineTo(sx + 34, 232); ctx.lineTo(sx + 6, 232);
        ctx.closePath(); ctx.fillStyle = sh; ctx.fill();
      }
      ctx.strokeStyle = 'rgba(226,242,255,0.20)'; ctx.lineWidth = 1.4;
      for (let i = 0; i < 4; i++) {
        const yy = 168 + i * 15;
        ctx.beginPath(); ctx.moveTo(196, yy); ctx.quadraticCurveTo(240, yy + 5, 292, yy - 2); ctx.stroke();
      }
      const drop = ctx.createRadialGradient(252, 74, 4, 252, 74, 62);
      drop.addColorStop(0, 'rgba(2,6,10,0.72)'); drop.addColorStop(1, 'rgba(2,6,10,0)');
      ctx.fillStyle = drop; ctx.fillRect(186, 8, 134, 140);
    }

    // Gain wash: overall receiver gain brightens/darkens tissue and blood
    // clutter together, as on a scanner (display control, not physiology).
    if (gain > 1.01) { ctx.globalCompositeOperation = 'overlay'; ctx.fillStyle = `rgba(255,255,255,${(gain - 1) * 0.34})`; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = 'source-over'; }
    else if (gain < 0.99) { ctx.fillStyle = `rgba(0,0,0,${(1 - gain) * 0.62})`; ctx.fillRect(0, 0, w, h); }

    ctx.restore();

    // Calibrated depth dots every 4 cm at the selected display depth
    ctx.fillStyle = 'rgba(186,230,253,0.72)';
    for (const cm of [4, 8, 12, 16, 20]) {
      if (cm >= depthCm) continue;
      const yDot = cyP + (cm / depthCm) * (Rcone - 16);
      ctx.beginPath(); ctx.arc(cxP + (yDot - cyP) * 0.78, yDot, 1.5, 0, Math.PI * 2); ctx.fill();
    }

    // Sector arc outline & clinical telemetry
    ctx.beginPath();
    ctx.moveTo(cxP, cyP);
    ctx.arc(cxP, cyP, Rcone, 0.66, Math.PI - 0.66);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(148,197,225,0.22)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Chamber labels (toggleable) so a beginner can map the moving walls
    ctx.save();
    ctx.translate(160, 122); ctx.scale(depthScale, depthScale); ctx.translate(-160, -122);
    if (state.showEchoLabels !== false && ECHO_CHAMBER_LABELS[viewName]) {
      ctx.font = '800 11px sans-serif';
      ctx.textAlign = 'center';
      for (const [txt, lx, ly] of ECHO_CHAMBER_LABELS[viewName]) {
        const pillW = Math.max(22, txt.length * 7.5 + 8);
        ctx.fillStyle = 'rgba(3,10,16,0.72)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(lx - pillW / 2, ly - 12, pillW, 16, 8); else ctx.rect(lx - pillW / 2, ly - 12, pillW, 16);
        ctx.fill();
        ctx.fillStyle = 'rgba(190,242,255,0.95)';
        ctx.fillText(txt, lx, ly);
      }
      ctx.textAlign = 'left';
    }

    // Lead -> wall highlight zones (ECG + Echo together view)
    const hlSegs = opts.highlightSegs && opts.highlightSegs.length ? opts.highlightSegs : null;
    if (hlSegs) {
      ctx.save();
      ctx.strokeStyle = 'rgba(94,234,212,0.95)';
      ctx.fillStyle = 'rgba(94,234,212,0.16)';
      ctx.lineWidth = 1.8;
      if (viewName.startsWith('PSAX')) {
        const pcx = w * 0.54, pcy = h * 0.56;
        const lvlIds = viewName === 'PSAX-B' ? [1, 6, 5, 4, 3, 2] : viewName === 'PSAX-A' ? [13, 16, 15, 14] : [7, 12, 11, 10, 9, 8];
        const stepA = (Math.PI * 2) / lvlIds.length;
        const rOutHl = viewName === 'PSAX-A' ? 50 : 66;
        for (const id of hlSegs) {
          const i = lvlIds.indexOf(id);
          if (i >= 0) {
            const a0 = -Math.PI * 0.5 + i * stepA - stepA / 2;
            ctx.beginPath();
            ctx.arc(pcx, pcy, rOutHl, a0, a0 + stepA);
            ctx.arc(pcx, pcy, 30, a0 + stepA, a0, true);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          } else if (id === 18 || id === 19) {
            ctx.beginPath(); ctx.rect(84, id === 18 ? 82 : 134, 52, 52); ctx.fill(); ctx.stroke();
          }
        }
      } else {
        const zones = ECHO_SEG_ZONES[viewName] || {};
        for (const id of hlSegs) {
          const z = zones[id];
          if (!z) continue;
          ctx.beginPath(); ctx.rect(z[0], z[1], z[2], z[3]); ctx.fill(); ctx.stroke();
        }
      }
      ctx.restore();
    }
    ctx.restore();

    // Synchronized ECG strip: the REAL waveform of the focused lead from the ECG
    // engine (ST elevation / inverted T / wide QRS of this scenario), phase-aligned
    // so the white playhead sits on the same cardiac phase as the echo frame.
    const ecgX0 = 10, ecgX1 = w - 10, ecgW = ecgX1 - ecgX0, ecgBaseY = h - 25;
    const stripLead = (ecgSpec && ecgSpec.leads[opts.stripLead || state.focusedLead]) ? (opts.stripLead || state.focusedLead) : 'II';
    const ecgBeatOffset = u => {
      if (ecgSpec && ecgSpec.leads[stripLead]) {
        const rrMs = 60000 / Math.max(36, ecgSpec.rate || rate);
        const qOnMs = ecgSpec.avDissociated ? 200 : ((ecgSpec.prMs || 160) + 40);
        const v = leadWaveformSample(ecgSpec.leads[stripLead], qOnMs + u * rrMs, ecgSpec, false);
        return clamp(-v * 9, -15, 9);
      }
      if (u >= 0.035 && u < 0.055) return 2.2 * Math.sin(((u - 0.035) / 0.02) * Math.PI);
      if (u >= 0.055 && u < 0.08) return -11.5 * Math.sin(((u - 0.055) / 0.025) * Math.PI);
      if (u >= 0.08 && u < 0.105) return 2.8 * Math.sin(((u - 0.08) / 0.025) * Math.PI);
      const tStart = Math.max(0.14, cut * 0.44), tEnd = Math.min(0.68, cut + 0.05);
      if (u >= tStart && u < tEnd) return -3.8 * Math.sin(((u - tStart) / (tEnd - tStart)) * Math.PI);
      if (u >= 0.85 && u < 0.96) return -1.9 * Math.sin(((u - 0.85) / 0.11) * Math.PI);
      return 0;
    };
    ctx.beginPath();
    ctx.moveTo(ecgX0, ecgBaseY);
    ctx.lineTo(ecgX1, ecgBaseY);
    ctx.strokeStyle = 'rgba(74,222,128,0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i <= 72; i++) {
      const u = i / 72;
      const gx = ecgX0 + u * ecgW;
      const gy = ecgBaseY + ecgBeatOffset(u);
      if (i === 0) ctx.moveTo(gx, gy); else ctx.lineTo(gx, gy);
    }
    ctx.strokeStyle = state.echoPaused ? 'rgba(251,191,36,0.72)' : 'rgba(74,222,128,0.88)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    const curX = ecgX0 + ph * ecgW;
    const curY = ecgBaseY + ecgBeatOffset(ph);
    ctx.beginPath();
    ctx.moveTo(curX, ecgBaseY - 12);
    ctx.lineTo(curX, ecgBaseY + 4);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(curX, curY, 2.3, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.beginPath(); ctx.arc(w - 14, 18, 3.2, 0, Math.PI * 2); ctx.fillStyle = state.echoPaused ? '#f59e0b' : '#34d399'; ctx.fill();
    ctx.font = '700 10px monospace';
    ctx.fillStyle = state.echoPaused ? '#fbbf24' : 'rgba(134,239,172,0.88)';
    const spdTxt = state.echoPaused ? 'FROZEN' : (Number(state.echoSpeed || 1).toFixed(2).replace(/\.?0+$/, '') + 'x');
    ctx.fillText(rate + ' bpm · ' + spdTxt + ' · D ' + depthCm + 'cm · G ' + gain.toFixed(2), 10, h - 9);
    ctx.fillStyle = 'rgba(148,163,184,0.86)';
    ctx.fillText((ecgSpec ? stripLead + ' · ' : '') + (state.echoDoppler ? 'Doppler dir.' : state.echoHardWindow ? 'Hard window' : state.highlightRwma ? 'RWMA highlight' : 'Pure B-Mode'), w - 128, h - 9);
  }

  /* M-mode: one scan line through LV/MV swept over two beats, driven by the
   * same phase clock; cursor marks the current echo frame. Teaching trace,
   * not a measurement. */
  function drawMMode(canvas, model, tPhase, state, rate = 74) {
    if (!canvas) return;
    const w = 320, h = 110;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const meanExc = model.segStates.reduce((a, x) => a + Math.abs(x.motion === 'dyskinetic' ? -0.085 : x.motion === 'akinetic' ? 0.01 : x.motion === 'hypokinetic' ? 0.11 : x.motion === 'hyperkinetic' ? 0.34 : 0.25), 0) / Math.max(1, model.segStates.length);
    ctx.fillStyle = '#020407'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(148,197,225,0.14)'; ctx.lineWidth = 1;
    for (let gx = 0; gx <= w; gx += 32) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke(); }
    const trace = (key, color, width) => {
      ctx.beginPath();
      for (let i = 0; i <= 160; i++) {
        const u = tPhase - 1 + (i / 160) * 2;
        const y = mmodeSample(u, rate, meanExc)[key] * h;
        if (i === 0) ctx.moveTo(0, y); else ctx.lineTo((i / 160) * w, y);
      }
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    };
    trace('septum', 'rgba(226,242,255,0.92)', 1.8);
    trace('posterior', 'rgba(226,242,255,0.92)', 1.8);
    trace('leaflet', 'rgba(94,234,212,0.95)', 1.6);
    ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h);
    ctx.strokeStyle = 'rgba(251,191,36,0.8)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.font = '700 9px monospace'; ctx.fillStyle = 'rgba(190,242,255,0.9)';
    ctx.fillText('M-mode · LV/MV (teaching)', 8, 12);
    ctx.fillText('septum', 8, 42); ctx.fillText('MV leaflet', 8, 66); ctx.fillText('posterior', 8, 92);
  }

  /* Spectral Doppler shape: MV inflow E/A envelope above baseline and LVOT
   * ejection below it, swept over two beats on the same phase clock.
   * Illustrative shape only — this model has no velocity scale and the
   * drawing deliberately shows none. */
  function drawSpectralDoppler(canvas, model, tPhase, state, rate = 74) {
    if (!canvas) return;
    const w = 320, h = 110;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#020407'; ctx.fillRect(0, 0, w, h);
    const baseY = 62;
    ctx.strokeStyle = 'rgba(148,197,225,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, baseY); ctx.lineTo(w, baseY); ctx.stroke();
    ctx.strokeStyle = 'rgba(148,197,225,0.12)';
    for (let gx = 0; gx <= w; gx += 32) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke(); }
    const envelope = (key, sign, amp, fill, stroke) => {
      ctx.beginPath(); ctx.moveTo(0, baseY);
      for (let i = 0; i <= 200; i++) {
        const u = tPhase - 1 + (i / 200) * 2;
        const v = spectralDopplerSample(u, rate)[key];
        ctx.lineTo((i / 200) * w, baseY + sign * v * amp);
      }
      ctx.lineTo(w, baseY); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.strokeStyle = stroke; ctx.lineWidth = 1.6; ctx.stroke();
    };
    envelope('mv', -1, 46, 'rgba(239,68,68,0.30)', 'rgba(248,113,113,0.95)');
    envelope('lvot', 1, 34, 'rgba(59,130,246,0.30)', 'rgba(96,165,250,0.95)');
    // E/A peak labels at their phase positions in the current beat (centre)
    const f = spectralDopplerSample(tPhase, rate);
    ctx.font = '800 10px sans-serif'; ctx.fillStyle = 'rgba(254,202,202,0.95)';
    ctx.fillText(f.fusion > 0.55 ? 'E/A fused' : 'E   A', w / 2 + 26, 18);
    ctx.fillStyle = 'rgba(191,219,254,0.95)';
    ctx.fillText('LVOT', w / 2 + 8, h - 8);
    ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h);
    ctx.strokeStyle = 'rgba(251,191,36,0.8)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.font = '700 9px monospace'; ctx.fillStyle = 'rgba(190,242,255,0.9)';
    ctx.fillText('Spectral shape · MV inflow (illustrative — no velocity scale)', 8, 12);
  }

  /* ── 7. SVG Renderers: 12-Lead Paper & Interactive 17-Segment AHA Bull's-Eye ── */
  function ecgPaperPattern(id) {
    return '<defs><pattern id="' + id + '" width="15" height="15" patternUnits="userSpaceOnUse">' +
      '<path d="M3 0V15 M6 0V15 M9 0V15 M12 0V15 M0 3H15 M0 6H15 M0 9H15 M0 12H15" stroke="var(--cu-grid-minor, rgba(220,100,115,0.14))" stroke-width="0.45" fill="none"/>' +
      '<path d="M15 0H0V15" stroke="var(--cu-grid-major, rgba(220,100,115,0.28))" stroke-width="0.8" fill="none"/>' +
      '</pattern></defs>';
  }

  function buildLeadSvg(lead, ecgSpec, state) {
    // True calibrated 5 mm = 15x15 (200 ms = 15 px -> 0.075 px/ms; 0.5 mV = 15 px -> 1.0 mV = 30 px)
    const W = 240, H = 120, base = 60, uy = 30, pxPerMs = 0.075;
    const spec = ecgSpec.leads[lead];
    const hasCal = lead === 'I' || lead === 'II' || lead === 'III';
    const x0 = hasCal ? 27 : 0;
    const dur = Math.round((W - x0) / pxPerMs);
    const pat = ecgPaperPattern('cuGrid-' + lead) + '<rect width="' + W + '" height="' + H + '" fill="url(#cuGrid-' + lead + ')"/>';
    const calPath = hasCal
      ? '<path d="M4,60 L7,60 L7,30 L22,30 L22,60 L27,60" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="miter" opacity="0.88"/>'
      : '';
    let pathMain = '', pathBase = '';
    for (let t = 0; t <= dur; t += 4) {
      const x = x0 + t * pxPerMs;
      const y = base - leadWaveformSample(spec, t, ecgSpec, false) * uy;
      pathMain += (t === 0 ? 'M' : ' L') + x.toFixed(1) + ',' + y.toFixed(1);
      if (state.showCompare) {
        const yb = base - leadWaveformSample(spec, t, ecgSpec, true) * uy;
        pathBase += (t === 0 ? 'M' : ' L') + x.toFixed(1) + ',' + yb.toFixed(1);
      }
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + pat + calPath +
      (pathBase ? '<path d="' + pathBase + '" fill="none" stroke="#3b82f6" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.75"/>' : '') +
      '<path d="' + pathMain + '" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }

  function buildLeadZoomSvg(lead, ecgSpec, state = {}) {
    const W = 360, H = 112, base = 60, uy = 28;
    const spec = ecgSpec.leads[lead] || ecgSpec.leads.II;
    const qOnMs = ecgSpec.avDissociated ? 200 : ((ecgSpec.prMs || 160) + 40);
    const tStart = Math.max(0, qOnMs - 140), tEnd = qOnMs + 420;
    const pxPerMs = (W - 28) / Math.max(1, tEnd - tStart);
    const jMs = qOnMs + (ecgSpec.qrsMs || 90);
    const jX = 14 + (jMs - tStart) * pxPerMs;
    const jVal = leadWaveformSample(spec, jMs, ecgSpec, false);
    const jY = clamp(base - jVal * uy, 8, H - 10);
    const stMm = spec.stMm ?? 0;
    let d = '';
    for (let t = tStart; t <= tEnd; t += 3) {
      const x = 14 + (t - tStart) * pxPerMs;
      const y = clamp(base - leadWaveformSample(spec, t, ecgSpec, false) * uy, 6, H - 8);
      d += (t === tStart ? 'M' : ' L') + x.toFixed(1) + ',' + y.toFixed(1);
    }
    const isLbbb = state.conduction === 'lbbb';
    const sDepth = Math.abs(spec.sAmp || 0);
    const sgarRatio = isLbbb && sDepth >= 0.25 ? (Math.abs(spec.st || 0) / sDepth) : null;
    const jCol = stMm >= 1.0 ? '#ef4444' : stMm <= -0.8 ? '#3b82f6' : 'var(--accent, #34d399)';
    const pat = ecgPaperPattern('cuGrid-zoom-' + lead) + '<rect width="' + W + '" height="' + H + '" fill="url(#cuGrid-zoom-' + lead + ')"/>';
    return '<svg class="cu-lead-zoom-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Magnified ' + lead + ' J-point caliper">' +
      pat +
      '<line x1="12" y1="' + base + '" x2="' + (W - 12) + '" y2="' + base + '" stroke="currentColor" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="4 3"/>' +
      '<text x="16" y="' + (base - 4) + '" font-size="9" font-weight="700" fill="currentColor" opacity="0.72">TP 0 mV</text>' +
      '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<line x1="' + jX.toFixed(1) + '" y1="' + base + '" x2="' + jX.toFixed(1) + '" y2="' + jY.toFixed(1) + '" stroke="' + jCol + '" stroke-width="2"/>' +
      '<circle cx="' + jX.toFixed(1) + '" cy="' + jY.toFixed(1) + '" r="3.6" fill="' + jCol + '"/>' +
      '<text x="' + Math.min(W - 92, jX + 7).toFixed(1) + '" y="' + Math.max(14, Math.min(base - 6, jY - 5)).toFixed(1) + '" font-size="10" font-weight="800" fill="' + jCol + '">J ' + (stMm >= 0 ? '+' : '') + stMm + ' mm' + (sgarRatio !== null ? ' · ST/S ' + sgarRatio.toFixed(2) : '') + '</text>' +
      '</svg>';
  }

  function buildRhythmStripSvg(ecgSpec) {
    // 4x column width (960 px) so 5 mm = 15x15 paper grid matches 12-lead grid 1:1
    const W = 960, H = 90, base = 60, uy = 30, pxPerMs = 0.075, x0 = 36;
    const dur = Math.round((W - x0) / pxPerMs);
    const pat = ecgPaperPattern('cuGrid-rhythm') + '<rect width="' + W + '" height="' + H + '" fill="url(#cuGrid-rhythm)"/>';
    const calPath = '<path d="M8,60 L12,60 L12,30 L27,30 L27,60 L36,60" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="miter" opacity="0.88"/>';
    let d = '';
    const spec = ecgSpec.leads.II;
    for (let t = 0; t <= dur; t += 5) {
      const x = x0 + t * pxPerMs;
      d += (t === 0 ? 'M' : ' L') + x.toFixed(1) + ',' + (base - leadWaveformSample(spec, t, ecgSpec, false) * uy).toFixed(1);
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + pat + calPath +
      '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }

  function buildBullseyeSvg(model, state, highlightSegs = []) {
    const polar = (cx, cy, r, deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
    const arcWedge = (rIn, rOut, a0, a1) => {
      const [x1, y1] = polar(100, 100, rOut, a0), [x2, y2] = polar(100, 100, rOut, a1);
      const [x3, y3] = polar(100, 100, rIn, a1), [x4, y4] = polar(100, 100, rIn, a0);
      return `M${x1.toFixed(1)},${y1.toFixed(1)} A${rOut},${rOut} 0 0,1 ${x2.toFixed(1)},${y2.toFixed(1)} L${x3.toFixed(1)},${y3.toFixed(1)} A${rIn},${rIn} 0 0,0 ${x4.toFixed(1)},${y4.toFixed(1)} Z`;
    };
    const fillFor = (loss, motion) => {
      if (loss > 0.65) return state.reperfusion !== 'occluded' ? '#06b6d4' : (state.phase >= 0.78 ? '#64748b' : '#ef4444');
      if (loss > 0.22) return '#f59e0b';
      return motion === 'hyperkinetic' ? '#0f766e' : '#1b353c';
    };
    const radii = { basal: [56, 76], mid: [34, 55], apical: [14, 33], rv: [79, 90] };
    let shapes = '';
    for (const st of model.segStates) {
      const s = st.seg;
      const isSel = state.selectedSeg === s.id;
      const isLeadWall = highlightSegs.includes(s.id);
      const strokeCol = isSel ? '#5eead4' : isLeadWall ? '#fbbf24' : '#081519';
      const strokeW = isSel ? '2.4' : isLeadWall ? '2.1' : '1.15';
      if (s.ring === 'apex') {
        shapes += `<circle class="cu-seg-wedge" data-seg-inspect="${s.id}" cx="100" cy="100" r="13" fill="${fillFor(st.loss, st.motion)}" stroke="${strokeCol}" stroke-width="${strokeW}"><title>${esc(s.name)} · ${Math.round(st.loss * 100)}% loss (${st.motion})</title></circle><text x="100" y="103" text-anchor="middle" font-size="7.5" fill="#f8fafc" font-weight="700" pointer-events="none">17</text>`;
      } else {
        const [r0, r1] = radii[s.ring];
        const midA = (s.a0 + s.a1) / 2, [tx, ty] = polar(100, 100, (r0 + r1) / 2, midA);
        shapes += `<path class="cu-seg-wedge" data-seg-inspect="${s.id}" d="${arcWedge(r0, r1, s.a0, s.a1)}" fill="${fillFor(st.loss, st.motion)}" stroke="${strokeCol}" stroke-width="${strokeW}"><title>${esc(s.name)} · ${Math.round(st.loss * 100)}% loss (${st.motion})</title></path>` +
          (s.id <= 19 ? `<text x="${tx.toFixed(1)}" y="${(ty + 2.3).toFixed(1)}" text-anchor="middle" font-size="${s.id >= 18 ? '5.8' : '6.8'}" fill="#f8fafc" font-weight="700" pointer-events="none">${s.id}</text>` : '');
      }
    }
    return '<div class="cu-bullseye-wrap"><svg class="cu-bullseye-svg" viewBox="-12 -8 224 216" role="img" aria-label="Interactive AHA 17-segment LV and RV perfusion map — tap any segment to inspect supply">' + shapes +
      '<text x="100" y="3" text-anchor="middle" font-size="8.5" fill="currentColor" font-weight="800">ANT</text>' +
      '<text x="100" y="203" text-anchor="middle" font-size="8.5" fill="currentColor" font-weight="800">INF</text>' +
      '<text x="-3" y="103" text-anchor="middle" font-size="8.5" fill="currentColor" font-weight="800">RV</text>' +
      '<text x="197" y="103" text-anchor="middle" font-size="8.5" fill="currentColor" font-weight="800">LAT</text></svg><span class="cu-bullseye-cap">AHA 17-Seg · RV</span></div>';
  }

  function buildVectorCompassSvg(ecg, state) {
    const cx = 90, cy = 90, R = 58, LR = 75;
    const limbs = [
      { lead: 'I', deg: 0 },
      { lead: 'II', deg: 60 },
      { lead: 'aVF', deg: 90 },
      { lead: 'III', deg: 120 },
      { lead: 'aVR', deg: -150 },
      { lead: 'aVL', deg: -30 }
    ];
    const L = ecg.leads || {};
    const fx = (L.I && L.I.st) || 0;
    const fy = L.aVF ? (L.aVF.st / 0.8660254) : 0;
    const mag = Math.hypot(fx, fy);
    const deg = Math.round((Math.atan2(fy, fx) * 180) / Math.PI);
    const hasVec = mag >= 0.025;
    const len = clamp(mag * 195, 16, R - 4);
    const ux = mag > 1e-5 ? fx / mag : 1, uy = mag > 1e-5 ? fy / mag : 0;
    const tipX = cx + ux * len, tipY = cy + uy * len;
    const recX = cx - ux * Math.min(len * 0.72, R - 8), recY = cy - uy * Math.min(len * 0.72, R - 8);
    const antMax = Math.max(L.V1?.stMm || 0, L.V2?.stMm || 0, L.V3?.stMm || 0);
    const antMin = Math.min(L.V1?.stMm || 0, L.V2?.stMm || 0, L.V3?.stMm || 0);
    const postMax = Math.max(L.V7?.stMm || 0, L.V8?.stMm || 0, L.V9?.stMm || 0);
    const zTag = postMax >= 0.5 ? `Post +${postMax.toFixed(1)}` : (antMax >= 0.8 ? `Ant +${antMax.toFixed(1)}` : (antMin <= -0.8 ? `V1-3 ${antMin.toFixed(1)}` : 'Z-neutral'));

    const spokes = limbs.map(({ lead, deg: a }) => {
      const rad = (a * Math.PI) / 180;
      const x1 = cx + Math.cos(rad) * R, y1 = cy + Math.sin(rad) * R;
      const lx = cx + Math.cos(rad) * LR, ly = cy + Math.sin(rad) * LR;
      const stMm = L[lead] ? L[lead].stMm : 0;
      const isFoc = state.focusedLead === lead;
      const col = isFoc ? 'var(--accent)' : (stMm >= 1 ? 'var(--cu-ste)' : stMm <= -0.8 ? 'var(--cu-std)' : 'currentColor');
      return `<g class="cu-vec-hit" data-focus-lead="${lead}" tabindex="0" role="button" aria-label="Align 3D view with lead ${lead} (${a}°)">` +
        `<line x1="${cx}" y1="${cy}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${isFoc ? 'var(--accent)' : 'var(--cu-line)'}" stroke-width="${isFoc ? '1.8' : '1'}" stroke-dasharray="${isFoc ? '' : '2 2'}"/>` +
        `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="12" fill="transparent"/>` +
        `<text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="800" fill="${col}">${lead}</text></g>`;
    }).join('');

    const vecMarkup = hasVec
      ? `<line x1="${cx}" y1="${cy}" x2="${recX.toFixed(1)}" y2="${recY.toFixed(1)}" stroke="var(--cu-std)" stroke-width="1.6" stroke-dasharray="3 2.5" opacity="0.82"/>` +
        `<line x1="${cx}" y1="${cy}" x2="${tipX.toFixed(1)}" y2="${tipY.toFixed(1)}" stroke="var(--cu-ste)" stroke-width="2.8" stroke-linecap="round"/>` +
        `<circle cx="${tipX.toFixed(1)}" cy="${tipY.toFixed(1)}" r="3.4" fill="var(--cu-ste)"/>`
      : '<circle cx="90" cy="90" r="3" fill="var(--cu-muted)"/>';

    const axisLabel = hasVec ? `${deg >= 0 ? '+' : ''}${deg}° · ${zTag}` : `0° Isoelectric · ${zTag}`;
    return `<div class="cu-vec-wrap"><svg class="cu-vec-svg" viewBox="-4 -4 188 188" role="group" aria-label="Interactive Hexaxial ST Injury Vector Compass">` +
      `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="var(--cu-line)" stroke-width="1.2"/>` +
      `<circle cx="${cx}" cy="${cy}" r="28" fill="none" stroke="var(--cu-line)" stroke-width="0.7" opacity="0.6"/>` +
      spokes + vecMarkup + `<circle cx="${cx}" cy="${cy}" r="2.2" fill="currentColor"/>` +
      `</svg><span class="cu-vec-cap">${esc(axisLabel)}</span></div>`;
  }

  const STORAGE_KEY = 'em-cps-culprit-v1';
  function loadSavedMastery() {
    const empty = { level: 'resident', patientProfile: 'male40', stats: {}, bestStreak: 0, solvedCases: {}, courseAnswers: {} };
    try {
      if (typeof localStorage === 'undefined') return empty;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return empty;
      const parsed = JSON.parse(raw);
      return Object.assign(empty, parsed && typeof parsed === 'object' ? parsed : {});
    } catch (_) { return empty; }
  }
  function saveMasteryState(saved) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch (_) {}
  }

  /* ── 8. Main Controller & 5 Modes ── */
  function mount(host, opts = {}) {
    if (!host) return;
    const savedMastery = loadSavedMastery();
    const state = {
      mode: ['explore', 'course', 'cases', 'drill', 'challenge'].includes(opts.tab) ? opts.tab : 'explore',
      level: ['novice', 'resident', 'fellow'].includes(savedMastery.level) ? savedMastery.level : 'resident',
      patientProfile: PATIENT_PROFILES[savedMastery.patientProfile] ? savedMastery.patientProfile : 'male40',
      activeCam: 'ap',
      culprit: 'lad-prox',
      mimic: 'none',
      phase: 0.38,
      reperfusion: 'occluded', // occluded | rep-early | rep-late
      conduction: 'normal',    // normal | av-delay | av-complete | rbbb | lbbb | bifasc
      heartLayer: 'coronary',  // coronary | electrical | flow
      subendocardial: 0,
      deWinter: false,
      swirl: false,
      anatomy: { dominance: 'right', wraparound: true, ramus: false },
      rightTab: 'syndromes',   // syndromes | variants | mimics
      mobTab: 'heart',         // heart | ecg | map | library (mobile <= 760px focus switcher)
      mobOptsOpen: false,
      mobEvoOpen: false,
      mobStageOpen: false,
      mobAlertOpen: false,
      exploreFocus: ['heart-ecg', 'together', 'anatomy'].includes(opts.focus) ? opts.focus : 'heart-ecg', // heart-ecg | together | anatomy
      controlsOpen: false,
      summaryTab: 'clinical', // clinical | differential
      criteriaOpen: false,
      extraViewsOpen: false,
      hideDx: false,
      selfCall: null,
      quizScore: { ok: 0, total: 0 },
      serialSnap: null,
      serialNote: '',
      linkedEchoView: null,
      echoToolsOpen: false,
      pocusToolsOpen: false,
      pocusMultiOpen: false,
      activePreset: 'lad-prox',
      yaw: CAMS.ap.yaw,
      pitch: CAMS.ap.pitch,
      zoom: 1,
      spin: false,
      showVector: true,
      showAxes: false,
      xray: false,
      showConduction: false,
      showBloodFlow: false,
      showLabels: true,
      showStValues: true,
      showSupplemental: false,
      showCompare: false,
      ecgTheme: 'auto', // auto (Day 25mm/s Paper + Night Emerald Scope) | paper | scope
      scenFilter: '',
      predictMode: false,
      predictions: {},
      predictChecked: false,
      leadEye: null,
      focusedLead: null,
      selectedSeg: null,
      hoveredVessel: null,
      hoveredCond: null,
      hoveredNote: '',
      abComparePrev: null,
      playingEvolution: false,
      echoView: 'all', // all | PLAX | PSAX | A4C | A2C
      highlightRwma: true,
      showEchoLabels: true,
      togetherView: null, // null = scenario-appropriate window
      togetherLead: null, // null = largest |ST| lead
      togetherExpanded: false,
      echoGain: 1, echoDepth: 16, echoHardWindow: false, echoDoppler: false, echoMmode: false, echoSpectral: false, echoCompareNormal: false, echoIvcCollapse: 45,
      echoSpeed: 0.5,
      echoPaused: typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false,
      rateOverride: 60,
      courseAnswers: Object.assign({}, savedMastery.courseAnswers || {}),
      courseFocusId: null,
      shiftCaseIdx: 0,
      shiftMinutes: 0,
      shiftActions: { repeat: false, supp: false, echo: false, trop: false, asa: false, gtn: false, fluid: false, calc: false },
      shiftOutcome: null,
      solvedCases: Object.assign({}, savedMastery.solvedCases || {}),
      bestStreak: savedMastery.bestStreak || 0,
      drill: { deck: 'territory', mode: 'practice', explain: false, idx: 0, current: null, feedback: null, score: 0, total: 0, streak: 0, stats: Object.assign({}, savedMastery.stats || {}), sprintLeft: 60, sprintEnded: false, sprintScore: 0, sprintTotal: 0, sprintStreak: 0, running: false },
      challenge: { types: ['culprit', 'place', 'predict', 'sign'], qIdx: 0, questions: [], answers: [], done: false }
    };

    let raf = 0, alive = true, lastTime = performance.now(), echoPhase = 0, sprintAccum = 0, lastHitList = [];

    // Create ONE persistent WebGL 3D Heart + HUD viewport box preserved across re-renders
    const heartBox = document.createElement('div');
    heartBox.className = 'cu-canvas-box';
    const heartCanvas = document.createElement('canvas');
    heartCanvas.id = 'cuHeartCanvas';
    heartCanvas.className = 'cu-heart-canvas';
    heartCanvas.setAttribute('aria-label', 'Interactive 3D anatomical coronary heart — drag to orbit, tap an artery to occlude it');
    heartCanvas.setAttribute('role', 'img');
    const hudCanvas = document.createElement('canvas');
    hudCanvas.className = 'cu-heart-hud';
    hudCanvas.setAttribute('aria-hidden', 'true');
    heartBox.appendChild(heartCanvas);
    heartBox.appendChild(hudCanvas);
    const heartEngine = createCulpritHeartEngine(heartCanvas, hudCanvas);

    function getHeartViewData(modelOpt, ecgOpt) {
      if (state.mode === 'challenge' && !state.challenge.done) {
        const ch = state.challenge;
        const q = ch.questions[ch.qIdx];
        if (q && q.kind === 'place') {
          const ans = ch.answers[ch.qIdx];
          const submitted = !!(ans && ans.submitted);
          const pickedVessel = ans && ans.vessel ? ans.vessel : 'none';
          const stView = Object.assign(isolatedCaseState(q.target), {
            culprit: submitted ? q.target.culprit : pickedVessel,
            mimic: 'none',
            phase: 0.38,
            showVector: submitted,
            showLabels: true,
            showAxes: false,
            showConduction: false,
            showBloodFlow: false,
            heartLayer: state.xray ? 'flow' : 'coronary',
            xray: state.xray,
            yaw: state.yaw,
            pitch: state.pitch,
            zoom: state.zoom,
            hoveredVessel: state.hoveredVessel
          });
          const pm = computeModel(stView);
          return { st: stView, model: pm, ecg: ecgForState(stView, pm) };
        }
        if (q && q.kind === 'predict') {
          const ans = ch.answers[ch.qIdx];
          const submitted = !!(ans && ans.submitted);
          const stView = Object.assign(isolatedCaseState(q.target), {
            showVector: submitted,
            showLabels: true,
            showAxes: false,
            showConduction: false,
            showBloodFlow: false,
            heartLayer: state.xray ? 'flow' : 'coronary',
            xray: state.xray,
            yaw: state.yaw,
            pitch: state.pitch,
            zoom: state.zoom,
            hoveredVessel: state.hoveredVessel
          });
          const pm = computeModel(stView);
          return { st: stView, model: pm, ecg: ecgForState(stView, pm) };
        }
      }
      const m = modelOpt || computeModel(state);
      const ecg = (ecgOpt && typeof ecgOpt === 'object') ? ecgOpt : ecgForState(state, m);
      return { st: state, model: m, ecg };
    }

    function renderHeartStage(modelOpt, ecgOpt, flowDt = 0) {
      const { st, model, ecg } = getHeartViewData(modelOpt, ecgOpt);
      const cyc = computeCardiacCycleSnapshot(echoPhase, st, model, ecg);
      if (heartBox.offsetParent !== null || heartCanvas.clientWidth > 0) {
        if (heartEngine) heartEngine.draw(st, model, cyc, flowDt);
        else renderHeartCanvas(heartCanvas, st, model, lastHitList);
      }
      return cyc;
    }

    const syncStageNote = () => {
      const noteEl = host.querySelector('[data-cam-note]');
      if (!noteEl) return;
      noteEl.textContent = state.hoveredVessel
        ? 'Occlusion target: ' + (CULPRITS[state.hoveredVessel]?.short || state.hoveredVessel) + ' — click to occlude'
        : (state.hoveredNote || (effectiveLayer(state) === 'electrical'
          ? 'Tap SA, AV, RBB, LBB or LAF on the heart to simulate electrical blocks · Drag to rotate'
          : 'Tap any coronary artery to move occlusion · Switch layer above for ⚡ Electrical or X-Ray Flow'));
    };

    const setHeartLayer = layer => {
      state.heartLayer = ['coronary', 'electrical', 'flow'].includes(layer) ? layer : 'coronary';
      if (state.heartLayer === 'electrical') {
        state.showConduction = true; state.showBloodFlow = false; state.xray = false;
      } else if (state.heartLayer === 'flow') {
        state.showConduction = false; state.showBloodFlow = true; state.xray = true;
      } else {
        state.showConduction = false; state.showBloodFlow = false; state.xray = false;
      }
    };

    const setConductionMode = nextCond => {
      if (nextCond === 'av-complete') state.rateOverride = null;
      else if (state.conduction === 'av-complete' && state.rateOverride === null) state.rateOverride = 60;
      state.conduction = nextCond;
      if (nextCond !== 'normal') setHeartLayer('electrical');
      state.abComparePrev = null;
      renderAll();
    };

    // Bind pointer orbit, hover GPU picking, click vessel occlusion or conduction block, and wheel zoom ONCE
    let drag = null, lastHoverCheck = 0;
    heartCanvas.onpointerdown = ev => {
      drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, ox: ev.clientX, oy: ev.clientY, moved: false };
      try { heartCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
    };
    heartCanvas.onpointermove = ev => {
      if (drag && drag.id === ev.pointerId) {
        if (Math.hypot(ev.clientX - drag.ox, ev.clientY - drag.oy) > 4) drag.moved = true;
        if (drag.moved) {
          state.yaw += (ev.clientX - drag.x) * 0.014;
          state.pitch = clamp(state.pitch + (ev.clientY - drag.y) * 0.014, -1.35, 1.35);
          drag.x = ev.clientX; drag.y = ev.clientY;
          renderHeartStage();
        }
        return;
      }
      const now = performance.now();
      if (heartEngine && now - lastHoverCheck > 45) {
        lastHoverCheck = now;
        const r = heartCanvas.getBoundingClientRect();
        const lx = ev.clientX - r.left, ly = ev.clientY - r.top;
        const condHit = (!state.hideDx && state.mode !== 'challenge' && heartEngine.hitConductionAt) ? heartEngine.hitConductionAt(lx, ly) : null;
        const hit = condHit ? null : heartEngine.pickAt(lx, ly);
        const nextCond = condHit ? condHit.id : null;
        const nextHov = (hit && (hit !== 'ramus' || state.anatomy.ramus)) ? hit : null;
        const nextNote = condHit ? condHit.actionHint : (nextHov ? '' : (heartEngine.hitPhysiologyAt ? heartEngine.hitPhysiologyAt(lx, ly) : ''));
        const vesselChanged = nextHov !== state.hoveredVessel || nextCond !== state.hoveredCond;
        if (vesselChanged || nextNote !== state.hoveredNote) {
          state.hoveredVessel = nextHov;
          state.hoveredCond = nextCond;
          state.hoveredNote = nextNote;
          heartCanvas.style.cursor = (nextHov || nextCond) ? 'pointer' : (nextNote ? 'help' : 'grab');
          syncStageNote();
          if (vesselChanged) renderHeartStage();
        }
      }
    };
    heartCanvas.onpointerup = ev => {
      if (!drag || drag.id !== ev.pointerId) return;
      if (!drag.moved) {
        const r = heartCanvas.getBoundingClientRect(), px = ev.clientX - r.left, py = ev.clientY - r.top;
        if (!state.hideDx && state.mode !== 'challenge' && heartEngine && heartEngine.hitConductionAt) {
          const condHit = heartEngine.hitConductionAt(px, py);
          if (condHit) {
            let nextCond = 'normal';
            if (condHit.id === 'sa') nextCond = 'normal';
            else if (condHit.id === 'av') nextCond = state.conduction === 'av-delay' ? 'av-complete' : (state.conduction === 'av-complete' ? 'normal' : 'av-delay');
            else if (condHit.id === 'rbb') nextCond = state.conduction === 'rbbb' ? 'normal' : 'rbbb';
            else if (condHit.id === 'lbb') nextCond = state.conduction === 'lbbb' ? 'normal' : 'lbbb';
            else if (condHit.id === 'laf') nextCond = state.conduction === 'bifasc' ? 'normal' : 'bifasc';
            state.hoveredCond = null;
            drag = null;
            setConductionMode(nextCond);
            return;
          }
        }
        let picked = heartEngine ? heartEngine.pickAt(px, py, { generous: true }) : null;
        if (picked === 'ramus' && !state.anatomy.ramus) picked = null;
        if (!picked && !heartEngine) {
          let bestD = 18;
          for (const v of lastHitList) {
            for (let i = 0; i < v.pts.length - 1; i++) {
              const [ax, ay] = v.pts[i], [bx, by] = v.pts[i + 1], l2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
              const t = clamp(((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l2, 0, 1);
              const d = Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
              if (d < bestD) { bestD = d; picked = v.key; }
            }
          }
        }
        if (picked) {
          if (state.mode === 'challenge') {
            const ch = state.challenge;
            const q = ch.questions[ch.qIdx];
            if (!ch.done && q && q.kind === 'place') {
              const curAns = ch.answers[ch.qIdx] || { vessel: null, submitted: false };
              if (!curAns.submitted) {
                ch.answers[ch.qIdx] = { vessel: picked, submitted: false };
                renderAll();
              }
            }
            drag = null;
            return;
          }
          state.culprit = picked;
          state.mimic = 'none';
          state.activePreset = '';
          state.abComparePrev = null;
          setHeartLayer('coronary');
          renderAll();
        }
      }
      drag = null;
    };
    heartCanvas.onpointerleave = () => {
      const hadV = !!(state.hoveredVessel || state.hoveredCond);
      if (state.hoveredVessel || state.hoveredCond || state.hoveredNote) {
        state.hoveredVessel = null;
        state.hoveredCond = null;
        state.hoveredNote = '';
        heartCanvas.style.cursor = 'grab';
        syncStageNote();
        if (hadV) renderHeartStage();
      }
    };
    heartCanvas.addEventListener('wheel', ev => {
      ev.preventDefault();
      state.zoom = clamp(state.zoom - ev.deltaY * 0.001, 0.7, 1.65);
      renderHeartStage();
    }, { passive: false });

    function loadPresetCore(presetId) {
      const p = presetsById[presetId];
      if (!p) return false;
      state.activePreset = presetId;
      state.anatomy = { dominance: 'right', wraparound: true, ramus: false };
      state.patientProfile = 'male40';
      state.culprit = p.culprit || 'lad-prox';
      state.mimic = p.mimic || 'none';
      state.phase = p.phase !== undefined ? p.phase : 0.38;
      state.reperfusion = p.reperfusion || 'occluded';
      state.conduction = p.conduction || 'normal';
      state.subendocardial = p.subendocardial || 0;
      state.deWinter = !!p.deWinter;
      state.swirl = !!p.swirl;
      if (p.dominance) state.anatomy.dominance = p.dominance;
      if (p.wraparound !== undefined) state.anatomy.wraparound = p.wraparound;
      if (p.ramus !== undefined) state.anatomy.ramus = p.ramus;
      state.leadEye = null; state.focusedLead = null;
      return true;
    }

    function applyPreset(presetId) {
      if (!loadPresetCore(presetId)) return;
      state.abComparePrev = null;
      state.serialSnap = null;
      state.serialNote = '';
      state.selfCall = null;
      state.linkedEchoView = null;
      if (['lcx-prox', 'lcx-dist', 'om1', 'pda', 'rca-dist'].includes(state.culprit)) { state.yaw = 2.35; state.pitch = -0.04; state.activeCam = 'post'; }
      else if (['rca-prox', 'rv-branch', 'rca-mid'].includes(state.culprit)) { state.yaw = -1.15; state.pitch = 0.08; state.activeCam = 'rao'; }
      else { state.yaw = CAMS.ap.yaw; state.pitch = CAMS.ap.pitch; state.activeCam = 'ap'; }
      state.predictions = {}; state.predictChecked = false;
      renderAll();
    }

    function toggleABCompare() {
      const keepLead = state.focusedLead;
      if (state.abComparePrev) {
        const prev = state.abComparePrev;
        state.abComparePrev = null;
        Object.assign(state, prev, { anatomy: Object.assign({}, prev.anatomy) });
        if (keepLead) focusLeadEye(keepLead, { render: false });
        renderAll();
        return;
      }
      const lk = findLookalike(state);
      if (!lk || !presetsById[lk.targetId]) return;
      const snap = {
        culprit: state.culprit, mimic: state.mimic, phase: state.phase,
        reperfusion: state.reperfusion, conduction: state.conduction,
        subendocardial: state.subendocardial, deWinter: state.deWinter,
        swirl: state.swirl, activePreset: state.activePreset,
        rateOverride: state.rateOverride,
        label: state.mimic !== 'none' ? (presetsById[state.activePreset]?.name || state.mimic) : (CULPRITS[state.culprit]?.short || state.culprit),
        anatomy: Object.assign({}, state.anatomy)
      };
      if (loadPresetCore(lk.targetId)) {
        state.abComparePrev = snap;
        if (keepLead) focusLeadEye(keepLead, { render: false });
        renderAll();
      }
    }

    function flipABCompare() {
      if (!state.abComparePrev) return;
      const keepLead = state.focusedLead;
      const prev = state.abComparePrev;
      const curLabel = state.mimic !== 'none'
        ? (presetsById[state.activePreset]?.name || state.mimic)
        : (CULPRITS[state.culprit]?.short || state.culprit);
      const curSnap = {
        culprit: state.culprit, mimic: state.mimic, phase: state.phase,
        reperfusion: state.reperfusion, conduction: state.conduction,
        subendocardial: state.subendocardial, deWinter: state.deWinter,
        swirl: state.swirl, activePreset: state.activePreset,
        rateOverride: state.rateOverride,
        label: curLabel,
        anatomy: Object.assign({}, state.anatomy)
      };
      Object.assign(state, prev, { anatomy: Object.assign({}, prev.anatomy), abComparePrev: curSnap });
      if (keepLead) focusLeadEye(keepLead, { render: false });
      renderAll();
    }

    function stepProxDist(dir) {
      const cur = CULPRITS[state.culprit];
      if (!cur || cur.id === 'none') return;
      const chain = PROX_DIST_CHAINS[cur.vessel] || ['lad-prox', 'lad-mid', 'lad-dist'];
      const i = chain.indexOf(state.culprit);
      if (i < 0) return;
      const next = chain[clamp(i + dir, 0, chain.length - 1)];
      if (next !== state.culprit) { state.culprit = next; state.activePreset = ''; state.mimic = 'none'; renderAll(); }
    }

    function focusLeadEye(lead, opts = {}) {
      state.focusedLead = lead;
      const dir = CHEST_LEADS_VECTORS[lead] || ({ I: { x: 1, y: 0, z: 0 }, II: { x: 0.5, y: -0.866, z: 0 }, III: { x: -0.5, y: -0.866, z: 0 }, aVR: { x: -0.866, y: 0.5, z: 0 }, aVL: { x: 0.866, y: 0.5, z: 0 }, aVF: { x: 0, y: -1, z: 0 } }[lead]);
      if (dir) {
        state.yaw = Math.atan2(dir.x, dir.z);
        state.pitch = clamp(-Math.asin(clamp(dir.y, -0.95, 0.95)), -1.2, 1.2);
      }
      const m = computeModel(state), ecg = ecgForState(state, m), ld = ecg.leads[lead], val = ld.stMm;
      const tMm = +(ld.tAmp * 10).toFixed(1);
      const qrsPpMm = +Math.max(2, Math.abs((ld.rAmp - ld.sAmp) * 10)).toFixed(1);
      const tQrsRatio = +(Math.abs(tMm) / qrsPpMm).toFixed(2);
      const mirrors = LEAD_MIRRORS[lead] || [];
      state.leadEye = {
        lead, val, tMm, qrsPpMm, tQrsRatio, mirrors,
        text: val >= 0.5 ? 'The injured wall faces ' + lead + ', so it records ST elevation (+' + val + ' mm).'
          : val <= -0.5 ? lead + ' looks away from the injured wall and shows reciprocal ST depression (' + val + ' mm).'
          : lead + ' is roughly perpendicular to the net ST vector (near isoelectric ' + val + ' mm).'
      };
      if (opts.render !== false) renderAll();
    }

    function gradePredictions(ecg, preds = state.predictions) {
      const stdLeads = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
      let correct = 0;
      const detail = {};
      for (const l of stdLeads) {
        const mm = ecg.leads[l].stMm;
        const guess = (preds && preds[l]) || 'flat';
        const expected = mm >= 0.8 ? 'ste' : (mm <= -0.8 ? 'std' : 'flat');
        const borderline = Math.abs(mm) >= 0.4 && Math.abs(mm) < 1.0;
        const ok = guess === expected || (borderline && (guess === 'flat' || guess === (mm > 0 ? 'ste' : 'std')));
        if (ok) correct++;
        detail[l] = { mm, guess, expected, ok };
      }
      return { correct, total: 12, detail };
    }

    function getDrillPool(deck) {
      return deck === 'territory' ? PRESET_GROUPS[0].items.slice(0, 7).concat([{ id: 'none', name: 'No occlusion (pericarditis)', sub: 'Pericarditis mimic', culprit: 'none', mimic: 'pericarditis' }])
        : deck === 'signs' ? ['hyperacute-lad', 'dewinter', 'swirl', 'south-african', 'aslanger', 'wellens-a', 'lcx-prox', 'post-rep', 'lbbb-omi', 'subendo'].map(id => presetsById[id]).filter(Boolean)
        : deck === 'echo' ? PRESET_GROUPS[0].items.slice(0, 7)
        : ['lad-prox', 'rca-prox', 'pericarditis', 'earlyrep', 'lvh', 'hyperk', 'aneurysm', 'takotsubo'].map(id => presetsById[id]).filter(Boolean);
    }

    function makeDrillItem(deck, avoidId = null) {
      const pool = getDrillPool(deck);
      const stats = (state.drill && state.drill.stats) || {};
      const candidates = pool.length > 1 && avoidId ? pool.filter(p => p.id !== avoidId) : pool;
      let totalW = 0;
      const weights = candidates.map(p => {
        const s = stats[p.id];
        const w = !s || !s.n ? 3.2 : Math.max(0.6, (1.18 - s.ok / s.n) * 3.0);
        totalW += w;
        return w;
      });
      let r = Math.random() * totalW;
      let chosen = candidates[candidates.length - 1];
      for (let i = 0; i < candidates.length; i++) {
        r -= weights[i];
        if (r <= 0) { chosen = candidates[i]; break; }
      }
      return { chosen, pool };
    }


    function isChallengeAnswered(q, ans) {
      if (!q || ans === undefined || ans === null) return false;
      if (q.kind === 'place' || q.kind === 'predict') return !!ans.submitted;
      return typeof ans === 'string' && ans.length > 0;
    }

    function isChallengeCorrect(q, ans) {
      if (!isChallengeAnswered(q, ans)) return false;
      if (q.kind === 'place') return ans.vessel === q.target.culprit;
      if (q.kind === 'predict') return !!(ans.res && ans.res.correct >= 9);
      return ans === q.target.id;
    }

    const supportsNativeSwitch = typeof HTMLInputElement !== 'undefined' && 'switch' in HTMLInputElement.prototype;
    const switchCls = supportsNativeSwitch ? 'cu-switch' : 'cu-switch cu-switch-poly';

    function renderLeadCellHtml(l, ecg, opts = {}) {
      const showSt = opts.showSt !== false;
      const showCompare = !!opts.showCompare;
      const activeMirrors = opts.activeMirrors || [];
      const focusedLead = opts.focusedLead || null;
      const patientProfile = opts.patientProfile || state.patientProfile || 'male40';
      const interactive = opts.interactive !== false;
      const mm = ecg.leads[l].stMm;
      const isSupp = ['V4R', 'V7', 'V8', 'V9'].includes(l);
      const steThresh = isSupp ? 0.5 : (['V2', 'V3'].includes(l) ? (PATIENT_PROFILES[patientProfile]?.v23Mm || 2.0) : 1.0);
      const stdThresh = isSupp ? -0.5 : -0.8;
      const badgeCls = showSt ? (mm >= steThresh ? 'is-ste' : mm <= stdThresh ? 'is-std' : '') : '';
      const showVal = showSt && (mm >= steThresh || mm <= stdThresh || Math.abs(mm) >= 0.4);
      const deltaTxt = showVal ? `${mm > 0 ? '+' : ''}${mm} mm` : '';
      const mirCls = activeMirrors.includes(l) ? ' is-mirror' : '';
      const echoLinkCls = (opts.echoLinkedLeads || []).includes(l) ? ' is-echo-linked' : '';
      const head = `<span class="cu-lead-head"><span class="cu-lead-pill">${esc(l)}</span>${deltaTxt ? `<span class="cu-lead-delta ${badgeCls}">${esc(deltaTxt)}</span>` : ''}</span>`;
      const svg = buildLeadSvg(l, ecg, { showCompare });
      return interactive
        ? `<button type="button" class="cu-lead-cell${mirCls}${echoLinkCls}" data-focus-lead="${l}" aria-pressed="${focusedLead === l}">${head}${svg}</button>`
        : `<div class="cu-lead-cell${echoLinkCls}">${head}${svg}</div>`;
    }

    const isolatedCaseState = spec => ({
      culprit: spec.culprit || 'lad-prox',
      mimic: spec.mimic || 'none',
      phase: spec.phase !== undefined ? spec.phase : 0.38,
      reperfusion: spec.reperfusion || 'occluded',
      conduction: spec.conduction || 'normal',
      subendocardial: spec.subendocardial || 0,
      deWinter: !!spec.deWinter,
      swirl: !!spec.swirl,
      highlightRwma: state.highlightRwma,
      showEchoLabels: state.showEchoLabels,
      echoGain: state.echoGain, echoDepth: state.echoDepth,
      echoHardWindow: state.echoHardWindow, echoDoppler: state.echoDoppler,
      anatomy: {
        dominance: spec.dominance || 'right',
        wraparound: spec.wraparound !== undefined ? spec.wraparound : true,
        ramus: !!spec.ramus
      },
      rateOverride: spec.rateOverride !== undefined ? spec.rateOverride : null
    });

    function buildDiffMatrixHtml(model, ecg, lookalike) {
      const altPreset = presetsById[lookalike?.targetId];
      if (!altPreset) return '';
      const altSt = isolatedCaseState(altPreset);
      const altM = computeModel(altSt);
      const altEcg = ecgForState(altSt, altM);
      const defCnt = m => m.segStates.filter(s => ['akinetic', 'dyskinetic', 'hypokinetic'].includes(s.motion)).length;
      const curDef = defCnt(model), altDef = defCnt(altM);
      const rows = [
        ['STE', ecg.ste.join(', ') || 'None', altEcg.ste.join(', ') || 'None'],
        ['STD', ecg.std.join(', ') || 'None', altEcg.std.join(', ') || 'None'],
        ['TTE', `${model.lvef}% (${curDef ? curDef + ' deficit' : 'Intact'})`, `${altM.lvef}% (${altDef ? altDef + ' deficit' : 'Intact'})`]
      ];
      return `<div class="cu-diff-table" aria-label="Head-to-head pattern vs differential">${rows.map(([k, a, b]) =>
        `<div class="cu-diff-row"><span>${esc(k)}</span><strong>${esc(a)}</strong><span>vs</span><span>${esc(b)}</span></div>`
      ).join('')}</div>`;
    }

    function computeExploreContext(model, ecg) {
      const narKey = (state.activePreset && NARRATIVES[state.activePreset]) ? state.activePreset
        : (state.mimic !== 'none' && NARRATIVES[state.mimic]) ? state.mimic
        : (state.subendocardial >= 0.6 && state.culprit === 'none') ? 'subendo'
        : (state.deWinter && NARRATIVES.dewinter) ? 'dewinter'
        : (state.swirl && NARRATIVES.swirl) ? 'swirl'
        : state.culprit;
      const nar = NARRATIVES[narKey] || { summary: 'No pattern notes yet for this configuration.', pearls: [] };
      const phaseName = state.mimic !== 'none' ? ('Mimic · ' + state.mimic.toUpperCase())
        : state.reperfusion === 'rep-early' ? 'Reperfused · early (Wellens A)'
        : state.reperfusion === 'rep-late' ? 'Reperfused · late (Wellens B)'
        : state.phase < 0.20 ? 'Hyperacute phase' : state.phase < 0.55 ? 'Acute phase' : state.phase < 0.80 ? 'Evolving phase' : 'Completed infarct';
      const alertInfo = evaluateClinicalAlert(state, model, ecg);
      const omiMath = computeOmiMetrics(ecg, state);
      const lookalike = findLookalike(state);
      const salvage = computeSalvageInfo(state, model);
      const traineeLens = getTraineeLens(state.level, state, model, ecg, alertInfo, omiMath);
      return { nar, phaseName, alertInfo, omiMath, lookalike, salvage, traineeLens };
    }

    function renderTimeLabelsHtml() {
      return [['hyper', 0.12, '1 · Hyperacute', '0–30 min'], ['acute', 0.38, '2 · Acute', '1–3 h'], ['evol', 0.68, '3 · Evolving', '6–12 h'], ['comp', 0.90, '4 · Established', '1–3 d']]
        .map(([, v, t, sub], i) => `<button type="button" class="cu-time-step ${(i === 0 && state.phase < 0.2) || (i === 1 && state.phase >= 0.2 && state.phase < 0.55) || (i === 2 && state.phase >= 0.55 && state.phase < 0.8) || (i === 3 && state.phase >= 0.8) ? 'is-active' : ''}" data-phase-jump="${v}"><strong>${t}</strong>${sub}</button>`)
        .join('');
    }

    function renderSalvageHtml(model, salvage) {
      if (state.mimic !== 'none' || model.occ.size === 0) return '';
      return `<div class="cu-salvage-inline">
        ${salvage.pct !== null ? `<div class="cu-salvage-track" aria-hidden="true"><div class="cu-salvage-fill" style="width:${salvage.pct}%;background:${salvage.color}"></div></div>` : ''}
        <span><strong>${esc(salvage.label)}</strong></span>
      </div>`;
    }

    function renderRwmaHtml(model) {
      const groups = ['akinetic', 'dyskinetic', 'hypokinetic', 'hyperkinetic']
        .map(g => ({ g, names: model.segStates.filter(s => s.motion === g).map(s => s.seg.name) }))
        .filter(x => x.names.length > 0);
      if (!groups.length) {
        return '<span class="cu-meta">Normal vigorous global systolic thickening across all 17 LV segments and RV free wall.</span>';
      }
      const pills = groups.map(({ g, names }) => `<span class="cu-rwma-pill cu-rwma-${g}">${names.length} ${g}</span>`).join('');
      const rows = groups.map(({ g, names }) => `<div class="cu-rwma-row"><span class="cu-rwma-tag cu-rwma-${g}">${g}</span><span>${esc(g === 'hyperkinetic' && names.length > 4 ? 'Remote non-ischemic segments compensate' : names.join(', '))}</span></div>`).join('');
      return `<details class="cu-rwma-details"><summary class="cu-rwma-summary"><div class="cu-rwma-pills">${pills}</div><span class="cu-rwma-more">17-segment detail ▾</span></summary><div class="cu-rwma-lists">${rows}</div></details>`;
    }

    function renderEcgBodyHtml(model, ecg, ctx) {
      const leadOrder = ['I', 'aVR', 'V1', 'V4', 'II', 'aVL', 'V2', 'V5', 'III', 'aVF', 'V3', 'V6'];
      const predGrade = state.predictMode ? gradePredictions(ecg) : null;
      const activeMirrors = state.focusedLead ? (LEAD_MIRRORS[state.focusedLead] || []) : [];
      const { alertInfo, omiMath } = ctx;
      const isEquiv = alertInfo.cssClass === 'is-trap' && model.occ.size > 0 && state.reperfusion === 'occluded';
      const isSec = state.mimic === 'none' && model.occ.size === 0 && state.subendocardial >= 0.45;
      const legacyCol = alertInfo.cssClass === 'is-stemi' ? 'is-hit' : '';
      const legacyTxt = alertInfo.cssClass === 'is-stemi' ? 'Met (Contiguous STE)' : (state.mimic !== 'none' ? 'False-Pos Risk' : 'MISSED (False Neg)');
      const udmiCol = (alertInfo.cssClass === 'is-stemi' || isEquiv || alertInfo.cssClass === 'is-rep') ? 'is-hit' : (isSec ? 'is-warn' : '');
      const udmiTxt = udmiBadgeLabel(alertInfo, ecg, model, state);
      const hasRwma = model.segStates.some(s => ['akinetic', 'dyskinetic', 'hypokinetic'].includes(s.motion));
      const pocusTxt = state.mimic === 'takotsubo' ? 'Global Apical Balloon' : hasRwma ? `Focal Deficit (${model.lvef}%)` : `Preserved (${model.lvef}%)`;

      const echoCorr = state.linkedEchoView ? echoWindowCorrelation(state.linkedEchoView, model, ecg, { hideDx: state.hideDx }) : null;
      const echoLinkedLeads = echoCorr ? echoCorr.leads : [];
      const condTag = state.conduction === 'normal' ? ''
        : (state.conduction === 'av-delay' ? 'AV DELAY' : state.conduction === 'av-complete' ? '3° CHB' : state.conduction === 'bifasc' ? 'RBBB+LAFB' : state.conduction.toUpperCase());
      const modBadges = [
        condTag ? `<span class="cu-active-mod">${esc(condTag)}</span>` : '',
        state.patientProfile !== 'male40' ? `<span class="cu-active-mod">${esc(PATIENT_PROFILES[state.patientProfile]?.label || '')} ≥${PATIENT_PROFILES[state.patientProfile]?.v23Mm || 2}</span>` : '',
        ecg.terminalQrsDistortion ? '<strong style="color:var(--cu-ste)">Terminal QRS distortion (V2–V3)</strong>' : ''
      ].filter(Boolean).join('');

      const curLabel = state.mimic !== 'none'
        ? (presetsById[state.activePreset]?.name || state.mimic)
        : (CULPRITS[state.culprit]?.short || 'Baseline');
      const abBarHtml = (state.abComparePrev && !state.hideDx)
        ? `<div class="cu-ab-bar" role="region" aria-label="Head-to-head mimic comparison">
            <span>Comparing: <strong>${esc(curLabel)}</strong> vs <span>${esc(state.abComparePrev.label)}</span></span>
            <div class="cu-ab-actions">
              <button type="button" class="cu-btn cu-primary" data-action="ab-flip">Flip A ↔ B</button>
              <button type="button" class="cu-btn" data-action="ab-compare">Exit</button>
            </div>
          </div>`
        : '';
      const zoomLead = state.leadEye?.lead;
      const zoomCardHtml = zoomLead && ecg.leads[zoomLead]
        ? `<div class="cu-lead-zoom-card" role="region" aria-label="Magnified ${esc(zoomLead)} J-point caliper">
            <div class="cu-lead-zoom-head">
              <strong>Lead ${esc(zoomLead)} Caliper</strong>
              <span class="cu-mono-meta">J ${ecg.leads[zoomLead].stMm >= 0 ? '+' : ''}${ecg.leads[zoomLead].stMm} mm · QRS ${ecg.qrsMs} ms${activeMirrors.length ? ' · Mirror: ' + esc(activeMirrors.join(', ')) : ''}</span>
              <button type="button" class="cu-chip is-compact" data-action="close-lead-eye">Close</button>
            </div>
            <div class="cu-ecg-paper-wrap ${state.ecgTheme === 'paper' ? 'is-paper' : (state.ecgTheme === 'scope' ? 'is-scope' : 'is-auto')}">${buildLeadZoomSvg(zoomLead, ecg, state)}</div>
          </div>`
        : '';

      return `${abBarHtml}${state.predictMode ? `<div class="cu-predict-box">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><strong>Blind Interpretation · Score ST Polarity First</strong><span class="cu-meta">${state.predictChecked ? `${predGrade.correct} / 12 leads match (borderline 0.4–1.0 mm accepts either)` : 'Cycle each lead: Flat — → ▲ STE → ▼ STD'}</span></div>
          <div class="cu-predict-grid">${leadOrder.map(l => {
            const cur = state.predictions[l] || 'flat';
            const stCls = cur === 'ste' ? 'p-ste' : cur === 'std' ? 'p-std' : '';
            const resCls = state.predictChecked ? (predGrade.detail[l].ok ? 'p-ok' : 'p-miss') : '';
            return `<button type="button" class="cu-pred-btn ${stCls} ${resCls}" data-pred-lead="${l}"><strong>${l}</strong><span>${cur === 'ste' ? 'STE ▲' : cur === 'std' ? 'STD ▼' : 'Flat —'}</span>${state.predictChecked ? `<small>${ecg.leads[l].stMm >= 0 ? '+' : ''}${ecg.leads[l].stMm} mm</small>` : ''}</button>`;
          }).join('')}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="cu-btn cu-primary" data-action="check-predict">Unmask &amp; score 12-lead</button><button type="button" class="cu-btn" data-action="clear-predict">Reset</button></div>
        </div>` : ''}
        <div class="cu-ecg-paper-wrap ${state.ecgTheme === 'paper' ? 'is-paper' : (state.ecgTheme === 'scope' ? 'is-scope' : 'is-auto')}" ${state.predictMode && !state.predictChecked ? 'hidden' : ''}>
          <div class="cu-ecg-grid">${leadOrder.map(l => renderLeadCellHtml(l, ecg, { showSt: state.showStValues, showCompare: state.showCompare, activeMirrors, focusedLead: state.focusedLead, echoLinkedLeads })).join('')}</div>
          <div class="cu-rhythm-cell"><button type="button" class="cu-lead-cell${echoLinkedLeads.includes('II') ? ' is-echo-linked' : ''}" style="width:100%" data-focus-lead="II"><span class="cu-lead-head"><span class="cu-lead-pill">II · rhythm strip</span></span>${buildRhythmStripSvg(ecg)}</button></div>
          ${state.showSupplemental ? `<div class="cu-supp-row">${['V4R', 'V7', 'V8', 'V9'].map(l => renderLeadCellHtml(l, ecg, { showSt: state.showStValues, showCompare: state.showCompare, activeMirrors, focusedLead: state.focusedLead, echoLinkedLeads })).join('')}</div>` : ''}
        </div>
        ${zoomCardHtml}
        <div class="cu-ecg-foot">
          ${state.serialSnap && state.serialNote ? `<span class="cu-serial-note">${esc(state.serialNote)}</span>` : '<span>Tap any lead to zoom J-point caliper &amp; align 3D view.</span>'}
          ${modBadges ? `<div class="cu-active-mods">${modBadges}</div>` : ''}
        </div>
        ${state.hideDx ? '' : `<details class="cu-criteria-drawer" data-studio-drawer="criteria"${state.criteriaOpen || isEquiv || omiMath.sgarbossaMet ? ' open' : ''}>
          <summary class="cu-criteria-sum">
            <span>Criteria &amp; POCUS Correlation</span>
            <span class="cu-criteria-hint">${esc(udmiTxt)} · ${esc(pocusTxt)} ▾</span>
          </summary>
          <div class="cu-ecg-criteria">
            <div class="cu-guideline-strip" aria-label="Guideline comparison matrix">
              <div class="cu-verdict-chip ${legacyCol}"><strong>Legacy 2-Lead Cutoff</strong><span>${esc(legacyTxt)}</span></div>
              <div class="cu-verdict-chip ${udmiCol}"><strong>2025 ACS / Fifth UDMI (2026)</strong><span>${esc(udmiTxt)}</span></div>
              <div class="cu-verdict-chip ${hasRwma ? 'is-warn' : ''}"><strong>Bedside POCUS Correlation</strong><span>${esc(pocusTxt)}</span></div>
            </div>
            ${(omiMath.maxPost >= 0.3 || omiMath.sgarbossa !== null) ? `<div class="cu-omi-math" aria-label="High-stakes bedside criteria">
              ${omiMath.maxPost >= 0.3 ? `<span class="cu-math-chip" style="border-color:var(--cu-ste);color:var(--cu-ste)">Posterior V7–V9: +${omiMath.maxPost} mm</span>` : ''}
              ${omiMath.sgarbossa !== null ? `<span class="cu-math-chip" style="border-color:${omiMath.sgarbossaMet ? 'var(--cu-ste)' : 'var(--cu-line)'};color:${omiMath.sgarbossaMet ? 'var(--cu-ste)' : 'inherit'}">Modified Sgarbossa: ${omiMath.sgarbossaMet ? 'POSITIVE' : 'Negative'} (${omiMath.sgarbossa})</span>` : ''}
            </div>` : ''}
          </div>
        </details>`}`;
    }

    function renderTriageBannerHtml(model, ecg, ctx) {
      const scoreChip = state.quizScore.total > 0
        ? `<span class="cu-quiz-streak" aria-label="Shift quiz streak">${state.quizScore.ok}/${state.quizScore.total} ✓</span>`
        : '';
      if (state.hideDx) {
        return `<div class="cu-triage-banner is-compact is-quiz" aria-live="polite">
          <div class="cu-alert-head">
            <span class="cu-alert-pill">YOUR ED CALL</span>
            <div class="cu-self-call-group" role="group" aria-label="Choose your emergency management call">
              <button type="button" class="cu-btn cu-call-cath" data-self-call="cath">Cath Lab Now</button>
              <button type="button" class="cu-btn" data-self-call="serial">Serial / Urgent</button>
              <button type="button" class="cu-btn" data-self-call="mimic">Non-OMI / Mimic</button>
            </div>
            ${scoreChip}
            <span class="cu-sim-preset">Simulation preset</span>
          </div>
        </div>`;
      }
      const { alertInfo } = ctx;
      const safetyFlag = criticalSafetyFlag(state, model, ecg, alertInfo);
      const safetyHtml = safetyFlag ? `<span class="cu-safety-flag is-${safetyFlag.tone}">${esc(safetyFlag.label)}</span>` : '';
      const scBadge = state.selfCall ? `<span class="cu-self-verdict ${state.selfCall.ok ? 'is-ok' : 'is-miss'}">${state.selfCall.ok ? '✓ Right call' : 'Review call'} · ${state.quizScore.ok}/${state.quizScore.total}</span><button type="button" class="cu-btn cu-primary cu-next-quiz-btn" data-action="next-unknown-case">Next Unknown Case →</button>` : '';
      return `<div class="cu-triage-banner is-compact ${alertInfo.cssClass}" aria-live="polite">
          <div class="cu-alert-head">${scBadge}<span class="cu-alert-pill">${esc(alertInfo.stemiLabel)}</span><strong class="cu-alert-title">${esc(alertInfo.stemiTitle)}</strong>${safetyHtml}<span class="cu-mono-meta" data-triage-rate-meta>LVEF ${model.lvef}%</span><span class="cu-sim-preset">Simulation preset</span></div>
        </div>`;
    }

    function renderLesionDockHtml(model) {
      const locked = state.hideDx || state.culprit === 'none' || state.mimic !== 'none';
      const shortTitle = state.hideDx
        ? 'Culprit masked · read ECG & Echo'
        : state.mimic !== 'none'
          ? (presetsById[state.activePreset]?.name || state.mimic)
          : state.culprit === 'none'
            ? 'Patent vessels · tap any trunk or 3D artery to occlude'
            : (CULPRITS[state.culprit]?.label || CULPRITS[state.culprit]?.short || 'Lesion');
      const linkNote = (!state.hideDx && state.mimic === 'none' && state.culprit !== 'none')
        ? territoryConductionLink(state.culprit, state.anatomy)
        : '';
      const chain = (!state.hideDx && state.mimic === 'none') ? arteryChainFor(state.culprit, state.anatomy) : { trunk: 'none', steps: [] };
      const curVessel = state.mimic === 'none' ? (CULPRITS[state.culprit]?.vessel || 'none') : 'none';
      const activeTrunk = state.mimic !== 'none' ? 'none'
        : (curVessel === 'lm' ? 'lm'
          : (['lad', 'd1', 's1', 'ramus'].includes(curVessel) ? 'lad'
            : (['lcx', 'om1'].includes(curVessel) ? 'lcx'
              : (['rca', 'rv', 'pda'].includes(curVessel) ? 'rca' : 'none'))));
      const trunks = [['lm', 'LM', 'lm'], ['lad', 'LAD', 'lad-prox'], ['lcx', 'LCx', 'lcx-prox'], ['rca', 'RCA', 'rca-prox'], ['none', 'Patent', 'none']];
      const trunkPills = state.hideDx
        ? '<button type="button" data-action="toggle-hide-dx" aria-label="Reveal diagnosis">Reveal</button>'
        : trunks.map(([tk, lbl, targetId]) =>
          `<button type="button" class="cu-trunk-btn" data-artery-trunk="${targetId}" aria-pressed="${activeTrunk === tk}">${lbl}</button>`
        ).join('');
      const activeIdx = chain.steps.indexOf(state.culprit);
      const chainHtml = chain.steps.length
        ? `<div class="cu-chain-rail" role="group" aria-label="Coronary occlusion site along ${esc(chain.trunk.toUpperCase())}">
            <button type="button" class="cu-chain-step" data-step="-1" aria-label="Shift occlusion proximally" title="Move occlusion proximally" ${locked ? 'disabled' : ''}>◀</button>
            <div class="cu-chain-nodes">${chain.steps.map((id, i) => {
              const isCur = id === state.culprit;
              const isDown = !isCur && (activeIdx >= 0 && i > activeIdx && !['s1', 'd1', 'ramus', 'om1', 'rv-branch'].includes(id));
              const cls = ['cu-chain-node', isCur ? 'is-active' : '', isDown ? 'is-downstream' : ''].filter(Boolean).join(' ');
              return `<button type="button" class="${cls}" data-pick-culprit="${id}" aria-pressed="${isCur}" title="${esc(CULPRITS[id]?.label || id)}">${esc(CULPRITS[id]?.tag || id)}</button>`;
            }).join('<span class="cu-chain-sep" aria-hidden="true">›</span>')}</div>
            <button type="button" class="cu-chain-step" data-step="1" aria-label="Shift occlusion distally" title="Move occlusion distally" ${locked ? 'disabled' : ''}>▶</button>
          </div>`
        : '';
      return `<div class="cu-lesion-dock is-slim is-interactive">
        <div class="cu-lesion-top">
          <div class="cu-clot-info is-inline">
            <span class="cu-clot-dot-ring ${locked ? 'is-clear' : ''}" aria-hidden="true"></span>
            <div class="cu-clot-txt">
              <span class="cu-clot-name">${esc(shortTitle)}</span>
              ${linkNote ? `<span class="cu-lesion-sub">${esc(linkNote)}</span>` : ''}
            </div>
          </div>
          <div class="cu-trunk-pills" role="group" aria-label="Quick coronary trunk selector">${trunkPills}</div>
        </div>
        ${chainHtml}
      </div>`;
    }

    function renderConductionDockHtml(model, ecg) {
      const sum = conductionClinicalSummary(state, model, ecg);
      const masked = !!state.hideDx;
      const cueText = masked
        ? `${ecg.avDissociated ? 'AV Dissoc.' : 'PR ' + ecg.prMs + ' ms'} · QRS ${ecg.qrsMs} ms · Tap any conduction defect to inspect waveform`
        : sum.cue;
      const badgeTxt = masked
        ? (state.conduction === 'normal' ? `Sinus · PR ${ecg.prMs} · QRS ${ecg.qrsMs}` : sum.statusLabel)
        : sum.statusLabel;
      const opts = [
        ['normal', 'Normal'],
        ['av-delay', 'AV Delay'],
        ['av-complete', '3° CHB'],
        ['rbbb', 'RBBB'],
        ['lbbb', 'LBBB'],
        ['bifasc', 'Bifasc']
      ];
      return `<div class="cu-elec-dock" role="region" aria-label="Cardiac electrical conduction site selector">
        <div class="cu-elec-top">
          <span class="cu-elec-title">⚡ Conduction</span>
          <div class="cu-seg-track is-compact" role="group" aria-label="Electrical block sites">${opts.map(([k, lbl]) => {
            const active = state.conduction === k;
            const autoAv = k === 'av-delay' && !active && ecg.prMs >= 210 && state.conduction !== 'av-complete';
            const cls = ['cu-seg-btn', autoAv ? 'is-auto-delay' : ''].filter(Boolean).join(' ');
            return `<button type="button" class="${cls}" data-cond="${k}" aria-pressed="${active}">${lbl}</button>`;
          }).join('')}</div>
        </div>
        <div class="cu-elec-meta-row">
          <span class="cu-elec-badge is-${sum.badgeTone}">${esc(badgeTxt)}</span>
          <p class="cu-elec-cue">${esc(cueText)}</p>
        </div>
      </div>`;
    }

    function renderInspectorHtml(model, ecg, ctx) {
      if (state.hideDx) {
        return `<div class="cu-quiz-summary-mask">
          <div>
            <strong>Diagnosis, criteria &amp; ED pharmacology hidden</strong>
            <p class="cu-ctrl-help" style="margin:4px 0 0">Read the 12-Lead ECG and Bedside Echo first, choose your ED call above, or reveal the answer.</p>
          </div>
          <button type="button" class="cu-btn cu-primary" data-action="toggle-hide-dx">Reveal Dx</button>
        </div>`;
      }
      const { nar, phaseName, alertInfo, lookalike } = ctx;
      const isIschemicView = state.mimic === 'none';
      const tab = state.summaryTab === 'differential' ? 'differential' : 'clinical';
      const tabBar = `<div class="cu-summary-bar">
        <div class="cu-seg-track cu-summary-tabs" role="tablist" aria-label="Emergency bedside summary tabs">
          ${[['clinical', 'EM Action & Safety'], ['differential', 'Differential A/B & Pearls']].map(([k, lbl]) => `<button type="button" class="cu-seg-btn" role="tab" data-summary-tab="${k}" aria-pressed="${tab === k}" aria-selected="${tab === k}">${lbl}</button>`).join('')}
        </div>
        <div class="cu-risk-chips">
          ${(!state.abComparePrev && lookalike?.targetId) ? `<button type="button" class="cu-btn" data-action="ab-compare">A/B vs ${esc(lookalike.title)} →</button>` : ''}
          <span class="cu-kicker" style="margin:0">${esc(phaseName)}</span>
          ${isIschemicView && model.territories.length ? model.territories.map(t => `<span class="cu-risk-chip">${esc(t.region)} ${t.pct}%</span>`).join('') : ''}
        </div>
      </div>`;

      if (tab === 'differential') {
        return `${tabBar}
          <div class="cu-summary-panel cu-diff-panel">
            <div class="cu-lookalike-box">
              <div class="cu-lookalike-head">
                <strong style="font-size:.84rem">#1 Differential: ${esc(lookalike.title)}</strong>
                <button type="button" class="cu-btn" data-action="ab-compare" aria-pressed="${!!state.abComparePrev}">${state.abComparePrev ? '↩ Return to ' + esc(state.abComparePrev.label) : 'A/B Compare →'}</button>
              </div>
              ${buildDiffMatrixHtml(model, ecg, lookalike)}
              <p class="cu-ctrl-help">${esc(lookalike.cue)}</p>
            </div>
            ${(nar.pearls && nar.pearls.length) ? `<div class="cu-pearl-list">${nar.pearls.map(([t, b]) => `<details class="cu-pearl"><summary>${esc(t)}</summary><p>${esc(b)}</p></details>`).join('')}</div>` : ''}
          </div>`;
      }

      return `${tabBar}
        <div class="cu-summary-panel cu-clinical-grid">
          <div class="cu-clinical-copy">
            <p class="cu-narrative-callout">${esc(nar.summary)}</p>
            <p class="cu-ctrl-help">${esc(alertInfo.stemiDetail)}</p>
          </div>
          <div class="cu-clinical-side">
            <div class="cu-drug-block">
              <span class="cu-rep-label">ED Pharmacology &amp; Safety</span>
              <div class="cu-drug-tags">${alertInfo.drugs.map(d => `<span class="cu-drug-tag ${d.warn ? 'is-warn' : ''}">${esc(d.label)}</span>`).join('')}</div>
            </div>
            ${nar.emLinks ? `<div class="cu-em-links">${nar.emLinks.map(([h, l]) => `<a href="${h}">${esc(l)} →</a>`).join('')}</div>` : ''}
          </div>
        </div>`;
    }

  function formatCycleMetrics(cyc) {
    const condTag = cyc.cond === 'lbbb' ? 'LBBB · QRS ' + cyc.qrsMs
      : (cyc.cond === 'rbbb' || cyc.cond === 'bifasc') ? `${cyc.cond === 'bifasc' ? 'Bifasc' : 'RBBB'} · QRS ${cyc.qrsMs}`
      : cyc.avCompleteBlock ? `3° CHB · Escape ${cyc.rate} bpm`
      : (cyc.prMs >= 210 ? 'AV Delay ' + cyc.prMs + ' ms' : cyc.rate + ' bpm · PR ' + cyc.prMs);
    const semiOpen = cyc.aoOpen > 0.12 || cyc.pvOpen > 0.12;
    const valvesTxt = semiOpen ? 'AoV/PV Open · MV Shut' : (cyc.mvOpen > 0.10 ? 'MV/TV Open · AoV Shut' : 'Isovolumic (All Shut)');
    const hemoTxt = `LV ${cyc.lvPressure} · RV ${cyc.rvPressure} · ~${cyc.sysBP}/${cyc.diaBP}`;
    const shortCor = cyc.corStatus.includes('TIMI 0') ? 'TIMI 0 Block'
      : cyc.corStatus.includes('TIMI 3') ? 'TIMI 3 Flow'
      : cyc.corStatus.includes('Subendocardial') ? 'Demand Ischemia'
      : cyc.corStatus.includes('Stress') ? 'Stress · Patent'
      : 'Patent';
    const corTxt = `${shortCor} · LCA ${Math.round(cyc.corFlowLeft * 100)}%`;
    return { condTag, semiOpen, valvesTxt, hemoTxt, corTxt };
  }

    function syncCycleDockUI(cyc) {
      if (!cyc || state.mode !== 'explore') return;
      const pct = (cyc.ph * 100).toFixed(2) + '%';
      const curEl = host.querySelector('[data-cyc-cursor]');
      if (curEl) curEl.style.left = pct;
      const scrub = host.querySelector('[data-control="cycle-phase"]');
      if (scrub) scrub.value = cyc.ph.toFixed(3);
      const badge = host.querySelector('[data-cyc-stage]');
      if (badge) badge.textContent = `${cyc.ecgWaveTag} · ${cyc.stageLabel}`;
      const fm = formatCycleMetrics(cyc);
      const elNode = host.querySelector('[data-cyc-elec]');
      if (elNode) elNode.textContent = fm.condTag;
      const vNode = host.querySelector('[data-cyc-valves]');
      if (vNode) {
        vNode.textContent = fm.valvesTxt;
        vNode.classList.toggle('is-ejection', fm.semiOpen);
      }
      const hNode = host.querySelector('[data-cyc-hemo]');
      if (hNode) hNode.textContent = fm.hemoTxt;
      const cNode = host.querySelector('[data-cyc-cor]');
      if (cNode) cNode.textContent = fm.corTxt;
      const tCur = host.querySelector('[data-together-cursor]');
      if (tCur) tCur.style.left = pct;
      const tScrub = host.querySelector('[data-control="together-phase"]');
      if (tScrub && document.activeElement !== tScrub) tScrub.value = cyc.ph.toFixed(3);
      const tStage = host.querySelector('[data-together-stage]');
      if (tStage) tStage.textContent = `${cyc.ecgWaveTag} · ${cyc.stageLabel}`;
    }

    function renderCycleDockHtml(model, ecg, cyc) {
      const rrMs = 60000 / Math.max(36, ecg.rate);
      const qOnMs = ecg.avDissociated ? 200 : (ecg.prMs + 40);
      const specII = ecg.leads.II;
      let ecgPts = '';
      let pWavePts = '0,28 ';
      for (let i = 0; i <= 80; i++) {
        const p = i / 80;
        const x = (p * 320).toFixed(1);
        const v = leadWaveformSample(specII, qOnMs + p * rrMs, ecg, false);
        const y = clamp(18 - v * 10.5, 2, 27).toFixed(1);
        ecgPts += (i === 0 ? 'M' : ' L') + x + ',' + y;
        const sysP = computeCardiacCycleSnapshot(p, state, model, ecg);
        const py = clamp(27 - (sysP.lvPressure / 135) * 19, 4, 27).toFixed(1);
        pWavePts += x + ',' + py + ' ';
      }
      pWavePts += '320,28';
      const fm = formatCycleMetrics(cyc);
      const showLegend = state.showBloodFlow || state.showConduction;
      return `<div class="cu-cycle-dock is-compact" aria-label="Live cardiac cycle synchronization">
        <div class="cu-cycle-top">
          <button type="button" class="cu-play-circle is-sm" data-action="toggle-echo-pause" aria-pressed="${!state.echoPaused}" aria-label="${state.echoPaused ? 'Resume heartbeat cycle' : 'Pause heartbeat cycle'}" title="${state.echoPaused ? 'Resume live heartbeat' : 'Freeze cardiac cycle'}">${state.echoPaused ? '▶' : '❚❚'}</button>
          <div class="cu-cycle-track-wrap">
            <svg class="cu-cycle-wig" viewBox="0 0 320 28" preserveAspectRatio="none" aria-hidden="true">
              <polygon points="${pWavePts}" fill="rgba(244, 63, 94, 0.14)"/>
              <path d="${ecgPts}" fill="none" stroke="rgba(74, 222, 128, 0.88)" stroke-width="1.35" stroke-linejoin="round"/>
            </svg>
            <div class="cu-cycle-cursor" data-cyc-cursor style="left:${(cyc.ph * 100).toFixed(2)}%"></div>
            <input type="range" class="cu-cycle-scrub" min="0" max="1" step="0.005" value="${cyc.ph.toFixed(3)}" data-control="cycle-phase" aria-label="Scrub cardiac cycle phase (QRS, ST, T, P wave)">
          </div>
          <span class="cu-cycle-stage" data-cyc-stage>${esc(cyc.ecgWaveTag + ' · ' + cyc.stageLabel)}</span>
          <div class="cu-cycle-quick-hr" role="group" aria-label="Quick heart rate">
            <button type="button" class="cu-chip is-compact" data-action="rate-auto" aria-pressed="${state.rateOverride === null}" title="Sync heart rate automatically to infarction physiology">Auto (${ecg.autoRate})</button>
            <button type="button" class="cu-step-btn" data-rate-step="-5" aria-label="Decrease heart rate by 5 bpm" title="−5 bpm">−</button>
            <strong class="cu-echo-hr-val" data-echo-hr-readout>${ecg.rate} bpm</strong>
            <button type="button" class="cu-step-btn" data-rate-step="5" aria-label="Increase heart rate by 5 bpm" title="+5 bpm">+</button>
          </div>
        </div>
      </div>`;
    }

    const CAM_LABELS = { ap: 'Frontal', lao: 'LAO 45°', rao: 'RAO 30°', cranial: 'Cranial', spider: 'Spider', inf: 'Inferior', post: 'Posterior' };
    function renderCamBarHtml(withSpin = false) {
      const emCams = ['ap', 'inf', 'post'];
      const curLayer = state.heartLayer || (state.xray || state.showBloodFlow ? 'flow' : (state.showConduction ? 'electrical' : 'coronary'));
      return `<div class="cu-cam-float">
        <div class="cu-cam-bar" role="group" aria-label="3D view angles">${emCams.map(k => {
          const activeCam = Math.abs(state.yaw - CAMS[k].yaw) < 0.08 && Math.abs(state.pitch - CAMS[k].pitch) < 0.08;
          return `<button type="button" data-cam="${k}" aria-pressed="${activeCam}" title="${esc(CAM_GANTRY_NOTES[k] || k)}">${esc(CAM_LABELS[k] || k)}</button>`;
        }).join('')}</div>
        ${withSpin ? `<div class="cu-seg-track is-compact cu-layer-track" role="group" aria-label="3D Heart focus layer">
          <button type="button" class="cu-stage-pill" data-heart-layer="coronary" aria-pressed="${curLayer === 'coronary'}" title="Solid heart with high-contrast ischemic territory & occlusion beacon">Coronary</button>
          <button type="button" class="cu-stage-pill" data-heart-layer="electrical" aria-pressed="${curLayer === 'electrical'}" title="Translucent conduction highway with clickable SA, AV, RBB, LBB & LAF nodes">⚡ Electrical</button>
          <button type="button" class="cu-stage-pill" data-heart-layer="flow" aria-pressed="${curLayer === 'flow'}" title="Translucent X-Ray coronary tree, blood flow & 4 heart valves">X-Ray Flow</button>
        </div><button type="button" class="cu-spin-btn" data-action="spin" aria-pressed="${state.spin}">Orbit</button>` : ''}
      </div>`;
    }

    function renderScenarioSelectHtml(idSuffix = '') {
      const q = String(state.scenFilter || '').trim().toLowerCase();
      const blocks = PRESET_GROUPS.map(g => {
        const items = g.items.filter(it => !q || it.id === state.activePreset ||
          (it.name + ' ' + it.sub + ' ' + it.id + ' ' + (it.culprit || '') + ' ' + g.title).toLowerCase().includes(q));
        if (!items.length) return '';
        return `<optgroup label="${esc(g.title)}">${items.map(item => {
          const badge = item.mimic && item.mimic !== 'none' ? 'Mimic' : (CULPRITS[item.culprit]?.tag || 'Demand');
          return `<option value="${esc(item.id)}"${state.activePreset === item.id ? ' selected' : ''}>${esc(item.name)} — ${esc(item.sub)} (${esc(badge)})</option>`;
        }).join('')}</optgroup>`;
      }).join('');
      return `<label class="sr-only" for="cu-scen-select${idSuffix}">Clinical scenario</label><select id="cu-scen-select${idSuffix}" class="cu-scen-select" data-control="scen-select">
        <option value="">Choose a clinical scenario…</option>${blocks || ''}
      </select>${blocks ? '' : '<p class="cu-meta" style="margin:6px 0">No matching clinical scenario. Try “LAD”, “Wellens”, “LBBB”, or “Pericarditis”.</p>'}`;
    }

    /* ECG + Echo together: one phase clock (echoPhase) drives the echo frame and
     * the live rhythm strip cursor, so QRS/ST/T line up with wall motion. */
    function renderEchoQualityHtml(activeView = 'PLAX', opts = {}) {
      const gain = echoGainClamp(state.echoGain), depth = echoDepthClamp(state.echoDepth);
      const isIvc = activeView === 'IVC';
      return `<div class="cu-echo-quality" role="group" aria-label="Echo image controls">
          <label class="cu-echo-slider">Gain <span data-echo-gain-val>${gain.toFixed(2)}</span>
            <input type="range" min="0.55" max="1.55" step="0.05" value="${gain}" data-control="echo-gain" aria-label="Echo gain"></label>
          <label class="cu-echo-slider">Depth <span data-echo-depth-val>${depth} cm</span>
            <input type="range" min="11" max="21" step="1" value="${depth}" data-control="echo-depth" aria-label="Echo display depth in centimetres"></label>
          ${isIvc ? `<label class="cu-echo-slider">IVC collapse <span data-echo-ivc-val>${Math.round(clamp(state.echoIvcCollapse ?? 45, 0, 90))}%</span>
            <input type="range" min="0" max="90" step="5" value="${clamp(state.echoIvcCollapse ?? 45, 0, 90)}" data-control="echo-ivc-collapse" aria-label="IVC inspiratory collapse teaching dial in percent"></label>` : ''}
          ${opts.includeLabels ? `<button type="button" class="cu-btn" data-overlay="showEchoLabels" aria-pressed="${state.showEchoLabels}"><span class="cu-toggle-dot" aria-hidden="true"></span>Chamber labels</button>` : ''}
          <button type="button" class="cu-btn" data-overlay="echoDoppler" aria-pressed="${state.echoDoppler}"><span class="cu-toggle-dot" aria-hidden="true"></span>Colour Doppler</button>
          <button type="button" class="cu-btn" data-overlay="echoHardWindow" aria-pressed="${state.echoHardWindow}"><span class="cu-toggle-dot" aria-hidden="true"></span>Hard window</button>
          <button type="button" class="cu-btn" data-overlay="echoMmode" aria-pressed="${state.echoMmode}"><span class="cu-toggle-dot" aria-hidden="true"></span>M-mode</button>
          <button type="button" class="cu-btn" data-overlay="echoSpectral" aria-pressed="${state.echoSpectral}"><span class="cu-toggle-dot" aria-hidden="true"></span>Spectral shape</button>
          <button type="button" class="cu-btn" data-action="reset-echo-quality">Reset image</button>
          ${state.echoDoppler ? '<p class="cu-echo-note"><span class="cu-dop-red">■</span> toward probe · <span class="cu-dop-blue">■</span> away — illustrative flow direction only, no velocity measurement.</p>' : ''}
          ${state.echoHardWindow ? '<p class="cu-echo-note">Simulated difficult acoustic window (rib shadow, lung reverberation, dropout) for teaching.</p>' : ''}
          ${state.echoSpectral ? '<p class="cu-echo-note">Spectral Doppler shape is illustrative only — E/A and LVOT envelopes from the phase clock, with no velocity scale or measurement.</p>' : ''}
        </div>`;
    }
    function renderEchoDrawerHtml(activeView = 'PLAX', drawerKey = 'together', opts = {}) {
      const open = drawerKey === 'pocus' ? state.pocusToolsOpen : state.echoToolsOpen;
      const gainMod = Math.abs(echoGainClamp(state.echoGain) - 1) > 0.02;
      const depthMod = echoDepthClamp(state.echoDepth) !== 16;
      const ivcMod = activeView === 'IVC' && Math.round(clamp(state.echoIvcCollapse ?? 45, 0, 90)) !== 45;
      const activeCount = [state.echoDoppler, state.echoHardWindow, state.echoMmode, state.echoSpectral, gainMod, depthMod, ivcMod].filter(Boolean).length;
      const hint = activeCount > 0
        ? `<span class="cu-drawer-badge">${activeCount} active</span>`
        : `<span class="cu-meta">${activeView === 'IVC' ? 'IVC collapse, gain, depth, Doppler' : 'Gain, depth, Doppler, M-mode'}</span>`;
      return `<details class="cu-echo-drawer" data-echo-drawer="${drawerKey}"${open ? ' open' : ''}>
        <summary class="cu-echo-drawer-sum"><span>Scanner &amp; overlays</span><span class="cu-echo-drawer-meta">${hint}<span class="cu-drawer-chev" aria-hidden="true">▾</span></span></summary>
        ${renderEchoQualityHtml(activeView, opts)}
      </details>`;
    }
    function renderTogetherHtml(model, ecg, cyc) {
      const lead = togetherLeadFor(ecg, state.togetherLead || state.focusedLead);
      const view = togetherViewFor(state, state.togetherView);
      const segs = LEAD_SEGMENTS[lead] || [];
      const mirrors = LEAD_MIRRORS[lead] || [];
      const segNames = segs.map(id => SEGMENTS.find(x => x.id === id)?.name).filter(Boolean);
      const motions = segs.map(id => model.segStates.find(x => x.seg.id === id)?.motion).filter(Boolean);
      const worst = ['dyskinetic', 'akinetic', 'hypokinetic', 'hyperkinetic', 'normal'].find(mo => motions.includes(mo)) || 'normal';
      const vessel = state.mimic !== 'none'
        ? (presetsById[state.activePreset]?.name || state.mimic)
        : (CULPRITS[state.culprit]?.short || 'Patent circulation');
      const stMm = ecg.leads[lead]?.stMm ?? 0;
      const stCls = stMm >= 0.8 ? 'is-ste' : (stMm <= -0.8 ? 'is-std' : '');
      const rrMs = 60000 / Math.max(36, ecg.rate);
      const qOnMs = ecg.avDissociated ? 200 : (ecg.prMs + 40);
      const spec = ecg.leads[lead];
      let pts = '';
      for (let i = 0; i <= 120; i++) {
        const u = i / 120;
        const v = leadWaveformSample(spec, qOnMs + u * rrMs, ecg, false);
        pts += (i === 0 ? 'M' : ' L') + (u * 640).toFixed(1) + ',' + clamp(46 - v * 30, 4, 86).toFixed(1);
      }
      const sysW = (systolicCutoff(ecg.rate) * 640).toFixed(1);
      const facing = state.selectedSeg ? (SEGMENT_LEADS[state.selectedSeg] || []) : [];
      const facingMirrors = [...new Set(facing.flatMap(l => LEAD_MIRRORS[l] || []))];
      const leadChips = TOGETHER_LEADS.map(l => {
        const cls = ['cu-together-lead', l === lead ? 'is-active' : '', facing.includes(l) ? 'is-seg-facing' : '', facingMirrors.includes(l) && !facing.includes(l) ? 'is-seg-mirror' : ''].filter(Boolean).join(' ');
        return `<button type="button" class="${cls}" data-together-lead="${l}" aria-pressed="${l === lead}" title="Show lead ${l} and the wall it faces">${l}</button>`;
      }).join('');
      const expanded = state.togetherExpanded ? `<div class="cu-together-expand">
          <div class="cu-ecg-grid cu-together-grid">${TOGETHER_LEADS.map(l => renderLeadCellHtml(l, ecg, { showSt: true, activeMirrors: mirrors, focusedLead: lead })).join('')}</div>
          <div class="cu-together-bullseye">${buildBullseyeSvg(model, state, segs)}<p class="cu-meta">Amber segments face lead ${esc(lead)} · tap any segment to light its leads above.</p></div>
        </div>` : '';
      return `<section class="cu-card cu-together" data-mob-sec="together" data-explore-sec="together" aria-label="ECG and echo together, phase synchronized">
        <div class="cu-card-head">
          <div class="cu-card-title">
            <h2>ECG + Echo Together</h2>
            <span class="cu-sim-preset">Teaching simulation — not a patient image</span>
          </div>
          <div class="cu-ecg-tools">
            <button type="button" class="cu-btn" data-overlay="echoCompareNormal" aria-pressed="${state.echoCompareNormal}"><span class="cu-toggle-dot" aria-hidden="true"></span>Normal vs case</button>
            <button type="button" class="cu-btn" data-action="toggle-together-expand" aria-expanded="${state.togetherExpanded}">${state.togetherExpanded ? 'Show less ▴' : 'Expand: 12 leads + map ▾'}</button>
          </div>
        </div>
        <div class="cu-together-body">
          <div class="cu-together-echo">
            <div class="cu-together-echo-grid ${state.echoCompareNormal ? 'is-compare' : ''}">
              <div class="cu-echo-tile"><span class="cu-echo-label">${ECHO_VIEW_LABELS[view]}${state.echoCompareNormal ? ' · case' : ''}</span><canvas class="cu-echo-canvas" data-echo="${view}" data-together-echo="1" aria-label="Animated ${ECHO_VIEW_LABELS[view]} B-mode ultrasound loop, synchronized with lead ${lead}"></canvas></div>
              ${state.echoCompareNormal ? `<div class="cu-echo-tile is-normal"><span class="cu-echo-label">${ECHO_VIEW_LABELS[view]} · normal</span><canvas class="cu-echo-canvas" data-echo="${view}" data-together-compare="1" aria-label="Normal ${ECHO_VIEW_LABELS[view]} loop at the same cardiac phase for comparison"></canvas></div>` : ''}
            </div>
            <div class="cu-together-views-bar">
              <div class="cu-seg-track cu-together-views" role="group" aria-label="Emergency bedside echo windows">
                ${['PLAX', 'PSAX', 'A4C', 'A2C', 'SUBC', 'IVC'].map(v => `<button type="button" class="cu-seg-btn" data-together-view="${v}" aria-pressed="${view === v}">${ECHO_VIEW_LABELS[v]}</button>`).join('')}
              </div>
              <details class="cu-extra-views" data-studio-drawer="extra-views"${state.extraViewsOpen || ['PSAX-B', 'PSAX-A'].includes(view) ? ' open' : ''}>
                <summary class="cu-btn">PSAX levels ▾</summary>
                <div class="cu-seg-track is-compact" role="group" aria-label="Additional short-axis levels">
                  ${['PSAX-B', 'PSAX-A'].map(v => `<button type="button" class="cu-seg-btn" data-together-view="${v}" aria-pressed="${view === v}">${ECHO_VIEW_LABELS[v]}</button>`).join('')}
                </div>
              </details>
            </div>
          </div>
          <div class="cu-together-ecg">
            <div class="cu-together-strip-wrap">
              <svg class="cu-together-strip" viewBox="0 0 640 90" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width="${sysW}" height="90" class="cu-together-systole"/>
                <path d="${pts}" fill="none" class="cu-together-wave"/>
              </svg>
              <div class="cu-together-cursor" data-together-cursor style="left:${(cyc.ph * 100).toFixed(2)}%"></div>
              <span class="cu-together-lead-tag">${esc(lead)} · ${stMm >= 0 ? '+' : ''}${stMm} mm</span>
              <span class="cu-together-stage" data-together-stage>${esc(cyc.ecgWaveTag + ' · ' + cyc.stageLabel)}</span>
            </div>
            <div class="cu-together-leads" role="group" aria-label="Choose lead">${leadChips}</div>
            <div class="cu-together-explain" role="status">
              <span class="cu-chain-pill is-vessel">${esc(vessel)}</span>
              <span class="cu-chain-arrow" aria-hidden="true">→</span>
              <span class="cu-chain-pill ${stCls}">${esc(lead)} · ${stMm >= 0 ? '+' : ''}${stMm} mm</span>
              <span class="cu-chain-arrow" aria-hidden="true">→</span>
              <span class="cu-chain-pill is-wall">${esc(segNames.join(', '))} · <strong class="cu-rwma-${esc(worst)}">${esc(worst)}</strong></span>
              ${mirrors.length ? `<span class="cu-chain-mirror">Mirrors: ${esc(mirrors.join(', '))}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="cu-together-controls" role="group" aria-label="Synchronized playback controls">
          <button type="button" class="cu-play-circle is-sm" data-action="toggle-echo-pause" aria-pressed="${!state.echoPaused}" aria-label="${state.echoPaused ? 'Resume heartbeat cycle' : 'Pause heartbeat cycle'}">${state.echoPaused ? '▶' : '❚❚'}</button>
          <input type="range" class="cu-cycle-scrub cu-together-scrub" min="0" max="1" step="0.005" value="${cyc.ph.toFixed(3)}" data-control="together-phase" aria-label="Scrub cardiac cycle phase — echo and ECG freeze together">
          <div class="cu-seg-track is-compact" role="group" aria-label="Playback speed">
            ${[[0.25, '0.25×'], [0.5, '0.5×'], [1, '1×'], [1.5, '1.5×']].map(([sp, lbl]) => `<button type="button" class="cu-seg-btn" data-echo-speed="${sp}" aria-pressed="${!state.echoPaused && state.echoSpeed === sp}">${lbl}</button>`).join('')}
          </div>
        </div>
        ${renderEchoDrawerHtml(view, 'together', { includeLabels: true })}
        ${state.echoMmode ? '<div class="cu-mmode-wrap"><canvas class="cu-mmode-canvas" data-mmode aria-label="M-mode trace through LV and mitral valve, synchronized with the echo frame"></canvas></div>' : ''}
        ${state.echoSpectral ? '<div class="cu-mmode-wrap"><canvas class="cu-mmode-canvas" data-spectral aria-label="Illustrative spectral Doppler shape, mitral inflow E and A waves and LVOT ejection, no velocity scale"></canvas></div>' : ''}
        ${expanded}
      </section>`;
    }

    function renderPocusCardHtml(model, ecg) {
      const emEchoViews = ['all', 'PLAX', 'PSAX', 'A4C', 'A2C', 'SUBC', 'IVC'];
      const displayViews = state.echoView === 'all' ? ['PLAX', 'PSAX', 'A4C', 'A2C'] : [state.echoView];
      const echoCorr = state.linkedEchoView ? echoWindowCorrelation(state.linkedEchoView, model, ecg, { hideDx: state.hideDx }) : null;
      return `<section class="cu-card cu-pocus-card" data-mob-sec="echo" aria-label="Bedside cardiac POCUS views">
        <div class="cu-card-head">
          <div class="cu-card-title">
            <h2>Bedside Echo · TTE</h2>
            <span class="cu-mono-meta" data-echo-head-meta>LVEF ≈ ${model.lvef}% · ${ecg.rate} bpm</span>
            <span class="cu-sim-preset">Teaching simulation — not a patient image</span>
          </div>
          <div class="cu-ecg-tools">
            <div class="cu-seg-track is-compact" role="group" aria-label="Echo view selector">
              ${emEchoViews.map(v => `<button type="button" class="cu-seg-btn" data-echo-view="${v}" aria-pressed="${state.echoView === v}">${v === 'all' ? 'All 4 views' : ECHO_VIEW_LABELS[v]}</button>`).join('')}
            </div>
            <button type="button" class="cu-btn" data-overlay="highlightRwma" aria-pressed="${state.highlightRwma}"><span class="cu-toggle-dot" aria-hidden="true"></span>Highlight RWMA</button>
            <button type="button" class="cu-btn" data-overlay="showEchoLabels" aria-pressed="${state.showEchoLabels}"><span class="cu-toggle-dot" aria-hidden="true"></span>Labels</button>
          </div>
        </div>
        <div class="cu-echo-body">
          <div class="cu-echo-views ${state.echoView !== 'all' ? 'is-single' : ''}">${displayViews.map(v => `<div class="cu-echo-tile is-clickable${state.linkedEchoView === v ? ' is-linked' : ''}" data-echo-link="${v}" role="button" tabindex="0" aria-pressed="${state.linkedEchoView === v}" title="Tap to highlight matching ECG leads"><span class="cu-echo-label">${ECHO_VIEW_LABELS[v]}</span><canvas class="cu-echo-canvas" data-echo="${v}" aria-label="Animated ${ECHO_VIEW_LABELS[v]} B-mode ultrasound loop"></canvas></div>`).join('')}</div>
          ${echoCorr
            ? `<div class="cu-echo-link-bar" role="status"><span>${esc(echoCorr.note)}</span><button type="button" class="cu-chip is-compact" data-action="clear-echo-link">Clear</button></div>`
            : '<p class="cu-echo-link-hint">Tap any echo window to highlight its facing ECG leads.</p>'}
          <div class="cu-rwma-foot" data-cu-rwma>${renderRwmaHtml(model)}</div>
        </div>
      </section>`;
    }

    function renderExplore(model, ecg) {
      const ctx = computeExploreContext(model, ecg);
      const { phaseName, salvage } = ctx;
      const cyc = computeCardiacCycleSnapshot(echoPhase, state, model, ecg);
      const activeMirrors = state.focusedLead ? (LEAD_MIRRORS[state.focusedLead] || []) : [];

      const isPatent = state.culprit === 'none' && state.mimic === 'none';
      const ecgAlertCount = ecg.ste.length ? (ecg.ste.length + '↑') : (ecg.std.length ? (ecg.std.length + '↓') : '');
      const hasCustomControls = Math.abs(state.phase - 0.38) > 0.05 || state.reperfusion !== 'occluded' || state.conduction !== 'normal' || state.patientProfile !== 'male40' || state.ecgTheme !== 'auto' || state.predictMode;

      const matchedPreset = (state.activePreset && presetsById[state.activePreset]) ? state.activePreset
        : (state.mimic === 'none' && state.conduction === 'normal' && presetsById[state.culprit] ? state.culprit : '');
      const isBaselineSelected = isPatent && state.conduction === 'normal';
      const customCondLabel = state.conduction === 'normal' ? '' : (state.conduction === 'av-delay' ? 'AV Delay' : state.conduction === 'av-complete' ? '3° CHB' : state.conduction === 'bifasc' ? 'Bifasc' : state.conduction.toUpperCase());
      const customBaseLabel = state.mimic !== 'none' ? (presetsById[state.mimic]?.name || state.mimic) : (state.culprit === 'none' ? 'Patent Vessels' : (CULPRITS[state.culprit]?.short || state.culprit));
      const customComboLabel = [customBaseLabel, customCondLabel].filter(Boolean).join(' + ');
      const showCustomOpt = !matchedPreset && !isBaselineSelected;

      const presetGroupsHtml = PRESET_GROUPS.map(g =>
        `<optgroup label="${esc(g.title)}">${g.items.map(item =>
          `<option value="${esc(item.id)}"${matchedPreset === item.id ? ' selected' : ''}>${esc(item.name)} — ${esc(item.sub)}</option>`
        ).join('')}</optgroup>`
      ).join('');

      const studioBar = `<div class="cu-studio-bar" role="region" aria-label="ECG Studio controls">
        <div class="cu-studio-head">
          <h1 class="cu-studio-h1">ECG Studio</h1>
        </div>
        ${state.exploreFocus !== 'anatomy' ? `<div class="cu-studio-picker">
          <button type="button" class="cu-step-btn" data-action="preset-prev" aria-label="Previous syndrome" title="Previous syndrome">‹</button>
          <label class="sr-only" for="cu-preset-select">Syndrome or vessel preset</label>
          <select id="cu-preset-select" class="cu-studio-select" data-control="preset-select"${state.hideDx ? ' hidden' : ''}>
            <option value="baseline"${isBaselineSelected ? ' selected' : ''}>Baseline (Normal patent vessels)</option>
            ${showCustomOpt ? `<option value="custom" selected>Custom: ${esc(customComboLabel)}</option>` : ''}
            ${presetGroupsHtml}
          </select>
          ${state.hideDx ? '<span class="cu-masked-case">Unknown Case · Read ECG &amp; Echo</span><button type="button" class="cu-step-btn" data-action="random-studio-case" aria-label="Load random unknown case" title="Load random unknown case">↻</button>' : ''}
          <button type="button" class="cu-step-btn" data-action="preset-next" aria-label="Next syndrome" title="Next syndrome">›</button>
        </div>` : `<div class="cu-studio-picker-note"><strong>3D Cardiac Anatomy &amp; Cycle</strong><span>Interactive chambers, valves, conduction &amp; 12-lead ECG</span></div>`}
        <div class="cu-seg-track cu-studio-lens" role="group" aria-label="Studio workspace view">
          ${[['heart-ecg', '3D + 12-Lead'], ['together', 'ECG + Echo'], ['anatomy', 'Anatomy & Cycle']].map(([k, lbl]) => `<button type="button" class="cu-seg-btn" data-explore-focus-btn="${k}" aria-pressed="${state.exploreFocus === k}">${lbl}</button>`).join('')}
        </div>
        ${state.exploreFocus !== 'anatomy' ? `<button type="button" class="cu-btn cu-quiz-btn${state.hideDx ? ' is-active' : ''}" data-action="toggle-hide-dx" aria-pressed="${state.hideDx}">${state.hideDx ? 'Reveal Dx' : 'Hide Dx'}</button>` : ''}
        ${state.exploreFocus !== 'anatomy' ? `<button type="button" class="cu-btn cu-controls-btn${hasCustomControls ? ' has-active' : ''}" data-action="toggle-controls" aria-expanded="${state.controlsOpen}">Controls ${state.controlsOpen ? '▴' : '▾'}</button>` : ''}
      </div>`;

      const controlsDrawer = state.exploreFocus !== 'anatomy' ? `<section class="cu-controls-drawer is-em" ${state.controlsOpen ? '' : 'hidden'} aria-label="Emergency bedside studio controls">
        <div class="cu-ctrl-col">
          <div class="cu-kicker">Serial ECG &amp; Reperfusion</div>
          <div class="cu-timeline-row">
            <button type="button" class="cu-play-circle" data-action="play-time" aria-pressed="${state.playingEvolution}" aria-label="${state.playingEvolution ? 'Pause time course' : 'Play time course'}">${state.playingEvolution ? '❚❚' : '▶'}</button>
            <div class="cu-time-slider-wrap">
              <input type="range" class="cu-range" min="0" max="1" step="0.01" value="${state.phase}" style="--attr-min:0;--attr-max:1;--control-value:${state.phase}" data-control="phase" aria-label="Time since occlusion" aria-valuetext="${esc(phaseName)}">
              <div class="cu-time-labels" data-cu-time-labels>${renderTimeLabelsHtml()}</div>
            </div>
          </div>
          <div class="cu-ctrl-row-wrap">
            <span class="cu-rep-label">Lumen</span>
            <div class="cu-seg-track" role="group" aria-label="Artery lumen status">
              ${[['occluded', 'Acute Block'], ['rep-early', 'Early Reperf.'], ['rep-late', 'Late Reperf.']].map(([k, l]) => `<button type="button" class="cu-seg-btn" data-rep="${k}" aria-pressed="${state.reperfusion === k}">${l}</button>`).join('')}
            </div>
          </div>
          <div data-cu-salvage-slot>${renderSalvageHtml(model, salvage)}</div>
        </div>

        <div class="cu-ctrl-col">
          <div class="cu-kicker">ECG Confounders &amp; Display</div>
          <div class="cu-ctrl-row-wrap">
            <span class="cu-rep-label">QRS</span>
            <div class="cu-seg-track is-compact" role="group" aria-label="Quick conduction block">
              ${[['normal', 'Normal'], ['av-delay', 'AV Delay'], ['av-complete', '3° CHB'], ['rbbb', 'RBBB'], ['lbbb', 'LBBB'], ['bifasc', 'Bifasc']].map(([k, lbl]) => `<button type="button" class="cu-seg-btn" data-cond="${k}" aria-pressed="${state.conduction === k}">${lbl}</button>`).join('')}
            </div>
            <span class="cu-rep-label">V2–V3</span>
            <div class="cu-seg-track is-compact" role="group" aria-label="Fifth UDMI V2-V3 patient threshold">
              ${Object.values(PATIENT_PROFILES).map(p => `<button type="button" class="cu-seg-btn" data-patient-prof="${p.id}" aria-pressed="${state.patientProfile === p.id}">${esc(p.label)} ≥${p.v23Mm}</button>`).join('')}
            </div>
          </div>
          <div class="cu-ctrl-row-wrap">
            <span class="cu-rep-label">Surface</span>
            <div class="cu-seg-track is-compact" role="group" aria-label="ECG display surface">
              <button type="button" class="cu-seg-btn" data-ecg-theme="auto" aria-pressed="${state.ecgTheme === 'auto'}">Auto</button>
              <button type="button" class="cu-seg-btn" data-ecg-theme="paper" aria-pressed="${state.ecgTheme === 'paper'}">Paper</button>
              <button type="button" class="cu-seg-btn" data-ecg-theme="scope" aria-pressed="${state.ecgTheme === 'scope'}">Scope</button>
            </div>
          </div>
          <div class="cu-overlay-bar" role="group" aria-label="Bedside display toggles">
            <button type="button" data-overlay="showLabels" aria-pressed="${state.showLabels}">Vessel Labels</button>
            <button type="button" data-overlay="showConduction" aria-pressed="${state.showConduction}"><span class="cu-ov-dot" style="--ov-col:#facc15" aria-hidden="true"></span>Conduction</button>
            <button type="button" data-action="predict" aria-pressed="${state.predictMode}">Blind Check</button>
          </div>
        </div>
      </section>` : '';

      if (state.exploreFocus === 'anatomy') {
        return `${studioBar}
          <section class="cu-card cu-atlas-card" aria-label="Inline 3D cardiac anatomy and cycle atlas">
            <div class="cu-atlas-slot" data-atlas-slot>
              <p class="cu-sub" style="padding:28px;text-align:center">Loading 3D cardiac anatomy atlas…</p>
            </div>
          </section>`;
      }

      const pocusCard = renderPocusCardHtml(model, ecg);
      const summarySection = `<section class="cu-card cu-summary-strip" data-mob-sec="summary" aria-label="Emergency bedside action and differential">
        <div class="cu-inspector" data-cu-inspector>${renderInspectorHtml(model, ecg, ctx)}</div>
      </section>`;

      if (state.exploreFocus === 'together') {
        return `${studioBar}${controlsDrawer}
          <div class="cu-ribbon-triage" data-cu-triage-slot>${renderTriageBannerHtml(model, ecg, ctx)}</div>
          <div class="cu-studio-stack">
            ${pocusCard}
            ${renderTogetherHtml(model, ecg, cyc)}
            ${summarySection}
          </div>`;
      }

      return `${studioBar}${controlsDrawer}
        <nav class="cu-mob-tabs" role="tablist" aria-label="Mobile sections">
          <button type="button" class="cu-mob-tab" role="tab" data-mob-tab="heart" aria-selected="${state.mobTab === 'heart'}">3D Heart</button>
          <button type="button" class="cu-mob-tab" role="tab" data-mob-tab="ecg" aria-selected="${state.mobTab === 'ecg'}">12-Lead${ecgAlertCount ? `<span class="cu-mob-badge">${ecgAlertCount}</span>` : ''}</button>
          <button type="button" class="cu-mob-tab" role="tab" data-mob-tab="echo" aria-selected="${state.mobTab === 'echo'}">Echo</button>
          <button type="button" class="cu-mob-tab" role="tab" data-mob-tab="summary" aria-selected="${state.mobTab === 'summary'}">Action</button>
        </nav>
        <div class="cu-studio-split">
          <section class="cu-card" data-mob-sec="heart" aria-label="Interactive 3D living heart telemetry">
            <div class="cu-stage-toolbar">
              ${renderCamBarHtml(true)}
            </div>
            <div class="cu-stage-wrap">
              <div class="cu-canvas-box" data-heart-slot></div>
              <div class="cu-stage-hint" data-cam-note>${esc(state.hoveredVessel ? 'Occlusion target: ' + (CULPRITS[state.hoveredVessel]?.short || state.hoveredVessel) + ' — click to occlude' : (state.hoveredNote || (effectiveLayer(state) === 'electrical' ? 'Tap SA, AV, RBB, LBB or LAF on the heart to simulate electrical blocks · Drag to rotate' : 'Tap any coronary artery to move occlusion · Switch layer above for ⚡ Electrical or X-Ray Flow')))}</div>
              ${state.hideDx ? '<div class="cu-heart-mask" role="region" aria-label="3D culprit masked"><strong>3D Culprit Masked</strong><p>Interpret the 12-Lead ECG &amp; Bedside Echo first, then make your ED call.</p><button type="button" class="cu-btn cu-primary" data-action="toggle-hide-dx">Reveal Dx</button></div>' : ''}
            </div>
            <div data-cu-lesion-slot>${renderLesionDockHtml(model)}</div>
            <div data-cu-elec-slot>${renderConductionDockHtml(model, ecg)}</div>
            ${renderCycleDockHtml(model, ecg, cyc)}
          </section>

          <section class="cu-card" data-mob-sec="ecg" aria-label="12-lead ECG workstation monitor">
            <div class="cu-card-head">
              <div class="cu-card-title">
                <h2>12-Lead ECG</h2>
                <span class="cu-mono-meta" data-ecg-rate-meta>${ecg.rate} bpm · ${ecg.avDissociated ? 'PR Dissoc.' : 'PR ' + ecg.prMs + ' ms'} · QRS ${ecg.qrsMs} ms</span>
              </div>
              <div class="cu-ecg-tools">
                <button type="button" class="cu-btn" data-overlay="showStValues" aria-pressed="${state.showStValues}"><span class="cu-toggle-dot" aria-hidden="true"></span>J-mm</button>
                <button type="button" class="cu-btn" data-overlay="showSupplemental" aria-pressed="${state.showSupplemental}"><span class="cu-toggle-dot" aria-hidden="true"></span>V4R · V7–V9</button>
                <button type="button" class="cu-btn" data-overlay="showCompare" aria-pressed="${state.showCompare}">Baseline</button>
                <button type="button" class="cu-btn" data-action="toggle-serial" aria-pressed="${!!state.serialSnap}"><span class="cu-toggle-dot" aria-hidden="true"></span>Serial +15m</button>
              </div>
            </div>
            <div class="cu-ribbon-triage is-inline" data-cu-triage-slot>${renderTriageBannerHtml(model, ecg, ctx)}</div>
            <div class="cu-ecg-body" data-cu-ecg-body>${renderEcgBodyHtml(model, ecg, ctx)}</div>
          </section>
        </div>
        ${pocusCard}
        ${summarySection}`;
    }

    function renderCourse() {
      const answeredCount = Object.keys(state.courseAnswers).length;
      const passedCount = COURSE_MODULES.filter(m => state.courseAnswers[m.id] === m.ans).length;
      const pct = Math.round((answeredCount / COURSE_MODULES.length) * 100);
      return `<div class="cu-subpage"><div class="cu-explore-grid">
        <div class="cu-main-col">
          <div class="cu-panel-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <div>
                <div class="cu-kicker">Vector Guide · Structured Reasoning</div>
                <h2 style="margin:0;font-size:1.15rem">From injury vectors to the cath lab</h2>
              </div>
              <span class="cu-mastery-pill">${passedCount}/${COURSE_MODULES.length} passed</span>
            </div>
            <p class="cu-sub">Six focused modules covering vector physics, branch localization, anatomical variants, STEMI-negative OMI equivalents, reperfusion evolution, and B-mode POCUS mimics.</p>
          </div>
          <div class="cu-course-grid">${COURSE_MODULES.map((m, idx) => {
            const picked = state.courseAnswers[m.id];
            const isRight = picked !== undefined && picked === m.ans;
            const statusText = picked === undefined ? `Module ${idx + 1}` : (isRight ? '✓ Passed' : '✕ Review');
            const statusCls = picked === undefined ? '' : (isRight ? 'is-ok' : 'is-bad');
            const targetCls = state.courseFocusId === m.id ? ' is-target' : '';
            return `<article class="cu-panel-box cu-course-card${targetCls}" id="cu-mod-${m.id}" data-course-card="${m.id}">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                <strong>${esc(m.title)}</strong>
                <span class="cu-status-badge ${statusCls}">${statusText}</span>
              </div>
              <span class="cu-mono-meta">${esc(m.meta)}</span>
              <p style="margin:0;font-size:.84rem;line-height:1.48">${esc(m.summary)}</p>
              <p style="margin:4px 0 0;font-weight:700;font-size:.81rem">${esc(m.checkQ)}</p>
              <div style="display:grid;gap:5px">${m.opts.map((o, i) => {
                const chosen = picked === i;
                const optCls = chosen ? (i === m.ans ? ' is-correct' : ' is-wrong') : (picked !== undefined && i === m.ans ? ' is-correct-hint' : '');
                return `<button type="button" class="cu-btn${optCls}" style="justify-content:flex-start;text-align:left" data-course-ans="${m.id}:${i}" aria-pressed="${chosen}">${esc(o)}</button>`;
              }).join('')}</div>
              ${picked !== undefined ? `<p style="margin:0;font-size:.8rem;color:${isRight ? 'var(--cu-ok)' : 'var(--cu-ste)'}">${isRight ? 'Correct: ' : 'Review: '}${esc(m.exp)}</p>` : ''}
              <button type="button" class="cu-btn cu-explore-cta" data-load-state='${esc(JSON.stringify(m.state))}'>Open in Live Lab ↗</button>
            </article>`;
          }).join('')}</div>
        </div>
        <aside class="cu-side-col">
          <div class="cu-panel-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="cu-kicker" style="margin:0">Course Map</span>
              <span class="cu-mastery-pill">${answeredCount} / ${COURSE_MODULES.length} checked</span>
            </div>
            <div class="cu-progress-track" aria-hidden="true"><div class="cu-progress-fill" style="width:${pct}%"></div></div>
            <div style="display:grid;gap:6px">${COURSE_MODULES.map(m => {
              const picked = state.courseAnswers[m.id];
              const ok = picked === m.ans;
              return `<button type="button" class="cu-map-row" data-course-jump="${m.id}" aria-pressed="${state.courseFocusId === m.id}">
                <span>${esc(m.title)}</span>
                <span class="cu-mono-meta" style="color:${picked === undefined ? 'var(--cu-muted)' : ok ? 'var(--cu-ok)' : 'var(--cu-ste)'}">${picked === undefined ? 'Pending' : ok ? '✓ Pass' : 'Review'}</span>
              </button>`;
            }).join('')}</div>
            ${answeredCount > 0 ? `<button type="button" class="cu-btn" data-action="reset-course">Reset course progress</button>` : ''}
          </div>
        </aside>
      </div></div>`;
    }

    function renderShiftCases() {
      const c = SHIFT_CASES[state.shiftCaseIdx];
      const st = isolatedCaseState(state.shiftActions.repeat ? c.evolved : c.initial);
      let liveBp = c.vitals;
      if (state.shiftActions.gtn && c.truth === 'proximal-rca' && !state.shiftActions.fluid) {
        liveBp = 'HR 48 · BP 64/38 (RV PRELOAD CRASH!)';
        st.rateOverride = 48;
      } else if (state.shiftActions.fluid && c.truth === 'proximal-rca') {
        liveBp = 'HR 58 · BP 102/66 (Stabilized post-250 mL NS)';
        st.rateOverride = 58;
      } else if (state.shiftActions.calc && c.calciumBenefit) {
        liveBp = 'HR 66 · BP 122/76 (QRS Narrowing post-Ca²⁺)';
        st.rateOverride = 66;
      }
      const m = computeModel(st), ecg = ecgForState(st, m);
      const alertInfo = evaluateClinicalAlert(st, m, ecg);
      const solvedCount = Object.values(state.solvedCases || {}).filter(Boolean).length;
      const leadOrder = ['I', 'aVR', 'V1', 'V4', 'II', 'aVL', 'V2', 'V5', 'III', 'aVF', 'V3', 'V6'];
      return `<div class="cu-subpage">
        <div class="cu-shift-bar">
          <div style="min-width:0;flex:1 1 280px"><strong>ED Resus ${state.shiftCaseIdx + 1} / ${SHIFT_CASES.length} · ${esc(c.age)}</strong> <span class="cu-mastery-pill">Solved ${solvedCount}/${SHIFT_CASES.length}</span><p style="margin:3px 0 0;font-size:.84rem">${esc(c.story)}</p></div>
          <div class="cu-vitals"><span style="${state.shiftActions.gtn && c.truth === 'proximal-rca' && !state.shiftActions.fluid ? 'color:var(--cu-ste)' : ''}">${esc(liveBp)}</span><span>Bay clock: +${state.shiftMinutes} min</span></div>
          <div class="cu-pill-row">
            <div class="cu-seg-track" role="group" aria-label="ED Resus cases">${SHIFT_CASES.map((sc, i) => `<button type="button" class="cu-seg-btn" data-shift-idx="${i}" aria-pressed="${i === state.shiftCaseIdx}" title="${esc(sc.age + ' · ' + sc.story)}">${i + 1}${state.solvedCases?.[sc.id] ? ' ✓' : ''}</button>`).join('')}</div>
            <button type="button" class="cu-btn" data-action="random-case">Random case</button>
          </div>
        </div>
        <div class="cu-explore-grid">
          <section class="cu-card">
            <div class="cu-card-head">
              <div class="cu-card-title"><h2>${state.shiftActions.repeat ? 'Serial 12-Lead (+15 min)' : 'Arrival 12-Lead'}</h2><span class="cu-mono-meta">${ecg.rate} bpm · PR ${ecg.prMs} ms · QRS ${ecg.qrsMs} ms · ${esc(alertInfo.stemiLabel)}</span></div>
            </div>
            <div class="cu-ecg-body"><div class="cu-ecg-paper-wrap"><div class="cu-ecg-grid">${leadOrder.map(l => renderLeadCellHtml(l, ecg, { interactive: false })).join('')}</div>${state.shiftActions.supp ? `<div class="cu-supp-row">${['V4R', 'V7', 'V8', 'V9'].map(l => renderLeadCellHtml(l, ecg, { interactive: false })).join('')}</div>` : ''}</div></div>
          </section>
          <aside class="cu-side-col">
            <div class="cu-panel-box">
              <strong>Bedside Investigations &amp; Resus Drugs</strong>
              <div class="cu-resus-grid">
                <button type="button" class="cu-btn" data-shift-act="repeat:15" ${state.shiftActions.repeat ? 'disabled' : ''}>Repeat ECG (+15m)</button>
                <button type="button" class="cu-btn" data-shift-act="supp:5" ${state.shiftActions.supp ? 'disabled' : ''}>V4R · V7–V9 (+5m)</button>
                <button type="button" class="cu-btn" data-shift-act="echo:10" ${state.shiftActions.echo ? 'disabled' : ''}>B-Mode POCUS (+10m)</button>
                <button type="button" class="cu-btn" data-shift-act="trop:45" ${state.shiftActions.trop ? 'disabled' : ''}>hs-Troponin (+45m)</button>
                <button type="button" class="cu-btn" data-shift-act="asa:2" ${state.shiftActions.asa ? 'disabled' : ''}>Aspirin + P2Y12 (+2m)</button>
                <button type="button" class="cu-btn" data-shift-act="gtn:3" ${state.shiftActions.gtn ? 'disabled' : ''}>SL Nitroglycerin (+3m)</button>
                <button type="button" class="cu-btn" data-shift-act="fluid:5" ${state.shiftActions.fluid ? 'disabled' : ''}>IV Saline 250 mL (+5m)</button>
                <button type="button" class="cu-btn" data-shift-act="calc:3" ${state.shiftActions.calc ? 'disabled' : ''}>IV Ca²⁺ Gluc (+3m)</button>
              </div>
              ${state.shiftActions.gtn ? `<p style="margin:0;font-size:.8rem;color:${c.truth === 'proximal-rca' ? 'var(--cu-ste)' : 'var(--accent)'}"><strong>GTN:</strong> ${c.truth === 'proximal-rca' ? 'Severe preload drop (BP 64/38) due to RV infarction! Avoid nitrates in RV infarction, hypotension, or preload dependence; record V4R in every inferior MI.' : 'Nitrates tolerated without hypotension (rule out RV preload compromise first).'}</p>` : ''}
              ${state.shiftActions.calc ? `<p style="margin:0;font-size:.8rem;color:${c.calciumBenefit ? 'var(--cu-ok)' : 'var(--cu-muted)'}"><strong>Calcium:</strong> ${c.calciumBenefit ? 'Membrane stabilized (UKKA 3 g / 30 mL 10% over ~10 min; AHA 2025 rates IV calcium Class 2b in arrest) — peaked T waves & QRS width resolving.' : 'Minimal effect when acute coronary ischemia rather than hyperkalaemia is driving ST shifts.'}</p>` : ''}
              ${state.shiftActions.echo ? `<p style="margin:0;font-size:.8rem;color:var(--accent)"><strong>B-Mode POCUS:</strong> ${esc(c.echoNote)}</p><div class="cu-pill-row" aria-label="Echo cine speed"><div class="cu-seg-track">${[[0.5, '0.5×'], [1, '1×'], [1.5, '1.5×']].map(([sp, lbl]) => `<button type="button" class="cu-seg-btn" data-echo-speed="${sp}" aria-pressed="${!state.echoPaused && state.echoSpeed === sp}">${lbl}</button>`).join('')}</div><button type="button" class="cu-chip" data-action="toggle-echo-pause" aria-pressed="${state.echoPaused}">${state.echoPaused ? '▶ Live' : '❚❚ Freeze'}</button></div><div class="cu-echo-views" style="grid-template-columns:repeat(2,minmax(0,1fr))">${['PLAX', 'PSAX'].map(v => `<div class="cu-echo-tile"><span class="cu-echo-label">${v}</span><canvas class="cu-echo-canvas" data-shift-echo="${v}" aria-label="Animated ${v} B-mode ultrasound loop"></canvas></div>`).join('')}</div>` : ''}
              ${state.shiftActions.trop ? `<p style="margin:0;font-size:.8rem"><strong>Lab:</strong> ${esc(c.trop)}</p>` : ''}
              <hr style="border:0;border-top:1px solid var(--cu-line);margin:2px 0">
              <div class="cu-pill-row">
                <button type="button" class="cu-btn cu-danger" data-shift-decide="omi">Activate Cath Lab</button>
                ${c.urgentAngioPreferred ? `<button type="button" class="cu-btn cu-primary" data-shift-decide="urgent">Admit / Urgent Angio</button>` : ''}
                <button type="button" class="cu-btn" data-shift-decide="no">Manage Non-OMI / Mimic</button>
              </div>
              ${state.shiftOutcome ? `<div class="cu-panel-box" style="padding:12px;border-color:${state.shiftOutcome.ok ? 'var(--cu-ok)' : 'var(--cu-ste)'}"><strong>${esc(state.shiftOutcome.title)}</strong><p style="margin:0;font-size:.8rem">${esc(c.culpritName)}: ${esc(c.pearl)}</p></div>` : ''}
            </div>
            <div class="cu-panel-box">
              <span class="cu-kicker" style="margin:0">Bay Roster · ${SHIFT_CASES.length} Vignettes</span>
              <div style="display:grid;gap:6px">${SHIFT_CASES.map((sc, i) => {
                const done = !!state.solvedCases?.[sc.id];
                return `<button type="button" class="cu-map-row" data-shift-idx="${i}" aria-pressed="${i === state.shiftCaseIdx}">
                  <span style="min-width:0;text-align:left"><strong>${i + 1}. ${esc(sc.age)}</strong> · ${esc(sc.story)}</span>
                  <span class="cu-mono-meta" style="color:${done ? 'var(--cu-ok)' : 'var(--cu-muted)'}">${done ? '✓ Solved' : 'Open'}</span>
                </button>`;
              }).join('')}</div>
            </div>
          </aside>
        </div>
      </div>`;
    }

    function renderDrill() {
      const d = state.drill;
      if (!d.current) d.current = makeDrillItem(d.deck);
      const { chosen, pool } = d.current;
      const st = isolatedCaseState(chosen);
      const m = computeModel(st), ecg = ecgForState(st, m);
      const leadOrder = ['I', 'aVR', 'V1', 'V4', 'II', 'aVL', 'V2', 'V5', 'III', 'aVF', 'V3', 'V6'];
      const isSprint = d.mode === 'sprint';
      const explainForced = state.level === 'novice';
      const overall = pool.reduce((acc, p) => {
        const s = d.stats[p.id] || { ok: 0, n: 0 };
        acc.ok += s.ok;
        acc.n += s.n;
        return acc;
      }, { ok: 0, n: 0 });
      const masteryPct = overall.n ? Math.round((overall.ok / overall.n) * 100) : 0;
      const sprintAcc = d.sprintTotal ? Math.round((d.sprintScore / d.sprintTotal) * 100) : 0;

      return `<div class="cu-subpage">
        <div class="cu-shift-bar">
          <div class="cu-pill-row">
            <div class="cu-seg-track" role="group" aria-label="Drill pacing">
              <button type="button" class="cu-seg-btn" data-drill-mode="practice" aria-pressed="${!isSprint}">Practice</button>
              <button type="button" class="cu-seg-btn" data-drill-mode="sprint" aria-pressed="${isSprint}">60s Sprint</button>
            </div>
            <div class="cu-seg-track" role="group" aria-label="Drill deck">${[['territory', 'Territories'], ['signs', 'OMI Signs'], ['echo', 'B-Mode POCUS'], ['mimics', 'OMI vs Mimics']].map(([k, l]) => `<button type="button" class="cu-seg-btn" data-drill-deck="${k}" aria-pressed="${d.deck === k}">${l}</button>`).join('')}</div>
          </div>
          <div class="cu-vitals">
            ${isSprint ? `<span class="cu-mastery-pill" data-drill-timer>⏱ ${d.sprintLeft}s</span><span>Sprint: ${d.sprintScore}/${d.sprintTotal}</span><button type="button" class="cu-btn cu-primary" data-action="start-sprint">${d.running ? 'Restart 60s' : (d.sprintEnded ? 'Try again (60s)' : 'Start 60s sprint')}</button>`
              : `<label class="cu-switch-label" style="gap:6px"><input type="checkbox" ${supportsNativeSwitch ? 'switch' : 'role="switch"'} aria-checked="${!!(d.explain || explainForced)}" class="${switchCls}" data-drill-explain ${explainForced ? 'disabled ' : ''}${(d.explain || explainForced) ? 'checked' : ''}><span style="font-family:var(--cu-sans);font-weight:650;font-size:.77rem">${explainForced ? 'Explain every answer (Medic depth)' : 'Explain every answer'}</span></label><span>Score: ${d.score}/${d.total}</span><span>Streak: ${d.streak}</span><button type="button" class="cu-btn" data-action="next-drill">New tracing →</button>`}
          </div>
        </div>
        ${isSprint && d.sprintEnded ? `<div class="cu-panel-box cu-drill-banner is-ok" style="padding:14px 16px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <strong>60-Second Sprint Complete · ${d.sprintScore} / ${d.sprintTotal} (${sprintAcc}% · Streak ${d.sprintStreak})</strong>
            <button type="button" class="cu-btn cu-primary" data-action="start-sprint">Run another 60s sprint</button>
          </div>
        </div>` : ''}
        <div class="cu-explore-grid">
          <div class="cu-main-col">
            <section class="cu-card"><div class="cu-card-head"><div class="cu-card-title"><h2>${d.deck === 'echo' ? 'Identify the culprit from B-mode POCUS wall motion' : 'Identify the pattern on this 12-lead ECG'}</h2><span class="cu-mono-meta">${ecg.rate} bpm</span></div>${d.deck === 'echo' ? `<div class="cu-pill-row"><div class="cu-seg-track">${[[0.5, '0.5×'], [1, '1×'], [1.5, '1.5×']].map(([sp, lbl]) => `<button type="button" class="cu-seg-btn" data-echo-speed="${sp}" aria-pressed="${!state.echoPaused && state.echoSpeed === sp}">${lbl}</button>`).join('')}</div><button type="button" class="cu-chip" data-action="toggle-echo-pause" aria-pressed="${state.echoPaused}">${state.echoPaused ? '▶ Live' : '❚❚ Freeze'}</button></div>` : ''}</div>
              <div class="cu-ecg-body">${d.deck === 'echo' ? `<div class="cu-echo-views">${['PLAX', 'PSAX', 'A4C', 'A2C'].map(v => `<div class="cu-echo-tile"><span class="cu-echo-label">${v}</span><canvas class="cu-echo-canvas" data-drill-echo="${v}" aria-label="Animated ${v} B-mode ultrasound loop"></canvas></div>`).join('')}</div>`
                : `<div class="cu-ecg-paper-wrap"><div class="cu-ecg-grid">${leadOrder.map(l => renderLeadCellHtml(l, ecg, { showSt: false, interactive: false })).join('')}</div></div>`}</div>
            </section>
            <section class="cu-panel-box" aria-label="Diagnosis choices">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong>Choose diagnosis (keys 1–${Math.min(9, pool.length)})</strong>
                <span class="cu-mono-meta">Best streak ${Math.max(d.streak, state.bestStreak || 0)}</span>
              </div>
              <div class="cu-drill-choices">${pool.map((p, i) => {
                const picked = d.feedback && d.feedback.pickedId === p.id;
                const cls = d.feedback && d.feedback.hold && p.id === curIdOrNull(d) ? ' is-correct'
                  : (picked && !d.feedback.ok ? ' is-wrong' : '');
                return `<button type="button" class="cu-btn${cls}" style="justify-content:flex-start;text-align:left" data-drill-pick="${p.id}" ${isSprint && d.sprintEnded ? 'disabled' : ''}>${i < 9 ? (i + 1) + ' · ' : ''}${esc(p.name)}</button>`;
              }).join('')}</div>
              ${d.feedback ? `<div class="cu-drill-banner ${d.feedback.ok ? 'is-ok' : 'is-bad'}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                  <span><strong>${d.feedback.ok ? 'Correct!' : 'Review:'}</strong> ${esc(d.feedback.msg)}</span>
                  ${d.feedback.hold ? `<button type="button" class="cu-btn cu-primary" data-action="next-drill">Next tracing →</button>` : ''}
                </div>
              </div>` : ''}
            </section>
          </div>
          <aside class="cu-side-col">
            <div class="cu-panel-box">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="cu-kicker" style="margin:0">Mastery</span>
                <span class="cu-mastery-pill">${masteryPct}% · ${overall.ok}/${overall.n}</span>
              </div>
              <div class="cu-progress-track" aria-hidden="true"><div class="cu-progress-fill" style="width:${masteryPct}%"></div></div>
              <div>${pool.map(p => {
                const s = d.stats[p.id] || { ok: 0, n: 0 }, pips = Math.min(5, Math.floor((s.ok / Math.max(1, s.n)) * 5 * Math.min(1, s.n / 3)));
                return `<div class="cu-mastery-row"><span>${esc(p.name)}</span><span style="display:inline-flex;align-items:center;gap:8px;flex:none"><span class="cu-mono-meta">${s.ok}/${s.n}</span><span class="cu-pips">${[0, 1, 2, 3, 4].map(k => `<i class="cu-pip ${k < pips ? 'on' : ''}"></i>`).join('')}</span></span></div>`;
              }).join('')}</div>
              ${overall.n > 0 ? `<button type="button" class="cu-btn" data-action="reset-drill-stats">Reset mastery stats</button>` : ''}
            </div>
          </aside>
        </div>
      </div>`;
    }

    function curIdOrNull(d) {
      return d && d.current && d.current.chosen ? d.current.chosen.id : null;
    }

    function renderChallenge() {
      const ch = state.challenge;
      if (!ch.questions.length) ch.questions = buildChallengeSet(state.level, ch.types);
      const q = ch.questions[ch.qIdx];
      const st = isolatedCaseState(q.target);
      const m = computeModel(st), ecg = ecgForState(st, m);
      const ans = ch.answers[ch.qIdx];
      const answeredCount = ch.questions.filter((qq, i) => isChallengeAnswered(qq, ch.answers[i])).length;
      const score = ch.questions.filter((qq, i) => isChallengeCorrect(qq, ch.answers[i])).length;
      const leadOrder = ['I', 'aVR', 'V1', 'V4', 'II', 'aVL', 'V2', 'V5', 'III', 'aVF', 'V3', 'V6'];
      const qTypeOpts = [['culprit', 'Localize territory'], ['place', 'Mark vessel'], ['predict', 'Score 12-lead'], ['sign', 'Spot OMI sign']];
      const poolLbl = state.level === 'fellow' ? 'Advanced OMI pool' : state.level === 'resident' ? 'Core territories + OMI signs pool' : 'Core territories pool';
      const vesselChoices = [
        ['lm', 'LM'], ['lad-prox', 'pLAD'], ['lad-mid-s1', 'mLAD'], ['lad-dist', 'dLAD'],
        ['s1', 'S1'], ['d1', 'D1'], ['lcx-prox', 'pLCx'], ['om1', 'OM1'], ['lcx-dist', 'dLCx'],
        ['rca-prox', 'pRCA'], ['rv-branch', 'RV'], ['rca-mid', 'mRCA'], ['rca-dist', 'dRCA'], ['pda', 'PDA']
      ];
      const narTarget = NARRATIVES[q.target.culprit === 'none' ? q.target.mimic : q.target.culprit] || { summary: q.target.sub };
      const qAnswered = isChallengeAnswered(q, ans);
      const qCorrect = isChallengeCorrect(q, ans);

      let leftHtml = '';
      let rightHtml = '';
      if (!ch.done) {
        if (q.kind === 'place') {
          const pickedV = ans && ans.vessel;
          leftHtml = `<div class="cu-main-col">
            <section class="cu-card" aria-label="Target 12-lead ECG">
              <div class="cu-card-head"><div class="cu-card-title"><h2>Target 12-Lead ECG · Find the Culprit Artery</h2><span class="cu-mono-meta">${ecg.rate} bpm</span></div></div>
              <div class="cu-ecg-body"><div class="cu-ecg-paper-wrap"><div class="cu-ecg-grid">${leadOrder.map(l => renderLeadCellHtml(l, ecg, { showSt: qAnswered, interactive: false })).join('')}</div></div></div>
            </section>
            <section class="cu-card" aria-label="Interactive 3D coronary tree placement">
              <div class="cu-card-head"><div class="cu-card-title"><h2>Interactive 3D Coronary Tree</h2><span class="cu-mono-meta">${qAnswered ? ('Truth: ' + esc(CULPRITS[q.target.culprit]?.label || q.target.culprit)) : (pickedV ? ('Selected: ' + esc(CULPRITS[pickedV]?.short || pickedV)) : 'Click an artery')}</span></div></div>
              <div class="cu-stage-toolbar">
                ${renderCamBarHtml(false)}
              </div>
              <div class="cu-stage-wrap">
                <div class="cu-canvas-box" data-heart-slot></div>
              </div>
              <div class="cu-vessel-pills" role="group" aria-label="Or pick vessel directly">${vesselChoices.map(([vk, lbl]) => `<button type="button" class="cu-btn${qAnswered && vk === q.target.culprit ? ' is-correct' : (qAnswered && pickedV === vk && !qCorrect ? ' is-wrong' : '')}" data-chal-vessel="${vk}" aria-pressed="${pickedV === vk}" ${qAnswered ? 'disabled' : ''}>${lbl}</button>`).join('')}</div>
            </section>
          </div>`;
          rightHtml = `<aside class="cu-panel-box">
            <strong>${esc(q.type)}</strong>
            <p class="cu-ctrl-help" style="margin:0">Examine the 12-lead ECG above, rotate or tap an artery on the 3D heart (or select a vessel chip), then lock in your localization.</p>
            <div class="cu-panel-box" style="padding:10px 12px;background:var(--cu-bg)">
              <span class="cu-kicker" style="margin:0">Selected vessel</span>
              <strong>${pickedV ? esc(CULPRITS[pickedV]?.label || pickedV) : 'None selected yet'}</strong>
            </div>
            ${!qAnswered ? `<button type="button" class="cu-btn cu-primary" data-action="chal-check-place" ${pickedV ? '' : 'disabled'}>Confirm vessel localization</button>`
              : `<div class="cu-drill-banner ${qCorrect ? 'is-ok' : 'is-bad'}"><strong>${qCorrect ? 'Exact localization!' : 'Expected: ' + esc(CULPRITS[q.target.culprit]?.label || q.target.name)}</strong><p style="margin:4px 0 0">${esc(narTarget.summary)}</p></div>
                 <button type="button" class="cu-btn cu-primary" data-action="next-chal">${ch.qIdx === 9 ? 'Finish OSCE' : 'Next Station →'}</button>`}
          </aside>`;
        } else if (q.kind === 'predict') {
          const predObj = (ans && ans.preds) || {};
          const res = ans && ans.res;
          leftHtml = `<div class="cu-main-col">
            <section class="cu-card" aria-label="Occluded 3D coronary tree">
              <div class="cu-card-head"><div class="cu-card-title"><h2>Occluded Artery · ${esc(q.target.name)}</h2><span class="cu-mono-meta">${esc(q.target.sub)}</span></div></div>
              <div class="cu-stage-toolbar">
                ${renderCamBarHtml(false)}
              </div>
              <div class="cu-stage-wrap">
                <div class="cu-canvas-box" data-heart-slot></div>
              </div>
            </section>
            <section class="cu-card" aria-label="Score ST shifts grid">
              <div class="cu-card-head"><div class="cu-card-title"><h2>Score Each Lead (Cycle: Flat → STE ↑ → STD ↓)</h2><span class="cu-mono-meta">${Object.keys(predObj).length} tagged</span></div></div>
              <div class="cu-ecg-body">
                <div class="cu-predict-grid">${leadOrder.map(l => {
                  const val = predObj[l] || 'flat';
                  const lbl = val === 'ste' ? '↑ STE' : val === 'std' ? '↓ STD' : '— Flat';
                  const gr = qAnswered && res ? res.detail[l] : null;
                  const mark = gr ? (gr.ok ? ' ✓' : ' → ' + gr.expected.toUpperCase()) : '';
                  return `<button type="button" class="cu-pred-cell" data-pred-pick="${val}" data-chal-pred-lead="${l}" ${qAnswered ? 'disabled' : ''}><strong>${l}</strong><span>${lbl}${mark}</span></button>`;
                }).join('')}</div>
                ${qAnswered ? `<div class="cu-ecg-paper-wrap" style="margin-top:10px"><div class="cu-ecg-grid">${leadOrder.map(l => renderLeadCellHtml(l, ecg, { showSt: true, interactive: false })).join('')}</div></div>` : ''}
              </div>
            </section>
          </div>`;
          rightHtml = `<aside class="cu-panel-box">
            <strong>${esc(q.type)}</strong>
            <p class="cu-ctrl-help" style="margin:0">Based on the occluded artery on the 3D heart above, predict which leads show ST elevation (↑ STE), reciprocal ST depression (↓ STD), or stay flat. Passing threshold: ≥9/12 accurate.</p>
            ${!qAnswered ? `<div class="cu-pill-row">
              <button type="button" class="cu-btn cu-primary" data-action="chal-check-predict">Check 12-lead predictions</button>
              <button type="button" class="cu-btn" data-action="chal-clear-predict">Clear</button>
            </div>`
              : `<div class="cu-drill-banner ${qCorrect ? 'is-ok' : 'is-bad'}"><strong>${res.correct} / 12 leads accurate · ${qCorrect ? 'Passed!' : 'Needs ≥9/12'}</strong><p style="margin:4px 0 0">${esc(narTarget.summary)}</p></div>
                 <button type="button" class="cu-btn cu-primary" data-action="next-chal">${ch.qIdx === 9 ? 'Finish Exam' : 'Next Question →'}</button>`}
          </aside>`;
        } else {
          leftHtml = `<section class="cu-card"><div class="cu-card-head"><div class="cu-card-title"><h2>${esc(q.type)}</h2><span class="cu-mono-meta">${ecg.rate} bpm</span></div></div>
            <div class="cu-ecg-body"><div class="cu-ecg-paper-wrap"><div class="cu-ecg-grid">${leadOrder.map(l => renderLeadCellHtml(l, ecg, { showSt: qAnswered, interactive: false })).join('')}</div></div></div>
          </section>`;
          rightHtml = `<aside class="cu-panel-box">
            <strong>${q.kind === 'sign' ? 'Which OMI sign or STEMI mimic is this?' : 'Which culprit vessel or pattern produced this tracing?'}</strong>
            <div style="display:grid;gap:7px">${q.choices.map(c => {
              const cls = qAnswered && c.id === q.target.id ? ' is-correct'
                : (qAnswered && ans === c.id && c.id !== q.target.id ? ' is-wrong' : '');
              return `<button type="button" class="cu-btn${cls}" style="justify-content:flex-start;text-align:left" data-chal-pick="${c.id}" aria-pressed="${ans === c.id}">${esc(c.name)} · ${esc(c.sub)}</button>`;
            }).join('')}</div>
            ${qAnswered ? `<div class="cu-drill-banner ${qCorrect ? 'is-ok' : 'is-bad'}"><strong>${qCorrect ? 'Correct!' : 'Expected: ' + esc(q.target.name)}</strong><p style="margin:4px 0 0">${esc(narTarget.summary)}</p></div><button type="button" class="cu-btn cu-primary" data-action="next-chal">${ch.qIdx === 9 ? 'Finish Exam' : 'Next Question →'}</button>` : ''}
          </aside>`;
        }
      }

      return `<div class="cu-subpage">
        <div class="cu-shift-bar">
          <div class="cu-pill-row">
            <span class="cu-mono-meta" role="note">Depth pool: ${poolLbl}</span>
            <div class="cu-pill-row" role="group" aria-label="Challenge question types">${qTypeOpts.map(([k, lbl]) => `<button type="button" class="cu-chip" data-chal-type="${k}" aria-pressed="${ch.types.includes(k)}">${lbl}</button>`).join('')}</div>
          </div>
          <div class="cu-vitals"><span>Question ${ch.qIdx + 1} / 10</span><span>Score: ${score} / ${answeredCount}</span><button type="button" class="cu-btn" data-action="restart-chal">New 10-case set</button></div>
        </div>
        ${ch.done ? `<div class="cu-panel-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <h2 style="margin:0">Board OSCE Complete · ${score} / 10</h2>
            <button type="button" class="cu-btn cu-primary" data-action="restart-chal">Start new 10-station OSCE</button>
          </div>
          <p class="cu-ctrl-help" style="margin:0">Review any missed item below or inspect its 3D flow and pharmacology guardrails in Live Lab.</p>
          <div class="cu-chal-summary-list">${ch.questions.map((qq, i) => {
            const ok = isChallengeCorrect(qq, ch.answers[i]);
            return `<div class="cu-map-row">
              <span><strong>Q${i + 1}</strong> · ${esc(qq.target.name)} <span class="cu-mono-meta">(${esc(qq.kind)})</span></span>
              <span style="display:inline-flex;align-items:center;gap:8px;flex:none">
                <span class="cu-status-badge ${ok ? 'is-ok' : 'is-bad'}">${ok ? '✓ Pass' : '✕ Review'}</span>
                <button type="button" class="cu-chip" data-load-state='${esc(JSON.stringify(qq.target))}'>Live Lab →</button>
              </span>
            </div>`;
          }).join('')}</div>
        </div>`
          : `<div class="cu-explore-grid">${leftHtml}${rightHtml}</div>`}
      </div>`;
    }

    function persistProgress() {
      saveMasteryState({
        level: state.level,
        patientProfile: state.patientProfile,
        stats: state.drill.stats,
        bestStreak: state.bestStreak,
        solvedCases: state.solvedCases,
        courseAnswers: state.courseAnswers
      });
    }

    let atlasDispose = null;
    function unmountAtlas() {
      if (atlasDispose) {
        try { atlasDispose(); } catch (_) {}
        atlasDispose = null;
      }
    }
    async function mountInlineAtlas() {
      const slot = host.querySelector('[data-atlas-slot]');
      if (!slot || !slot.isConnected) return;
      try {
        const mod = window.CARDIAC_ATLAS || (window.EM_POCKET_UI?.loadAtlas ? await window.EM_POCKET_UI.loadAtlas() : null);
        if (!alive || !host.isConnected || state.mode !== 'explore' || state.exploreFocus !== 'anatomy' || !slot.isConnected) return;
        if (!mod || typeof mod.mount !== 'function') throw new Error('Cardiac Atlas unavailable');
        atlasDispose = mod.mount(slot, { initialMode: 'anatomy' });
      } catch (_) {
        if (!slot.isConnected) return;
        slot.innerHTML = '<div class="cu-panel-box" style="margin:14px"><h3>3D Cardiac Anatomy could not load</h3><p class="cu-sub">If you are offline, use Download all for offline in Settings, then try again.</p><p><a href="#settings">Settings &amp; offline download</a></p></div>';
      }
    }

    function renderAll() {
      unmountAtlas();
      const m = computeModel(state);
      const ecg = ecgForState(state, m);
      const headerHtml = state.mode === 'explore' ? '' : `<header class="cu-practice-bar">
        <div class="cu-top-brand">
          <p class="cu-kicker">The EM Pocket · ECG Practice &amp; Drills</p>
          <h1>Practice Arena</h1>
        </div>
        <div class="cu-top-right">
          <div class="cu-mode-bar" role="tablist" aria-label="Practice modes">${[['cases', 'ED Resus · 7'], ['drill', 'Pattern Reflex'], ['challenge', 'Board OSCE · 10'], ['course', 'Vector Guide · 6']].map(([k, l]) => `<button type="button" class="cu-mode-btn" role="tab" data-mode="${k}" aria-selected="${state.mode === k}">${l}</button>`).join('')}<a class="cu-mode-btn cu-mode-link" href="#ecg-explorer">Case Finder ↗</a></div>
          <div class="cu-level-bar" role="group" aria-label="Trainee depth level">
            <span class="cu-level-lbl">Depth</span>
            ${[['novice', 'Medic', 'Clerkship / Medic'], ['resident', 'Resident', 'EM Resident'], ['fellow', 'Fellow', 'OMI Fellow']].map(([k, shortL, fullL]) => `<button type="button" class="cu-level-btn" data-level="${k}" aria-pressed="${state.level === k}" title="${fullL}">${shortL}</button>`).join('')}
          </div>
        </div>
      </header>`;
      host.innerHTML = `<div class="culprit-studio" data-mob-tab="${state.mobTab}" data-mob-opts="${state.mobOptsOpen ? '1' : '0'}" data-explore-focus="${state.exploreFocus}">
        ${headerHtml}
        ${state.mode === 'explore' ? renderExplore(m, ecg) : state.mode === 'course' ? renderCourse() : state.mode === 'cases' ? renderShiftCases() : state.mode === 'challenge' ? renderChallenge() : renderDrill()}
        <details class="cu-about">
          <summary>Architecture, physiological model &amp; clinical scope</summary>
          <div class="cu-about-grid">
            <p><strong>Original Studio Engine.</strong> Built independently inside The EM Pocket: 19-segment myocardial perfusion allocation (17 AHA LV + 2 RV walls), dynamic dominance/wraparound/ramus branching, and synchronized intracardiac pressure-valve biomechanics.</p>
            <p><strong>Electrophysiology &amp; Geometry.</strong> Limb leads synthesize I and II directly and derive III, aVR, aVL, and aVF algebraically so reciprocal shifts strictly preserve Einthoven and Goldberger identities; chest leads combine 3D injury vectors with segmental proximity.</p>
            <p><strong>Evolution &amp; POCUS Coupling.</strong> Time-course progression models hyperacute T waves, J-point elevation, terminal QRS distortion, Q waves, and Wellens patterns while B-mode ultrasound windows drive regional thickening, LVEF, and WMSI.</p>
            <p><strong>Scope &amp; Guidelines.</strong> Aligned with Fifth UDMI (2026) and 2025 ACC/AHA/ACEP/NAEMSP/SCAI ACS guidance for bedside education. Teaching simulation only — always correlate with real clinical findings, serial ECGs, and local protocols.</p>
          </div>
        </details>
        <p class="cu-caveat">The EM Pocket independent educational simulation — never replaces bedside clinical judgment or institutional protocols.</p>
      </div>`;
      const slot = host.querySelector('[data-heart-slot]');
      if (slot) {
        slot.replaceWith(heartBox);
        renderHeartStage(m);
      }
      if (state.mode === 'explore' && state.exploreFocus === 'anatomy') {
        mountInlineAtlas();
      } else {
        drawAllEchoes(m, ecg);
      }
    }

    function drawAllEchoes(m, ecgOpt) {
      if (state.mode === 'explore') {
        const ecg = ecgOpt || ecgForState(state, m);
        const rate = ecg.rate;
        const respPhase = (performance.now() / 4200) % 1; // ~14 breaths/min teaching clock
        host.querySelectorAll('.cu-echo-canvas:not([data-together-echo]):not([data-together-compare])').forEach(cv => drawEchoView(cv, cv.dataset.echo, m, echoPhase, state, rate, ecg, { respPhase }));
        host.querySelectorAll('[data-mmode]').forEach(cv => drawMMode(cv, m, echoPhase, state, rate));
        host.querySelectorAll('[data-spectral]').forEach(cv => drawSpectralDoppler(cv, m, echoPhase, state, rate));
        const tCv = host.querySelector('[data-together-echo]');
        if (tCv) {
          const lead = togetherLeadFor(ecg, state.togetherLead || state.focusedLead);
          const calm = Object.assign({}, state, { highlightRwma: state.togetherExpanded ? state.highlightRwma : false });
          drawEchoView(tCv, tCv.dataset.echo, m, echoPhase, calm, rate, ecg, { stripLead: lead, highlightSegs: LEAD_SEGMENTS[lead] || [], respPhase });
        }
        const cmpCv = host.querySelector('[data-together-compare]');
        if (cmpCv) {
          const lead = togetherLeadFor(ecg, state.togetherLead || state.focusedLead);
          const normalState = Object.assign({}, state, { culprit: 'none', mimic: 'none', conduction: 'normal', subendocardial: 0, highlightRwma: false });
          const normalModel = computeModel(normalState);
          drawEchoView(cmpCv, cmpCv.dataset.echo, normalModel, echoPhase, normalState, rate, ecg, { stripLead: lead, respPhase });
        }
      } else if (state.mode === 'cases' && state.shiftActions.echo) {
        const c = SHIFT_CASES[state.shiftCaseIdx];
        const st = isolatedCaseState(state.shiftActions.repeat ? c.evolved : c.initial);
        const sm = computeModel(st), se = ecgForState(st, sm);
        host.querySelectorAll('[data-shift-echo]').forEach(cv => drawEchoView(cv, cv.dataset.shiftEcho, sm, echoPhase, st, se.rate, se));
      } else if (state.mode === 'drill' && state.drill.deck === 'echo' && state.drill.current) {
        const chosen = state.drill.current.chosen;
        const st = isolatedCaseState(chosen);
        const dm = computeModel(st), de = ecgForState(st, dm);
        host.querySelectorAll('[data-drill-echo]').forEach(cv => drawEchoView(cv, cv.dataset.drillEcho, dm, echoPhase, st, de.rate, de));
      }
    }

    function activeCaseRate() {
      if (state.mode === 'cases' && state.shiftActions.echo) {
        const c = SHIFT_CASES[state.shiftCaseIdx];
        const st = isolatedCaseState(state.shiftActions.repeat ? c.evolved : c.initial);
        const sm = computeModel(st);
        return ecgForState(st, sm).rate;
      }
      if (state.mode === 'drill' && state.drill.deck === 'echo' && state.drill.current) {
        const st = isolatedCaseState(state.drill.current.chosen);
        const dm = computeModel(st);
        return ecgForState(st, dm).rate;
      }
      return 74;
    }

    function tick(now) {
      if (!alive || !host.isConnected) return;
      const dt = Math.min(0.08, (now - lastTime) / 1000);
      lastTime = now;
      if (state.mode === 'explore') {
        if (state.exploreFocus !== 'anatomy') {
          const m = computeModel(state);
          const curEcg = ecgForState(state, m);
          const speedMult = state.echoPaused ? 0 : clamp(Number(state.echoSpeed || 1), 0.25, 2.5);
          const hz = (clamp(curEcg.rate, 36, 170) / 60) * speedMult;
          echoPhase = (echoPhase + dt * hz) % 1;
          drawAllEchoes(m, curEcg);
          if (state.spin) state.yaw += dt * 0.34;
          const cyc = renderHeartStage(m, curEcg, dt * speedMult);
          syncCycleDockUI(cyc);
          if (state.playingEvolution) {
            state.phase += dt * 0.14;
            if (state.phase > 1) { state.phase = 1; state.playingEvolution = false; renderAll(); }
            else {
              const slider = host.querySelector('[data-control="phase"]');
              if (slider) {
                slider.value = String(state.phase);
                slider.style.setProperty('--control-value', String(state.phase));
              }
              if (Math.floor((echoPhase - dt * hz) * 6) !== Math.floor(echoPhase * 6)) syncExploreLiveUI(m, curEcg);
            }
          }
        }
      } else {
        const rate = activeCaseRate();
        const speedMult = state.echoPaused ? 0 : clamp(Number(state.echoSpeed || 1), 0.25, 2.5);
        const hz = (clamp(rate, 36, 170) / 60) * speedMult;
        echoPhase = (echoPhase + dt * hz) % 1;
        if ((state.mode === 'cases' && state.shiftActions.echo) || (state.mode === 'drill' && state.drill.deck === 'echo')) {
          drawAllEchoes();
        }
        if (state.mode === 'challenge' && host.querySelector('#cuHeartCanvas')) {
          renderHeartStage();
        }
        if (state.mode === 'drill' && state.drill.mode === 'sprint' && state.drill.running) {
          sprintAccum += dt;
          if (sprintAccum >= 1) {
            const whole = Math.floor(sprintAccum);
            sprintAccum -= whole;
            state.drill.sprintLeft = Math.max(0, state.drill.sprintLeft - whole);
            const tEl = host.querySelector('[data-drill-timer]');
            if (tEl) tEl.textContent = '⏱ ' + state.drill.sprintLeft + 's';
            if (state.drill.sprintLeft <= 0) {
              state.drill.running = false;
              state.drill.sprintEnded = true;
              renderAll();
            }
          }
        }
      }
      raf = requestAnimationFrame(tick);
    }

    host.addEventListener('click', ev => {
      if (ev.target && ev.target.closest && ev.target.closest('[data-atlas-slot]')) return;
      const segEl = ev.target.closest('[data-seg-inspect]');
      if (segEl) {
        const sid = Number(segEl.dataset.segInspect);
        state.selectedSeg = state.selectedSeg === sid ? null : sid;
        renderAll();
        return;
      }
      const leadFocusEl = ev.target.closest('[data-focus-lead]');
      if (leadFocusEl && !ev.target.closest('button')) {
        focusLeadEye(leadFocusEl.dataset.focusLead);
        return;
      }
      const echoLinkEl = ev.target.closest('[data-echo-link]');
      if (echoLinkEl) {
        const v = echoLinkEl.dataset.echoLink;
        state.linkedEchoView = state.linkedEchoView === v ? null : v;
        renderAll();
        return;
      }
      const btn = ev.target.closest('button'); if (!btn) return;
      if (btn.dataset.selfCall) {
        const m = computeModel(state), ecg = ecgForState(state, m);
        const exp = expectedSelfCall(state, m, ecg, evaluateClinicalAlert(state, m, ecg));
        const ok = btn.dataset.selfCall === exp;
        state.quizScore.total += 1;
        if (ok) state.quizScore.ok += 1;
        state.selfCall = { picked: btn.dataset.selfCall, expected: exp, ok };
        state.hideDx = false;
        renderAll();
        return;
      }
      if (btn.dataset.mode) {
        if (state.mode === 'drill') state.drill.running = false;
        state.mode = btn.dataset.mode;
        renderAll();
        return;
      }
      if (btn.dataset.level) {
        state.level = btn.dataset.level;
        persistProgress();
        if (state.mode === 'challenge') {
          state.challenge.questions = buildChallengeSet(state.level, state.challenge.types);
          state.challenge.qIdx = 0; state.challenge.answers = []; state.challenge.done = false;
        }
        renderAll(); return;
      }
      if (btn.dataset.patientProf && PATIENT_PROFILES[btn.dataset.patientProf]) { state.patientProfile = btn.dataset.patientProf; persistProgress(); renderAll(); return; }
      if (btn.dataset.drillSub) { state.mode = btn.dataset.drillSub === 'osce' ? 'challenge' : 'drill'; renderAll(); return; }
      if (btn.dataset.drillMode) {
        state.drill.mode = btn.dataset.drillMode === 'sprint' ? 'sprint' : 'practice';
        state.drill.running = false;
        state.drill.sprintLeft = 60;
        state.drill.sprintEnded = false;
        state.drill.sprintScore = 0;
        state.drill.sprintTotal = 0;
        state.drill.sprintStreak = 0;
        state.drill.feedback = null;
        sprintAccum = 0;
        renderAll();
        return;
      }
      if (btn.dataset.mobTab) { state.mobTab = btn.dataset.mobTab; renderAll(); return; }
      if (btn.dataset.summaryTab) { state.summaryTab = btn.dataset.summaryTab; renderAll(); return; }
      if (btn.dataset.exploreFocusBtn) { state.exploreFocus = btn.dataset.exploreFocusBtn; renderAll(); return; }
      if (btn.dataset.preset) { applyPreset(btn.dataset.preset); return; }
      if (btn.dataset.rightTab) { state.rightTab = btn.dataset.rightTab; renderAll(); return; }
      if (btn.dataset.cam && CAMS[btn.dataset.cam]) {
        state.activeCam = btn.dataset.cam;
        state.yaw = CAMS[btn.dataset.cam].yaw;
        state.pitch = CAMS[btn.dataset.cam].pitch;
        host.querySelectorAll('[data-cam]').forEach(el => el.setAttribute('aria-pressed', el.dataset.cam === btn.dataset.cam ? 'true' : 'false'));
        const noteEl = host.querySelector('[data-cam-note]');
        if (noteEl && !state.hoveredVessel) noteEl.textContent = CAM_GANTRY_NOTES[state.activeCam] || '';
        renderHeartStage();
        return;
      }
      if (btn.dataset.heartLayer) { setHeartLayer(btn.dataset.heartLayer); renderAll(); return; }
      if (btn.dataset.overlay) {
        state[btn.dataset.overlay] = !state[btn.dataset.overlay];
        if (btn.dataset.overlay === 'xray' && state.xray) state.heartLayer = 'flow';
        else if (btn.dataset.overlay === 'showConduction' && state.showConduction) state.heartLayer = 'electrical';
        else if (!state.xray && !state.showConduction && !state.showBloodFlow) state.heartLayer = 'coronary';
        renderAll();
        return;
      }
      if (btn.dataset.ecgTheme) { state.ecgTheme = ['auto', 'paper', 'scope'].includes(btn.dataset.ecgTheme) ? btn.dataset.ecgTheme : 'auto'; renderAll(); return; }
      if (btn.dataset.step) { state.abComparePrev = null; stepProxDist(Number(btn.dataset.step)); return; }
      if (btn.dataset.arteryTrunk) {
        const targetCulprit = btn.dataset.arteryTrunk;
        state.culprit = targetCulprit;
        state.mimic = 'none';
        state.activePreset = '';
        state.abComparePrev = null;
        setHeartLayer('coronary');
        if (targetCulprit === 'lcx-prox') { state.yaw = 2.35; state.pitch = -0.04; state.activeCam = 'post'; }
        else if (targetCulprit === 'rca-prox') { state.yaw = -1.15; state.pitch = 0.08; state.activeCam = 'rao'; }
        else { state.yaw = CAMS.ap.yaw; state.pitch = CAMS.ap.pitch; state.activeCam = 'ap'; }
        renderAll();
        return;
      }
      if (btn.dataset.pickCulprit) {
        state.culprit = btn.dataset.pickCulprit;
        state.mimic = 'none';
        state.activePreset = '';
        state.abComparePrev = null;
        setHeartLayer('coronary');
        renderAll();
        return;
      }
      if (btn.dataset.rep) { state.reperfusion = btn.dataset.rep; state.abComparePrev = null; renderAll(); return; }
      if (btn.dataset.phaseJump) { state.phase = Number(btn.dataset.phaseJump); state.playingEvolution = false; renderAll(); return; }
      if (btn.dataset.focusLead) { focusLeadEye(btn.dataset.focusLead); return; }
      if (btn.dataset.predLead) { const l = btn.dataset.predLead; const nx = { flat: 'ste', ste: 'std', std: 'flat' }[state.predictions[l] || 'flat']; if (nx === 'flat') delete state.predictions[l]; else state.predictions[l] = nx; state.predictChecked = false; renderAll(); return; }
      if (btn.dataset.echoView) { state.echoView = btn.dataset.echoView; renderAll(); return; }
      if (btn.dataset.togetherView) { state.togetherView = btn.dataset.togetherView; renderAll(); return; }
      if (btn.dataset.togetherLead) { state.togetherLead = btn.dataset.togetherLead; state.focusedLead = btn.dataset.togetherLead; renderAll(); return; }
      if (btn.dataset.echoSpeed) {
        state.echoSpeed = Number(btn.dataset.echoSpeed) || 1;
        state.echoPaused = false;
        if (state.mode === 'explore') syncExploreLiveUI(); else renderAll();
        return;
      }
      if (btn.dataset.rateStep) {
        const baseM = computeModel(state);
        const baseEcg = ecgForState(state, baseM);
        const curRate = state.rateOverride !== null ? state.rateOverride : baseEcg.rate;
        state.rateOverride = clamp(Math.round(curRate + Number(btn.dataset.rateStep)), 40, 160);
        if (state.mode === 'explore') syncExploreLiveUI(); else renderAll();
        return;
      }
      if (btn.dataset.dom) { state.anatomy.dominance = btn.dataset.dom; renderAll(); return; }
      if (btn.dataset.mimic) { state.mimic = btn.dataset.mimic; state.activePreset = btn.dataset.mimic === 'none' ? '' : btn.dataset.mimic; state.abComparePrev = null; renderAll(); return; }
      if (btn.dataset.cond) { setConductionMode(btn.dataset.cond); return; }
      if (btn.dataset.courseAns) { const [id, i] = btn.dataset.courseAns.split(':'); state.courseAnswers[id] = Number(i); persistProgress(); renderAll(); return; }
      if (btn.dataset.courseJump) {
        state.courseFocusId = btn.dataset.courseJump;
        renderAll();
        const card = host.querySelector('#cu-mod-' + btn.dataset.courseJump);
        if (card && typeof card.scrollIntoView === 'function') card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (btn.dataset.loadState) { try { const loaded = JSON.parse(btn.dataset.loadState); Object.assign(state, { mimic: 'none', subendocardial: 0, conduction: 'normal', deWinter: false, swirl: false, reperfusion: 'occluded', phase: 0.38 }, loaded, { mode: 'explore', activePreset: '', abComparePrev: null }); if (loaded.wraparound !== undefined) state.anatomy.wraparound = loaded.wraparound; renderAll(); } catch (e) {} return; }
      if (btn.dataset.shiftIdx !== undefined) { state.shiftCaseIdx = Number(btn.dataset.shiftIdx); state.shiftMinutes = 0; state.shiftActions = { repeat: false, supp: false, echo: false, trop: false, asa: false, gtn: false, fluid: false, calc: false }; state.shiftOutcome = null; renderAll(); return; }
      if (btn.dataset.shiftAct) { const [k, mins] = btn.dataset.shiftAct.split(':'); state.shiftActions[k] = true; state.shiftMinutes += Number(mins); renderAll(); return; }
      if (btn.dataset.shiftDecide) {
        const c = SHIFT_CASES[state.shiftCaseIdx];
        const dec = btn.dataset.shiftDecide;
        const ok = c.urgentAngioPreferred ? (dec === 'urgent' || dec === 'omi') : ((dec === 'omi') === c.isOmi);
        const harmGtn = state.shiftActions.gtn && c.truth === 'proximal-rca' && !state.shiftActions.fluid;
        const tropDelay = state.shiftActions.trop && c.isOmi;
        const notes = [];
        if (harmGtn) notes.push('Hazard: GTN given in RV infarction without fluids (preload crash).');
        if (tropDelay) notes.push('Delay: waiting 45 min for troponin delayed reperfusion.');
        if (c.urgentAngioPreferred && dec === 'omi') notes.push('Note: urgent inpatient angiography (rather than immediate STEMI activation) is standard while pain-free.');
        if (ok && !harmGtn) { state.solvedCases[c.id] = true; persistProgress(); }
        let title = ok ? (c.urgentAngioPreferred ? 'Urgent angiography arranged (+' + state.shiftMinutes + ' min)' : c.isOmi ? 'Cath lab activated appropriately (+' + state.shiftMinutes + ' min)' : 'Avoided false cath lab activation!') : (c.isOmi ? 'Missed OMI! Re-examine ECG & B-mode POCUS' : 'False cath lab activation on OMI mimic');
        if (harmGtn) title = 'Decision ' + (ok ? 'right' : 'wrong') + ' — Harm from GTN in RV infarction!';
        state.shiftOutcome = { ok: ok && !harmGtn, title: notes.length ? title + ' · ' + notes.join(' ') : title };
        renderAll(); return;
      }
      if (btn.dataset.drillDeck) {
        state.drill.deck = btn.dataset.drillDeck;
        state.drill.running = false;
        state.drill.sprintLeft = 60;
        state.drill.sprintEnded = false;
        sprintAccum = 0;
        state.drill.current = makeDrillItem(state.drill.deck);
        state.drill.feedback = null;
        renderAll();
        return;
      }
      if (btn.dataset.drillPick) {
        const d = state.drill;
        if (d.mode === 'sprint' && d.sprintEnded) return;
        if (d.mode === 'practice' && d.feedback && d.feedback.hold) return;
        if (d.mode === 'sprint' && !d.running) { d.running = true; sprintAccum = 0; }
        const cur = d.current.chosen, ok = btn.dataset.drillPick === cur.id;
        d.total++;
        if (d.mode === 'sprint') d.sprintTotal++;
        if (ok) {
          d.score++; d.streak++;
          if (d.mode === 'sprint') { d.sprintScore++; d.sprintStreak++; }
          state.bestStreak = Math.max(state.bestStreak || 0, d.streak);
        } else {
          d.streak = 0;
          if (d.mode === 'sprint') d.sprintStreak = 0;
        }
        d.stats[cur.id] = d.stats[cur.id] || { ok: 0, n: 0 };
        d.stats[cur.id].n++;
        if (ok) d.stats[cur.id].ok++;
        const hold = d.mode === 'practice' && (!!d.explain || state.level === 'novice' || !ok);
        d.feedback = { ok, pickedId: btn.dataset.drillPick, hold, msg: [cur.name, cur.sub].filter(Boolean).join(' — ') };
        if (!hold) d.current = makeDrillItem(d.deck, cur.id);
        persistProgress();
        renderAll();
        return;
      }
      if (btn.dataset.chalType) {
        const k = btn.dataset.chalType;
        const curTypes = state.challenge.types || ['culprit', 'place', 'predict', 'sign'];
        if (curTypes.includes(k) && curTypes.length > 1) state.challenge.types = curTypes.filter(x => x !== k);
        else if (!curTypes.includes(k)) state.challenge.types = curTypes.concat([k]);
        state.challenge.questions = buildChallengeSet(state.level, state.challenge.types);
        state.challenge.qIdx = 0; state.challenge.answers = []; state.challenge.done = false;
        renderAll();
        return;
      }
      if (btn.dataset.chalVessel) {
        const ch = state.challenge;
        const curAns = ch.answers[ch.qIdx] || { vessel: null, submitted: false };
        if (!curAns.submitted) {
          ch.answers[ch.qIdx] = { vessel: btn.dataset.chalVessel, submitted: false };
          renderAll();
        }
        return;
      }
      if (btn.dataset.chalPredLead) {
        const ch = state.challenge;
        const curAns = ch.answers[ch.qIdx] || { preds: {}, submitted: false };
        if (!curAns.submitted) {
          const l = btn.dataset.chalPredLead;
          const preds = Object.assign({}, curAns.preds || {});
          const nx = { flat: 'ste', ste: 'std', std: 'flat' }[preds[l] || 'flat'];
          if (nx === 'flat') delete preds[l]; else preds[l] = nx;
          ch.answers[ch.qIdx] = { preds, submitted: false };
          renderAll();
        }
        return;
      }
      if (btn.dataset.chalPick) { state.challenge.answers[state.challenge.qIdx] = btn.dataset.chalPick; renderAll(); return; }

      const act = btn.dataset.action;
      if (act === 'spin') { state.spin = !state.spin; renderAll(); }
      else if (act === 'toggle-controls') { state.controlsOpen = !state.controlsOpen; renderAll(); }
      else if (act === 'preset-prev' || act === 'preset-next') {
        const seq = ['baseline', ...ALL_PRESETS.map(p => p.id)];
        const curKey = (state.culprit === 'none' && state.mimic === 'none') ? 'baseline' : (state.activePreset || 'lad-prox');
        const idx = Math.max(0, seq.indexOf(curKey));
        const nextId = seq[(idx + (act === 'preset-next' ? 1 : -1) + seq.length) % seq.length];
        if (nextId === 'baseline') { state.culprit = 'none'; state.mimic = 'none'; state.activePreset = ''; state.abComparePrev = null; renderAll(); }
        else applyPreset(nextId);
      }
      else if (act === 'reset-course') { state.courseAnswers = {}; state.courseFocusId = null; persistProgress(); renderAll(); }
      else if (act === 'random-case') {
        const unsolved = SHIFT_CASES.map((sc, idx) => ({ sc, idx })).filter(x => !state.solvedCases?.[x.sc.id] && x.idx !== state.shiftCaseIdx);
        const pool = unsolved.length ? unsolved : SHIFT_CASES.map((sc, idx) => ({ sc, idx })).filter(x => x.idx !== state.shiftCaseIdx);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        if (pick) { state.shiftCaseIdx = pick.idx; state.shiftMinutes = 0; state.shiftActions = { repeat: false, supp: false, echo: false, trop: false, asa: false, gtn: false, fluid: false, calc: false }; state.shiftOutcome = null; renderAll(); }
      }
      else if (act === 'ab-compare') { toggleABCompare(); }
      else if (act === 'ab-flip') { flipABCompare(); }
      else if (act === 'next-unknown-case') {
        const pool = ALL_PRESETS.filter(p => p.id !== state.activePreset);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        state.hideDx = true;
        if (pick) applyPreset(pick.id);
      }
      else if (act === 'toggle-hide-dx') { state.hideDx = !state.hideDx; if (state.hideDx) state.selfCall = null; renderAll(); }
      else if (act === 'random-studio-case') {
        const pool = ALL_PRESETS.filter(p => p.id !== state.activePreset);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        if (pick) applyPreset(pick.id);
      }
      else if (act === 'clear-echo-link') { state.linkedEchoView = null; renderAll(); }
      else if (act === 'toggle-serial') {
        if (state.serialSnap) {
          state.phase = state.serialSnap.phase;
          state.reperfusion = state.serialSnap.reperfusion;
          state.serialSnap = null;
          state.serialNote = '';
        } else {
          state.serialSnap = { phase: state.phase, reperfusion: state.reperfusion };
          if (state.mimic !== 'none' || state.culprit === 'none') {
            state.serialNote = 'Serial +15m: Static ST/T morphology (no dynamic ischemic shift) — argues against acute OMI.';
          } else if (state.reperfusion !== 'occluded') {
            state.reperfusion = 'occluded'; state.phase = 0.38;
            state.serialNote = 'Serial +15m: Re-occlusion shift (Wellens TWI pseudo-normalizing → recurrent STE).';
          } else if (state.phase < 0.20) {
            state.phase = 0.38;
            state.serialNote = 'Serial +15m: Hyperacute T waves evolving into diagnostic acute STE.';
          } else if (state.phase < 0.58) {
            state.phase = 0.68;
            state.serialNote = 'Serial +15m–3h: Ongoing ST evolution with deepening Q / T-wave inversion.';
          } else {
            state.phase = 0.12;
            state.serialNote = 'Serial vs early arrival: Dynamic ST/T trajectory confirms active evolution.';
          }
        }
        renderAll();
      }
      else if (act === 'toggle-mob-opts') { state.mobOptsOpen = !state.mobOptsOpen; renderAll(); }
      else if (act === 'toggle-mob-evo') { state.mobEvoOpen = !state.mobEvoOpen; renderAll(); }
      else if (act === 'toggle-mob-stage') { state.mobStageOpen = !state.mobStageOpen; renderAll(); }
      else if (act === 'toggle-mob-alert') { state.mobAlertOpen = !state.mobAlertOpen; renderAll(); }
      else if (act === 'scroll-scenarios') {
        state.mobTab = 'library';
        if (state.rightTab !== 'syndromes') state.rightTab = 'syndromes';
        renderAll();
        const dock = host.querySelector('#cu-scen-dock') || host.querySelector('.cu-mob-tabs');
        if (dock && typeof dock.scrollIntoView === 'function') dock.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      else if (act === 'toggle-together-expand') { state.togetherExpanded = !state.togetherExpanded; renderAll(); }
      else if (act === 'reset-echo-quality') { state.echoGain = 1; state.echoDepth = 16; state.echoHardWindow = false; state.echoDoppler = false; state.echoMmode = false; state.echoSpectral = false; state.echoCompareNormal = false; state.echoIvcCollapse = 45; renderAll(); }
      else if (act === 'toggle-echo-pause') { state.echoPaused = !state.echoPaused; if (state.mode === 'explore') syncExploreLiveUI(); else renderAll(); }
      else if (act === 'rate-auto') { state.rateOverride = null; if (state.mode === 'explore') syncExploreLiveUI(); else renderAll(); }
      else if (act === 'clear-clot') { state.culprit = 'none'; state.mimic = 'none'; state.activePreset = ''; state.abComparePrev = null; renderAll(); }
      else if (act === 'play-time') { if (state.phase >= 0.99) state.phase = 0; state.playingEvolution = !state.playingEvolution; renderAll(); }
      else if (act === 'predict') { state.predictMode = !state.predictMode; state.predictChecked = false; renderAll(); }
      else if (act === 'check-predict') { state.predictChecked = true; renderAll(); }
      else if (act === 'clear-predict') { state.predictions = {}; state.predictChecked = false; renderAll(); }
      else if (act === 'lead-tour') { const order = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6']; const i = order.indexOf(state.focusedLead); focusLeadEye(order[(i + 1) % order.length]); }
      else if (act === 'close-lead-eye') { state.leadEye = null; state.focusedLead = null; renderAll(); }
      else if (act === 'next-drill') { state.drill.current = makeDrillItem(state.drill.deck, state.drill.current?.chosen?.id); state.drill.feedback = null; renderAll(); }
      else if (act === 'start-sprint') {
        state.drill.mode = 'sprint';
        state.drill.sprintLeft = 60;
        state.drill.sprintEnded = false;
        state.drill.sprintScore = 0;
        state.drill.sprintTotal = 0;
        state.drill.sprintStreak = 0;
        state.drill.feedback = null;
        state.drill.running = true;
        sprintAccum = 0;
        state.drill.current = makeDrillItem(state.drill.deck, state.drill.current?.chosen?.id);
        renderAll();
      }
      else if (act === 'reset-drill-stats') {
        state.drill.stats = {}; state.drill.score = 0; state.drill.total = 0; state.drill.streak = 0; state.bestStreak = 0;
        persistProgress(); renderAll();
      }
      else if (act === 'chal-check-place') {
        const ch = state.challenge;
        const curAns = ch.answers[ch.qIdx];
        if (curAns && curAns.vessel) { curAns.submitted = true; renderAll(); }
      }
      else if (act === 'chal-check-predict') {
        const ch = state.challenge;
        const q = ch.questions[ch.qIdx];
        if (q) {
          const st = isolatedCaseState(q.target);
          const qm = computeModel(st), qEcg = ecgForState(st, qm);
          const curAns = ch.answers[ch.qIdx] || { preds: {} };
          ch.answers[ch.qIdx] = { preds: curAns.preds || {}, submitted: true, res: gradePredictions(qEcg, curAns.preds || {}) };
          renderAll();
        }
      }
      else if (act === 'chal-clear-predict') {
        state.challenge.answers[state.challenge.qIdx] = { preds: {}, submitted: false };
        renderAll();
      }
      else if (act === 'next-chal') { if (state.challenge.qIdx < 9) state.challenge.qIdx++; else state.challenge.done = true; renderAll(); }
      else if (act === 'restart-chal') { state.challenge.questions = buildChallengeSet(state.level, state.challenge.types); state.challenge.qIdx = 0; state.challenge.answers = []; state.challenge.done = false; renderAll(); }
    });

    function syncPlaybackButtons() {
      host.querySelectorAll('[data-action="toggle-echo-pause"]').forEach(b => {
        const isCircle = b.classList.contains('cu-play-circle');
        b.setAttribute('aria-pressed', isCircle ? String(!state.echoPaused) : String(state.echoPaused));
        b.textContent = isCircle ? (state.echoPaused ? '▶' : '❚❚') : (state.echoPaused ? '▶ Live' : '❚❚ Freeze');
      });
      host.querySelectorAll('[data-echo-speed]').forEach(b => {
        b.setAttribute('aria-pressed', String(!state.echoPaused && Number(b.dataset.echoSpeed) === state.echoSpeed));
      });
    }

    function syncExploreLiveUI(modelOpt, ecgOpt) {
      if (state.mode !== 'explore') return;
      const m = modelOpt || computeModel(state);
      const ecg = ecgOpt || ecgForState(state, m);
      const ctx = computeExploreContext(m, ecg);

      const phaseSlider = host.querySelector('[data-control="phase"]');
      if (phaseSlider) phaseSlider.setAttribute('aria-valuetext', ctx.phaseName);
      const timeLabels = host.querySelector('[data-cu-time-labels]');
      if (timeLabels) timeLabels.innerHTML = renderTimeLabelsHtml();
      const salvageSlot = host.querySelector('[data-cu-salvage-slot]');
      if (salvageSlot) salvageSlot.innerHTML = renderSalvageHtml(m, ctx.salvage);
      const triageSlot = host.querySelector('[data-cu-triage-slot]');
      if (triageSlot) triageSlot.innerHTML = renderTriageBannerHtml(m, ecg, ctx);
      const lesionSlot = host.querySelector('[data-cu-lesion-slot]');
      if (lesionSlot) lesionSlot.innerHTML = renderLesionDockHtml(m);
      const elecSlot = host.querySelector('[data-cu-elec-slot]');
      if (elecSlot) elecSlot.innerHTML = renderConductionDockHtml(m, ecg);

      host.querySelectorAll('[data-control="rate"]').forEach(el => {
        el.value = String(ecg.rate);
        el.style.setProperty('--control-value', String(ecg.rate));
      });
      host.querySelectorAll('[data-echo-hr-readout]').forEach(el => {
        el.textContent = ecg.rate + ' bpm';
      });
      host.querySelectorAll('[data-action="rate-auto"]').forEach(el => {
        el.setAttribute('aria-pressed', String(state.rateOverride === null));
        el.textContent = 'Auto (' + ecg.autoRate + ')';
      });
      syncPlaybackButtons();
      const ecgMeta = host.querySelector('[data-ecg-rate-meta]');
      if (ecgMeta) ecgMeta.textContent = `${ecg.rate} bpm · ${ecg.avDissociated ? 'PR Dissoc.' : 'PR ' + ecg.prMs + ' ms'} · QRS ${ecg.qrsMs} ms`;
      const echoMeta = host.querySelector('[data-echo-head-meta]');
      if (echoMeta) echoMeta.textContent = `LVEF ≈ ${m.lvef}% · ${ecg.rate} bpm`;
      const rwmaEl = host.querySelector('[data-cu-rwma]');
      if (rwmaEl) rwmaEl.innerHTML = renderRwmaHtml(m);
      const subendoVal = host.querySelector('[data-subendo-val]');
      if (subendoVal) subendoVal.textContent = state.subendocardial.toFixed(1);

      const ecgBody = host.querySelector('[data-cu-ecg-body]');
      if (ecgBody) ecgBody.innerHTML = renderEcgBodyHtml(m, ecg, ctx);
      const inspector = host.querySelector('[data-cu-inspector]');
      if (inspector) inspector.innerHTML = renderInspectorHtml(m, ecg, ctx);

      drawAllEchoes(m, ecg);
      const cyc = renderHeartStage(m, ecg);
      syncCycleDockUI(cyc);
    }

    host.addEventListener('input', ev => {
      if (ev.target && ev.target.closest && ev.target.closest('[data-atlas-slot]')) return;
      if (ev.target && ev.target.type === 'range') {
        ev.target.style.setProperty('--control-value', String(ev.target.value));
      }
      if (ev.target.dataset.control === 'phase') { state.phase = Number(ev.target.value); state.playingEvolution = false; syncExploreLiveUI(); }
      else if (ev.target.dataset.control === 'subendocardial') { state.subendocardial = Number(ev.target.value); syncExploreLiveUI(); }
      else if (ev.target.dataset.control === 'rate') { state.rateOverride = Number(ev.target.value); syncExploreLiveUI(); }
      else if (ev.target.dataset.control === 'echo-gain' || ev.target.dataset.control === 'echo-depth' || ev.target.dataset.control === 'echo-ivc-collapse') {
        if (ev.target.dataset.control === 'echo-gain') state.echoGain = echoGainClamp(ev.target.value);
        else if (ev.target.dataset.control === 'echo-depth') state.echoDepth = echoDepthClamp(ev.target.value);
        else state.echoIvcCollapse = clamp(Number(ev.target.value) || 0, 0, 90);
        host.querySelectorAll('[data-echo-ivc-val]').forEach(el => { el.textContent = Math.round(state.echoIvcCollapse) + '%'; });
        host.querySelectorAll('[data-control="echo-ivc-collapse"]').forEach(el => { if (el !== ev.target) el.value = String(state.echoIvcCollapse); });
        host.querySelectorAll('[data-echo-gain-val]').forEach(el => { el.textContent = echoGainClamp(state.echoGain).toFixed(2); });
        host.querySelectorAll('[data-echo-depth-val]').forEach(el => { el.textContent = echoDepthClamp(state.echoDepth) + ' cm'; });
        host.querySelectorAll('[data-control="echo-gain"]').forEach(el => { if (el !== ev.target) el.value = String(state.echoGain); });
        host.querySelectorAll('[data-control="echo-depth"]').forEach(el => { if (el !== ev.target) el.value = String(state.echoDepth); });
        const m = computeModel(state);
        drawAllEchoes(m, ecgForState(state, m));
      }
      else if (ev.target.dataset.control === 'scen-filter') {
        state.scenFilter = ev.target.value || '';
        const listEl = host.querySelector('[data-cu-scen-list]');
        if (listEl) listEl.innerHTML = renderScenarioSelectHtml();
      }
      else if (ev.target.dataset.control === 'cycle-phase' || ev.target.dataset.control === 'together-phase') {
        echoPhase = clamp(Number(ev.target.value), 0, 0.999);
        state.echoPaused = true;
        const m = computeModel(state);
        const ecg = ecgForState(state, m);
        drawAllEchoes(m, ecg);
        const cyc = renderHeartStage(m, ecg);
        syncCycleDockUI(cyc);
        syncPlaybackButtons();
      }
    });
    host.addEventListener('change', ev => {
      if (ev.target && ev.target.closest && ev.target.closest('[data-atlas-slot]')) return;
      if (ev.target.dataset.control === 'scen-select') {
        if (ev.target.value) applyPreset(ev.target.value);
      } else if (ev.target.dataset.control === 'preset-select') {
        const val = ev.target.value;
        if (val === 'custom') return;
        if (val === 'baseline') { state.culprit = 'none'; state.mimic = 'none'; state.activePreset = ''; state.abComparePrev = null; renderAll(); }
        else if (val) applyPreset(val);
      } else if (ev.target.dataset.anat) {
        state.anatomy[ev.target.dataset.anat] = !!ev.target.checked;
        if (!supportsNativeSwitch) ev.target.setAttribute('aria-checked', String(!!ev.target.checked));
        renderAll();
      } else if (ev.target.dataset.drillExplain !== undefined) {
        state.drill.explain = !!ev.target.checked;
        if (!supportsNativeSwitch) ev.target.setAttribute('aria-checked', String(!!ev.target.checked));
        renderAll();
      }
    });
    host.addEventListener('toggle', ev => {
      const dr = ev.target;
      if (dr && dr.dataset && dr.dataset.echoDrawer) {
        if (dr.dataset.echoDrawer === 'pocus') state.pocusToolsOpen = !!dr.open;
        else if (dr.dataset.echoDrawer === 'multi') state.pocusMultiOpen = !!dr.open;
        else state.echoToolsOpen = !!dr.open;
      } else if (dr && dr.dataset && dr.dataset.studioDrawer) {
        if (dr.dataset.studioDrawer === 'criteria') state.criteriaOpen = !!dr.open;
        else if (dr.dataset.studioDrawer === 'extra-views') state.extraViewsOpen = !!dr.open;
      }
    }, true);
    host.addEventListener('beforematch', ev => {
      const panel = ev.target && ev.target.closest ? ev.target.closest('[data-tabpanel]') : null;
      if (panel && panel.dataset.tabpanel && state.rightTab !== panel.dataset.tabpanel) {
        state.rightTab = panel.dataset.tabpanel;
        renderAll();
      }
    }, true);
    host.addEventListener('keydown', ev => {
      if (ev.target && ev.target.closest && ev.target.closest('[data-atlas-slot]')) return;
      const vecHit = ev.target && ev.target.closest ? ev.target.closest('.cu-vec-hit[data-focus-lead]') : null;
      if (vecHit && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        focusLeadEye(vecHit.dataset.focusLead);
        return;
      }
      const echoTile = ev.target && ev.target.closest ? ev.target.closest('[data-echo-link]') : null;
      if (echoTile && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        const v = echoTile.dataset.echoLink;
        state.linkedEchoView = state.linkedEchoView === v ? null : v;
        renderAll();
        return;
      }
      const tab = ev.target && ev.target.closest ? ev.target.closest('[role="tab"]') : null;
      if (!tab) return;
      const list = tab.closest('[role="tablist"]');
      if (!list) return;
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      const i = tabs.indexOf(tab);
      if (i < 0) return;
      let nextIdx = -1;
      if (ev.key === 'ArrowRight') nextIdx = (i + 1) % tabs.length;
      else if (ev.key === 'ArrowLeft') nextIdx = (i - 1 + tabs.length) % tabs.length;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx < 0) return;
      ev.preventDefault();
      const targetTab = tabs[nextIdx];
      const modeKey = targetTab.dataset.mode;
      const rightKey = targetTab.dataset.rightTab;
      targetTab.click();
      const selector = modeKey ? `[data-mode="${modeKey}"]` : (rightKey ? `[data-right-tab="${rightKey}"]` : null);
      const refocus = selector ? host.querySelector(selector) : null;
      if (refocus) refocus.focus();
    });

    const onResize = () => {
      if (!alive || !host.isConnected) return;
      if (host.querySelector('#cuHeartCanvas')) renderHeartStage();
    };
    const onKeyDown = ev => {
      if (!alive || !host.isConnected || state.mode !== 'drill') return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.target && /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
      if (state.drill.feedback && state.drill.feedback.hold && (ev.key === 'Enter' || ev.key === 'n' || ev.key === 'N')) {
        const nx = host.querySelector('[data-action="next-drill"]');
        if (nx) { ev.preventDefault(); nx.click(); }
        return;
      }
      const n = Number(ev.key);
      if (n >= 1 && n <= 9 && state.drill.current && state.drill.current.pool[n - 1]) {
        const pick = host.querySelector('[data-drill-pick="' + state.drill.current.pool[n - 1].id + '"]');
        if (pick) pick.click();
      }
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('keydown', onKeyDown);

    if (opts.preset && presetsById[opts.preset]) {
      loadPresetCore(opts.preset);
    } else if (opts.preset && CULPRITS[opts.preset]) {
      state.culprit = opts.preset;
      state.activePreset = presetsById[opts.preset] ? opts.preset : '';
    }

    renderAll();
    if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      unmountAtlas();
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('keydown', onKeyDown);
    };
  }

  function udmiBadgeLabel(alertInfo, ecg, model, s) {
    const isEquiv = alertInfo.cssClass === 'is-trap' && model.occ.size > 0 && s.reperfusion === 'occluded';
    const isSec = s.mimic === 'none' && model.occ.size === 0 && s.subendocardial >= 0.45;
    if (alertInfo.cssClass === 'is-stemi') return 'Met (Primary MI)';
    if (isEquiv) return '2025 STEMI-Equivalent';
    if (alertInfo.cssClass === 'is-rep') return ecg.repPhaseMode === 'completed' ? 'Completed / Evolved MI' : 'High-Risk Reperfused';
    return isSec ? 'Secondary MI (Demand)' : 'Monitor / Non-OMI';
  }

  window.ECG_CULPRIT = Object.freeze({
    SEGMENTS, CULPRITS, PRESET_GROUPS, ALL_PRESETS, NARRATIVES, COURSE_MODULES, SHIFT_CASES, LOOKALIKES,
    PATIENT_PROFILES, CAM_GANTRY_NOTES, LEAD_MIRRORS, LEAD_SEGMENTS, SEGMENT_LEADS, ECHO_CHAMBER_LABELS, ECHO_VIEWS, ECHO_VIEW_LABELS, ECHO_WINDOW_SEGMENTS, echoWindowCorrelation, expectedSelfCall, criticalSafetyFlag, conductionClinicalSummary, territoryConductionLink, arteryChainFor, togetherLeadFor, togetherViewFor,
    computeModel, ecgForState, evaluateClinicalAlert, udmiBadgeLabel, computeOmiMetrics, computeSalvageInfo, getTraineeLens, buildChallengeSet, buildLeadZoomSvg, leadWaveformSample, systolicCutoff, systolicFraction, computeCardiacCycleSnapshot, echoGainClamp, echoDepthClamp, echoDepthScale, echoSpeckleOffset, echoSpeckleSegmentOffset, dopplerFlowAt, spectralDopplerSample, ivcDiameterFactor, mmodeSample, drawEchoView, drawSpectralDoppler, mount
  });
})();
