'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'assets/ecg-culprit.js'), 'utf8');
const context = vm.createContext({
    window: { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {}, removeEventListener() {} },
    performance: { now: () => 0 }
});
vm.runInContext(src, context, { filename: 'assets/ecg-culprit.js' });
const Culprit = context.window.ECG_CULPRIT;

test('publishes 19 AHA+RV segments, 17 culprits, 29 clinical presets, 6 course modules, and 7 shift cases', () => {
    assert.equal(Culprit.SEGMENTS.length, 19);
    assert.equal(Object.keys(Culprit.CULPRITS).length, 17);
    assert.equal(Culprit.PRESET_GROUPS.length, 4);
    assert.equal(Culprit.ALL_PRESETS.length, 29);
    assert.equal(Culprit.COURSE_MODULES.length, 6);
    assert.equal(Culprit.SHIFT_CASES.length, 7);
});

test('Einthoven and Goldberger identities hold strictly across every preset, dominance, conduction, and reperfusion state', () => {
    const dominances = ['right', 'co', 'left'];
    const conductions = ['normal', 'rbbb', 'lbbb'];
    const checkState = (st, label) => {
        const m = Culprit.computeModel(st);
        const ecg = Culprit.ecgForState(st, m);
        const L = ecg.leads;
        const stDiff = Math.abs(L.III.st - (L.II.st - L.I.st));
        assert.ok(stDiff <= 0.004, `${label} Einthoven III != II - I: ${stDiff}`);
        assert.ok(Math.abs(L.aVR.st + (L.I.st + L.II.st) / 2) <= 0.004, `${label} aVR`);
        assert.ok(Math.abs(L.aVL.st - (L.I.st - L.II.st / 2)) <= 0.004, `${label} aVL`);
        assert.ok(Math.abs(L.aVF.st - (L.II.st - L.I.st / 2)) <= 0.004, `${label} aVF`);
        for (const t of [120, 260, 310, 420]) {
            const sI = Culprit.leadWaveformSample(L.I, t, ecg, false);
            const sII = Culprit.leadWaveformSample(L.II, t, ecg, false);
            const sIII = Culprit.leadWaveformSample(L.III, t, ecg, false);
            assert.ok(Math.abs(sIII - (sII - sI)) < 0.02, `${label} waveform III != II-I at ${t}ms`);
        }
    };

    for (const p of Culprit.ALL_PRESETS) {
        checkState({
            culprit: p.culprit || 'lad-prox',
            mimic: p.mimic || 'none',
            phase: p.phase ?? 0.38,
            reperfusion: p.reperfusion || 'occluded',
            conduction: p.conduction || 'normal',
            subendocardial: p.subendocardial || 0,
            deWinter: !!p.deWinter,
            swirl: !!p.swirl,
            anatomy: { dominance: p.dominance || 'right', wraparound: p.wraparound !== false, ramus: !!p.ramus }
        }, p.id);
    }
    for (const dominance of dominances) {
        for (const conduction of conductions) {
            checkState({
                culprit: 'rca-prox',
                mimic: 'none',
                phase: 0.38,
                reperfusion: 'occluded',
                conduction,
                subendocardial: 0.5,
                anatomy: { dominance, wraparound: true, ramus: true }
            }, `${dominance}-${conduction}`);
        }
    }
});

test('branch-level LAD, D1, RCA, LCx, dominance, and Aslanger patterns behave physiologically', () => {
    const baseAnat = { dominance: 'right', wraparound: false, ramus: false };
    const ecgOf = patch => {
        const st = Object.assign({ phase: 0.38, reperfusion: 'occluded', mimic: 'none', conduction: 'normal', subendocardial: 0, anatomy: baseAnat }, patch);
        return { model: Culprit.computeModel(st), ecg: Culprit.ecgForState(st, Culprit.computeModel(st)) };
    };

    // Proximal LAD vs Mid LAD after D1
    const proxLad = ecgOf({ culprit: 'lad-prox' }).ecg.leads;
    const midLad = ecgOf({ culprit: 'lad-mid' }).ecg.leads;
    assert.ok(proxLad.V1.st > midLad.V1.st + 0.04, 'proximal LAD has higher V1 septal STE than mid LAD');
    assert.ok(proxLad.aVL.st > 0.05 && proxLad.III.st < -0.04, 'proximal LAD shows high-lateral STE and inferior reciprocal STD');
    assert.ok(midLad.V3.st > 0.14 && Math.abs(midLad.III.st) < 0.05, 'mid LAD focuses anteriorly without inferior STE');

    // Type III wraparound distal LAD produces inferior + apical STE without aVL depression
    const wrapDist = ecgOf({ culprit: 'lad-dist', anatomy: { dominance: 'right', wraparound: true, ramus: false } }).ecg.leads;
    assert.ok(wrapDist.V4.st > 0.08 && wrapDist.II.st > 0.05 && wrapDist.aVF.st > 0.05, 'wraparound LAD elevates both apical and inferior leads');

    // South African flag (D1): I, aVL, V2 elevate while III depresses
    const d1 = ecgOf({ culprit: 'd1' }).ecg.leads;
    assert.ok(d1.aVL.st > 0.06 && d1.V2.st > 0.06 && d1.III.st < -0.05, 'D1 produces South African flag distribution');

    // Proximal RCA gives RV (V4R/V1) + III > II STE + AV nodal block vs Distal RCA spares V4R
    const proxRca = ecgOf({ culprit: 'rca-prox' }).ecg;
    const distRca = ecgOf({ culprit: 'rca-dist' }).ecg;
    assert.ok(proxRca.leads.III.st > proxRca.leads.II.st, 'RCA shows III > II ST elevation');
    assert.ok(proxRca.leads.V4R.st > distRca.leads.V4R.st + 0.05, 'proximal RCA elevates V4R more than distal RCA');
    assert.equal(proxRca.prMs, 260, 'right-dominant proximal RCA flags AV nodal delay');

    // LCx posterior OMI depresses V1-V3, elevates V7-V9, and flips inferolateral predominance by dominance
    const lcxRight = ecgOf({ culprit: 'lcx-prox', anatomy: { dominance: 'right', wraparound: true, ramus: false } });
    const lcxLeft = ecgOf({ culprit: 'lcx-prox', anatomy: { dominance: 'left', wraparound: true, ramus: false } });
    assert.ok(lcxRight.ecg.leads.V8.st > 0.08 && lcxRight.ecg.leads.V2.st < -0.08, 'LCx causes posterior V8 STE with reciprocal V2 STD');
    assert.ok(lcxLeft.model.totalLoss > lcxRight.model.totalLoss + 1.5, 'left dominance puts larger LCx territory at risk');

    // Aslanger: PDA + multivessel subendocardial shows III STE > II with STD in V5 and V1 > V2
    const aslanger = ecgOf({ culprit: 'pda', subendocardial: 0.75 }).ecg.leads;
    assert.ok(aslanger.III.st > aslanger.II.st + 0.06, 'Aslanger raises III selectively relative to II');
    assert.ok(aslanger.V5.st < -0.05 && aslanger.V1.st > aslanger.V2.st, 'Aslanger depresses V5 and has V1 ST > V2 ST');

    // Reperfusion & de Winter modes
    const repA = ecgOf({ culprit: 'lad-mid', reperfusion: 'rep-early' }).ecg;
    assert.equal(repA.repPhaseMode, 'wellens-a');
    assert.equal(repA.leads.V2.tShape, 'biphasic');
    const dw = ecgOf({ culprit: 'lad-prox', deWinter: true }).ecg.leads;
    assert.equal(dw.V3.stShape, 'upsloping');
    assert.equal(dw.V3.tShape, 'dewinter');
    assert.ok(dw.V3.st < -0.10 && dw.V3.tAmp > 0.8);
});

test('EM Pocket clinical alert detects STEMI-negative OMI traps and medication hazards', () => {
    const base = { phase: 0.38, reperfusion: 'occluded', mimic: 'none', conduction: 'normal', subendocardial: 0, anatomy: { dominance: 'right', wraparound: true, ramus: false } };
    const run = patch => {
        const s = Object.assign({}, base, patch);
        const m = Culprit.computeModel(s);
        const e = Culprit.ecgForState(s, m);
        return Culprit.evaluateClinicalAlert(s, m, e);
    };
    const d1Trap = run({ culprit: 'd1' });
    assert.equal(d1Trap.cssClass, 'is-trap');
    assert.match(d1Trap.stemiLabel, /OMI TRAP/);

    const proxRca = run({ culprit: 'rca-prox' });
    assert.equal(proxRca.cssClass, 'is-stemi');
    assert.ok(proxRca.drugs.some(d => /HOLD Nitrates/.test(d.label) && d.warn));

    const hyperk = run({ culprit: 'none', mimic: 'hyperk' });
    assert.equal(hyperk.cssClass, 'is-mimic');
    assert.ok(hyperk.drugs.some(d => /Calcium/.test(d.label) && d.warn));
});

