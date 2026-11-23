# ECG & Cardiac Interactive Atlas — local implementation

## What is implemented

- Entry in the existing free ECG Guide, with the large anatomy and simulation modules loaded only when the user opens the atlas.
- Four modes: anatomy, electrical activation, blood flow, and coronary injury. WebGL rendering, smooth procedural surfaces, orbit/zoom controls, anterior/posterior views and hit-tested anatomical selection; directory controls remain available if WebGL cannot run.
- Four chambers, septum, four valves, major vessels, six conduction structures and ten named coronary arteries/branches. Selected coronary routes can be shown as teaching overlays; the example is right-dominant.
- Normal electrical timing uses the existing calibrated synthetic ECG engine. P, PR segment, QRS, ST, T and TP are seekable, with a common time cursor across the twelve simultaneously sampled leads. Ten selectable electrodes and an anterior body schematic explain lead direction and placement.
- AF uses the existing irregular-beat model; VT and complete AV block use the existing focused Lead II models, **not** invented 12-lead tracings. Mechanical flow animation is restricted to the sinus examples.
- Blood flow has color-coded conceptual cavities and streamlines, valve opening/closing states and synchronized electrical/mechanical events.
- LAD, LCx and RCA examples use independent lead-specific ST overrides on the existing engine. Changing the example updates the affected tracing and a representative myocardium highlight. The proximal/distal selector moves only the illustrative marker: it does not calculate an individualized ECG.
- The workbench is self-contained and uses no account, network request, paid service or paid-sibling storage key. Atlas assets and release tokens are included in the existing app-scoped worker cache.

### 2026-11-23: ventricular surface quality revision

- Replaced the two overlapping ventricular ellipsoids with a single asymmetric, closed, high-resolution ventricular envelope partitioned into separately selectable educational LV/RV regions. Both regions share boundary vertices and a single deformation center; the LV forms the single apex.
- Added authored anterior/posterior interventricular grooves, irregular atrial/auricular shapes, lumen rims on the major vessels, and fine branching on the existing named coronary tree.
- Epicardial branches are projected onto the shared surface and now follow the ventricular deformation during the animated contraction. The injury marker follows the same movement.
- Upgraded the rendering with smooth normals, gently perspective-corrected 3D projection, less plastic illumination, multiscale procedural tissue coloration, and subtle illustrative fat tint near grooves. No medical imaging or patient-specific anatomy is implied.
- Added a geometry regression test for finite coordinates, connected LV/RV boundary, the common contraction center, LV apex, and mesh resolution.

### 2026-11-23: integrated BodyParts3D reference model

- The supplied `heart.glb` was verified byte-for-byte against the published manifest checksum. Its 11 source identities, 56,404 vertices and 96,724 indexed triangles are preserved. The original is retained at `dev/reference-models/heart.glb`; regenerate the compact offline runtime asset with `node dev/build-cardiac-reference.cjs dev/reference-models/heart.glb`.
- **Reference anatomy** is now the default model. The combined ventricular wall, atrial walls, separately mapped ventricular cavities, aorta, pulmonary trunk, SVC and left/right coronary trees are selectable. The cavities represent volumes, not myocardium. The exterior coronary trees are hidden when cavities are shown.
- Electrical mode can highlight reference atrial/ventricular structures with ECG timing. The deformation is conceptual, not measured cardiac motion. Switch to **Teaching model** for the independently authored conduction paths and full named-branch directory.
- Ischemia retains the teaching model for its representative site marker. An optional reference overview highlights a grouped coronary tree and an illustrative region on the wall, with the site control disabled; this is not a mapped lesion or perfusion calculation. Blood flow retains the teaching model because the supplied reference does not include independently segmented valves.
- The packed geometry is lazy-loaded, self-contained and precached; no external model download or runtime dependency is required. Source credit and provenance are displayed in the atlas.

## Preview and verification

Open `dev/cardiac-atlas-preview.html` directly for an isolated local preview. The production entry is **ECG → ECG & Cardiac Interactive Atlas → Open atlas**. No remote model is required for this version.

The new tests in `tests/cardiac-atlas.test.js` cover phase timing at 60, 72 and 100 bpm, valve sequence, lead-specific ST deviation, rhythm model availability, coronary metadata, and offline/lazy-load integration. `node --test tests/*.test.js` is the full regression command. The browser suite requires permission to bind a loopback HTTP server. Do not claim offline or physical-device testing merely from an asset/precache test.

