'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
const context=vm.createContext({window:{},atob});
for(const file of ['assets/ecg-engine.js','assets/cardiac-atlas-reference-data.js','assets/cardiac-cycle.js','assets/cardiac-atlas-model.js','assets/cardiac-atlas.js'])vm.runInContext(read(file),context,{filename:file});
const E=context.window.ECG_ENGINE,A=context.window.CARDIAC_ATLAS,M=context.window.CARDIAC_ATLAS_MODEL,C=context.window.CARDIAC_CYCLE;

test('atlas uses the reviewed ECG engine and maps the six normal phases at multiple rates',()=>{
 for(const rate of [60,72,100]){const c=A.createCase(E,rate,'sinus','lad',false),q=c.beatTimes[0];
  const expected=[[-140,'p'],[-30,'pr'],[35,'qrs'],[c.qrsMs+18,'st'],[Math.round(c.qtMs*.72),'t'],[c.qtMs+40,'tp']];
  for(const [dt,phase] of expected)assert.equal(A.phaseAt(c,q+dt,'sinus').key,phase,`${rate}: ${phase}`);
  assert.equal(c.kind,'normal-sinus');assert.equal(c.rate,rate);assert.equal(Object.keys(A.leadInfo).length,12);
 }
});
test('conceptual valve sequence follows depolarization without simultaneously opening inlet and outlet valves',()=>{
 const c=A.createCase(E,72,'sinus','lad',false),q=c.beatTimes[0];
 assert.equal(A.phaseAt(c,q-20,'sinus').mechanical.avOpen,true);
 assert.equal(A.phaseAt(c,q+30,'sinus').mechanical.label,'Isovolumetric contraction');
 assert.equal(A.phaseAt(c,q+70,'sinus').mechanical.label,'Ventricular ejection');
 assert.equal(A.phaseAt(c,q+c.qtMs-30,'sinus').mechanical.label,'Isovolumetric relaxation');
 assert.equal(A.phaseAt(c,q+c.qtMs+30,'sinus').mechanical.avOpen,true);
 for(let t=q-160;t<q+c.baseRR-160;t++){const m=A.phaseAt(c,t,'sinus').mechanical;assert.ok(!(m.avOpen&&m.outOpen));}
});
test('representative coronary scenarios produce lead-specific ST deviation, and normal is restored without mutation',()=>{
 const normal=A.createCase(E,72,'sinus','lad',false);
 const cases=[['lad','V3','III'],['lcx','V6','V2'],['rca','III','aVL']];
 for(const [artery,positive,reciprocal] of cases){const c=A.createCase(E,72,'sinus',artery,true),t=c.beatTimes[0]+c.qrsMs+42;
  assert.ok(E.leadVoltageAt(positive,t,c,1)-E.leadVoltageAt(positive,t,normal,1)>.10,artery+' elevation');
  assert.ok(E.leadVoltageAt(reciprocal,t,c,1)-E.leadVoltageAt(reciprocal,t,normal,1)<-.05,artery+' reciprocal');
  assert.ok(A.territories[artery].leads.includes(positive));
 }
 assert.equal(A.createCase(E,72,'sinus','rca',false).leadOverrides,undefined);
});
test('AF retains irregular ventricular timing and VT/complete block honestly expose only the available lead',()=>{
 const af=A.createCase(E,72,'af','lad',false);assert.equal(af.fibrillatory,true);
 assert.notEqual(af.beatTimes[1]-af.beatTimes[0],af.beatTimes[2]-af.beatTimes[1]);
 for(let t=0;t<1500;t+=7)assert.ok(!['p','pr'].includes(A.phaseAt(af,t,'af').key));
 for(const rhythm of ['vt','chb']){const c=A.createCase(E,72,rhythm,'lad',false);assert.deepEqual(Array.from(c.supportedLeads),['II']);assert.ok(c.dissociated.atrialTimes.length);assert.ok(c.dissociated.ventricularBeats.length);}
});
test('each named coronary branch has an interactive path and anatomy details, separate from the engine',()=>{
 assert.equal(M.arteries.length,10);
 for(const id of M.arteries){assert.ok(M.info[id][0].length>5,id);assert.ok(M.info[id][1].length>20,id);assert.ok(M.coronaryPaths[id].length>10,id);}
 for(const id of M.valves)assert.ok(M.info[id][1].includes('valve')||M.info[id][1].includes('atrium'));
 assert.equal(typeof M.createRenderer,'function');
});
test('ventricular epicardium is a connected, smooth high-detail envelope with an LV apex',()=>{
 const q=M.geometryQuality();
 assert.ok(q.ventricularTriangles>23000);
 assert.ok(q.sharedBoundaryVertices>100,'LV and RV must share their surface boundary');
 assert.ok(q.lvMinY<q.rvMinY-.20,'LV forms the single distal apex');
 assert.ok(q.sameContractionCenter,'ventricular surfaces must deform together without separating');
 assert.ok(q.allFinite,'all mesh coordinates and normals must be finite');
 assert.ok(q.terminalBranches>=8);
});
test('verified BodyParts3D reference retains all 11 original indexed structures without inventing segmented regions',()=>{
 assert.equal(M.referenceAvailable,true);const r=M.referenceQuality();
 assert.equal(r.sha256,'b80a727d022a4ab07ccfcf15caccc228eaccb6d69ec0e72923324946ac35a946');
 const original=fs.readFileSync(path.join(root,'dev/reference-models/heart.glb'));assert.equal(original.length,2524400);assert.equal(crypto.createHash('sha256').update(original).digest('hex'),r.sha256);
 assert.equal(r.components,11);assert.equal(r.vertices,56404);assert.equal(r.triangles,96724);assert.ok(r.valid);
 assert.deepEqual(Array.from(M.referenceGroups.Chambers),['ra','la','wall','ref-rv','ref-lv']);
 assert.deepEqual(Array.from(M.referenceGroups.Coronaries),['ref-lca','ref-rca']);
 assert.match(M.info.wall[1],/not independently segmented/);assert.match(M.info['ref-rv'][1],/not the muscular wall/);
});
test('atlas is lazy loaded with matching release tokens, uses local assets, and is included in the app scope precache',()=>{
 const app=read('assets/app.js'),sw=read('sw.js'),html=read('index.html');const release=html.match(/assets\/app\.js\?v=([^"']+)/)[1];
 assert.match(app,/id="openCardiacAtlas"/);
 for(const f of ['cardiac-atlas-reference-data.js','cardiac-cycle.js','cardiac-atlas.js','cardiac-atlas-model.js']){assert.ok(app.includes(`import('./${f}?v=${release}')`));assert.ok(sw.includes(`'./assets/${f}?v=${release}'`));assert.ok(!html.includes(`src="assets/${f}`));}
 assert.ok(html.includes(`href="assets/cardiac-atlas.css?v=${release}"`));assert.ok(sw.includes(`'./assets/cardiac-atlas.css?v=${release}'`));
 for(const f of ['assets/cardiac-atlas.js','assets/cardiac-atlas-model.js'])assert.doesNotMatch(read(f),/\b(fetch|XMLHttpRequest|localStorage|sessionStorage)\s*\(/);
});
test('ECG hub provides a direct atlas link and atlas route skips section jumping',()=>{
 const app=read('assets/app.js'),design=read('assets/design.js'),preview=read('dev/cardiac-atlas-preview.html');
 assert.match(design,/'#ecg~atlas','Open cardiac atlas'/);
 assert.match(app,/if \(!target \|\| target === 'atlas'\) \{[\s\S]*?if \(target === 'atlas'\) document\.getElementById\('openCardiacAtlas'\)\.click\(\);/);
 assert.match(preview,/http:\/\/localhost\/EM-CPs\/#ecg~atlas/);
});

test('realistic signal mode adds deterministic noise and respiratory variation without changing intervals',()=>{
 const clean=A.createCase(E,72,'sinus','lad',false,false),real=A.createCase(E,72,'sinus','lad',false,true);
 assert.equal(clean.noise.disabled,true);assert.equal(real.noise.disabled,false);
 assert.ok(real.noise.baselineWander>0);assert.ok(real.noise.muscle>0);assert.ok(real.noise.rsaMs>0);
 assert.equal(real.qtMs,clean.qtMs);assert.equal(real.prMs,clean.prMs);assert.equal(real.qrsMs,clean.qrsMs);
 assert.notEqual(real.beatTimes[2]-real.beatTimes[1],real.beatTimes[3]-real.beatTimes[2]);
});
test('a per-lead T axis override can make repolarization discordant with QRS',()=>{
 const c=A.createCase(E,72,'sinus','lad',false),disc=A.createCase(E,72,'sinus','lad',false);
 disc.leadOverrides={I:{tAng:210}};
 let t=c.beatTimes[1]+c.qrsMs,peak=0;
 for(let dt=c.qrsMs+45;dt<c.qtMs;dt++){const v=E.leadVoltageAt('I',c.beatTimes[1]+dt,c,0);if(Math.abs(v)>Math.abs(peak)){peak=v;t=c.beatTimes[1]+dt;}}
 assert.ok(peak>0.15,'normal lead I T should be upright');
 assert.ok(E.leadVoltageAt('I',t,disc,0)<-0.15,'flipped T axis should invert lead I T');
});
test('systolic deformation shortens the long axis more at the base and twists the ventricle',()=>{
 const base=[0,.5,.5],apex=[0,-1.2,.3],b=M.deformPoint(base,0),m=M.deformPoint(base,1),a=M.deformPoint(apex,1);
 assert.ok(m[1]<b[1]-.05,'base descends during systole');
 assert.ok(Math.abs(a[1]-apex[1])<Math.abs(m[1]-base[1]),'apex moves less than base');
 assert.notEqual(m[0],b[0]);assert.notEqual(m[2],b[2]);
 assert.ok([...a,...m].every(Number.isFinite));
});
test('realism controls, calibration pulse and interval readout ship with the atlas',()=>{
 const a=read('assets/cardiac-atlas.js');
 for(const id of ['ca-realism','ca-compare','ca-intervals','ca-cal-pulse','ca-scene-hint'])assert.ok(a.includes('id="'+id+'"')||a.includes(id),id);
 assert.match(a,/id="ca-rate" type="range" min="40" max="180"/);
 assert.match(a,/function renderTrace\(k,focus=false,compare=false\)/);
 assert.match(a,/webglcontextrestored/);
});

test('the scenario library covers normal, conduction, atrial, ventricular, ischemic and electrolyte teaching patterns',()=>{
 const ids=Object.keys(C.SCENARIOS);assert.ok(ids.length>=17,'expected a broad validated library');
 for(const id of ids){const s=C.SCENARIOS[id];assert.ok(s.label.length>4,id);assert.ok(s.note.length>40,id);assert.ok(['sinus','af','vt','chb'].includes(s.rhythm),id);}
 for(const id of ids){const c=C.makeCase(E,72,id,false);assert.ok(c.beatTimes.length>3,id);assert.ok(c.qrsMs>0,id);}
 assert.deepEqual(Array.from(C.makeCase(E,72,'vt',false).supportedLeads),['II']);
 assert.equal(C.makeCase(E,72,'af',false).fibrillatory,true);
});
test('bundle branch block patterns reuse validated engine QRS shapes',()=>{
 const l=C.makeCase(E,72,'lbbb',false),r=C.makeCase(E,72,'rbbb',false);
 assert.equal(l.qrsMs,150);assert.equal(r.qrsMs,140);
 assert.ok(E.leadVoltageAt('V5',l.beatTimes[1]+45,l,0)>0.5,'LBBB broad lateral R');
 assert.ok(E.leadVoltageAt('V1',l.beatTimes[1]+80,l,0)<-0.5,'LBBB deep anterior S');
 assert.ok(E.leadVoltageAt('V1',r.beatTimes[1]+100,r,0)>0.3,'RBBB terminal R prime');
});
test('conceptual pressures follow the mechanical cycle and the ladder renders each rhythm honestly',()=>{
 const c=A.createCase(E,72,'sinus','lad',false);
 const diastole=C.pressuresAt(-100,160,88,370),systole=C.pressuresAt(180,160,88,370);
 assert.ok(systole.lv>100&&systole.lv>systole.ao*.9);assert.ok(systole.ao>100);assert.ok(diastole.lv<15&&diastole.ao>70);
 const normal=C.ladderSvg(c,'sinus',from(c),2500,.1);
 assert.match(normal,/cc-atrial/);assert.match(normal,/cc-av/);assert.match(normal,/cc-vent/);assert.match(normal,/cc-cursor/);
 assert.match(C.ladderSvg(A.createCase(E,72,'af','lad',false),'af',0,5000,.1),/cc-fib/);
 assert.match(C.ladderSvg(A.createCase(E,72,'chb','lad',false),'chb',0,7500,.1),/cc-block/);
 assert.match(C.pressuresSvg(c,from(c),2500,.1),/cc-valve-av/);
 assert.match(C.potentialsSvg(c,from(c),2500,.1),/cc-ap-v/);
 function from(cd){return cd.beatTimes[0]-cd.prMs;}
});

test('every mode keeps the same cardiac instruction panel in the same position',()=>{
 const a=read('assets/cardiac-atlas.js');
 assert.ok(a.includes('id="ca-phase-context"'));
 assert.ok(a.includes("$('#ca-phase-box').hidden=false"));
 assert.ok(a.includes("after($('#ca-phase-box'))"));
 assert.ok(!a.includes("$('#ca-phase-box').hidden=key==='anatomy'"));
 assert.ok(a.includes("regular?'Cardiac cycle event'"));
 assert.ok(read('assets/cardiac-atlas.css').includes('.ca-atlas .ca-context'));
});

test('each phase teaches the real ECG change, including what abnormal looks like',()=>{
 const a=read('assets/cardiac-atlas.js');
 assert.ok(a.includes('const CHANGES='));
 for(const id of ['p','pr','qrs','st','t','tp'])assert.ok(a.includes(id+':{title:'),id);
 for(const key of ['normal','abnormal','flow'])assert.ok(a.includes(key+':\''),key);
 assert.ok(a.includes("$('#ca-change-normal').textContent=ch.normal"));
 assert.ok(a.includes("$('#ca-change-abnormal').textContent=ch.abnormal"));
 assert.ok(read('assets/cardiac-atlas.css').includes('.ca-atlas .ca-tag-abnormal'));
});

test('the cardiac-cycle mode carries one synchronized strip: reference ECG, ladder, pressures, action potentials',()=>{
 const a=read('assets/cardiac-atlas.js');
 assert.ok(a.includes('id="ca-cycle-strip"'));
 // confined to the cardiac-cycle tab, not repeated in every mode
 assert.ok(a.includes('id="ca-flow-box" hidden')&&a.indexOf('id="ca-cycle-strip"')>a.indexOf('id="ca-flow-box"'));
 assert.ok(a.includes("C.ecgSvg(caseData,from,duration,scaleX"));
 assert.ok(a.includes("C.ladderSvg(caseData,scenario,from,duration,scaleX)"));
 assert.ok(a.includes("$$('#ca-cycle-strip .cc-cursor')"));
 assert.ok(a.includes('moveCycleCursor();'));
 assert.ok(read('assets/cardiac-cycle.js').includes('function ecgSvg'));
 assert.ok(read('assets/cardiac-atlas.css').includes('.ca-atlas .cc-ecg'));
});

test('the 12-lead grid is a full-width section below the two teaching columns',()=>{
 const a=read('assets/cardiac-atlas.js');
 const layout=a.indexOf('<div class="ca-layout">'),traces=a.indexOf('<section class="ca-traces"');
 assert.ok(layout>-1&&traces>layout,'traces must follow the two-column layout');
 assert.ok(a.slice(traces-40,traces).includes('</section></section></div>'),'traces must close the second card and the layout before it starts');
});

test('every mode uses the reference anatomy heart, not only anatomy and electrical',()=>{
 const a=read('assets/cardiac-atlas.js');
 assert.ok(a.includes("const compatible=['anatomy','electrical','flow','ischemia'].includes(mode)"),'flow and ischemia must be reference-compatible');
 assert.ok(a.includes("function chooseModel(preferred){if(!['anatomy','electrical','flow','ischemia'].includes(mode))return;"),'the model switch must work in flow mode');
 assert.ok(a.includes('let ischemiaReference=true'),'ischemia must default to the reference heart');
 assert.ok(!a.includes("key==='flow'?'ref-lv'"),'flow must open on the exterior wall, not the cavity');
 assert.ok(read('assets/cardiac-atlas-model.js').includes("if(mode==='electrical'||mode==='flow')"),'the reference heart must highlight the cycle in flow mode');
});

test('teaching chambers stay inside the wall and selection is a shaded tint, not a flat plate',()=>{
 const m=read('assets/cardiac-atlas-model.js');
 // Every ventricular chamber/blood mesh is pulled back onto the envelope so it
 // cannot poke through the myocardium and break the silhouette.
 assert.ok(m.includes('function clipMeshToVentricle'),'a ventricle clipper must exist');
 assert.ok(m.includes("for(const m of mesh)if((m.group==='blood'&&['rv','lv'].includes(m.id))||(m.group==='chamber'&&['rv','lv'].includes(m.id)))clipMeshToVentricle"),'chambers and blood volumes must be clipped');
 assert.ok(/clipMeshToVentricle\(m,m\.group==='blood'\?\.\d+:\.\d+\)/.test(m),'blood must be inset deeper than the myocardium');
 // The selected structure keeps its shading via a highlight uniform instead of a
 // flat colour repaint that made the left ventricle look like a gold plate.
 assert.ok(m.includes('uniform float uPick,uRegion,uMaterial,uWave,uWaveMode,uHighlight,uAlpha'),'the shader must expose the highlight and alpha uniforms');
 assert.ok(m.includes('if(uHighlight>0.5)'),'highlight must modulate colour in the shader');
 assert.ok(m.includes("m.highlight=false;if(m.id===selected"),'solid structures must set the highlight flag');
 assert.ok(!m.includes('mode===\'anatomy\'||mode===\'ischemia\'||mode===\'flow\'))col=[.99,.82,.31]'),'solid structures must not be repainted flat gold');
});

test('the reference cavity view keeps a translucent heart shell around the chambers',()=>{
 const m=read('assets/cardiac-atlas-model.js');
 assert.ok(m.includes('let wallMesh=null'),'the wall must be captured for a shell pass');
 assert.ok(m.includes('gl.enable(gl.BLEND)')&&m.includes('gl.depthMask(false)'),'the shell must be drawn translucent and depth-masked');
 assert.ok(m.includes('drawMesh(wallMesh,[.72,.30,.32]'),'the wall shell must be drawn after the opaque chambers');
});

test('every mode carries one shared teaching panel with ordered steps, ECG findings and plane vector diagrams',()=>{
 const a=read('assets/cardiac-atlas.js');
 // One panel, placed once after the ECG-change box, so it appears in all four
 // modes rather than being rebuilt per tab.
 assert.ok(a.includes('id="ca-teach-box"'),'the shared teaching panel must exist');
 assert.ok(a.indexOf('id="ca-teach-box"')>a.indexOf('id="ca-phase-box"'),'it follows the cycle-event panel in reading order');
 assert.ok(a.includes('id="ca-teach-steps"')&&a.includes('id="ca-teach-ecg"'),'both the step list and the ECG list must exist');
 assert.ok(a.includes('id="ca-teach-kicker"')&&a.includes('id="ca-teach-title"')&&a.includes('id="ca-teach-caveat"'));
 // The teaching text is keyed by mode, so all four sections are covered and
 // consistent in placement and shape.
 assert.ok(a.includes('const TEACH={'),'teaching content must be mode-keyed');
 for(const mode of ['anatomy','electrical','flow','ischemia'])assert.ok(new RegExp('\\b'+mode+':\\{kicker:').test(a),mode+' needs teaching content');
 assert.ok(a.includes('function renderTeach()')&&a.includes("const t=TEACH[mode]"),'renderTeach must read the active mode');
 assert.ok(a.includes("steps.map(s=>`<li>${s}</li>`)")&&a.includes("ecg.map(s=>`<li>${s}</li>`)"));
 assert.ok(a.includes("$('#ca-teach-caveat').textContent=t.caveat"),'each section must carry its own honest caveat');
 assert.ok(read('assets/cardiac-atlas.css').includes('.ca-atlas .ca-teach-grid'),'the panel needs its own layout');
});

test('the teaching panel draws frontal and horizontal heart-vector diagrams that track the cycle',()=>{
 const a=read('assets/cardiac-atlas.js');
 assert.ok(a.includes('const VECTOR_AXES={'),'lead axes must be defined');
 assert.ok(a.includes('frontal:{label:')&&a.includes('horizontal:{label:'));
 for(const lead of ['aVR','aVL','aVF','V1','V6'])assert.ok(a.includes(`['${lead}',`),lead+' axis missing');
 assert.ok(a.includes('function vectorSvg(plane,angleDeg,len,filled)'),'a vector renderer must exist');
 assert.ok(a.includes('id="ca-vector-frontal"')&&a.includes('id="ca-vector-horizontal"'));
 // The vector is recomputed from the current phase every frame and only lights up
 // on the depolarisation phase, so the diagram cannot show a stale direction.
 assert.ok(a.includes('const v=netVector(phase,rhythm)'),'the vector must track the live phase');
 assert.ok(a.includes("vectorSvg('frontal',v.front,v.len,phase==='qrs')")&&a.includes("vectorSvg('horizontal',v.horiz,v.len,phase==='qrs')"));
 assert.ok(a.includes('function netVector(phase,rhythm)'),'netVector must exist');
 assert.ok(a.includes("Focused rhythm strip — axis is not computed for this scenario."),'non-sinus rhythms must not invent an axis');
 assert.ok(read('assets/cardiac-atlas.css').includes('.ca-atlas .hv-vector'),'vector styling must ship');
});

test('the 3D heart is easy to move by mouse and touch: guarded capture, inertia, cursor affordance, double-click reset',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 assert.ok(a.includes("try{canvas.setPointerCapture(ev.pointerId);}catch(e){}"),'pointer capture must not throw on synthetic or edge-case pointers');
 assert.ok(a.includes('function fling(d)'),'an inertial spin helper must exist');
 assert.ok(a.includes('requestAnimationFrame(decay)'),'inertia must decay over frames');
 assert.ok(a.includes("canvas.addEventListener('dblclick'"),'double-click must reset the view');
 assert.ok(a.includes("canvas.classList.add('ca-grabbing')")&&a.includes("canvas.classList.remove('ca-grabbing')"),'the cursor must show the grab/grabbing state');
 assert.ok(a.includes('touch-action:none')||c.includes('touch-action:none'),'touch gestures must not scroll the page while rotating');
 assert.ok(c.includes('.ca-scene canvas{cursor:grab'),'the scene must advertise that it is draggable');
 assert.ok(/\.ca-scene\{height:clamp\(\d+px/.test(c),'the scene must be tall enough to inspect the heart');
});

test('small screens get a tidy, even atlas layout',()=>{
 const c=read('assets/cardiac-atlas.css');
 assert.ok(c.includes('@media(max-width:850px)')&&c.includes('@media(max-width:520px)'),'both mobile breakpoints must exist');
 assert.ok(c.includes('grid-template-columns:repeat(6,minmax(0,1fr))')||c.includes('grid-template-columns:repeat(3,minmax(0,1fr))'),'the camera toolbar must become an even grid on phones');
 assert.ok(c.includes('.ca-atlas .ca-teach-grid{grid-template-columns:1fr}'),'the teaching panel must stack on phones');
 assert.ok(c.includes('.ca-atlas .ca-legend{display:grid;grid-template-columns:1fr 1fr'),'the legend must tidy into two columns on phones');
 assert.ok(c.includes('.ca-atlas .ca-phases{grid-template-columns:repeat(3,minmax(0,1fr))}'),'phase chips must wrap to 3 per row on phones');
});

test('the teaching-model great vessels are continuous smooth splines, not folding tubes',()=>{
 const m=read('assets/cardiac-atlas-model.js');
 // The ascending aorta, arch and descending aorta are one monotonic sweep, so the
 // trunk no longer doubles back on itself into a loop.
 assert.ok(m.includes("tube('aorta',spline([[.15,.52,-.13]"),'the aorta must be a single spline');
 const aorta=m.match(/tube\('aorta',spline\(\[\[\.15,\.52,-\.13\]([\s\S]*?)\]\),\.22/)[1];
 const ys=[...aorta.matchAll(/\[-?[\d.]+,(-?[\d.]+),/g)].map(x=>Number(x[1]));
 const downs=ys.filter((y,i)=>i&&y<ys[i-1]).length;
 assert.ok(downs<=3,'the aorta must not fold back repeatedly (found '+downs+' descents)');
 assert.ok(m.includes("tube('pa',spline([[-.24,.48,.42]"),'the pulmonary trunk must be a smooth spline');
 assert.ok(m.includes("Great vessels. Each is one smooth spline"),'the vessel intent should be documented');
});

test('the release token and service-worker cache move together',()=>{
 const html=read('index.html'),sw=read('sw.js'),app=read('assets/app.js'),manifest=read('manifest.json'),readme=read('README.md');
 const token=html.match(/assets\/app\.js\?v=([^"']+)/)[1];
 assert.ok(token.includes('atlas-v'),'the release token must be versioned');
 assert.ok(sw.includes('?v='+token),'sw.js must precache the same release token');
 assert.ok(app.includes(token),'app.js must register the worker with the same token');
 assert.ok(manifest.includes(token),'manifest icons must use the same token');
 assert.ok(readme.includes(token),'README must document the current token');
 const cache=sw.match(/CACHE_VERSION = '([^']+)'/)[1];
 assert.ok(readme.includes('`'+cache+'`')||readme.includes(cache),'README must document the current cache version: '+cache);
 assert.ok(/CACHE_VERSION = 'v\d+'/.test(sw),'the cache version must be bumped alongside the token');
});

test('a compact live-correlation panel keeps the heart, ECG and conduction ladder on one phone screen',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 // The panel lives inside the heart card so it is adjacent to the heart, and it is
 // hidden by default so it never flashes before the layout is decided.
 assert.ok(a.includes('id="ca-live"'),'the live panel must exist');
 assert.ok(a.includes('id="ca-live-ecg"')&&a.includes('id="ca-live-ladder"'),'it must carry both the ECG and the ladder');
 assert.ok(a.includes('id="ca-live-phase"'),'it must name the current phase in words');
 // It is only shown on narrow screens and only in modes that have an ECG.
 assert.ok(a.includes("const live=narrow.matches&&mode!=='anatomy'"),'the live panel must be gated to narrow ECG modes');
 assert.ok(a.includes("$('.ca-scene').after(liveEl)")&&a.includes("$('.ca-legend').after(liveEl)"),'on phones it moves directly under the heart');
 // It reuses the exact same clock/cursor helpers as the full strip, so a learner
 // cannot see two different instants.
 assert.ok(a.includes("C.ecgSvg(caseData,liveFrom,window,liveX")&&a.includes('C.ladderSvg(caseData,scenario,liveFrom,window,liveX)'),'the live panel must render from the same helpers');
 assert.ok(a.includes("$$('#ca-live .cc-cursor')"),'the live cursor must move with the shared clock');
 assert.ok(c.includes('.ca-atlas .ca-live'),'the live panel needs its own styling');
});

test('the live panel carries its own transport and a jump to the full 12-lead',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 // Play / step controls live inside the panel, so a learner never leaves the
 // correlated view to run the cycle.
 assert.ok(a.includes('id="ca-live-play"'),'the live panel needs a play control');
 assert.ok(a.includes('id="ca-live-prev"')&&a.includes('id="ca-live-next"'),'the live panel needs phase stepping');
 assert.ok(a.includes("else if(b.id==='ca-live-play')setPlaying(!playing)"),'live play must drive the same clock');
 assert.ok(a.includes("const lp=$('#ca-live-play');if(lp){lp.textContent=on?"),'the live play label must mirror the main transport');
 assert.ok(a.includes("else if(b.id==='ca-live-prev'||b.id==='ca-live-next')"),'stepping must walk the phase order');
 // Phase chips are generated from the shared PHASES map, so they cannot drift.
 assert.ok(a.includes("$('#ca-live-chips')")&&a.includes('data-phase="${k}"'),'the live chips must come from PHASES');
 // A one-tap route to the full 12-lead, which expands the grid before scrolling.
 assert.ok(a.includes('id="ca-live-jump"'),'the live panel needs a 12-lead jump');
 assert.ok(a.includes("else if(b.id==='ca-live-jump')")&&a.includes('requestAnimationFrame(()=>tr.scrollIntoView'),'the jump must expand the grid before scrolling');
 assert.ok(c.includes('.ca-atlas .ca-live-transport')&&c.includes('.ca-atlas .ca-live-chips')&&c.includes('.ca-atlas .ca-live-jump'),'the transport, chips and jump must be styled');
});
test('every teaching box and the ECG grid can be collapsed and expanded',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 assert.ok(a.includes('function makeCollapsible(section,label,openByDefault)'),'a collapsible helper must exist');
 assert.ok(a.includes("head.setAttribute('aria-expanded'"),"the head must expose aria-expanded");
 assert.ok(a.includes("head.setAttribute('aria-controls',id)")&&a.includes('body.id=id'),'the head must point at the body for screen readers');
 // The header button is a real button, so it is keyboard operable for free.
 assert.ok(a.includes("head.type='button'"),'the head must be a button element');
 for(const box of ['#ca-electrical-box','#ca-flow-box','#ca-ischemia-box','#ca-phase-box','#ca-teach-box','.ca-info','#ca-directory','.ca-traces'])assert.ok(a.includes('makeCollapsible($(\''+box+'\')'),box+' must be collapsible');
 assert.ok(c.includes('.ca-atlas .ca-collapse-head')&&c.includes('.ca-atlas .ca-collapse-chevron'),'the collapsible head must be styled');
 assert.ok(c.includes('.ca-collapse-head[aria-expanded=false]'),'the collapsed state must be visible');
 // The atlas opens short: the deep-dive panels start closed so the heart is seen first,
 // and only the current mode's panel opens when the learner switches modes.
 assert.ok(a.includes("makeCollapsible($('#ca-teach-box'),'How it works \\u00b7 steps & ECG findings',false)")||/makeCollapsible\(\$\('#ca-teach-box'\),[^)]*false\)/.test(a),'the deep-dive panel must start closed');
 assert.ok(a.includes('function setOpenPanels(key)'),'a per-mode panel opener must exist');
 assert.ok(a.includes('setOpenPanels(key)'),'switching mode must open the matching panel');
 assert.ok(a.includes('function setCollapsible(section,open)'),'a programmatic open/close helper must exist');
});

test('gaps are stitched: reduced motion is honoured and the live panel is honest',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 // Inertial spin is dropped when the user asks for reduced motion.
 assert.ok(a.includes("const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)')"),'reduced-motion must be read');
 assert.ok(a.includes('function fling(d){if(!d||reducedMotion.matches)return;'),'fling must stop under reduced motion');
 assert.ok(c.includes('@media(prefers-reduced-motion:reduce)'),'reduced motion must also cut CSS transitions');
 // The live panel tells the learner exactly what the cursor means.
 assert.ok(a.includes('The teal cursor marks the same instant on the heart, the ECG and the conduction ladder'),'the correlation must be explained');
 // The phase is described in words for non-sinus rhythms too, not just a wave name.
 assert.ok(a.includes("const lp=$('#ca-live-phase')")&&a.includes("lp.textContent=regular?name:(phase==='qrs'?'Ventricular activation'"),'non-sinus phases must be named in the live panel');
});



test('the electrical impulse travels one continuous chain from the SA node to the ventricles and on to the next cycle',()=>{
 // The model exposes a single ordered chain, so the readout and the drawn wavefront
 // cannot drift from each other.
 assert.ok(Array.isArray(M.conductionChain)&&M.conductionChain.length===8,'the chain must have the eight conduction tiers');
 assert.equal(M.conductionChain.map(s=>s.key).join(','),'sa,atria,av,his,rbb,lbb,purkinje,purkinjeL','the chain must run SA -> atria -> AV -> His -> bundles -> Purkinje');
 const total=M.conductionChain.reduce((n,s)=>n+s.span,0);
 assert.ok(Math.abs(total-1)<1e-9,'the tier spans must cover the whole beat exactly once');
 // Progress 0 starts at generation, mid-beat is deep in the ventricular system, and
 // the end wraps back so the user sees a fresh impulse begin the next cycle.
 assert.equal(M.conductionAt(0).key,'sa','the beat must begin at the SA node');
 assert.equal(M.conductionAt(0).trail.length,0,'the first tier has nothing behind it');
 assert.equal(M.conductionAt(1).key,'sa','the end of the beat must wrap to a new SA-node impulse');
 assert.equal(M.conductionAt(0.5).key,'his','the midpoint is the His bundle/bundle-branch landing');
 assert.equal(M.conductionAt(0.99).trail.at(-1),'purkinje','the last tier is preceded by the ventricular system');
 // Every tier is reachable, so no step is skipped in the animation or the readout.
 const seen=new Set();for(let t=0;t<1;t+=.01)seen.add(M.conductionAt(t).key);
 assert.equal(seen.size,8,'all eight tiers must be visited across one beat');
});

test('the conduction readout mirrors the model chain and lights the active tier',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 assert.ok(a.includes('id="ca-conduction-chain"')&&a.includes('id="ca-conduction-step"'),'the electrical view needs a conduction readout');
 assert.ok(a.includes('M.conductionChain.map((s,i)=>'),'the readout list must be generated from the shared chain');
 assert.ok(a.includes('function updateConduction(progress,phase)')&&a.includes('M.conductionAt(progress)'),'the readout must follow the model progress');
 assert.ok(a.includes("updateConduction(rhythm==='sinus'?conductionProgress:p.fraction,phase)"),'the readout must be driven by the visible beat');
 assert.ok(a.includes("repolarising?'Ventricular repolarisation':c.label")&&a.includes("const repolarising=phase==='st'||phase==='t'"),'the readout must name repolarisation during ST and T instead of mislabeling it as the SA node firing');
 assert.ok(a.includes("el.setAttribute('aria-current'"),'the active tier must be announced');
 assert.ok(c.includes('.ca-atlas .ca-tier-btn[aria-current=true]'),'the active tier must be visually distinct');
 assert.ok(c.includes('@media(max-width:850px){.ca-atlas .ca-conduction-chain{grid-template-columns:minmax(0,1fr)}'),'the chain must stack on phones');
});

test('any structure can be chosen: canvas picking never returns a non-selectable id and hover names the target',()=>{
 const a=read('assets/cardiac-atlas.js'),m=read('assets/cardiac-atlas-model.js');
 // The picker must accept every structure that has an info page, not just arteries.
 assert.ok(m.includes('const selectable=id=>Boolean(id&&info[id]);'),'pick must accept any structure with an info page');
 assert.ok(m.includes('const thin=id=>arteries.includes(id)||'),'thin routes keep an easier snap target');
 assert.ok(m.includes('if(exact)found=exact;else if(thinHit)found=thinHit;'),'a direct hit must beat a nearby thin route');
 assert.ok(m.includes('// Last resort: nearest selectable pixel anywhere in the window.'),'pick must fall back to the nearest selectable surface');
 // Hover feedback names the structure before the user taps, and is skipped on touch.
 assert.ok(a.includes('id="ca-hover-label"'),'a hover label must exist');
 assert.ok(a.includes('function hoverAt(x,y)')&&a.includes('function clearHover()'),'hover helpers must exist');
 assert.ok(a.includes('if(!drag&&renderer&&!narrow.matches)hoverAt('),'hover must run only when not dragging and not on phones');
 assert.ok(a.includes("label.textContent=M.info[id][0]"),'hover must name the structure under the pointer');
 assert.ok(read('assets/cardiac-atlas.css').includes('.ca-atlas .ca-hover-label'),'the hover label must be styled');
 // Tapping a structure now shows a named card on the heart, so a selection explains
 // itself where the user tapped instead of only in the panel far below.
 assert.ok(a.includes('id="ca-pick-card"')&&a.includes('id="ca-pick-label"')&&a.includes('id="ca-pick-text"')&&a.includes('id="ca-pick-more"'),'the on-heart structure card must exist');
 assert.ok(a.includes('function updatePickCard(id)'),'the card must be populated per selection');
 assert.ok(a.includes('ca-pick-label')&&a.includes('.textContent=name'),'the card must name the selected structure');
 assert.ok(a.includes('text.split(/(?<=')&&a.includes(')[0]'),'the card must show the first sentence of the description');
 assert.ok(a.includes("ca-pick-more"),'the card must offer a jump to the full details');
 assert.ok(read('assets/cardiac-atlas.css').includes('.ca-atlas .ca-pick-card'),'the card must be styled');
 // A tap that changes nothing still explains itself instead of looking broken.
 assert.ok(a.includes('function hintPick(msg)')&&a.includes('is not selectable in this view'),'an unselectable pick must give feedback');
});

test('every stage of the conduction system is directly selectable and seeks its own phase',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 // Each tier in the visible chain is a button that selects the structure it runs in.
 assert.ok(a.includes('class="ca-tier-btn" data-tier='),'each conduction tier must be a button');
 assert.ok(a.includes('data-phase-seek='),'each tier must carry the phase it happens in');
 const map=a.includes('const map={sa:')&&a.includes('purkinjeL:');
 assert.ok(map,'the tier-to-structure map must exist');
 for(const pair of ["sa:['sa','p']","av:['av','pr']","his:['his','pr']","rbb:['rbb','qrs']","lbb:['lbb','qrs']","purkinje:['purkinje','qrs']"])assert.ok(a.includes(pair),'tier map must include '+pair);
 // Selecting a tier must keep that exact structure instead of being overwritten by seekPhase.
 assert.ok(a.includes('function seekPhase(key,keepStructure)')&&a.includes("if(mode==='electrical'&&!keepStructure)selectStructure("),'seekPhase must not clobber an explicit structure choice');
 assert.ok(a.includes('seekPhase(b.dataset.phaseSeek,true)'),'a tier must keep its own structure');
 // The reference model lumps the conduction system into the atria and wall, so choosing a
 // conduction tier switches to the teaching model where the named structure is visible.
 assert.ok(a.includes('GROUPS.Conduction.includes(b.dataset.structure)&&referenceActive)chooseModel(false)'),'a conduction tier must switch to the model that shows it');
 assert.ok(a.includes("el.setAttribute('aria-current'")&&c.includes('.ca-atlas .ca-tier-btn[aria-current=true]'),'the active tier must be announced and styled');
 assert.ok(c.includes('.ca-atlas .ca-tier-btn:hover'),'tiers must look clickable');
});

test('the abnormality lab changes the ECG and the heart together from one control',()=>{
 const a=read('assets/cardiac-atlas.js'),m=read('assets/cardiac-atlas-model.js'),c=read('assets/cardiac-atlas.css');
 // A compact picker below the heart, reachable in every mode.
 assert.ok(a.includes('id="ca-abnormal"')&&a.includes("aria-label=\"Abnormality lab\""),'an abnormality lab section must exist');
 assert.ok(a.includes('id="ca-abnormal-select"')&&a.includes('id="ca-abnormal-summary"')&&a.includes('id="ca-abnormal-ecg"')&&a.includes('id="ca-abnormal-heart"')&&a.includes('id="ca-abnormal-why"'),'the lab must offer a picker, a one-line summary and ECG/heart/plain-language detail');
 assert.ok(a.includes('ca-abnormal-details')&&a.includes('ca-abnormal-compact'),'the lab must be compact with the detail folded into a disclosure');
 // The heart now comes first and the lab sits after it, so the learner meets the heart before a wall of text.
 assert.ok(a.indexOf('id="ca-abnormal"')>a.indexOf('class="ca-layout"'),'the lab must sit below the heart so the heart is seen first');
 // Picking a scenario applies both the ECG scenario and the heart finding at once.
 assert.ok(a.includes('function applyAbnormal(id)')&&a.includes('scenario=id;rhythm=C.SCENARIOS[id].rhythm'),'choosing a scenario must set the ECG scenario');
 assert.ok(a.includes('function renderAbnormal()')&&a.includes('C.SCENARIOS'),'the lab must render from the shared scenario library');
 assert.ok(a.includes('findingFor(scenario===\'sinus\'?\'normal\':scenario)'),'the heart column must be driven by the same finding the heart uses');
 assert.ok(a.includes("sel.addEventListener('change'")&&a.includes('applyAbnormal(sel.value)'),'the picker must apply on change');
 // The heart finding is passed into the renderer and drives region + wall motion.
 assert.ok(a.includes('const finding=(mode===\'ischemia\'&&blocked)?')&&a.includes('renderer.draw({yaw,pitch,zoom,mode,phase,phaseFraction:p.fraction,conductionProgress,hovered,finding'),'the finding must be passed to the renderer');
 assert.ok(m.includes("const finding=state.finding||{region:0,stage:'normal'"),'the renderer must default the finding');
 assert.ok(m.includes('regionStage=finding.stage===\'infarct\'?2:'),'the renderer must map the stage to the region tint');
 assert.ok(m.includes('motionFactor=finding.motion===\'akinetic\'?0:'),'the renderer must reduce wall motion for an akinetic segment');
 assert.ok(m.includes('if(uRegion>2.5)zone=smoothstep(-.15,1.15,-vWorld.y)'),'the inferior region must be defined on the model');
 assert.ok(c.includes('.ca-atlas .ca-abnormal')&&c.includes('.ca-atlas .ca-abnormal-readout'),'the lab must be styled');
});

test('every abnormality has an ECG line and a heart finding, and the lab is honest',()=>{
 const a=read('assets/cardiac-atlas.js');
 // Every scenario the ECG can show must also have a described heart effect and an ECG line.
 const keys=['normal','af','vt','chb','stemi-inferior','hyperacute','wellens-a','wellens-b','dewinter','posterior-omi','sgarbossa','hyperk-early','hyperk-progressive','hyperk-advanced','hyperk-severe','lbbb','rbbb'];
 for(const k of keys){
  assert.ok(a.includes("'"+k+"':")||a.includes(k+':'),k+' must have an ECG finding');
 }
 // The heart finding uses only the agreed stages/regions/motions.
 assert.ok(a.includes("stage:'normal'")&&a.includes("stage:'ischemia'")&&a.includes("stage:'infarct'")&&a.includes("stage:'electrical'"),'the stage vocabulary must be closed');
 assert.ok(a.includes('const regionId=v=>')&&a.includes('const findingFor=id=>HEART_FINDINGS[id]'),'the finding helpers must exist');
 // The caveat is stated so a learner does not read it as diagnostic.
 assert.ok(a.includes('Illustrative teaching patterns, not a diagnostic model'),'the lab must state its limit');
});

test('the atlas is gated by a passcode and the gate is honest about being a deterrent only',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 // The exported entry point is the guard, not the raw open, so the route and the
 // in-app button both go through it.
 assert.ok(a.includes('window.CARDIAC_ATLAS=Object.freeze({open:guardedOpen'),'the exported open must be guarded');
 assert.ok(a.includes('function guardedOpen(trigger){if(atlasUnlocked()){open(trigger);return;}promptForPasscode(trigger);}'),'the guard must open directly only when already unlocked');
 assert.ok(a.includes("const ATLAS_PASSCODE='1252'"),'the atlas passcode must be set');
 // A wrong code is rejected and a correct one unlocks for the session.
 assert.ok(a.includes("if(input.value.trim()!==ATLAS_PASSCODE){fail();return;}")&&a.includes('rememberUnlock();gate.close();open(trigger);'),'the gate must reject a wrong code and open on the right one');
 assert.ok(a.includes("sessionStorage.getItem(ATLAS_UNLOCK_KEY)==='1'")&&a.includes("sessionStorage.setItem(ATLAS_UNLOCK_KEY,'1')"),'the unlock must persist for the browser session only');
 // The source says plainly that this is not real security, so nobody mistakes it for one.
 assert.ok(a.includes('It is a deterrent, not real security'),'the gate must be documented as a deterrent');
 assert.ok(c.includes('.ca-gate .ca-gate-input')&&c.includes('.ca-gate .ca-gate-submit'),'the gate must be styled');
});

test('the ECG can be tapped to learn what that part of the beat does, and the heart follows',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css'),cy=read('assets/cardiac-cycle.js');
 // A popover anchored to the focused trace explains the phase under the pointer.
 assert.ok(a.includes('id="ca-ecg-pop"')&&a.includes('id="ca-ecg-pop-title"')&&a.includes('id="ca-ecg-pop-body"')&&a.includes('id="ca-ecg-pop-heart"'),'the ECG popover must exist');
 assert.ok(a.includes('function showEcgPop(phase,clientX,clientY)'),'the popover must be built from the tapped phase');
 assert.ok(a.includes('const phase=phaseAt(caseData,time,rhythm).key;')&&a.includes('showEcgPop(phase,ev.clientX,ev.clientY)'),'tapping must resolve the phase under the pointer');
 // The words come from the shared PHASES/CHANGES data, so they cannot drift.
 assert.ok(a.includes('const info=PHASES[phase],ch=CHANGES[phase]')&&a.includes('$(\'#ca-ecg-pop-title\').textContent=regular?ch.title'),'the popover must reuse the phase teaching data');
 assert.ok(a.includes('PHASES[phase]')&&a.includes('C.SCENARIOS[scenario].note'),'non-sinus rhythms must fall back to the rhythm note');
 // Tapping also lights the matching structure on the heart, so ECG and heart agree.
 assert.ok(a.includes('function selectStructureForPhase(key,orient)')&&a.includes('selectStructureForPhase(phase,false)'),'tapping must light the matching heart structure');
 assert.ok(cy.includes('function phaseAtNormalized'),'the phase mapping must be model-level');
 assert.ok(c.includes('.ca-atlas .ca-ecg-pop')&&c.includes('.ca-atlas .ca-focused-stage'),'the popover must be styled');
});

test('the focused lead carries draggable calipers that compare a measured interval with the normal range',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css'),cy=read('assets/cardiac-cycle.js');
 // The measurement source of truth is the model, shared with the printed legend.
 assert.ok(cy.includes('function intervals(cd)')&&cy.includes('normals: { pr: [120, 200], qrs: [70, 110], qt: [350, 450], rate: [60, 100] }'),'the normal ranges must be defined in the model');
 assert.ok(a.includes('function measureWindow()')&&a.includes('C.intervals(caseData)'),'the caliper must measure against the model intervals');
 // Two draggable markers, drawn in SVG user units so they lock to the trace and grid.
 assert.ok(a.includes('function caliperMarkup(units,h)')&&a.includes('data-grip="a"')&&a.includes('data-grip="b"'),'two grippable markers must render');
 assert.ok(a.includes('${focus&&CAL.active?caliperMarkup(units,h):\'\'}'),'the calipers must only draw on the focused lead');
 assert.ok(a.includes("focusEl.addEventListener('pointerdown'")&&a.includes('function setCaliperGrip'),'the markers must be draggable');
 // Preset targets measure the real intervals, and the readout names within/above/below range.
 assert.ok(a.includes('function setCaliperTarget(key)')&&a.includes("if(key==='pr')")&&a.includes("else if(key==='qrs')")&&a.includes("else if(key==='qt')"),'presets must measure PR, QRS and QT');
 assert.ok(a.includes('function updateMeasureReadout()')&&a.includes("'within-range'")&&a.includes('normal ${q.lo}')&&a.includes('ca-measure-status'),'the readout must compare with the normal range');
 assert.ok(a.includes('id="ca-measure-toggle"')&&a.includes('function setMeasuring(on)'),'measuring must be toggleable');
 assert.ok(c.includes('.ca-atlas .ca-caliper-grip')&&c.includes('.ca-atlas .ca-measure-readout'),'the calipers and readout must be styled');
});

test('the heart, the ECG and the live panel share one scrubbable clock that a tap seeks',()=>{
 const a=read('assets/cardiac-atlas.js');
 // The compact live panel and the full strip already use the shared cursor; the tap path
 // must seek the same clock (not a second, private time), so all three views agree.
 assert.ok(a.includes('function moveCycleCursor()')&&a.includes('$$(\'#ca-live .cc-cursor\')'),'the live cursor must move with the shared clock');
 assert.ok(a.includes('setTime(rhythm===\'sinus\'?from+Math.max(0,(t-from)%caseData.baseRR):t)'),'the tap must seek the shared clock');
 assert.ok(a.includes("$('#ca-scrub').addEventListener('input'")&&a.includes('setTime(from+Number(ev.target.value))'),'the scrubber must drive the same clock');
 // The current phase is mirrored onto the live panel so the heart and the ECG show one instant.
 assert.ok(a.includes("const lp=$('#ca-live-phase')")&&a.includes('lp.textContent=regular?name'),'the live phase tag must track the clock');
});

test('the abnormality lab offers a guided step-by-step tour for every abnormality',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 assert.ok(a.includes('const TOURS={'),'a guided-tour library must exist');
 // Every abnormality the lab can select must have a tour, so the button is never dead.
 const ids=['normal','af','vt','chb','stemi-inferior','hyperacute','wellens-a','wellens-b','dewinter','posterior-omi','sgarbossa','hyperk-early','hyperk-progressive','hyperk-advanced','hyperk-severe','lbbb','rbbb'];
 for(const id of ids)assert.ok(new RegExp("[\\s,{']"+id.replace(/[-]/g,'\\-')+"'?:\\{intro:").test(a),id+' must have a guided tour');
 assert.ok(a.includes('id="ca-tour"')&&a.includes('id="ca-tour-start"')&&a.includes('id="ca-tour-prev"')&&a.includes('id="ca-tour-next"'),'the tour controls must exist');
 assert.ok(a.includes('function renderTour()')&&a.includes('function goToTourStep(i)')&&a.includes('function tourControl(id)'),'the tour controller must exist');
 // Each step seeks the clock, focuses the lead and turns the heart, all from shared data.
 assert.ok(a.includes('function tourSteps(){return (TOURS[scenario]||TOURS.normal).steps;}'),'the tour must follow the chosen abnormality');
 assert.ok(a.includes("if(s.lead&&!caseData.supportedLeads){lead=s.lead;selectLead(s.lead);}")&&a.includes('if(s.seek&&rhythm===\'sinus\'){seekPhase(s.seek);}'),'a step must focus the lead and seek the phase');
 assert.ok(a.includes('tourIndex=-1;clearCaliperOverlay();')&&a.includes('renderTour();'),'a new abnormality must reset the tour');
 assert.ok(c.includes('.ca-atlas .ca-tour')&&c.includes('.ca-atlas .ca-tour-steps'),'the tour must be styled');
});