test('computeOmiMetrics and LOOKALIKES provide accurate bedside differential metrics', () => {
    const base = { phase: 0.38, reperfusion: 'occluded', mimic: 'none', conduction: 'normal', subendocardial: 0, anatomy: { dominance: 'right', wraparound: true, ramus: false } };
    const ladState = Object.assign({}, base, { culprit: 'lad-prox' });
    const ladEcg = Culprit.ecgForState(ladState, Culprit.computeModel(ladState));
    const ladMetrics = Culprit.computeOmiMetrics(ladEcg, ladState);
    assert.ok(ladMetrics.maxV1V4 >= 2.0, 'proximal LAD produces strong V1-V4 STE');
    assert.ok(ladMetrics.maxTQrs >= 0.36, 'acute LAD meets acute T/QRS ratio threshold');

    const rcaState = Object.assign({}, base, { culprit: 'rca-prox' });
    const rcaEcg = Culprit.ecgForState(rcaState, Culprit.computeModel(rcaState));
    const rcaMetrics = Culprit.computeOmiMetrics(rcaEcg, rcaState);
    assert.ok(Number(rcaMetrics.iiiOverIi) > 1.0, 'RCA produces III/II ratio > 1');
    assert.ok(rcaMetrics.avlSt < -0.5, 'RCA causes reciprocal aVL depression');

    const lbbbState = Object.assign({}, base, { culprit: 'lad-prox', conduction: 'lbbb' });
    const lbbbEcg = Culprit.ecgForState(lbbbState, Culprit.computeModel(lbbbState));
    const lbbbMetrics = Culprit.computeOmiMetrics(lbbbEcg, lbbbState);
    assert.ok(lbbbMetrics.sgarbossa !== null && lbbbMetrics.sgarbossa >= 0.25, 'LBBB acute OMI triggers Sgarbossa ratio');
    assert.equal(lbbbMetrics.sgarbossaMet, true);
    assert.ok(typeof ladMetrics.sumTQrs === 'number' && ladMetrics.sumTQrs > 0.22, 'Acute LAD summed T/QRS exceeds 0.22');

    // Sex & age specific Fifth UDMI (2026) V2-V3 thresholds (Woman 1.5 vs Male >=40 2.0 vs Male <40 2.5)
    const subtleAnt = Object.assign({}, base, { culprit: 'lad-mid-s1', phase: 0.22 });
    const mSub = Culprit.computeModel(subtleAnt);
    const eSub = Culprit.ecgForState(subtleAnt, mSub);
    assert.ok(eSub.leads.V2.stMm >= 1.0, 'early anterior occlusion yields measurable precordial ST change');
    const salvHyper = Culprit.computeSalvageInfo(Object.assign({}, base, { culprit: 'lad-prox', phase: 0.12 }), Culprit.computeModel(ladState));
    const salvLate = Culprit.computeSalvageInfo(Object.assign({}, base, { culprit: 'lad-prox', phase: 0.90 }), Culprit.computeModel(ladState));
    assert.ok(typeof salvHyper.pct === 'number' && salvHyper.pct >= 65, 'hyperacute phase reflects high salvageable myocardium band');
    assert.equal(salvLate.pct, null, 'completed phase suppresses numeric salvage percentage');

    // Non-overlapping RV bullseye wedges 18 & 19
    const rv18 = Culprit.SEGMENTS.find(s => s.id === 18);
    const rv19 = Culprit.SEGMENTS.find(s => s.id === 19);
    assert.ok(rv18.a0 >= -180 && rv18.a1 <= -90 && rv19.a0 >= 90 && rv19.a1 <= 180, 'RV bullseye arcs do not overlap');

    assert.ok(Culprit.LOOKALIKES['lad-prox'] && Culprit.LOOKALIKES.pericarditis, 'Lookalike differential pairs published');
    assert.ok(Culprit.PATIENT_PROFILES.female.v23Mm === 1.5 && Culprit.CAM_GANTRY_NOTES.spider, 'Guideline profiles and cath gantry guides published');
});

test('Physiological coupling refinements: LBBB baseline vs OMI, swirl, de Winter, wraparound, V4R, mimics, and Einthoven peaked T', () => {
    const base = { phase: 0.38, reperfusion: 'occluded', mimic: 'none', conduction: 'normal', subendocardial: 0, anatomy: { dominance: 'right', wraparound: true, ramus: false } };
    const evalState = patch => {
        const s = Object.assign({}, base, patch, { anatomy: Object.assign({}, base.anatomy, patch.anatomy || {}) });
        const m = Culprit.computeModel(s);
        const e = Culprit.ecgForState(s, m);
        const a = Culprit.evaluateClinicalAlert(s, m, e);
        const o = Culprit.computeOmiMetrics(e, s);
        return { s, m, e, a, o, L: e.leads };
    };

    // Baseline LBBB without culprit does NOT trigger false STEMI / Sgarbossa
    const lbbbBase = evalState({ culprit: 'none', conduction: 'lbbb' });
    assert.equal(lbbbBase.o.sgarbossaMet, false);
    assert.notEqual(lbbbBase.a.cssClass, 'is-stemi');

    // LBBB + proximal LAD triggers Sgarbossa OMI
    const lbbbOmi = evalState({ culprit: 'lad-prox', conduction: 'lbbb' });
    assert.equal(lbbbOmi.o.sgarbossaMet, true);
    assert.equal(lbbbOmi.a.cssClass, 'is-stemi');

    // Precordial swirl elevates V1-V2 while depressing lateral V5-V6
    const swirl = evalState({ culprit: 'lad-prox', swirl: true });
    assert.ok(swirl.L.V1.st >= 0.15 && swirl.L.V2.st >= 0.10, 'swirl elevates V1-V2');
    assert.ok(swirl.L.V5.st <= -0.05 && swirl.L.V6.st <= -0.05, 'swirl produces reciprocal V5-V6 STD');

    // de Winter keeps V1 subtle (<= 0.8 mm) instead of full anterior STEMI
    const dw = evalState({ culprit: 'lad-prox', phase: 0.34, deWinter: true });
    assert.ok(dw.L.V1.st <= 0.08 && dw.L.V2.st <= -0.10, 'de Winter V1 stays subtle alongside V2-V6 upsloping STD');
    assert.equal(dw.L.V3.stShape, 'upsloping');

    // LBBB + proximal RCA triggers Sgarbossa Criterion 1 via inferior leads (II/aVF)
    const lbbbRca = evalState({ culprit: 'rca-prox', conduction: 'lbbb' });
    assert.equal(lbbbRca.o.sgarbossaMet, true);
    assert.match(lbbbRca.o.sgarbossaRule, /Concordant STE.*(II|III|aVF)/);

    // Completed anterior MI is not mislabeled as an acute OMI trap
    const compAnt = evalState({ culprit: 'lad-prox', phase: 0.90 });
    assert.match(compAnt.a.stemiLabel, /COMPLETED/i);
    assert.doesNotMatch(compAnt.a.stemiTitle, /OMI TRAP|STEMI-Equivalent|acute occlusion/i);

    // Core ACS drug chips always appear on acute occlusions, and LM does not show posterior OMI chip
    const lm = evalState({ culprit: 'lm' });
    assert.ok(lm.a.drugs.some(d => /Aspirin/i.test(d.label)), 'LM includes Aspirin + P2Y12 chip');
    assert.ok(lm.a.drugs.some(d => /Primary PCI/i.test(d.label)), 'LM includes Emergent Reperfusion chip');
    assert.ok(!lm.a.drugs.some(d => /V7–V9/i.test(d.label)), 'LM without V1-V3 STD/V7-V9 STE does not show posterior OMI chip');

    // Every preset and every culprit key resolves to its own narrative
    for (const p of Culprit.ALL_PRESETS) {
        const key = Culprit.NARRATIVES[p.id] ? p.id : (p.mimic && p.mimic !== 'none' ? p.mimic : p.culprit);
        assert.ok(Culprit.NARRATIVES[key], `Preset ${p.id} resolves to its own narrative`);
    }
    for (const cKey of Object.keys(Culprit.CULPRITS)) {
        assert.ok(Culprit.NARRATIVES[cKey], `Culprit ${cKey} resolves to its own narrative`);
    }

    // Wraparound distal LAD elevates inferior leads II, III, aVF cleanly
    const wrap = evalState({ culprit: 'lad-dist', anatomy: { wraparound: true } });
    assert.ok(wrap.L.II.st >= 0.10 && wrap.L.aVF.st >= 0.08 && wrap.L.III.st >= 0.05);

    // Distal RCA spares V4R (< 0.5 mm) while Proximal RCA elevates V4R (>= 1.0 mm)
    const rcaDist = evalState({ culprit: 'rca-dist' });
    const rcaProx = evalState({ culprit: 'rca-prox' });
    assert.ok(rcaDist.L.V4R.st < 0.05 && rcaProx.L.V4R.st >= 0.10);

    // Early repolarisation spares V1/V4R/V9 and uses concave ST; Pericarditis adds precordial PR shifts & concave ST
    const ber = evalState({ culprit: 'none', mimic: 'earlyrep' });
    assert.equal(ber.L.V4R.st, 0);
    assert.equal(ber.L.V9.st, 0);
    assert.equal(ber.L.V3.stShape, 'concave');

    const peri = evalState({ culprit: 'none', mimic: 'pericarditis' });
    assert.ok(peri.L.V3.pr < 0 && peri.L.V1.pr > 0 && peri.L.aVL.st > 0);
    assert.equal(peri.L.V4.stShape, 'concave');

    // Pure subendocardial ischemia elevates aVR and spares posterior V9
    const sub = evalState({ culprit: 'none', subendocardial: 1.0 });
    assert.ok(sub.L.aVR.st >= 0.10 && sub.L.V5.st <= -0.10 && sub.L.V9.st < 0.05);

    // Hyperkalemia produces peaked limb & chest T waves while preserving exact Einthoven waveform identity (I + III = II)
    const hk = evalState({ culprit: 'none', mimic: 'hyperk' });
    assert.equal(hk.L.I.tShape, 'peaked');
    assert.equal(hk.L.II.tShape, 'peaked');
    for (let t = 0; t <= 800; t += 20) {
        const sI = Culprit.leadWaveformSample(hk.L.I, t, hk.e);
        const sII = Culprit.leadWaveformSample(hk.L.II, t, hk.e);
        const sIII = Culprit.leadWaveformSample(hk.L.III, t, hk.e);
        assert.ok(Math.abs((sI + sIII) - sII) < 1e-9, `Einthoven violated at t=${t}`);
    }
});