## Important clinical and anatomical limitations

The reference geometry is the verified curated BodyParts3D dataset, not a patient-specific diagnostic model; the teaching model remains original procedural geometry. The activation overlays are conceptual, not a bidomain cardiac electrophysiology solver; the colored coronary injury regions do not compute perfusion, collateral flow, or patient-specific coronary anatomy. The blood path is not computational fluid dynamics; valve timings illustrate a normal cycle rather than measured intracardiac pressure. The torso is a labeled placement schematic, not a 3D patient or a validated volume-conductor model.

The 12-lead examples are synthetic, not recorded patient ECGs. Normal or nondiagnostic ECG does not exclude ACS. Dominance, lesion site and patient anatomy affect distribution, and a regional ECG pattern alone does not prove the culprit vessel.

## Reference anatomy provenance and next phase

Source: [BodyParts3D official download](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html). The provider's [current license](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html) specifies CC BY 4.0 and its required attribution. BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International. The curated model supplied by the user was prepared by OrganUI; the application repacks its geometry without changing vertex positions or normals. The application adds educational colors, selection and simplified deformation.

The integrated source is OrganUI's `public/models/heart.glb` ([model provenance](https://github.com/organui/heart-3d/blob/main/docs/MODEL_PROVENANCE.md), [manifest](https://github.com/organui/heart-3d/blob/main/public/models/manifest.json)); the supplied file has 2,524,400 bytes and SHA-256 `b80a727d022a4ab07ccfcf15caccc228eaccb6d69ec0e72923324946ac35a946`. It uses BodyParts3D 4.0, has a **combined ventricular wall** and separately mapped ventricular cavities, and has not received clinical anatomy review. Do not silently split the measured wall into individually segmented LV/RV myocardium or treat its two coronary trees as independently segmented branches.

For a future individually segmented branch/valve model, select and validate the needed source meshes by anatomical name/FMA identifier, maintain measured relative positions and map the teaching routes only with reviewed registration. Validate artery origins, branches, valve positions and orientation with a clinical reviewer; then test iOS Safari, Android and installed offline PWA behavior. Add calibrated extended posterior/right-sided ECG use cases and the remaining curriculum cases only with validated signal models.

## Clinical references