test('the model exposes phase segments and intervals that match the live phase and the case',()=>{
 const c=A.createCase(E,72,'sinus','lad',false);
 // The segments cover one beat exactly, in order, matching the phaseAt mapping.
 const segs=C.phaseSegments(c,'sinus');
 assert.equal(segs.map(s=>s.key).join(','),'p,pr,qrs,st,t,tp','sinus phases must be ordered P..TP');
 assert.equal(segs[0].startMs,0);assert.equal(segs.at(-1).endMs,c.baseRR,'the segments must span the whole RR');
 for(const s of segs)assert.ok(s.endMs>s.startMs,s.key+' must have positive width');
 // A time sampled at a segment midpoint must resolve to that phase, so the tap and
 // the animation cannot disagree about where the impulse is. Segment milliseconds are
 // measured from P onset, which sits prMs before the QRS (beatTimes[0]).
 const onset=c.beatTimes[0]-c.prMs;
 for(const s of segs)assert.equal(C.phaseAtNormalized(c,'sinus',s.midMs/c.baseRR),s.key,'segment '+s.key+' must resolve to itself');
 assert.equal(A.phaseAt(c,onset+25,'sinus').key,'p','the P onset anchor must land in the P segment');
 for(let t=0;t<c.baseRR;t+=13)assert.equal(C.phaseAtNormalized(c,'sinus',t/c.baseRR),A.phaseAt(c,onset+t,'sinus').key,'the mapping must match the live phase at '+t+'ms');
 // Intervals report the case's real values and a sensible normal range.
 const i=C.intervals(c);assert.equal(i.pr,c.prMs);assert.equal(i.qrs,c.qrsMs);assert.equal(i.qt,c.qtMs);assert.equal(i.rr,c.baseRR);
 assert.ok(i.qtc>0&&i.normals.pr[0]<i.normals.pr[1]&&i.normals.qrs[0]<i.normals.qrs[1]);
});

