/* Synchronized cardiac-cycle teaching model.
 * Scenario metadata, conduction ladder, conceptual hemodynamics and action
 * potentials, all driven by the same beat train as the ECG engine.
 * These are teaching schematics: no measured pressure, no patient-specific
 * electrophysiology, no diagnostic claim. */
(function () {
'use strict';

/* Every scenario uses a validated signal model already present in the ECG
 * engine. Nothing here invents a new tracing. */
const SCENARIOS = {
  sinus:            { label: 'Normal sinus rhythm',        group: 'Normal',      rhythm: 'sinus', note: 'SA node fires → atrial depolarization (P) → AV delay (PR segment) → His–Purkinje → ventricular depolarization (QRS) → repolarization (T). Each P is followed by a QRS with a constant PR.' },
  af:               { label: 'Atrial fibrillation',        group: 'Atrial',      rhythm: 'af',    note: 'No organized atrial depolarization: the baseline is fibrillatory and P waves are absent. AV conduction is irregular, so RR intervals vary; QRS is usually narrow.' },
  vt:               { label: 'Monomorphic VT',             group: 'Ventricular', rhythm: 'vt',    note: 'A ventricular focus drives a wide QRS. Atrial activity marches independently (AV dissociation); capture and fusion beats are included. Focused Lead II teaching strip.' },
  chb:              { label: 'Complete heart block',       group: 'AV block',    rhythm: 'chb',    note: 'No atrial impulse conducts to the ventricles. P waves and escape QRS complexes are independent; the anatomical site of block is not implied. Focused Lead II teaching strip.' },
  'stemi-inferior': { label: 'Inferior STEMI / OMI',       group: 'Ischemia',    rhythm: 'sinus', pattern: 'stemi-criteria', note: 'Convex ST elevation in II, III and aVF with reciprocal depression in I and aVL. This is a lead-specific teaching pattern, not a perfusion calculation.' },
  hyperacute:       { label: 'Hyperacute T waves',         group: 'Ischemia',    rhythm: 'sinus', pattern: 'hyperacute-t', opts: { lane: 'Hyperacute' }, note: 'Broad, bulky T waves with little or no ST elevation may be the earliest OMI sign. Compare with the normal T before calling it abnormal.' },
  'wellens-a':      { label: 'Wellens type A',             group: 'Ischemia',    rhythm: 'sinus', pattern: 'wellens', opts: { variant: 'A' }, note: 'Biphasic T in V2–V3 with an isoelectric or minimally elevated ST: a high-risk proximal LAD pattern in the right clinical context.' },
  'wellens-b':      { label: 'Wellens type B',             group: 'Ischemia',    rhythm: 'sinus', pattern: 'wellens', opts: { variant: 'B' }, note: 'Deeply inverted T in V2–V3. This is a resting ECG sign of critical proximal LAD disease, not an acute occlusion pattern.' },
  dewinter:         { label: 'de Winter pattern',          group: 'Ischemia',    rhythm: 'sinus', pattern: 'dewinter', note: 'Upsloping ST depression with tall symmetric T in V2–V6, often with aVR ST elevation: a proximal LAD occlusion equivalent.' },
  'posterior-omi':  { label: 'Posterior OMI',              group: 'Ischemia',    rhythm: 'sinus', pattern: 'posterior-omi', note: 'Horizontal ST depression with tall R and upright T in V1–V3 is the mirror of posterior injury. Confirm with V7–V9 when clinically indicated.' },
  sgarbossa:        { label: 'LBBB + OMI (Sgarbossa)',     group: 'Ischemia',    rhythm: 'sinus', pattern: 'sgarbossa', note: 'Wide QRS with concordant ST deviation and excessive discordant ST elevation. In LBBB or paced rhythm, standard ST criteria are unreliable.' },
  'hyperk-early':   { label: 'Hyperkalemia · early',       group: 'Electrolyte', rhythm: 'sinus', pattern: 'hyperkalemia', opts: { stage: 'early' }, note: 'Tall, narrow, peaked T waves with preserved P waves and a normal QRS.' },
  'hyperk-progressive': { label: 'Hyperkalemia · progressive', group: 'Electrolyte', rhythm: 'sinus', pattern: 'hyperkalemia', opts: { stage: 'progressive' }, note: 'PR prolongation and P-wave loss with widening QRS as potassium rises.' },
  'hyperk-advanced': { label: 'Hyperkalemia · advanced',   group: 'Electrolyte', rhythm: 'sinus', pattern: 'hyperkalemia', opts: { stage: 'advanced' }, note: 'P waves are barely visible, QRS is wide and T is peaked: an emergency pattern.' },
  'hyperk-severe':  { label: 'Hyperkalemia · sine wave',   group: 'Electrolyte', rhythm: 'sinus', pattern: 'hyperkalemia', opts: { stage: 'severe' }, note: 'QRS and T fuse into a sine wave. There are no discrete P, QRS or T waves to time.' },
  'lbbb':           { label: 'Left bundle branch block',   group: 'Conduction',  rhythm: 'sinus', pattern: 'lbbb', note: 'Wide QRS with broad notched lateral R and deep S anteriorly; ST/T are discordant. New LBBB is not by itself an occlusion criterion.' },
  'rbbb':           { label: 'Right bundle branch block',  group: 'Conduction',  rhythm: 'sinus', pattern: 'rbbb', note: 'Wide QRS with rsR′ in V1–V2 and wide slurred S in I, V5–V6; T is discordant in the right precordial leads.' }
};

const NOISE = { baselineWander: .028, muscle: .006, beatVariation: .018, rsaMs: 10, disabled: false };
function gauss(x, mu, sigma) { const z = (x - mu) / sigma; return Math.exp(-.5 * z * z); }
function smooth(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

/* Build a case. Bundle-branch blocks reuse the engine's validated LBBB QRS
 * shapes and explicit lead overrides; no new waveform generator is invented. */
function makeCase(E, rate, scenarioId, realistic) {
  const s = SCENARIOS[scenarioId] || SCENARIOS.sinus;
  const noise = realistic ? NOISE : { disabled: true };
  if (s.pattern === 'lbbb') return E.createPatternCase('lbbb', { noise });
  if (s.pattern === 'rbbb') return E.createPatternCase('rbbb', { noise });
  if (s.pattern) return E.createPatternCase(s.pattern, Object.assign({ noise }, s.opts || {}));
  if (s.rhythm === 'af') return E.createPatternCase('atrial-fibrillation', { noise });
  if (s.rhythm === 'vt') return E.createPatternCase('vt-vs-svt', { noise });
  if (s.rhythm === 'chb') return E.createPatternCase('complete-heart-block', { noise });
  const qt = Math.round(405 * Math.sqrt((60000 / rate) / 1000));
  return E.createNormalSinusCase({ rate, prMs: 160, qrsMs: 88, qtMs: qt, noise });
}

/* Electrical phase, shared across every displayed lead. Mirrors the atlas
 * phase model so the ladder, pressures and 3D fronts stay on one clock. */
function phaseAt(cd, time, rhythm) {
  const next = cd.beatTimes.find(t => t > time), prev = cd.beatTimes.filter(t => t <= time).at(-1);
  const dt = prev === undefined ? Infinity : time - prev;
  const until = next === undefined ? Infinity : next - time;
  let key = 'tp', fraction = 0;
  const vbeat = cd.dissociated?.ventricularBeats.find(b => b.qOn === prev);
  const qrs = vbeat?.qrsMs || cd.qrsMs, qt = vbeat?.qtMs || cd.qtMs;
  const tStart = qrs + (qt - qrs) * .28;
  const interpolate = (n, a, b) => Math.max(0, Math.min(1, (n - a) / Math.max(1, b - a)));
  if (rhythm === 'sinus' && until <= cd.prMs) {
    const t = cd.prMs - until;
    if (t < 84) { key = 'p'; fraction = t / 84; }
    else { key = 'pr'; fraction = interpolate(t, 84, cd.prMs); }
  } else if (dt < qrs) { key = 'qrs'; fraction = interpolate(dt, 0, qrs); }
  else if (dt < tStart) { key = 'st'; fraction = interpolate(dt, qrs, tStart); }
  else if (dt < qt) { key = 't'; fraction = interpolate(dt, tStart, qt); }
  else { key = 'tp'; fraction = 0; }
  const atrialActive = rhythm === 'chb' || rhythm === 'vt'
    ? cd.dissociated.atrialTimes.some(t => Math.abs(time - t) < 40)
    : rhythm === 'sinus' && (key === 'p' || key === 'pr');
  const ventricular = Number.isFinite(dt) ? Math.max(0, Math.sin(Math.PI * interpolate(dt, 25, Math.max(100, qt - 22)))) : 0;
  const atrial = rhythm === 'sinus' && until < 115 ? Math.sin(Math.PI * interpolate(cd.prMs - until, 45, cd.prMs)) : 0;
  const outOpen = dt >= 48 && dt < Math.max(70, qt - 50);
  const avOpen = dt < 20 || dt > qt - 12 || prev === undefined;
  let label = outOpen ? (key === 't' ? 'Late ejection → aortic valve closure (S2) near T end' : 'Ventricular ejection')
    : avOpen ? (atrial > .05 ? 'Atrial systole / late filling' : 'Ventricular filling')
    : dt < 48 ? 'Isovolumetric contraction' : 'Isovolumetric relaxation';
  return { key, fraction, atrialActive, dt, until,
    mechanical: { ventricular, atrial, avOpen, outOpen, label } };
}

/* Conceptual left-heart pressures (mmHg) from the same mechanical timeline.
 * Shapes follow normal physiology; values are illustrative, not measured. */
function pressuresAt(dt, prMs, qrsMs, qtMs) {
  const es = qrsMs - 40, ee = qtMs - 70;
  const systole = smooth(0, es, dt) * (1 - smooth(ee, qtMs, dt));
  const kick = smooth(-80, -8, dt) * (1 - smooth(-8, 24, dt));
  const lv = 8 + 112 * systole + 4 * kick;
  /* Aortic pressure: rapid rise in ejection, then a dierotic notch at valve
   * closure and an exponential runoff through diastole. */
  const ejOpen = smooth(es - 6, es + 40, dt);
  const notch = 1 - 0.14 * gauss(dt, ee + 4, 22);
  const runoff = dt > ee ? Math.exp(-(dt - ee) / 150) : 1;
  const ao = 78 + 46 * ejOpen * notch * Math.max(runoff, 0.62);
  /* Left-atrial pressure: a wave (atrial systole), c wave (AV closure), v wave
   * (venous filling against a closed mitral valve). */
  const la = 9 + 4.5 * gauss(dt, -58, 20) + 2.6 * gauss(dt, 6, 16) + 4.0 * gauss(dt, es + 150, 70);
  return { lv, ao, la };
}

const WAVE_COLORS = { atrial: '#ffd166', conduction: '#ffe9a8', ventricular: '#d9f5ff', repol: '#7fa8ff', block: '#ff6b5e' };
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/* The reference lead drawn on the ladder's own time axis, so the P–QRS–T
 * sequence lines up visually with the conduction tiers below it. */
function ecgSvg(cd, from, dtMs, scaleX, sample, label) {
  const W = Math.ceil(dtMs * scaleX) + 26, H = 42, X = t => 26 + (t - from) * scaleX, base = 32, gain = 11;
  let d = '';
  for (let t = from; t <= from + dtMs; t += 5) {
    const y = base - Math.max(-2.4, Math.min(2.4, sample(t))) * gain;
    d += (t === from ? 'M' : 'L') + X(t).toFixed(1) + ' ' + y.toFixed(1) + ' ';
  }
  return '<svg class="cc-svg cc-ecg-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Reference ECG waveform aligned with the conduction ladder">'
    + '<line x1="24" y1="' + base + '" x2="' + W + '" y2="' + base + '" class="cc-rule"/>'
    + '<path d="' + d + '" class="cc-ecg"/>'
    + '<line class="cc-cursor" x1="0" x2="0" y1="0" y2="' + H + '"/></svg>';
}

/* A/AV/V ladder. x maps absolute time exactly like the ECG strips. */
function ladderSvg(cd, scenarioId, from, dtMs, scaleX) {
  const s = SCENARIOS[scenarioId] || SCENARIOS.sinus, W = Math.ceil(dtMs * scaleX) + 26, H = 82, X = t => 26 + (t - from) * scaleX;
  const rows = '<text x="2" y="20" class="cc-row">A</text><text x="2" y="43" class="cc-row">AV</text><text x="2" y="66" class="cc-row">V</text>'
    + '<line x1="24" y1="25" x2="' + W + '" y2="25" class="cc-rule"/><line x1="24" y1="48" x2="' + W + '" y2="48" class="cc-rule"/><line x1="24" y1="71" x2="' + W + '" y2="71" class="cc-rule"/>';
  let lines = '';
  const pr = cd.prMs || 160, qrs = cd.qrsMs || 88, qt = cd.qtMs || 380;
  const diss = cd.dissociated;
  if (s.rhythm === 'af') {
    for (let t = from; t < from + dtMs; t += 52) {
      const x = X(t), y = 12 + 6 * Math.sin(t / 31);
      lines += '<path d="M' + x.toFixed(1) + ' ' + y.toFixed(1) + ' l6 -7 l6 7 l6 -7" class="cc-fib"/>';
    }
    cd.beatTimes.forEach(q => {
      lines += '<path d="M' + X(q - 40).toFixed(1) + ' 30 L' + X(q - 12).toFixed(1) + ' 48" class="cc-av"/>'
        + '<path d="M' + X(q).toFixed(1) + ' 52 L' + X(q + qrs).toFixed(1) + ' 70" class="cc-vent"/>'
        + '<path d="M' + X(q + qt * .55).toFixed(1) + ' 70 L' + X(q + qt).toFixed(1) + ' 52" class="cc-repol"/>';
    });
  } else if (s.rhythm === 'chb' || s.rhythm === 'vt') {
    const atrial = diss?.atrialTimes || [];
    atrial.forEach((a, i) => {
      lines += '<path d="M' + X(a - 60).toFixed(1) + ' 8 L' + X(a + 4).toFixed(1) + ' 25" class="cc-atrial"/>';
      if (s.rhythm === 'chb' && i % 2 === 0) lines += '<path d="M' + X(a + 4).toFixed(1) + ' 30 L' + X(a + 48).toFixed(1) + ' 44" class="cc-block"/>';
    });
    (diss?.ventricularBeats || []).forEach(b => {
      const w = b.qrsMs || qrs;
      lines += '<path d="M' + X(b.qOn).toFixed(1) + ' 52 L' + X(b.qOn + w).toFixed(1) + ' 70" class="cc-vent-wide"/>'
        + '<path d="M' + X(b.qOn + (b.qtMs || qt) * .55).toFixed(1) + ' 70 L' + X(b.qOn + (b.qtMs || qt)).toFixed(1) + ' 52" class="cc-repol"/>';
    });
  } else {
    cd.beatTimes.forEach(q => {
      const wide = qrs > 110;
      lines += '<path d="M' + X(q - pr - 70).toFixed(1) + ' 8 L' + X(q - pr + 6).toFixed(1) + ' 25" class="cc-atrial"/>'
        + '<path d="M' + X(q - pr + 6).toFixed(1) + ' 30 L' + X(q - 16).toFixed(1) + ' 48" class="cc-av"/>'
        + '<path d="M' + X(q).toFixed(1) + ' 52 L' + X(q + qrs).toFixed(1) + ' 70" class="' + (wide ? 'cc-vent-wide' : 'cc-vent') + '"/>'
        + '<path d="M' + X(q + qt * .55).toFixed(1) + ' 70 L' + X(q + qt).toFixed(1) + ' 52" class="cc-repol"/>';
    });
  }
  if (cd.sine) lines += '<text x="' + (W / 2).toFixed(0) + '" y="80" text-anchor="middle" class="cc-note">No discrete P / QRS / T · sine-wave pattern</text>';
  return '<svg class="cc-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Conduction ladder diagram, atrial AV and ventricular tiers">' + rows + lines
    + '<line class="cc-cursor" x1="0" x2="0" y1="0" y2="' + H + '"/></svg>';
}

/* Conceptual left-heart pressure curves with valve-state markers. */
function pressuresSvg(cd, from, dtMs, scaleX) {
  const W = Math.ceil(dtMs * scaleX) + 26, H = 96, X = t => 26 + (t - from) * scaleX, Y = v => 84 - Math.max(0, Math.min(140, v)) * .56;
  const pr = cd.prMs || 160, qrs = cd.qrsMs || 88, qt = cd.qtMs || 380;
  function curve(key) {
    let d = '';
    for (let t = from; t <= from + dtMs; t += 5) {
      const prev = cd.beatTimes.filter(b => b <= t + qrs).at(-1);
      const dt = prev === undefined ? -999 : t - prev;
      const p = pressuresAt(dt, pr, qrs, qt)[key];
      d += (t === from ? 'M' : 'L') + X(t).toFixed(1) + ' ' + Y(p).toFixed(1) + ' ';
    }
    return d;
  }
  const ao = curve('ao'), lv = curve('lv'), la = curve('la');
  let valves = '';
  for (let t = from; t <= from + dtMs; t += 20) {
    const prev = cd.beatTimes.filter(b => b <= t + qrs).at(-1);
    const dt = prev === undefined ? -999 : t - prev;
    const av = dt < 20 || dt > qt - 12, sl = dt >= qrs - 40 && dt < qt - 60;
    if (av) valves += '<line x1="' + X(t).toFixed(1) + '" x2="' + (X(t) + 14).toFixed(1) + '" y1="92" y2="92" class="cc-valve-av"/>';
    if (sl) valves += '<line x1="' + X(t).toFixed(1) + '" x2="' + (X(t) + 14).toFixed(1) + '" y1="92" y2="92" class="cc-valve-sl"/>';
  }
  return '<svg class="cc-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Conceptual left atrial, left ventricular and aortic pressure curves">'
    + '<line x1="24" y1="84" x2="' + W + '" y2="84" class="cc-rule"/>'
    + '<path d="' + ao + '" class="cc-ao"/><path d="' + lv + '" class="cc-lv"/><path d="' + la + '" class="cc-la"/>' + valves
    + '<line class="cc-cursor" x1="0" x2="0" y1="0" y2="' + H + '"/></svg>';
}

/* Schematic atrial, AV-nodal and ventricular action potentials. */
function potentialsSvg(cd, from, dtMs, scaleX) {
  const W = Math.ceil(dtMs * scaleX) + 26, H = 74, X = t => 26 + (t - from) * scaleX;
  const pr = cd.prMs || 160, qrs = cd.qrsMs || 88, qt = cd.qtMs || 380;
  function ap(u) { if (u < 0 || u > 1) return null; const up = 1 / (1 + Math.exp(-(u - .05) * 44)); const plateau = u < .34 ? 1 : Math.exp(-(u - .34) * 2.6); return up * plateau; }
  function row(lanes) {
    let d = '';
    cd.beatTimes.forEach(q => {
      lanes.forEach(lane => {
        const start = q - (lane.offset || 0), dur = lane.dur;
        let seg = '';
        for (let u = 0; u <= 1.001; u += .04) {
          const v = ap(u); if (v === null) continue;
          seg += (u === 0 ? 'M' : 'L') + X(start + u * dur).toFixed(1) + ' ' + (lane.y - v * lane.amp).toFixed(1) + ' ';
        }
        d += seg;
      });
    });
    return d;
  }
  const atrial = row([{ offset: pr + 70, dur: 160, y: 20, amp: 12 }]);
  const nodal = row([{ offset: pr, dur: 150, y: 43, amp: 12 }]);
  const vent = row([{ offset: 0, dur: qt, y: 68, amp: 18 }]);
  return '<svg class="cc-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Schematic atrial, AV nodal and ventricular action potentials">'
    + '<text x="2" y="18" class="cc-row">A</text><text x="2" y="41" class="cc-row">AV</text><text x="2" y="64" class="cc-row">V</text>'
    + '<path d="' + atrial + '" class="cc-ap-a"/><path d="' + nodal + '" class="cc-ap-n"/><path d="' + vent + '" class="cc-ap-v"/>'
    + '<line class="cc-cursor" x1="0" x2="0" y1="0" y2="' + H + '"/></svg>';
}

/* Phase timing within one beat, as a fraction of the beat, keyed by the same
 * phase names the atlas uses. This is the single source of truth shared by the
 * click-to-learn ECG and the measurement calipers, so both read the same
 * boundaries as the waveform that is drawn. It mirrors phaseAt() exactly. */
function phaseSegments(cd, rhythm) {
  const qrs = cd.qrsMs || 88, qt = cd.qtMs || 380, pr = cd.prMs || 160;
  const tStart = qrs + (qt - qrs) * .28;
  const rr = cd.baseRR || 800;
  const sinus = rhythm === 'sinus';
  const seg = [];
  if (sinus) {
    seg.push({ key: 'p', start: 0, end: 84 });
    seg.push({ key: 'pr', start: 84, end: pr });
  }
  seg.push({ key: 'qrs', start: pr, end: pr + qrs });
  seg.push({ key: 'st', start: pr + qrs, end: pr + tStart });
  seg.push({ key: 't', start: pr + tStart, end: pr + qt });
  seg.push({ key: 'tp', start: pr + qt, end: rr });
  return seg.filter(s => s.end > s.start).map(s => ({ key: s.key, startMs: s.start, endMs: s.end, midMs: (s.start + s.end) / 2 }));
}
/* The measured interval landmarks for the calipers, in milliseconds, for the
 * current beat. These are the values the ECG engine actually used to build the
 * case, so a measurement made on the trace matches the printed legend. */
function intervals(cd) {
  const rr = cd.baseRR || 800, qt = cd.qtMs || 380, pr = cd.prMs || 160, qrs = cd.qrsMs || 88;
  return {
    rr, pr, qrs, qt,
    qtc: Math.round(qt / Math.sqrt(rr / 1000)),
    normals: { pr: [120, 200], qrs: [70, 110], qt: [350, 450], rate: [60, 100] }
  };
}
/* A short heading for the phase under a given time within a beat, used when the
 * learner taps the ECG. Returns the same phase keys phaseAt() produces. */
function phaseAtNormalized(cd, rhythm, fraction) {
  const f = ((fraction % 1) + 1) % 1, rr = cd.baseRR || 800, ms = f * rr;
  const segs = phaseSegments(cd, rhythm);
  for (const s of segs) if (ms >= s.startMs && ms < s.endMs) return s.key;
  return segs.length ? segs.at(-1).key : 'tp';
}

window.CARDIAC_CYCLE = Object.freeze({ SCENARIOS, NOISE, makeCase, phaseAt, phaseSegments, phaseAtNormalized, intervals, pressuresAt, ecgSvg, ladderSvg, pressuresSvg, potentialsSvg });
})();