test('dynamic heart rate override and systolic duty cycle adjust ECG R-R intervals and echo timing physiologically', () => {
    const base = { culprit: 'lad-prox', phase: 0.38, reperfusion: 'occluded', mimic: 'none', conduction: 'normal', subendocardial: 0, anatomy: { dominance: 'right', wraparound: true, ramus: false } };
    const autoModel = Culprit.computeModel(base);
    const autoEcg = Culprit.ecgForState(base, autoModel);
    assert.equal(autoEcg.autoRate, 104);
    assert.equal(autoEcg.rate, 104);
    assert.equal(autoEcg.isCustomRate, false);

    const slowState = Object.assign({}, base, { rateOverride: 48 });
    const fastState = Object.assign({}, base, { rateOverride: 145 });
    const slowEcg = Culprit.ecgForState(slowState, autoModel);
    const fastEcg = Culprit.ecgForState(fastState, autoModel);
    assert.equal(slowEcg.rate, 48);
    assert.equal(slowEcg.autoRate, 104);
    assert.equal(slowEcg.isCustomRate, true);
    assert.equal(fastEcg.rate, 145);

    // Einthoven identity still holds strictly across overridden rates
    for (const ecg of [slowEcg, fastEcg]) {
        for (const t of [100, 220, 350, 500]) {
            const sI = Culprit.leadWaveformSample(ecg.leads.I, t, ecg, false);
            const sII = Culprit.leadWaveformSample(ecg.leads.II, t, ecg, false);
            const sIII = Culprit.leadWaveformSample(ecg.leads.III, t, ecg, false);
            assert.ok(Math.abs(sIII - (sII - sI)) < 1e-9, `Einthoven violated at rate ${ecg.rate}, t=${t}`);
        }
    }

    // Systole occupies a larger share of R-R during tachycardia than bradycardia while keeping 0.38 at 74 bpm
    assert.equal(Number(Culprit.systolicCutoff(74).toFixed(2)), 0.38);
    assert.ok(Culprit.systolicCutoff(145) > Culprit.systolicCutoff(74));
    assert.ok(Culprit.systolicCutoff(48) < Culprit.systolicCutoff(74));
    assert.ok(Culprit.systolicFraction(0.19, 74) > 0.99);
    assert.equal(Culprit.systolicFraction(0.7, 74), 0);

    // Pre-J QRS waveform stays uncorrupted by large acute ST elevation and de Winter slopes upward from depressed J-point
    const normalEcg = Culprit.ecgForState(Object.assign({}, base, { culprit: 'none' }), Culprit.computeModel(Object.assign({}, base, { culprit: 'none' })));
    const qOn = normalEcg.prMs + 40;
    const jPt = qOn + normalEcg.qrsMs;
    const preJ = jPt - 18;
    const baseAtPreJ = Culprit.leadWaveformSample(normalEcg.leads.V4, preJ, normalEcg, false);
    const steSpec = Object.assign({}, normalEcg.leads.V4, { st: 0.45, stMm: 4.5, stShape: 'convex', terminalDistort: false });
    const steAtPreJ = Culprit.leadWaveformSample(steSpec, preJ, normalEcg, false);
    const steAtJ = Culprit.leadWaveformSample(steSpec, jPt, normalEcg, false);
    assert.ok(Math.abs(steAtPreJ - baseAtPreJ) < 0.02, 'pre-J QRS stays cleanly gated during acute STEMI');
    assert.ok(steAtJ - Culprit.leadWaveformSample(normalEcg.leads.V4, jPt, normalEcg, false) >= 0.42, 'J-point hits full STE amplitude');

    const dwEcg = Culprit.ecgForState(Object.assign({}, base, { culprit: 'lad-prox', phase: 0.34, deWinter: true }), autoModel);
    const dwQon = dwEcg.prMs + 40, dwJ = dwQon + dwEcg.qrsMs;
    assert.ok(Culprit.leadWaveformSample(dwEcg.leads.V3, dwJ, dwEcg, false) < -0.08, 'de Winter depresses J-point in V3');
    assert.ok(Culprit.leadWaveformSample(dwEcg.leads.V3, dwJ + 115, dwEcg, false) > 1.0, 'de Winter rises into tall symmetric T wave');

    // Coupled 3D cardiac cycle biomechanics, valve exclusion, conduction block, and diastolic coronary perfusion
    const normSt = Object.assign({}, base, { culprit: 'none' });
    const normM = Culprit.computeModel(normSt);
    const cycSys = Culprit.computeCardiacCycleSnapshot(0.16, normSt, normM, normalEcg);
    const cycDia = Culprit.computeCardiacCycleSnapshot(0.52, normSt, normM, normalEcg);
    const cycP = Culprit.computeCardiacCycleSnapshot(0.84, normSt, normM, normalEcg);
    assert.ok(cycSys.aoOpen > 0.5 && cycSys.pvOpen > 0.5 && cycSys.mvOpen === 0 && cycSys.tvOpen === 0, 'semilunar valves open strictly while AV valves stay shut in systole');
    assert.ok(cycDia.mvOpen > 0.5 && cycDia.tvOpen > 0.5 && cycDia.aoOpen === 0 && cycDia.pvOpen === 0, 'AV valves open cleanly while semilunar valves stay shut in diastole');
    assert.ok(cycP.beatAtria > 0.3, 'atrial systole contracts in late diastole before QRS');
    assert.ok(cycDia.corFlowLeft > cycSys.corFlowLeft + 0.4, 'left coronary intramural perfusion peaks in diastole');

    const lbbbSt = Object.assign({}, base, { culprit: 'lad-prox', conduction: 'lbbb' });
    const lbbbM = Culprit.computeModel(lbbbSt), lbbbE = Culprit.ecgForState(lbbbSt, lbbbM);
    const cycLbbb = Culprit.computeCardiacCycleSnapshot(0.05, lbbbSt, lbbbM, lbbbE);
    assert.equal(cycLbbb.lbbStalled, true);
    assert.equal(cycLbbb.rbbStalled, false);
    assert.ok(cycLbbb.beatRV > 0.2 && cycLbbb.beatLV === 0, 'LBBB creates early RV contraction ahead of delayed LV activation');
    assert.ok(cycLbbb.sysBP < cycSys.sysBP, 'massive anterior injury reduces systolic perfusion pressure relative to normal');

    // J-point waveform fidelity on Baseline LBBB, LBBB+OMI, and Early Repolarisation fishhook notch
    const baseLbbbEcg = Culprit.ecgForState(Object.assign({}, base, { culprit: 'none', conduction: 'lbbb' }), Culprit.computeModel(Object.assign({}, base, { culprit: 'none', conduction: 'lbbb' })));
    const lbbbJ = baseLbbbEcg.prMs + 40 + baseLbbbEcg.qrsMs;
    assert.equal(baseLbbbEcg.ste.length, 0, 'baseline LBBB expected discordant offsets do not false-trigger STE pills');
    for (const k of ['I', 'II', 'III', 'aVL', 'V1', 'V2', 'V5', 'V6']) {
        assert.ok(Math.abs(Culprit.leadWaveformSample(baseLbbbEcg.leads[k], lbbbJ, baseLbbbEcg, false) - baseLbbbEcg.leads[k].st) < 0.03, `LBBB J-point accuracy in ${k}`);
    }
    const berEcg = Culprit.ecgForState(Object.assign({}, base, { culprit: 'none', mimic: 'earlyrep' }), Culprit.computeModel(Object.assign({}, base, { culprit: 'none', mimic: 'earlyrep' })));
    const berJ = berEcg.prMs + 40 + berEcg.qrsMs;
    assert.ok(Math.abs(Culprit.leadWaveformSample(berEcg.leads.V4, berJ, berEcg, false) - berEcg.leads.V4.st) < 0.02, 'early repol fishhook notch does not corrupt V4 J-point elevation');
    const wbEcg = Culprit.ecgForState(Object.assign({}, base, { culprit: 'lad-prox', phase: 0.65, reperfusion: 'rep-late' }), autoModel);
    assert.equal(wbEcg.leads.V2.qDepth, 0, 'Wellens Type B preserves R waves without pathologic anterior Q waves');
    const takoEcg = Culprit.ecgForState(Object.assign({}, base, { culprit: 'none', mimic: 'takotsubo' }), Culprit.computeModel(Object.assign({}, base, { culprit: 'none', mimic: 'takotsubo' })));
    assert.ok(takoEcg.leads.V4.tAmp <= -0.20, 'Takotsubo displays negative precordial T-wave inversion in V4');
});