test('the atlas opens simple: heart first, one explanation panel, quiet defaults',()=>{
 const a=read('assets/cardiac-atlas.js'),c=read('assets/cardiac-atlas.css');
 // The heart and its ECG come before the abnormality lab, which no longer opens the page.
 const intro=a.indexOf('class="ca-intro"'),tabs=a.indexOf('class="ca-tabs"'),layout=a.indexOf('class="ca-layout"'),traces=a.indexOf('class="ca-traces"'),lab=a.indexOf('id="ca-abnormal"'),footer=a.indexOf('class="ca-footer"');
 assert.ok(intro<tabs&&tabs<layout&&layout<traces&&traces<lab&&lab<footer,'reading order must be intro, tabs, heart, traces, lab, footer');
 // The lab is one compact picker with a one-line summary, not a wall of chips and columns.
 assert.ok(a.includes('class="ca-abnormal ca-abnormal-compact"'),'the lab must be the compact variant');
 assert.ok(a.includes('id="ca-abnormal-summary"')&&a.includes("<select id=\"ca-abnormal-select\">"),'the lab must be a picker plus a one-line summary');
 assert.ok(!a.includes('id="ca-abnormal-chips"'),'the old chip grid must be gone');
 assert.ok(c.includes('.ca-atlas .ca-abnormal-summary')&&c.includes('.ca-atlas .ca-abnormal-controls select'),'the picker and summary must be styled');
 // The duplicate ECG-change box is folded into the cycle-event panel.
 assert.ok(!a.includes('id="ca-ecgchange-box"'),'the separate ECG-change box must be gone');
 assert.ok(a.includes('class="ca-change-inline"')&&a.indexOf('id="ca-change-normal"')>a.indexOf('id="ca-phase-box"'),'the normal-vs-abnormal comparison must live inside the cycle-event panel');
 assert.ok(c.includes('.ca-atlas .ca-change-inline'),'the folded comparison must be styled');
 // Deep dives start closed; only the current mode panel opens.
 assert.ok(a.includes("makeCollapsible($('#ca-teach-box'),'How it works \\u00b7 steps & ECG findings',false)")||/makeCollapsible\(\$\('#ca-teach-box'\),[^)]*false\)/.test(a),'the how-it-works panel must start closed');
 assert.ok(a.includes('body.hidden=!open')&&a.includes("section.classList.add('ca-collapse')"),'closed sections must hide their body');
});