- [ECG physiology, Clinical Methods](https://www.ncbi.nlm.nih.gov/books/NBK354/)
- [AHA 12-lead electrode placement](https://www.heart.org/-/media/files/affiliates/wsa/montana/mission-lifeline-montana/mll-12-lead-physio-ucm_484861.pdf?la=en)
- [Coronary dominance](https://www.ncbi.nlm.nih.gov/books/NBK537207/)
- [2025 ACC/AHA/ACEP/NAEMSP/SCAI ACS guideline](https://www.ahajournals.org/doi/10.1161/CIR.0000000000001309)

### 2026-11-23: realism revision (release v96)

- Systolic motion is no longer a uniform scale: the ventricular shader now combines anisotropic radial shortening, base-down long-axis shortening and a small apical twist. Conduction particles, epicardial coronaries, the selected-vessel overlay and the occlusion marker are transformed by the same `deformPoint()` function, so overlays stay attached to the moving wall. The same deformation is applied to the reference BodyParts3D wall, cavities and coronary trees around their shared center.
- The ECG engine accepts a per-lead `tAng` override, so repolarization can be discordant with QRS instead of always following the QRS axis. The atlas adds a **Realistic signal** toggle (baseline wander, muscle noise, beat-to-beat variation and respiratory sinus arrhythmia), a 40–180 bpm rate range, and a live PR / QRS / QT / QTc (Bazett) readout.
- Ischemia mode can overlay the normal tracing as a dashed reference in every lead and in the focused strip. Each strip header carries a visible 1 mV calibration step. Traces are still synthetic teaching signals, not patient recordings.
- Reference-model decoding now runs after the dialog is shown with a temporary "Loading reference anatomy…" hint, and `webglcontextlost` / `webglcontextrestored` rebuild the renderer instead of leaving a blank canvas.
- New regression tests cover the realistic noise mode, T-axis inversion, systolic deformation and the shipped realism controls. These tests do not assert pixel output or physical-device behavior.

### 2026-11-23: synchronized cardiac-cycle workbench (release v97)

- Added `assets/cardiac-cycle.js`, loaded lazily with the atlas and precached with it. It holds a 17-scenario teaching library (normal sinus, AF, VT, complete block, LBBB, RBBB, five ischemic patterns, four hyperkalemia stages) built only from validated ECG-engine pattern cases. Every scenario carries a plain-language teaching note.
- The **Cardiac cycle** mode now shows, on the same time axis as the 12-lead strips: an A/AV/V conduction ladder, conceptual left-heart pressure curves with AV/semilunar valve timing, and schematic atrial/AV-nodal/ventricular action potentials. A shared cursor moves across ECG, ladder, pressures and action potentials together. Ladder logic differs by rhythm: organized A→AV→V for sinus, fibrillatory baseline for AF, blocked AV lines with independent atrial and escape rhythms for complete block, and wide ventricular lines for VT.
- The 3D heart now shows a propagating activation band: atrial depolarization sweeps right→left, ventricular depolarization sweeps apex→base, and repolarization sweeps in the opposite direction. Resting, depolarizing front and already-activated tissue are visually distinct. This is a teaching overlay, not a bidomain solver.
- Engine additions are limited to validated morphology: pure LBBB (existing `lbbb-positive`/`lbbb-negative` QRS shapes with discordant ST/T) and RBBB (new two-peak right-precordial shape with wide terminal S laterally). No new invented rhythm tracings.
- New tests cover scenario completeness, bundle-branch morphology, pressure ordering and ladder SVG output for sinus/AF/complete block. All curves remain conceptual teaching schematics, explicitly labeled as such in the UI.

### 2026-11-23: consistent instruction panel across all modes (release v98)

- The phase teaching panel is no longer hidden in Anatomy and is no longer pushed below the ECG in Cardiac cycle or Ischemia. It now sits immediately after the timeline/phase chips in all four tabs with the same P / PR / QRS / ST / T / TP explanation, interval readout and a mode-specific context line (selected structure, selected lead, current mechanical event, or the injury scenario). This makes the cardiac instructions identical in structure across the workbench instead of varying by tab.

### 2026-11-23: one synchronized workbench + ECG-change teaching (release v100)

Previous attempt only relabelled a text panel and duplicated the cycle charts into all four tabs, which made the page ~3200 px tall and left the ECG buried. This revision fixes the structure.

- **Reference ECG ↔ conduction ladder** now share one time axis: a Lead II waveform is drawn directly above the A/AV/V ladder, so the P–QRS–T sequence lines up with the conduction tiers. Followed by left-heart pressures (with valve timing) and schematic action potentials. All four panels' cursors advance in lockstep (verified: four cursors at the same x during playback).
- **The synchronized strip belongs to the Cardiac-cycle tab only** (it lives inside `#ca-flow-box`). It is no longer repeated in Anatomy / Electrical / Ischemia.
- **New "What changes on the ECG" panel** shown in every mode, per phase: a normal description and an abnormal description for P, PR, QRS, ST, T and TP, plus the mechanical/flow correlate. This is the "real ECG changes during the cycle, normal and abnormal" teaching the brief asked for.
- **The 12-lead grid is now a full-width section below the two teaching columns**, instead of being stacked inside the right column. The heart stays visible beside the controls and cycle charts while the big 12-lead grid scrolls separately.
- **More realistic pressure curves**: aortic pressure now has a dicrotic notch and exponential diastolic runoff; left-atrial pressure shows a/c/v waves.
- Axis text that was stretched by `preserveAspectRatio="none"` was removed from the SVGs; units live in panel titles.
- Tests updated/added: ECG-change content for all six phases; the strip is confined to the cardiac-cycle tab; the 12-lead grid follows the two-column layout.

### 2026-11-23: reference heart in every mode (release v101)

Tabs 01 Anatomy and 02 Electrical showed the smooth BodyParts3D reference heart, while 03 Cardiac cycle and 04 Ischemia fell back to the blocky procedural teaching model.

- `syncModel()` now treats `flow` as reference-compatible (`['anatomy','electrical','flow','ischemia']`) and `chooseModel()` accepts flow, so the model switch works there too.
- `ischemiaReference` now defaults to `true`, so Ischemia opens on the reference heart with its consolidated coronary tree.
- The reference renderer highlights the cardiac cycle in `flow` mode (`mode==='electrical'||mode==='flow'`), so atrial/ventricular meshes tint with the ECG phase while they scale with the mechanical timeline.
- Cardiac cycle opens on the exterior wall (cavities remain available via "Show cavities"), so the shape reads the same as tabs 01/02.
- New regression test asserts all four modes are reference-compatible, that Ischemia defaults to the reference heart, and that flow opens on the wall.

### 2026-11-23: teaching-mode shape and model-view quality (release v102)

The teaching model read as separate blobs, the left-ventricle selection was a flat gold plate, and the "Show cavities" reference view showed floating chambers with no heart around them.

- **Selection is now a shaded tint, not a repaint.** A new `uHighlight` uniform blends an amber edge-weighted tint over the structure's own diffuse shading, so selecting "Left ventricle" keeps the myocardial form and texture instead of pasting a flat gold plate. Thin structures (coronaries) keep the solid gold highlight, which reads correctly at that scale.
- **Chambers can no longer break the silhouette.** Ventricular chamber and blood meshes are pulled back onto the ventricular envelope (`clipMeshToVentricle`); the blood volume is inset deeper (0.19) than the myocardium (0.05), so nothing spills through the wall.
- **The atria merge with the ventricles.** A broad AV-groove base mass and a smooth collar bridge the atrial and ventricular masses, so the heart reads as one organ rather than a cluster of spheres.
- **The reference cavity view keeps the heart.** Instead of hiding the wall, the wall is now drawn as a translucent shell (blended, depth-masked) after the opaque chamber meshes, so the blue LV and red RV cavities sit inside a visible heart outline.
- New tests assert the clipper, the highlight uniform, and the translucent wall-shell pass.

### 2026-11-23: shared teaching panel, easier 3D control, mobile layout, vessel shape (release v103)

This revision answers the "not fixed in all sections", "hard to move the heart", "good on mobile" and "beat the reference video" feedback in one pass.

- **One teaching panel, identical in all four sections.** A single `#ca-teach-box` follows the ECG-change box and is never rebuilt per tab. It shows **"What happens, in order"** (a numbered mechanism list) and **"What it looks like on the ECG"** (bulleted findings) plus a per-section caveat, driven by a new mode-keyed `TEACH` map (anatomy, electrical, flow, ischemia). This matches the reference tool's "What happens, in order" + "What it looks like on the ECG" layout and makes the teaching text consistent instead of varying by tab.
- **Frontal- and horizontal-plane heart-vector diagrams**, drawn as inline SVG in the same panel and in every section. `netVector(phase,rhythm)` recomputes the arrow direction and length from the live phase each frame and only lights it up on QRS; non-sinus rhythms report that the axis is not computed rather than inventing a direction. Lead axes use conventional directions (I/II/III/aVR/aVL/aVF and V1–V6).
- **Moving the heart is easier and feels right.** Pointer capture is now guarded so a synthetic or edge-case pointer cannot throw and abort a drag; there is an inertial `fling()` so a flick keeps spinning briefly and eases to a stop; the canvas shows a grab/grabbing cursor; double-click resets the view; and the scene is taller (`clamp(320px,46vh,520px)`, phone `clamp(300px,42vh,440px)`) so there is more room to inspect.
- **Mobile layout polished.** The camera toolbar collapses to an even grid (6 columns, 3 on very narrow phones), the legend tidies into two columns, phase chips wrap three per row, tabs become a 2×2 grid, the teaching panel stacks to one column, and vector figures shrink. Verified in a 390×844 phone frame (media queries evaluate against the frame width).
- **Teaching-model great vessels redrawn as single smooth splines.** The ascending aorta, arch and descending aorta are now one monotonic sweep instead of a tube that folded back on itself into a candy-cane loop; the pulmonary trunk crosses in front and splits cleanly; the three head/neck branches, the cavae and the pulmonary veins follow continuous routes. The stray valve-ring artifact at the vessel root is gone. This is still schematic geometry, not a scan.
- **Release bump:** token `20261123-atlas-v103`, `CACHE_VERSION` `v302`, applied together across `index.html`, `manifest.json`, `sw.js`, `assets/app.js`, `assets/design.js`, `assets/em-learning.js`, `assets/app.css`, `assets/css/tokens.css` and the preview.
- **Tests:** added six regression tests (shared teaching panel in all four sections; vector diagrams that track the cycle; guarded-capture/inertia/cursor/double-click; mobile breakpoints; smooth great-vessel splines; token+cache move together). Full suite is 374/374.
- **Honest limits unchanged:** the ladder, pressures and action potentials remain conceptual teaching curves, not measured hemodynamics; the teaching model is schematic; no four-chamber/short-axis cut views; VT and complete block remain Lead II focused strips. Browser-verified locally, not on a physical device.

### 2026-11-23: live mobile correlation, collapsible sections, gap-stitching (release v104)

This revision answers the "on mobile I can't correlate the heart cycle with the ECG" and "let me open/close sections" feedback, and stitches the gaps found while doing it.

- **A compact "Live Correlation" panel sits directly under the heart on phones.** On narrow screens (`max-width:850px`) the heart, a short-window reference ECG and a one-line conduction ladder (A/AV/V) share one clock and one teal cursor, and all three fit a single phone viewport (measured 279px scene + 250px panel + 65px sticky header = 594px in an 844px frame). The panel is moved to sit immediately after `.ca-scene` and before the camera toolbar (`syncLayout`), so scrolling the heart into view brings the ECG with it. It is hidden in the Anatomy section (no ECG) and on wide screens, where the full synchronized strip already sits beside the heart. The window is `max(from, time - 1800ms*1.05)` at `scaleX .14`; the cursor is clamped to the SVG so it can never overflow.
- **The live panel carries its own transport.** `▶ Play` / `◀ Phase` / `Phase ▶` live inside the panel, driving the same `playing` clock (`setPlaying` mirrors the label and `aria-pressed` on both the main and live buttons) and stepping the shared `PHASES` order via `seekPhase`. Its phase chips (`#ca-live-chips`) are generated from the same `PHASES` map as the main chips, so they cannot drift.
- **One-tap route to the full 12-lead.** A `#ca-live-jump` button expands the `Synchronized 12-lead view` section if collapsed, then scrolls it into view on the next animation frame (expanding first avoids scrolling to a stale layout position).
- **Every teaching box and the ECG grid can be collapsed.** A `makeCollapsible(section,label)` helper wraps each section's children in a `.ca-collapse-body` behind a real `<button class="ca-collapse-head">` carrying `aria-expanded` and `aria-controls`, so it is keyboard-operable for free. Applied to the Electrical box, the flow box, the ischemia box, the Cardiac cycle event box, the ECG-change box, the teaching box, the anatomical-structure panel, the Explore-by-system directory and the 12-lead grid. Because the dialog is built once, an open/closed state survives mode switches within the session.
- **Gates and reduced motion.** The heart-vector arrow still lights only on QRS; the fling inertia is dropped when `prefers-reduced-motion: reduce` matches (`const reducedMotion=window.matchMedia(...)`, `function fling(d){if(!d||reducedMotion.matches)return;`), joining the existing reduced-motion CSS rule.
- **Release bump:** token `20261123-atlas-v104`, `CACHE_VERSION` `v303`, applied together across `index.html`, `manifest.json`, `sw.js`, `assets/app.js`, `assets/design.js`, `assets/em-learning.js`, `assets/app.css`, `assets/css/tokens.css` and `README.md`.
- **Tests:** added four regression tests (live panel present in all ECG modes and gated to narrow screens; live transport + 12-lead jump wired to the shared clock; all nine sections collapsible with correct ARIA; reduced-motion and honest labelling). Atlas suite is 33/33.
- **Honest limits unchanged:** the ladder, pressures and action potentials remain conceptual teaching curves, not measured hemodynamics; the teaching model is schematic; no four-chamber/short-axis views; VT and complete block remain Lead II focused strips. Browser-verified locally at desktop and 390×844 phone widths, not on a physical device.

### 2026-11-23: continuous conduction pathway, any-structure selection, richer interaction (release v105)

This revision answers the "make the electricity truly travel from generation to the new cycle", "let me choose any structure and read about it", and "make the heart more dynamic and interactive" feedback.

- **One continuous impulse, drawn as a comet.** The electrical view no longer jumps between disconnected dots. The model defines a single ordered `conductionChain` (SA node → atrial spread → AV node delay → His bundle → right bundle branch → left bundle branch → right Purkinje spread → left Purkinje spread) whose `span`s sum to exactly one beat, plus `conductionAt(progress)` which maps a normalized beat position to the active tier, its local fraction and the two tiers behind it. The renderer draws the head bright and full size with the trailing tiers fading and shrinking, so the eye follows one impulse from the SA node down to the ventricles; a brief ring pulses at the SA node as each fresh impulse is generated, and progress 1 wraps back to the SA node for the next cycle. The controller supplies `conductionProgress` from the live phase (P→SA/atria, PR→AV/His, QRS→bundles/Purkinje), so the drawing and the ECG share one clock.
- **"Impulse on its way" readout in the electrical section.** The same chain is listed as eight numbered tiers (`#ca-conduction-chain`) with the active tier lit via `aria-current` and named in a badge, so a learner reads exactly where the impulse is at any instant and sees it return to step 1 on the next beat. Generated from the shared `M.conductionChain`, so it cannot drift from the drawing.
- **Any structure can be chosen.** The canvas picker previously snapped only to coronary arteries and could return nothing. It now accepts **any** structure that has an info page: a direct hit always wins, thin routes (coronaries and the conduction system) keep an easier snap target, and there is a nearest-selectable fallback so a tap never silently fails. All 37 structures are described, and the "Explore by system" directory reaches every one (Chambers 5, Vessels 5, Valves 4, Coronaries 10, Conduction 6).
- **Internal structures are revealed when selected.** Valves and the interventricular septum were culled outside the flow view, so choosing them from the directory showed nothing. A selected valve now draws its ring and closed leaflets, and a selected septum is shown in any mode, so what the info card describes is what the user sees.
- **Hover feedback (desktop).** Moving the pointer over the heart (without dragging) names the structure under it in a `#ca-hover-label` and lightly tints it, so the user can tell what is clickable before committing to a tap. Hover is disabled on phone-sized screens where there is no pointer, and is throttled through `requestAnimationFrame` so the picking pass is not run every frame.
- **Release bump:** token `20261123-atlas-v105`, `CACHE_VERSION` `v304`, applied together across `index.html`, `manifest.json`, `sw.js`, `assets/app.js`, `assets/design.js`, `assets/em-learning.js`, `assets/app.css`, `assets/css/tokens.css` and `README.md`.
- **Tests:** added three regression tests (the continuous chain covers every tier exactly once and wraps to a new SA-node impulse; the readout mirrors the model chain and lights the active tier; the picker accepts any selectable structure and hover names the target). Atlas suite is 36/36; full suite 381/381.
- **Honest limits unchanged:** the conduction route is a schematic overlay, not segmented conduction tissue; the pick is an id-buffer hit test, not a physical probe; the electrical wavefront is illustrative, not electroanatomical mapping. Browser-verified locally on desktop and a 390×844 phone frame, not on a physical device.

### 2026-11-23: Abnormality lab — see any abnormality on the ECG and the heart at once (release v106)

This revision answers the "so the user understands any abnormality easily, because he sees the abnormality directly on the ECG and the heart" feedback. Previously the ECG changed with the rhythm picker but the 3D heart did not, and the picker only appeared in the Electrical mode, so an ECG change and a heart change were never seen together in one place.

- **One persistent Abnormality lab, above the layout in every mode.** `#ca-abnormal` lists all 17 abnormalities as chips grouped by system (Normal, Atrial, Ventricular, AV block, Ischemia, Electrolyte, Conduction). Choosing a chip applies the abnormality to the **ECG** (the existing `SCENARIOS`/`C.SCENARIOS` engine) and to the **heart** (a new `HEART_FINDINGS` map) at the same instant. If the user is in the Anatomy mode, which hides the traces, the lab opens the Electrical view so the ECG and heart are visible together.
- **A three-column readout answers "what am I looking at".** Right under the header the lab shows **On the ECG** (the single most recognisable feature, from a new `ECG_FINDINGS` map), **On the heart** (what the muscle does), and **In plain words** (a one-sentence summary). These are generated from the same data the heart and the scenario picker use, so the words cannot drift from the picture.
- **The heart now shows the abnormality, not just the ECG.** `HEART_FINDINGS` gives every abnormality an affected wall region (anterior / lateral / inferior), a **stage** (normal / ischemia / infarct / electrical), a **wall-motion** defect (normal / hypokinetic / akinetic / irregular / fast) and, where relevant, the conduction structure responsible. The renderer turns these into: a wall-region tint, with **purple-violet** for reversible ischemia and a darker mottled **scar** for an established infarct; **reduced or absent contraction** of the affected segment (an akinetic wall stops thickening); and a highlight on the named conduction tissue (the left or right bundle for a bundle-branch block, the AV node for hyperkalaemic delay). The region formulas were rewritten to the shared model space (anterior = front `+z`, lateral = left free wall `+x`, inferior = the diaphragmatic surface `−y`) so the territory is anatomically placed on both the reference and teaching hearts.
- **The heart turns to show the lesion.** Choosing an abnormality with a wall region rotates the model so the affected surface faces the camera (an inferior injury tilts the view to the underside, a lateral one to the left wall), so the change is seen rather than inferred.
- **Release bump:** token `20261123-atlas-v106`, `CACHE_VERSION` `v305`, applied together across `index.html`, `manifest.json`, `sw.js`, `assets/app.js`, `assets/design.js`, `assets/em-learning.js`, `assets/app.css`, `assets/css/tokens.css` and `README.md`.
- **Tests:** added two regression tests (the lab is one control above the layout that sets both the ECG scenario and the heart finding, passes the finding to the renderer and renders it from shared data; and every abnormality has an ECG line and a heart finding using the closed stage vocabulary). Atlas suite 38/38; full suite 383/383.
- **Honest limits unchanged and extended:** the wall-region tint is an illustrative territory, not a mapped perfusion or scar; the wall-motion change is a schematic, not measured strain; the ECG patterns are representative teaching examples, not a diagnostic model; the conduction highlight marks a named structure, not measured block site. The laboratory states this caveat in the UI. Browser-verified locally on desktop and a 390×844 phone frame, not on a physical device.

### 2026-11-23: Passcode-gated entry (release v107)

The atlas is now behind a passcode prompt so it is not reachable by a casual visitor who has the URL.

- **How it works.** `window.CARDIAC_ATLAS.open` is now the guarded entry point (`guardedOpen`): if the browser session has already unlocked the atlas it opens directly, otherwise it shows a `dialog` asking for the passcode. A wrong code is rejected with a visible error and does not open the atlas; the correct code opens it and remembers the unlock in `sessionStorage` for that browser session only (closing the tab re-locks it). Both in-app entry paths — the "Open atlas" button on the ECG page and the `#ecg~atlas` route — go through the same guard, because both call `CARDIAC_ATLAS.open`.
- **This is a deterrent, not security.** The passcode lives in the shipped `assets/cardiac-atlas.js` and is visible to anyone who reads the source or opens DevTools, and it cannot stop someone who knows the URL and the code. This limit is stated in the source comment and here. Real protection would need a server-side rule (for example HTTP authentication on the host) that blocks the files before they load.
- **Release bump:** token `20261123-atlas-v107`, `CACHE_VERSION` `v306`, applied together across `index.html`, `manifest.json`, `sw.js`, `assets/app.js`, `assets/design.js`, `assets/em-learning.js`, `assets/app.css`, `assets/css/tokens.css` and `README.md`.
- **Tests:** added a regression test (the exported entry is the guard, a wrong code is rejected and a correct one unlocks for the session only, and the source says plainly that it is a deterrent). The existing atlas integration test in `tests/style-audit.test.js` now satisfies the gate before asserting. Atlas suite 39/39; full suite 384/384.

### 2026-11-23: Passcode changed, and the conduction readout fixed during repolarisation (release v108)

- **Passcode changed.** The atlas passcode is now `1252` (the entry prompt, the tests and the release documentation were updated together). An earlier value is no longer accepted.
- **Conduction readout during the ST segment and the T wave.** The electrical readout previously showed "SA node fires" throughout the ST and T waves, which could read as the impulse being generated while the ventricles were still repolarising. It now names **"Ventricular repolarisation"** during ST and T, and returns to "SA node fires" only at the TP segment as the next impulse begins. The heart overlay is unchanged; only the label is corrected.
- **Release bump:** token `20261123-atlas-v108`, `CACHE_VERSION` `v307`, applied together across `index.html`, `manifest.json`, `sw.js`, `assets/app.js`, `assets/design.js`, `assets/em-learning.js`, `assets/app.css`, `assets/css/tokens.css` and `README.md`.
- **Checks:** browser-verified that an old passcode is rejected and `1252` unlocks; the conduction readout sampled across a full cycle reads SA → atria → AV → His → right/left bundle → right/left Purkinje → **ventricular repolarisation** (ST, T) → SA node; 30 rapid mode/rhythm/abnormality toggles produce no console errors; the no-WebGL fallback still shows the honest "3D rendering is unavailable" message rather than a blank canvas. Atlas suite 39/39.