test('unified Depth drives the trainee lens and the OSCE question pools', () => {
    const base = { culprit: 'lad-prox', mimic: 'none', phase: 0.38, reperfusion: 'occluded', conduction: 'normal', subendocardial: 0, deWinter: false, swirl: false, anatomy: { dominance: 'right', wraparound: true, ramus: false }, activePreset: 'lad-prox' };
    const lensFor = (level, st) => {
        const m = Culprit.computeModel(st), e = Culprit.ecgForState(st, m);
        return Culprit.getTraineeLens(level, st, m, e, Culprit.evaluateClinicalAlert(st, m, e), Culprit.computeOmiMetrics(e, st));
    };
    /* Resident gets no lens card: the main verdict/alert cards carry the teaching. */
    assert.equal(lensFor('resident', base), null);
    assert.equal(lensFor('resident', Object.assign({}, base, { conduction: 'lbbb' })), null);
    /* Medic: plain clinical language, no Sgarbossa/T-QRS machinery. */
    const novice = lensFor('novice', base);
    assert.match(novice.title, /Medic/);
    assert.match(novice.copy, /starves/);
    assert.match(lensFor('novice', Object.assign({}, base, { culprit: 'none', mimic: 'pericarditis', activePreset: 'pericarditis' })).title, /Core Concept/);
    /* Fellow: quantitative mastery cards. */
    const fellowLbbb = lensFor('fellow', Object.assign({}, base, { conduction: 'lbbb' }));
    assert.match(fellowLbbb.title, /Mastery Math/);
    assert.match(fellowLbbb.copy, /Smith-Modified/);
    assert.match(lensFor('fellow', base).title, /Vector & Hemodynamic Synthesis/);

    /* OSCE pools follow the same single Depth control. */
    const collect = level => {
        const ids = new Set();
        for (let b = 0; b < 50; b++) for (const q of Culprit.buildChallengeSet(level)) ids.add(q.target.id);
        return ids;
    };
    const advancedOnlyCulprits = ['ramus', 'rv-branch', 'pda'];
    const advancedOnlySigns = ['hyperacute-lad', 'swirl', 'aslanger', 'wellens-b', 'lbbb-omi', 'takotsubo'];
    const noviceIds = collect('novice');
    for (const id of [...advancedOnlyCulprits, ...advancedOnlySigns]) assert.ok(!noviceIds.has(id), 'novice pool must exclude ' + id);
    const residentIds = collect('resident');
    for (const id of advancedOnlyCulprits) assert.ok(!residentIds.has(id), 'resident culprit pool stays core, must exclude ' + id);
    assert.ok(residentIds.has('wellens-b') || residentIds.has('hyperacute-lad'), 'resident sign pool expands beyond the novice core signs');
    const fellowIds = collect('fellow');
    assert.ok(advancedOnlyCulprits.some(id => fellowIds.has(id)), 'fellow culprit pool includes the advanced branches');
    assert.ok(['lbbb-omi', 'takotsubo', 'aslanger'].some(id => fellowIds.has(id)), 'fellow sign pool is the advanced set');
    assert.equal(Culprit.buildChallengeSet('resident').length, 10);
    /* Legacy difficulty keys keep working for any stored state. */
    assert.equal(Culprit.buildChallengeSet('core').length, 10);
    assert.equal(Culprit.buildChallengeSet('advanced').length, 10);
});

test('the syndrome selector stays visible on mobile and the preset is labelled a simulation', () => {
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    const picker = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/\.cu-studio-picker \{([^}]*)\}/g) || [];
    assert.ok(picker.length >= 2, 'desktop and mobile studio-picker rules exist');
    for (const rule of picker) assert.doesNotMatch(rule, /mask-image|display:\s*none/,
        'syndrome picker remains visible and unmasked across desktop and mobile');
    assert.match(src, /<span class="cu-sim-preset">Simulation preset<\/span>/,
        'the triage banner names the alarming default state as a simulation preset');
    assert.match(src, /data-control="preset-select"/);
    assert.match(css, /\.cu-sim-preset \{/);
});