test('ischemia presets preserve Einthoven/Goldberger across sites and stages, and posterior OMI uses region 4',()=>{
 for(const artery of ['lad','lcx','rca']){
  for(const s of ['proximal','distal']){
   for(const ph of ['hyperacute','acute','reperfused']){
    const c=A.createCase(E,72,'sinus',artery,true,false,s,ph);
    for(let t=c.beatTimes[0];t<c.beatTimes[0]+500;t+=7){
     const v=l=>E.leadVoltageAt(l,t,c);
     for(const [name,actual,expected] of [['III',v('III'),v('II')-v('I')],['aVR',v('aVR'),-(v('I')+v('II'))/2],['aVL',v('aVL'),v('I')-v('II')/2],['aVF',v('aVF'),v('II')-v('I')/2]]){
      assert.ok(Math.abs(actual-expected)<1e-9,`${artery}/${s}/${ph}/${name}: ${actual} vs ${expected}`);
     }
    }
   }
  }
 }
 const proxLad=A.createCase(E,72,'sinus','lad',true,false,'proximal','acute');
 const distLad=A.createCase(E,72,'sinus','lad',true,false,'distal','acute');
 const tj=proxLad.beatTimes[0]+proxLad.qrsMs;
 assert.ok(E.leadVoltageAt('V1',tj,proxLad)>0.10&&E.leadVoltageAt('aVL',tj,proxLad)>0.08,'proximal LAD engages V1 and aVL');
 assert.ok(E.leadVoltageAt('aVL',tj,distLad)<=0,'distal LAD spares high-lateral aVL');
 const repLad=A.createCase(E,72,'sinus','lad',true,false,'proximal','reperfused');
 let repMin=0;for(let dt=160;dt<=340;dt+=2)repMin=Math.min(repMin,E.leadVoltageAt('V3',repLad.beatTimes[0]+dt,repLad));
 assert.ok(repMin<-0.45,'reperfused LAD shows deep symmetric TWI');
 const a=read('assets/cardiac-atlas.js'),m=read('assets/cardiac-atlas-model.js');
 assert.ok(a.includes("'posterior-omi':{region:4")&&m.includes('if(uRegion>3.5)zone='),'posterior OMI must map to its own posterior 3D region');
});