test('ECG + Echo together: lead-segment map, calm defaults, real strip, labels, honest naming', () => {
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    // Lead <-> segment map is complete and inverse-consistent
    for (const lead of ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6']) {
        assert.ok(Culprit.LEAD_SEGMENTS[lead]?.length >= 2, lead + ' faces at least two segments');
        for (const id of Culprit.LEAD_SEGMENTS[lead]) {
            assert.ok(Culprit.SEGMENT_LEADS[id].includes(lead), `segment ${id} lists lead ${lead} back`);
        }
    }
    assert.equal(Culprit.LEAD_SEGMENTS.V3.join(','), '7,8,13,14', 'V3 faces anterior/apical-septal wall');
    assert.ok(Culprit.SEGMENT_LEADS[17].includes('V4'), 'apex is faced by V4');

    // Calm defaults: largest-|ST| lead, scenario-appropriate window, explicit choice wins
    const base = { culprit: 'lad-prox', mimic: 'none', phase: 0.38, reperfusion: 'occluded', conduction: 'normal', subendocardial: 0, deWinter: false, swirl: false, anatomy: { dominance: 'right', wraparound: true, ramus: false } };
    const m = Culprit.computeModel(base), ecg = Culprit.ecgForState(base, m);
    const auto = Culprit.togetherLeadFor(ecg, null);
    const maxAbs = Math.max(...['I','II','III','aVR','aVL','aVF','V1','V2','V3','V4','V5','V6'].map(l => Math.abs(ecg.leads[l].stMm)));
    assert.equal(Math.abs(ecg.leads[auto].stMm), maxAbs, 'default together lead carries the largest ST shift');
    assert.equal(Culprit.togetherLeadFor(ecg, 'II'), 'II', 'explicit lead choice wins');
    assert.equal(Culprit.togetherViewFor(base, null), 'A4C', 'anterior territory defaults to A4C');
    assert.equal(Culprit.togetherViewFor({ culprit: 'rca-prox' }, null), 'PLAX', 'inferior/RV territory defaults to PLAX');
    assert.equal(Culprit.togetherViewFor(base, 'PSAX'), 'PSAX', 'explicit window choice wins');

    // Chamber labels exist per window where the chamber is in plane, and are toggleable
    assert.equal(Culprit.ECHO_CHAMBER_LABELS.A4C.map(x => x[0]).join(','), 'RV,RA,LV,LA');
    assert.ok(Culprit.ECHO_CHAMBER_LABELS.PLAX.some(x => x[0] === 'LA'));
    assert.match(src, /showEchoLabels/, 'chamber labels are toggleable');
    assert.match(src, /data-overlay="showEchoLabels"/);

    // Together view wiring: shared phase cursor, scrub freezes both, expand behind a button
    assert.match(src, /data-mob-sec="together"/);
    assert.match(src, /data-explore-focus-btn="\$\{k\}"/);
    assert.match(src, /data-together-cursor/);
    assert.match(src, /data-control="together-phase"/);
    assert.match(src, /toggle-together-expand/);
    assert.match(src, /highlightRwma: state\.togetherExpanded \? state\.highlightRwma : false/,
        'together echo is calm (no RWMA colour) until expanded');
    assert.match(css, /\.cu-together-body \{/);
    assert.match(css, /cu-pocus-multi|cu-together-views|cu-studio-lens/);

    // Echo strip draws the real focused-lead waveform, not the generic sine beat
    assert.match(src, /leadWaveformSample\(ecgSpec\.leads\[stripLead\]/,
        'echo timing strip samples the real ECG engine waveform');
    assert.match(src, /drawEchoView\(cv, cv\.dataset\.echo, m, echoPhase, state, rate, ecg, \{ respPhase \}\)/,
        'explore echoes receive the ECG spec');

    // Honest naming: no Strain claim anywhere, teaching badge on the echo card itself
    assert.doesNotMatch(src, /Strain RWMA/, 'RWMA colouring must not be labelled strain');
    assert.match(src, /RWMA highlight/);
    assert.ok((src.match(/Teaching simulation — not a patient image/g) || []).length >= 2,
        'teaching-simulation badge on echo and together cards');
});

test('echo quality: moving speckle, gain/depth, hard window, Doppler direction, M-mode', () => {
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    // Speckle rides the wall: still at end-diastole, displaced inward in systole
    assert.equal(Culprit.echoSpeckleOffset(0, 0, 0, 0.25).join(','), '0,0');
    const [dx, dy] = Culprit.echoSpeckleOffset(0, 0, 1, 0.25);
    assert.ok(dx > 1.5 && dy > 1, 'top-left grain moves toward cavity centre in systole');
    const [dx2, dy2] = Culprit.echoSpeckleOffset(1, 1, 1, 0.25);
    assert.ok(dx2 < -1.5 && dy2 < -1, 'bottom-right grain moves toward cavity centre');
    assert.ok(Math.abs(Culprit.echoSpeckleOffset(0, 0, 1, 0.01)[0]) < Math.abs(dx),
        'akinetic myocardium displaces grain far less than normal');
    assert.match(src, /echoSpeckleOffset\(qx, qy, sys, meanExc\)/, 'speckle drawn quadrant-displaced, not static');

    // Gain/depth are real, clamped display controls
    assert.equal(Culprit.echoGainClamp(99), 1.55);
    assert.equal(Culprit.echoGainClamp(0), 0.55);
    assert.equal(Culprit.echoGainClamp(undefined), 1);
    assert.equal(Culprit.echoDepthClamp(99), 21);
    assert.equal(Culprit.echoDepthClamp(2), 11);
    assert.ok(Culprit.echoDepthScale(21) < 1 && Culprit.echoDepthScale(11) > 1,
        'deeper display depth shrinks the heart in the sector');
    assert.equal(Culprit.echoDepthScale(16), 1);
    assert.match(src, /data-control="echo-gain"/);
    assert.match(src, /data-control="echo-depth"/);
    assert.match(src, /reset-echo-quality/, 'image controls have a reset');
    assert.doesNotMatch(src, /MI 0\.8/, 'decorative telemetry replaced by real gain/depth readout');

    // Doppler: direction + timing only, diastolic inflow, systolic ejection, honest label
    const diastole = Culprit.dopplerFlowAt(0.55, 60);
    const systole = Culprit.dopplerFlowAt(0.16, 60);
    assert.ok(diastole.mv > 0.4, 'mitral inflow peaks in diastole');
    assert.ok(systole.ao > 0.6, 'aortic ejection peaks in systole');
    assert.ok(systole.mv < 0.15, 'no mitral inflow during systole');
    assert.match(src, /data-overlay="echoDoppler"/);
    assert.match(src, /illustrative flow direction only, no velocity measurement/);
    assert.doesNotMatch(src, /velocity (is|of) \d|peak velocity/i, 'no invented Doppler velocity');

    // Hard window is opt-in and labelled a simulation
    assert.match(src, /data-overlay="echoHardWindow"/);
    assert.match(src, /echoHardWindow: false/, 'hard window off by default');
    assert.match(src, /Simulated difficult acoustic window/);

    // M-mode shares the phase clock; leaflet opens in diastole, walls converge in systole
    const mSys = Culprit.mmodeSample(0.2, 60, 0.25);
    const mDia = Culprit.mmodeSample(0.55, 60, 0.25);
    assert.ok(mSys.posterior - mSys.septum < mDia.posterior - mDia.septum,
        'LV cavity narrows in systole on M-mode');
    assert.ok(mDia.leaflet < mSys.leaflet, 'mitral leaflet excursion peaks with diastolic inflow');
    assert.match(src, /data-overlay="echoMmode"/);
    assert.match(src, /data-mmode/);
    assert.match(css, /\.cu-mmode-canvas \{/);
    assert.match(css, /\.cu-echo-quality \{/);
});

test('echo quality round 2: extra windows, spectral shape, per-segment speckle, IVC dial, compare', () => {
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    // Extra windows exist, are labelled, and the calm default stays core-4
    assert.equal(Culprit.ECHO_VIEWS.join(','), 'PLAX,PSAX,A4C,A2C,SUBC,IVC,PSAX-B,PSAX-A');
    assert.equal(Culprit.ECHO_VIEW_LABELS.SUBC, 'Subcostal');
    assert.equal(Culprit.ECHO_VIEW_LABELS.IVC, 'IVC');
    assert.equal(Culprit.togetherViewFor({ culprit: 'lad-prox' }, 'IVC'), 'IVC', 'explicit IVC window wins');
    assert.equal(Culprit.togetherViewFor({ culprit: 'lad-prox' }, 'bogus'), 'A4C', 'unknown window falls back calmly');
    assert.match(src, /state\.echoView === 'all' \? \['PLAX', 'PSAX', 'A4C', 'A2C'\]/,
        'all-views default stays the core four, extra windows are opt-in');
    for (const v of ['SUBC', 'IVC', 'PSAX-B', 'PSAX-A']) {
        assert.ok(Culprit.ECHO_CHAMBER_LABELS[v]?.length >= 2, v + ' has chamber/structure labels');
    }
    assert.match(src, /Liver window/, 'subcostal view draws the liver window');
    assert.match(src, /Mitral fish-mouth/, 'basal PSAX cuts the mitral valve');
    assert.match(src, /Apical cap/, 'apical PSAX shows the apical cap');

    // IVC collapse dial: inspiration narrows, plethoric starts wider and collapses less
    const exp = Culprit.ivcDiameterFactor(0, 60, false);
    const insp = Culprit.ivcDiameterFactor(0.5, 60, false);
    assert.ok(insp < exp - 0.4, 'inspiration collapses the IVC by the dial amount');
    assert.equal(Culprit.ivcDiameterFactor(0.5, 0, false), 1, 'zero dial means no collapse');
    assert.ok(Culprit.ivcDiameterFactor(0, 60, true) > exp, 'plethoric IVC starts wider');
    assert.ok(Culprit.ivcDiameterFactor(0.5, 60, true) > insp + 0.3, 'plethoric IVC collapses far less');
    assert.match(src, /data-control="echo-ivc-collapse"/);
    assert.match(src, /illustrative/, 'IVC drawing is labelled illustrative');
    assert.doesNotMatch(src, /IVC (diameter|pressure) (is|of) \d/i, 'no invented IVC measurement');

    // Spectral shape: E/A diastolic, LVOT systolic, fusion at tachycardia, no velocity claim
    const sd = Culprit.spectralDopplerSample(0.55, 60);
    const ss = Culprit.spectralDopplerSample(0.16, 60);
    assert.ok(sd.e > 0.4 || sd.a > 0.2, 'mitral inflow envelope in diastole');
    assert.ok(ss.lvot > 0.6, 'LVOT ejection envelope in systole');
    assert.ok(ss.mv < 0.15, 'no inflow envelope during systole');
    assert.ok(Culprit.spectralDopplerSample(0.6, 150).fusion > Culprit.spectralDopplerSample(0.6, 55).fusion,
        'E/A fusion grows with tachycardia');
    assert.match(src, /data-overlay="echoSpectral"/);
    assert.match(src, /echoSpectral: false/, 'spectral shape off by default');
    assert.match(src, /no velocity scale/, 'spectral shape declares it has no velocity scale');
    assert.doesNotMatch(src, /\b\d+(\.\d+)?\s*(cm\/s|m\/s)\b/, 'no invented Doppler velocity numbers');

    // Per-segment speckle follows the segment motion grade, dyskinetic reverses
    const mag = mo => Math.hypot(...Culprit.echoSpeckleSegmentOffset(mo, 1, -1, 0));
    assert.ok(mag('hyperkinetic') > mag('normal') && mag('normal') > mag('hypokinetic')
        && mag('hypokinetic') > mag('akinetic') * 4, 'grain displacement orders by motion grade');
    assert.ok(Culprit.echoSpeckleSegmentOffset('dyskinetic', 1, -1, 0)[0] > 0,
        'dyskinetic grain moves outward, opposite the cavity direction');
    assert.equal(Culprit.echoSpeckleSegmentOffset('normal', 0, -1, 0).join(','), '0,0',
        'no grain displacement at end-diastole');
    assert.match(src, /echoSpeckleSegmentOffset\(z\[4\], sys/, 'zone speckle uses each segment grade');

    // Valve detail, effusion sway, normal-vs-case compare (off by default)
    assert.match(src, /Chordae/, 'chordae tendineae are drawn');
    assert.match(src, /annulus descends/, 'mitral annular descent is modelled');
    assert.match(src, /heart swings inside the fluid/, 'large effusion swings the heart');
    assert.match(src, /data-overlay="echoCompareNormal"/);
    assert.match(src, /echoCompareNormal: false/, 'compare off by default');
    assert.match(src, /data-together-compare/, 'compare canvas renders the normal loop');
    assert.match(css, /\.cu-together-echo-grid\.is-compare/);
});

test('clinical ECG accuracy: ramus high-lateral STE, isolated South African flag, LV aneurysm QS/no reciprocal STD, LBBB continuity, J-dome accuracy, V1 P/T', () => {
    const evalPreset = id => {
        const p = Culprit.ALL_PRESETS.find(x => x.id === id);
        const s = {
            culprit: p?.culprit || 'none',
            mimic: p?.mimic || 'none',
            phase: p?.phase ?? 0.38,
            reperfusion: p?.reperfusion || 'occluded',
            conduction: p?.conduction || 'normal',
            subendocardial: p?.subendocardial || 0,
            deWinter: !!p?.deWinter,
            swirl: !!p?.swirl,
            anatomy: { dominance: p?.dominance || 'right', wraparound: p?.wraparound !== false, ramus: !!p?.ramus }
        };
        const m = Culprit.computeModel(s);
        const e = Culprit.ecgForState(s, m);
        const a = Culprit.evaluateClinicalAlert(s, m, e);
        return { s, m, e, a, o: Culprit.computeOmiMetrics(e, s), L: e.leads };
    };

    // 1. Ramus intermedius produces high-lateral STE + reciprocal inferior STD
    const ram = evalPreset('ramus');
    assert.ok(ram.L.I.stMm >= 0.8 && ram.L.aVL.stMm >= 0.8 && ram.L.V2.stMm >= 0.8, 'ramus shows high-lateral STE in I, aVL, V2');
    assert.ok(ram.L.III.stMm <= -0.8, 'ramus produces reciprocal inferior III STD');

    // 2. South African flag (D1) isolates high-lateral + V2 without contaminating V5-V6
    const saf = evalPreset('south-african');
    assert.ok(saf.L.I.stMm >= 0.8 && saf.L.aVL.stMm >= 0.8 && saf.L.V2.stMm >= 1.0 && saf.L.III.stMm <= -0.8);
    assert.ok(saf.L.V5.stMm < 0.6 && saf.L.V6.stMm < 0.6, 'South African flag keeps V5-V6 near-isoelectric');

    // 3. LV aneurysm: anterior QS complexes, persistent STE, T/QRS < 0.36, and NO reciprocal inferior STD
    const an = evalPreset('aneurysm');
    assert.equal(an.L.V2.rAmp, 0, 'LV aneurysm renders true anterior QS wave without initial R');
    assert.ok(an.L.V2.sAmp <= -1.0 && an.L.V2.stMm >= 1.5, 'LV aneurysm has deep QS and persistent STE');
    assert.ok(an.o.maxTQrs < 0.36 && an.o.sumTQrs < 0.22, 'LV aneurysm stays below acute Smith T/QRS thresholds');
    assert.ok(Math.abs(an.L.III.stMm) <= 0.3, 'LV aneurysm has no reciprocal inferior STD');

    // 4. LBBB renders broad V4 transition rS and II QRS complexes without dropping into normal 90ms spike
    const lbbbBaseSt = { culprit: 'none', mimic: 'none', phase: 0.38, reperfusion: 'occluded', conduction: 'lbbb', subendocardial: 0, anatomy: { dominance: 'right', wraparound: true, ramus: false } };
    const lbbbBaseEcg = Culprit.ecgForState(lbbbBaseSt, Culprit.computeModel(lbbbBaseSt));
    const peakV4Qrs = [];
    for (let t = 230; t <= 310; t += 10) peakV4Qrs.push(Culprit.leadWaveformSample(lbbbBaseEcg.leads.V4, t, lbbbBaseEcg, false));
    assert.ok(peakV4Qrs.some(v => v < -0.5), 'LBBB V4 preserves deep broad S wave');
    const lbbbOmi = evalPreset('lbbb-omi');
    assert.ok(lbbbOmi.L.V4.sAmp <= -0.9, 'lbbb-omi V4 uses LBBB transition sAmp rather than narrow normal complex');

    // 5. Convex STE segment does not overshoot >10% above nominal J-point amplitude
    const lad = evalPreset('lad-prox');
    const stMidV2 = Culprit.leadWaveformSample(lad.L.V2, lad.e.prMs + 40 + lad.e.qrsMs + 23, lad.e, false);
    assert.ok(stMidV2 <= lad.L.V2.st * 1.15 + Math.abs(lad.L.V2.tAmp) * 0.2, 'convex ST segment stays anchored to nominal ST height');

    // 6. Normal baseline V1 has flat/negative T-wave and biphasic P-wave
    const base = { culprit: 'none', mimic: 'none', phase: 0.38, reperfusion: 'occluded', conduction: 'normal', subendocardial: 0, anatomy: { dominance: 'right', wraparound: true, ramus: false } };
    const bEcg = Culprit.ecgForState(base, Culprit.computeModel(base));
    assert.ok(bEcg.leads.V1.tAmp <= 0, 'normal baseline V1 T wave is flat or shallowly inverted');
    const pPos = Culprit.leadWaveformSample(bEcg.leads.V1, 75, bEcg, false);
    const pNeg = Culprit.leadWaveformSample(bEcg.leads.V1, 100, bEcg, false);
    assert.ok(pPos > 0.01 && pNeg < -0.01, 'V1 P wave shows realistic biphasic (+/-) deflection');

    // 7. de Winter keeps posterior V7-V9 near-isoelectric instead of inheriting -3.9 mm anterior-STEMI reciprocal STD
    const dw = evalPreset('dewinter');
    assert.ok(Math.abs(dw.L.V7.stMm) <= 0.3 && Math.abs(dw.L.V8.stMm) <= 0.3 && Math.abs(dw.L.V9.stMm) <= 0.3,
        'de Winter V7-V9 stay near-isoelectric');

    // 8. Bundle branch blocks never set terminalQrsDistortion = true, aneurysm V5 stays clean (no stray Q-5), LVH transitions smoothly
    assert.equal(lbbbOmi.e.terminalQrsDistortion, false, 'LBBB + OMI does not falsely trigger terminal QRS distortion');
    assert.equal(evalPreset('rbbb-lad').e.terminalQrsDistortion, false, 'RBBB + LAD does not falsely trigger terminal QRS distortion');
    assert.equal(an.L.V5.qDepth, 0, 'LV aneurysm V5 does not receive stray anterior pathological Q wave');
    const lvh = evalPreset('lvh');
    assert.ok(lvh.L.V3.sAmp <= -1.1 && lvh.L.V4.rAmp >= 1.5, 'LVH models smooth V3 deep S and V4 tall R transition');
    assert.ok(lvh.L.V2.st > lvh.L.V3.st && lvh.L.V3.st > lvh.L.V4.st && lvh.L.V4.st > lvh.L.V5.st,
        'LVH ST progression transitions smoothly from V2 discordant STE to V5 strain STD');

    // 9. Completed anterior MI preset renders "Completed / Evolved MI" rather than "High-Risk Reperfused"
    const compFull = evalPreset('completed-ant');
    assert.equal(compFull.e.repPhaseMode, 'completed', 'completed-ant enters completed repPhaseMode');
    assert.equal(Culprit.udmiBadgeLabel(compFull.a, compFull.e, compFull.m, compFull.s), 'Completed / Evolved MI');
    const reperfS = { ...compFull.s, phase: 0.45, reperfusion: 'reperfused' };
    const reperfM = Culprit.computeModel(reperfS);
    const reperfE = Culprit.ecgForState(reperfS, reperfM);
    const reperfA = Culprit.evaluateClinicalAlert(reperfS, reperfM, reperfE);
    assert.equal(Culprit.udmiBadgeLabel(reperfA, reperfE, reperfM, reperfS), 'High-Risk Reperfused');
});

test('unified ECG Studio opens directly with EM-focused controls and visible 4-window Bedside Echo', () => {
    const appJs = fs.readFileSync(path.join(root, 'assets/app.js'), 'utf8');
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    assert.doesNotMatch(appJs, /cu-gate|1252|culpritUnlocked/, 'temporary passcode wall removed from ECG Studio');
    assert.match(src, /exploreFocus:\s*\['heart-ecg',\s*'together',\s*'anatomy'\]\.includes\(opts\.focus\)\s*\?\s*opts\.focus\s*:\s*'heart-ecg'/);
    assert.match(src, /controlsOpen:\s*false/);
    assert.match(src, /criteriaOpen:\s*false/);
    assert.match(src, /summaryTab:\s*'clinical'/);
    assert.match(src, /cu-pocus-card/);
    assert.match(src, /highlightRwma:\s*true/);
    assert.match(src, /cu-controls-drawer is-em/);
    assert.match(src, /data-atlas-slot/);
    assert.match(src, /data-control="preset-select"/);
    assert.match(src, /data-summary-tab=/);
    assert.match(src, /cu-triage-banner is-compact/);
    assert.match(src, /cu-extra-views/);
    assert.doesNotMatch(src, /cu-mimic-seg|cu-cam-more|cu-cycle-extra|cu-ecg-more|telemetryOpen|data-action="lead-tour"/, 'non-EM and duplicate Studio chrome removed');
    assert.doesNotMatch(src, /data-triage-rate-meta>[^<]*WMSI/, 'WMSI hidden from triage banner for EM clarity');
    assert.match(css, /\.cu-studio-split > \.cu-card \{/);
    assert.match(css, /\.cu-controls-drawer\.is-em \{/);
    assert.match(css, /\.cu-pocus-card \.cu-echo-body \{/);
});

test('EM shift workflows: Hide Dx self-call, Serial +15m progression, and Echo -> ECG wall correlation', () => {
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    const mk = patch => {
        const s = Object.assign({
            culprit: 'lad-prox', mimic: 'none', phase: 0.38, reperfusion: 'occluded',
            conduction: 'normal', subendocardial: 0, deWinter: false, swirl: false,
            anatomy: { dominance: 'right', wraparound: true, ramus: false }
        }, patch);
        const m = Culprit.computeModel(s), e = Culprit.ecgForState(s, m);
        return { s, m, e, a: Culprit.evaluateClinicalAlert(s, m, e) };
    };

    // 1. expectedSelfCall accuracy across acute OMI, Wellens/completed/demand, and mimics
    const lad = mk({});
    const d1 = mk({ culprit: 'd1' });
    const lcx = mk({ culprit: 'lcx-prox' });
    const wellens = mk({ culprit: 'lad-mid', reperfusion: 'rep-early' });
    const comp = mk({ culprit: 'lad-prox', phase: 0.90 });
    const subendo = mk({ culprit: 'none', subendocardial: 0.8 });
    const peri = mk({ culprit: 'none', mimic: 'pericarditis' });
    const normal = mk({ culprit: 'none' });

    assert.equal(Culprit.expectedSelfCall(lad.s, lad.m, lad.e, lad.a), 'cath');
    assert.equal(Culprit.expectedSelfCall(d1.s, d1.m, d1.e, d1.a), 'cath');
    assert.equal(Culprit.expectedSelfCall(lcx.s, lcx.m, lcx.e, lcx.a), 'cath');
    assert.equal(Culprit.expectedSelfCall(wellens.s, wellens.m, wellens.e, wellens.a), 'serial');
    assert.equal(Culprit.expectedSelfCall(comp.s, comp.m, comp.e, comp.a), 'serial');
    assert.equal(Culprit.expectedSelfCall(subendo.s, subendo.m, subendo.e, subendo.a), 'serial');
    assert.equal(Culprit.expectedSelfCall(peri.s, peri.m, peri.e, peri.a), 'mimic');
    assert.equal(Culprit.expectedSelfCall(normal.s, normal.m, normal.e, normal.a), 'mimic');

    // 2. echoWindowCorrelation maps POCUS window abnormalities -> facing ECG leads & respects hideDx
    const ladA4c = Culprit.echoWindowCorrelation('A4C', lad.m, lad.e, { hideDx: false });
    assert.equal(ladA4c.hasDeficit, true);
    assert.ok(ladA4c.leads.includes('V2') && ladA4c.leads.includes('V3') && ladA4c.leads.includes('V4'));
    const maskedA4c = Culprit.echoWindowCorrelation('A4C', lad.m, lad.e, { hideDx: true });
    assert.doesNotMatch(maskedA4c.note, /LAD|S1|D1/i, 'hideDx correlation note does not leak culprit');

    const rca = mk({ culprit: 'rca-prox' });
    const rcaA2c = Culprit.echoWindowCorrelation('A2C', rca.m, rca.e, {});
    assert.ok(rcaA2c.leads.includes('II') && rcaA2c.leads.includes('III') && rcaA2c.leads.includes('aVF'));
    const rcaIvc = Culprit.echoWindowCorrelation('IVC', rca.m, rca.e, {});
    assert.match(rcaIvc.note, /V4R.*nitrate|hold nitrate/i);

    const lcxPlax = Culprit.echoWindowCorrelation('PLAX', lcx.m, lcx.e, {});
    assert.match(lcxPlax.note, /V7–V9/);

    // 3. Markup & CSS hooks wired for all 3 interactions
    assert.match(src, /data-action="toggle-hide-dx"/);
    assert.match(src, /data-self-call="cath"/);
    assert.match(src, /data-action="toggle-serial"/);
    assert.match(src, /data-echo-link=/);
    assert.match(src, /is-echo-linked/);
    assert.match(css, /\.cu-heart-mask \{/);
    assert.match(css, /\.cu-lead-cell\.is-echo-linked \{/);
    assert.match(css, /\.cu-echo-tile\.is-linked \{/);
});

test('3-way ECG, Echo, and 3D Heart physiological concordance across all 29 presets + baseline', () => {
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    const mk = patch => {
        const s = Object.assign({
            culprit: 'lad-prox', mimic: 'none', phase: 0.38, reperfusion: 'occluded',
            conduction: 'normal', subendocardial: 0, deWinter: false, swirl: false,
            anatomy: { dominance: 'right', wraparound: true, ramus: false }
        }, patch);
        const m = Culprit.computeModel(s), e = Culprit.ecgForState(s, m);
        return { s, m, e, a: Culprit.evaluateClinicalAlert(s, m, e) };
    };

    // 1. Every preset & baseline stays within ASE/EACVI LVEF bounds (<= 64%)
    for (const p of [{ id: 'baseline', culprit: 'none', mimic: 'none' }, ...Culprit.ALL_PRESETS]) {
        const { m, s } = mk({
            culprit: p.culprit || 'none',
            mimic: p.mimic || 'none',
            phase: p.phase ?? 0.38,
            reperfusion: p.reperfusion || 'occluded',
            conduction: p.conduction || 'normal',
            subendocardial: p.subendocardial || 0,
            deWinter: !!p.deWinter,
            swirl: !!p.swirl,
            anatomy: { dominance: p.dominance || 'right', wraparound: p.wraparound !== false, ramus: !!p.ramus }
        });
        assert.ok(m.lvef >= 15 && m.lvef <= 64, `${p.id} LVEF ${m.lvef}% stays within physiological 15–64% bounds`);
        if (s.mimic === 'none' && s.culprit !== 'none') {
            const abn = m.segStates.filter(x => ['akinetic', 'dyskinetic', 'hypokinetic'].includes(x.motion));
            assert.ok(abn.length >= 1, `${p.id} acute/reperfused culprit has >=1 abnormal 3D & Echo wall segment`);
        }
    }

    // 2. Aslanger combines focal inferior akinesis with diffuse multivessel hypokinesis (no hyperkinetic LV)
    const asl = mk({ culprit: 'pda', subendocardial: 0.75 });
    assert.ok([3, 4, 9, 10].every(id => asl.m.segStates.find(x => x.seg.id === id).motion === 'akinetic'), 'Aslanger focal inferior wall akinetic');
    assert.equal(asl.m.segStates.filter(x => x.motion === 'hyperkinetic').length, 0, 'Aslanger suppresses remote hyperkinesis due to multivessel demand ischemia');

    // 3. Takotsubo shows dyskinetic apical ballooning + hyperkinetic basal segments
    const tako = mk({ culprit: 'none', mimic: 'takotsubo' });
    assert.ok([13, 14, 15, 16, 17].every(id => tako.m.segStates.find(x => x.seg.id === id).motion === 'dyskinetic'), 'Takotsubo balloons apex dyskinetically');
    assert.ok([1, 2, 3, 4, 5, 6].every(id => tako.m.segStates.find(x => x.seg.id === id).motion === 'hyperkinetic'), 'Takotsubo basal ring contracts hyperkinetically');

    // 4. Non-ischemic mimics keep preserved global LVEF 64%
    for (const mimic of ['pericarditis', 'earlyrep', 'lvh', 'hyperk']) {
        const res = mk({ culprit: 'none', mimic });
        assert.equal(res.m.lvef, 64, `${mimic} preserves LVEF 64%`);
    }

    // 5. Conditional Safety Flags
    assert.match(Culprit.criticalSafetyFlag(mk({ culprit: 'rca-prox' }).s, mk({ culprit: 'rca-prox' }).m, mk({ culprit: 'rca-prox' }).e, {}).label, /Hold Nitrates.*V4R/);
    assert.match(Culprit.criticalSafetyFlag(mk({ culprit: 'none', mimic: 'hyperk' }).s, mk({ culprit: 'none', mimic: 'hyperk' }).m, mk({ culprit: 'none', mimic: 'hyperk' }).e, {}).label, /IV Calcium/);
    assert.match(Culprit.criticalSafetyFlag(mk({ culprit: 'lad-prox' }).s, mk({ culprit: 'lad-prox' }).m, mk({ culprit: 'lad-prox' }).e, {}).label, /Shock Risk/);
    assert.equal(Culprit.criticalSafetyFlag(mk({ culprit: 'none', mimic: 'earlyrep' }).s, mk({ culprit: 'none', mimic: 'earlyrep' }).m, mk({ culprit: 'none', mimic: 'earlyrep' }).e, {}), null);

    // 6. Lead Zoom caliper SVG + Sgarbossa ST/S readout + 3D LVH shader uniform + A/B Flip + Streak markup
    const lbbb = mk({ culprit: 'lad-prox', conduction: 'lbbb' });
    const zoomV2 = Culprit.buildLeadZoomSvg('V2', lbbb.e, lbbb.s);
    assert.match(zoomV2, /TP 0 mV/);
    assert.match(zoomV2, /ST\/S /);
    assert.match(src, /uniform float uLvh;/);
    assert.match(src, /data-action="ab-flip"/);
    assert.match(src, /data-action="next-unknown-case"/);
    assert.match(src, /cu-safety-flag/);
    assert.match(src, /cu-lead-zoom-card/);
    assert.match(css, /\.cu-safety-flag\.is-danger \{/);
    assert.match(css, /\.cu-ab-bar \{/);
    assert.match(css, /\.cu-lead-zoom-card \{/);
});

test('interactive occlusion chain and electrical conduction sites (SA, AV Delay, RBBB, LBBB)', () => {
    const css = fs.readFileSync(path.join(root, 'assets/ecg-culprit.css'), 'utf8');
    const mk = patch => {
        const s = Object.assign({
            culprit: 'lad-prox', mimic: 'none', phase: 0.38, reperfusion: 'occluded',
            conduction: 'normal', subendocardial: 0, deWinter: false, swirl: false,
            anatomy: { dominance: 'right', wraparound: true, ramus: false }
        }, patch);
        const m = Culprit.computeModel(s), e = Culprit.ecgForState(s, m);
        return { s, m, e };
    };

    // 1. AV-delay prolongation across ECG, cycle snapshot, safety flag, and strict Einthoven invariance
    const av = mk({ culprit: 'none', conduction: 'av-delay' });
    assert.ok(av.e.prMs >= 280, `av-delay sets PR >= 280 ms (got ${av.e.prMs})`);
    assert.equal(av.e.qrsMs, 90, 'isolated AV delay keeps narrow QRS');
    const cycAv = Culprit.computeCardiacCycleSnapshot(0.92, av.s, av.m, av.e);
    assert.equal(cycAv.avStalled, true);
    assert.match(Culprit.criticalSafetyFlag(av.s, av.m, av.e, {}).label, /AV Nodal Block Risk/);

    for (const cond of ['av-delay', 'rbbb', 'lbbb']) {
        const res = mk({ culprit: 'lad-prox', conduction: cond });
        for (const t of [120, 260, 420]) {
            const sI = Culprit.leadWaveformSample(res.e.leads.I, t, res.e, false);
            const sII = Culprit.leadWaveformSample(res.e.leads.II, t, res.e, false);
            const sIII = Culprit.leadWaveformSample(res.e.leads.III, t, res.e, false);
            assert.ok(Math.abs(sIII - (sII - sI)) < 1e-9, `Einthoven violated under ${cond} at t=${t}`);
        }
    }

    // 2. conductionClinicalSummary returns clear bedside telemetry for every state
    const sumNorm = Culprit.conductionClinicalSummary(mk({ culprit: 'none' }).s, mk({ culprit: 'none' }).m, mk({ culprit: 'none' }).e);
    assert.equal(sumNorm.activeId, 'normal');
    assert.equal(sumNorm.badgeTone, 'ok');
    const rcaAuto = mk({ culprit: 'rca-prox', conduction: 'normal' });
    const sumRcaAv = Culprit.conductionClinicalSummary(rcaAuto.s, rcaAuto.m, rcaAuto.e);
    assert.equal(sumRcaAv.activeId, 'av-delay');
    assert.equal(sumRcaAv.badgeTone, 'warn');
    assert.match(sumRcaAv.cue, /AV nodal artery/);
    const sumRbbb = Culprit.conductionClinicalSummary(mk({ culprit: 'lad-prox', conduction: 'rbbb' }).s, mk({ culprit: 'lad-prox', conduction: 'rbbb' }).m, mk({ culprit: 'lad-prox', conduction: 'rbbb' }).e);
    assert.equal(sumRbbb.activeId, 'rbbb');
    assert.equal(sumRbbb.badgeTone, 'danger');
    const sumLbbb = Culprit.conductionClinicalSummary(mk({ culprit: 'lad-prox', conduction: 'lbbb' }).s, mk({ culprit: 'lad-prox', conduction: 'lbbb' }).m, mk({ culprit: 'lad-prox', conduction: 'lbbb' }).e);
    assert.equal(sumLbbb.activeId, 'lbbb');
    assert.match(sumLbbb.cue, /Sgarbossa/);

    // 3. arteryChainFor builds ordered proximal-to-distal arterial steps
    const chLad = Culprit.arteryChainFor('lad-prox', { ramus: false });
    assert.equal(chLad.trunk, 'lad');
    assert.deepEqual([...chLad.steps], ['lm', 'lad-prox', 'lad-mid-s1', 'lad-mid', 'lad-dist', 's1', 'd1']);
    const chLcx = Culprit.arteryChainFor('om1', { ramus: false });
    assert.equal(chLcx.trunk, 'lcx');
    assert.ok(chLcx.steps.includes('om1') && chLcx.steps.includes('lcx-prox'));
    const chRca = Culprit.arteryChainFor('pda', { ramus: false });
    assert.equal(chRca.trunk, 'rca');
    assert.equal(chRca.steps[0], 'rca-prox');
    assert.equal(chRca.steps[chRca.steps.length - 1], 'pda');
    assert.equal(Culprit.arteryChainFor('none', {}).steps.length, 0);

    // 4. Interactive DOM hooks & CSS rules exist
    assert.match(src, /hitConductionAt/);
    assert.match(src, /data-artery-trunk=/);
    assert.match(src, /data-pick-culprit=/);
    assert.match(src, /data-heart-layer="electrical"/);
    assert.match(src, /AV Delay/);
    assert.match(src, /cu-elec-dock/);
    assert.match(src, /cu-chain-rail/);
    assert.match(src, /BLOCKED · /);
    assert.match(src, /X-Ray/);
    assert.match(css, /\.cu-elec-dock \{/);
    assert.match(css, /\.cu-chain-rail \{/);
    assert.match(css, /\.cu-stage-pill \{/);
    assert.match(css, /\.cu-layer-track \{/);

    // 5. 3° Complete AV Block (av-complete), Bifascicular Block (bifasc), and territoryConductionLink
    const chbSt = Object.assign({
        culprit: 'rca-prox', mimic: 'none', phase: 0.38, reperfusion: 'occluded',
        conduction: 'av-complete', subendocardial: 0, deWinter: false, swirl: false,
        anatomy: { dominance: 'right', wraparound: true, ramus: false }
    });
    const chbM = Culprit.computeModel(chbSt);
    const chbE = Culprit.ecgForState(chbSt, chbM);
    assert.equal(chbE.avDissociated, true);
    assert.equal(chbE.autoRate, 38);
    assert.equal(chbE.atrialRate, 76);
    const cycChb = Culprit.computeCardiacCycleSnapshot(0.25, chbSt, chbM, chbE);
    assert.equal(cycChb.avCompleteBlock, true);
    assert.match(Culprit.criticalSafetyFlag(chbSt, chbM, chbE, {}).label, /3° AV Block/);
    for (const t of [90, 210, 440, 790, 1180]) {
        const sI = Culprit.leadWaveformSample(chbE.leads.I, t, chbE, false);
        const sII = Culprit.leadWaveformSample(chbE.leads.II, t, chbE, false);
        const sIII = Culprit.leadWaveformSample(chbE.leads.III, t, chbE, false);
        assert.ok(Math.abs(sIII - (sII - sI)) < 1e-9, `Einthoven violated under av-complete at t=${t}`);
    }

    const bifSt = Object.assign({}, chbSt, { culprit: 'lad-prox', conduction: 'bifasc' });
    const bifM = Culprit.computeModel(bifSt);
    const bifE = Culprit.ecgForState(bifSt, bifM);
    assert.ok(bifE.qrsMs >= 140, 'bifascicular block widens QRS >= 140 ms');
    assert.ok(bifE.leads.I.rAmp > 0 && bifE.leads.aVF.rAmp < 0, 'bifascicular block shifts QRS axis extreme left (LAFB)');
    const cycBif = Culprit.computeCardiacCycleSnapshot(0.05, bifSt, bifM, bifE);
    assert.equal(cycBif.rbbStalled, true);
    assert.equal(cycBif.lafStalled, true);
    assert.match(Culprit.conductionClinicalSummary(bifSt, bifM, bifE).cue, /LPF/);
    for (const t of [120, 240, 420]) {
        const sI = Culprit.leadWaveformSample(bifE.leads.I, t, bifE, false);
        const sII = Culprit.leadWaveformSample(bifE.leads.II, t, bifE, false);
        const sIII = Culprit.leadWaveformSample(bifE.leads.III, t, bifE, false);
        assert.ok(Math.abs(sIII - (sII - sI)) < 1e-9, `Einthoven violated under bifasc at t=${t}`);
    }

    assert.match(Culprit.territoryConductionLink('lad-prox', { dominance: 'right' }), /RBB & LAF/);
    assert.match(Culprit.territoryConductionLink('rca-prox', { dominance: 'right' }), /AV Node/);
});