test('atlas includes complete chambers, veins, subvalvar structures, continuous orbit, tone/cutaway shaders and 60 bpm default',()=>{
 const a=read('assets/cardiac-atlas.js'),m=read('assets/cardiac-atlas-model.js'),c=read('assets/cardiac-atlas.css');
 // Complete cardiac anatomy exported without breaking the 10-artery registry.
 assert.equal(M.arteries.length,10,'classic artery list must remain 10 entries');
 for(const id of ['raa','laa','ias','moderator','sinus-valsalva','ligamentum','pericardium','papillary','chordae','ramus','coronary-sinus','gcv','mcv','bachmann','laf','lpf']){
  assert.ok(Array.isArray(M.info[id])&&M.info[id].length===3,id+' must have complete 3-part clinical info');
 }
 assert.ok(Array.isArray(M.veins)&&M.veins.includes('coronary-sinus'),'veins must be exported');
 assert.ok(Array.isArray(M.subvalvar)&&M.subvalvar.includes('papillary')&&M.subvalvar.includes('chordae'),'subvalvar apparatus must be exported');
 // Controls: 60 bpm default, continuous orbit, tone brightness, cutaway xray, conduction & pericardium layers.
 assert.ok(a.includes('rate=60')&&a.includes('value="60"'),'default resting HR in Atlas must match 60 bpm');
 for(const id of ['ca-orbit','ca-tone','ca-wall-opacity','ca-xray','ca-show-conduction','ca-show-pericardium']){
  assert.ok(a.includes('id="'+id+'"'),id+' control must be rendered');
 }
 assert.ok(m.includes('uniform float uTone,uVivid;'),'tone/vivid clarity shader uniforms must exist');
 assert.ok(c.includes('.ca-atlas .ca-clarity-bar')&&c.includes('.ca-atlas .ca-clarity-pills'),'clarity bar must be styled for dark and light themes');
 assert.equal(M.geometryQuality().allFinite,true,'all added geometry meshes must remain finite');
});
