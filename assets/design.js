/* Presentation layer for The EM Pocket. All clinical teaching data and progress owners stay in their existing modules. */
(function () {
    'use strict';
    const ui = window.EM_POCKET_UI;
    if (!ui) return;
    const {stage,esc} = ui;
    const tracks = [
        ['first-shift','First emergency shift','Build an initial approach, recognize instability and communicate clearly.',['chest-pain','dyspnea','syncope','abdominal-pain']],
        ['circulation','Circulation & shock','Connect warning signs, reassessment and disposition.',['chest-pain','palpitations','syncope','shock']],
        ['breathing','Breathing','Compare respiratory presentations and escalation needs.',['dyspnea','hemoptysis','pediatric-respiratory-distress']],
        ['brain','Neurological presentations','Structure a time-sensitive assessment.',['headache','ams','seizures','weakness']],
        ['special-contexts','Special contexts','Revisit age, pregnancy and exposure-specific considerations.',['pregnancy-emergency','pediatric-fever','overdose','multiple-trauma']],
        ['ecg','ECG foundations','Learn the sequence, then compare findings in cases.',[]]
    ];
    const topics = () => window.CP_DATA || [];
    const byId = id => topics().find(t=>t.id===id);
    const notes = new WeakMap();
    let stableUrl = location.href, pending = null;
    let settingsReturn = null, returningFromSettings = null;
    const TRACK_ICONS = {
        'first-shift': 'first-minutes',
        'circulation': 'shock',
        'breathing': 'pulm',
        'brain': 'seizures',
        'special-contexts': 'pregnancy',
        'ecg': 'ecg'
    };
    const CASE_ICONS = {
        'chest-pain': 'cardio', 'palpitations': 'ecg', 'ams': 'ams', 'overdose': 'toxic',
        'syncope': 'syncope', 'hyperglycemia': 'endocrine', 'back-pain': 'msk',
        'scrotal-pain': 'gu', 'gib': 'gi', 'focal-neurologic-deficit': 'weakness',
        'anaphylaxis': 'airway', 'dyspnea': 'pulm', 'seizures': 'seizures',
        'red-eye': 'diplopia', 'limb-ischemia': 'vascular', 'joint-pain': 'msk',
        'vaginal-bleeding': 'obgyn', 'pediatric-fever': 'peds'
    };
    function getCardIcon(title, url) {
        if (!window.EM_ICONS) return '';
        const map = window.EM_ICONS.map || {};
        const svg = window.EM_ICONS.svg;
        const u = String(url || '');
        const t = String(title || '');
        if (u.startsWith('#learn~track-')) {
            const k = TRACK_ICONS[u.slice(13)];
            if (k && map[k]) return svg(map[k], 'card-ico-svg');
        }
        if (u.startsWith('#study~case-')) {
            const k = CASE_ICONS[u.slice(12)];
            if (k && map[k]) return svg(map[k], 'card-ico-svg');
        }
        if (u.includes('practice') || t.includes('decision') || t.includes('Practice')) return svg(map['practice'] || map.generic, 'card-ico-svg');
        if (u.includes('culprit') || t.includes('Vector') || t.includes('Studio')) return svg(map['ischemia-map'] || map.cardio || map.generic, 'card-ico-svg');
        if (u.includes('atlas') || t.includes('atlas')) return svg(map['hypertrophy'] || map.ecg || map.generic, 'card-ico-svg');
        if (u.includes('ecg-explorer') || t.includes('Explore cases') || t.includes('Cases')) return svg(map['rhythm-axis'] || map.cardio || map.generic, 'card-ico-svg');
        if (u.includes('visual-recordings') || t.includes('recorded ECGs')) return svg(map['intervals'] || map.ecg || map.generic, 'card-ico-svg');
        if (u.includes('short') || t.includes('recall')) return svg(map['first-minutes'] || map.generic, 'card-ico-svg');
        if (u.includes('tracks') || t.includes('track')) return svg(map['learn'] || map.generic, 'card-ico-svg');
        if (u.includes('visual') || t.includes('findings')) return svg(map['diplopia'] || map.generic, 'card-ico-svg');
        if (u.includes('skills') || t.includes('Prepare')) return svg(map['completed'] || map.generic, 'card-ico-svg');
        if (u.includes('due') || t.includes('Review')) return svg(map['due'] || map.generic, 'card-ico-svg');
        if (u === '#ecg' || t.includes('guide')) return svg(map['ecg'] || map.generic, 'card-ico-svg');
        if (u === '#ecg-explorer' || t.includes('cases')) return svg(map['rhythm-axis'] || map.cardio || map.generic, 'card-ico-svg');
        return svg(map.generic, 'card-ico-svg');
    }
    const header = (k,title,text) => {
        let ico = 'generic';
        if (title === 'Learn') ico = 'learn';
        else if (title === 'ECG') ico = 'ecg';
        else if (title === 'Search') ico = 'generic';
        else if (title === 'Settings') ico = 'generic';
        else if (title === 'Short cases') ico = 'practice';
        const badge = window.EM_ICONS ? '<div class="design-hero-badge" aria-hidden="true">' + window.EM_ICONS.svg(window.EM_ICONS.map[ico] || window.EM_ICONS.map.generic, 'hero-badge-svg') + '</div>' : '';
        return '<header class="design-header"><div class="design-hero-card">' + badge + '<div class="design-hero-body"><span class="study-kicker">' + esc(k) + '</span><h1 tabindex="-1">' + esc(title) + '</h1><p>' + esc(text) + '</p></div></div></header>';
    };
    const action = (url,label,primary=false) => '<a class="design-action'+(primary?' primary':'')+'" href="'+esc(url)+'">'+esc(label)+' <span aria-hidden="true">→</span></a>';
    const card = (stat,title,text,url,label) => '<article class="design-card"><div class="design-card-top"><span class="design-card-badge" aria-hidden="true">' + getCardIcon(title, url) + '</span><span class="design-stat">' + esc(stat) + '</span></div><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' + action(url,label) + '</article>';
    function park() {
        if (location.hash.split('~')[0] === '#settings' && new URL(stableUrl).hash.split('~')[0] !== '#settings') {
            settingsReturn = { hash: new URL(stableUrl).hash || '#library', y: window.scrollY, title: stage.querySelector('h1')?.textContent || 'Library' };
        }
        ui.closeReadingPanel(false);
        const parking=document.getElementById('settingsParking');
        const install=document.getElementById('installBtn');if(install && parking && install.parentElement!==parking)parking.append(install);
        // Severity controls are shared with the reader: park them before replacing stage.
        const filters=document.querySelector('.context-filters');
        if(filters && stage.contains(filters)) {document.querySelector('.topbar').append(filters);filters.hidden=true;}
    }
    function dirty() { const n=stage.querySelector('#studyNote');return !!(n && notes.has(n) && n.value!==notes.get(n)); }
    function beforeRoute(continuation) {
        if(!dirty())return true;
        ui.closeReadingPanel(false);
        history.replaceState(null,'',stableUrl);
        pending=continuation;
        let dialog=document.getElementById('unsavedNoteDialog');
        if(!dialog) {
            dialog=document.createElement('dialog');dialog.id='unsavedNoteDialog';dialog.className='design-dialog';dialog.setAttribute('aria-labelledby','unsavedNoteTitle');dialog.setAttribute('aria-describedby','unsavedNoteDescription');
            dialog.innerHTML='<h2 id="unsavedNoteTitle">Save your learning note?</h2><p id="unsavedNoteDescription">You have changes that have not been saved.</p><p role="alert" data-note-error hidden></p><div class="design-dialog-actions"><button class="design-action primary" type="button" data-note-save>Save &amp; continue</button><button class="design-action" type="button" data-note-discard>Discard changes</button><button class="design-action" type="button" data-note-stay>Keep editing</button></div>';
            document.body.append(dialog);
            const finish=save=>{
                const n=stage.querySelector('#studyNote');
                if(save && !ui.saveCurrentNote()) {
                    const error=dialog.querySelector('[data-note-error]');
                    error.hidden=false;error.textContent='Could not save on this device. Your draft is still here. Choose Keep editing to copy it before leaving, or discard your changes.';
                    return;
                }
                if(!save && n){n.value=notes.get(n);n.dispatchEvent(new Event('input',{bubbles:true}));}
                dialog.close();const next=pending;pending=null;if(next)next();
            };
            dialog.querySelector('[data-note-save]').onclick=()=>finish(true);
            dialog.querySelector('[data-note-discard]').onclick=()=>finish(false);
            const stay=()=>{pending=null;dialog.close();stage.querySelector('#studyNote')?.focus();};
            dialog.querySelector('[data-note-stay]').onclick=stay;
            dialog.addEventListener('cancel',e=>{e.preventDefault();stay();});
        }
        if(!dialog.open){const error=dialog.querySelector('[data-note-error]');error.hidden=true;error.textContent='';dialog.showModal();}
        return false;
    }
    function learn(target) {
        const short=window.STUDENT_LEARNING;
        if(target==='review') {
            const items=short?.reviewItems?.()||[];
            stage.innerHTML=header('LEARN · FOCUSED REVIEW','Weak spots','Revisit self-rated uncertainty and incorrect first choices in your latest completed cases. These are learning signals, not a competence assessment.')+
                (items.length?'<div class="design-grid">'+items.map(item=>card('To revisit',item.title,item.reason,item.href,'Open activity')).join('')+'</div>':'<div class="design-empty"><h2>No recorded review items</h2><p>Complete a case or rate your recall to build this list. An empty list does not establish mastery.</p>'+action('#learn~practice','Choose a case')+'</div>')+
                '<div class="design-links">'+action('#study~due','Due today')+action('#learn~home','Back to Learn')+'</div>';
            return;
        }
        if(target==='tracks') {
            stage.innerHTML='<a class="back-btn" href="#learn~home">← Back to Learn</a>'+header('LEARN · GUIDED READING','Learning tracks','A reading order through existing presentations. Opening a topic does not mark it completed.')+
                '<div class="design-grid">'+tracks.map(([id,title,text,ids])=>{
                    const names=id==='ecg'?['7-step guide','73 teaching cases','12 PTB-XL recordings']:ids.map(byId).filter(Boolean).map(cp=>cp.name);
                    const tags='<div class="cp-tag-row">'+names.slice(0,3).map(n=>'<span class="cp-ktag">'+esc(n)+'</span>').join('')+(names.length>3?'<span class="cp-ktag is-more">+'+(names.length-3)+'</span>':'')+'</div>';
                    return '<article class="design-card"><div class="design-card-top"><span class="design-card-badge" aria-hidden="true">'+getCardIcon(title,'#learn~track-'+id)+'</span><span class="design-stat">'+(id==='ecg'?'3 stages':names.length+' presentations')+'</span></div><h2>'+esc(title)+'</h2><p>'+esc(text)+'</p>'+tags+action('#learn~track-'+id,'Open track')+'</article>';
                }).join('')+'</div>';
            return;
        }
        if(target.startsWith('track-')) {
            const track=tracks.find(t=>t[0]===target.slice(6));
            if(!track){stage.innerHTML=header('LEARN','Track not found','Choose an available learning track.')+action('#learn~tracks','Learning tracks');return;}
            stage.innerHTML='<a class="back-btn" href="#learn~tracks">← All tracks</a>'+header('LEARN · READING TRACK',track[1],track[2])+(track[0]==='ecg'?'<ol class="design-track-list"><li>'+action('#ecg','Read the seven-step guide')+'</li><li>'+action('#ecg-explorer','Explore teaching cases')+'</li><li>'+action('#learn~visual-recordings','Compare recorded ECGs')+'</li></ol>':'<ol class="design-track-list">'+track[3].map(byId).filter(Boolean).map((cp,i)=>'<li><a href="#'+esc(cp.id)+'"><b>'+String(i+1).padStart(2,'0')+'</b><span><strong>'+esc(cp.name)+'</strong><small>'+esc(cp.tag)+'</small></span></a></li>').join('')+'</ol>')+'<div class="design-links">'+action('#learn~tracks','All tracks')+action('#learn~home','Learn')+'</div>';
            return;
        }
        if(target==='short') {
            const ratings=(short?.read?.()||{}).ratings||{};
            const rateLabel={got:'Got it',partly:'Partly',again:'Review again'};
            stage.innerHTML='<a class="back-btn" href="#learn~home">← Back to Learn</a>'+header('LEARN · RECALL PRACTICE','Short cases','Choose a clinical vignette, commit to each decision, and check the reasoning before rating recall.')+'<div class="design-grid">'+(short?.cases||[]).map(c=>{
                const topic=byId(c.id);
                const r=ratings['case:'+c.id]?.value;
                const stat=(c.questions?.length||2)+' questions'+(r?' · '+(rateLabel[r]||r):'');
                const stem=String(c.stem||'');
                const preview=stem.length>118?stem.slice(0,115).replace(/\s+\S*$/,'')+'…':stem;
                const pill=topic?'<div class="cp-tag-row"><span class="cp-ktag">'+esc(topic.name)+'</span></div>':'';
                return '<article class="design-card"><div class="design-card-top"><span class="design-card-badge" aria-hidden="true">'+getCardIcon(c.title||c.name,'#study~case-'+c.id)+'</span><span class="design-stat">'+esc(stat)+'</span></div><h2>'+esc(c.title||c.name)+'</h2><p>'+esc(preview||'Focused clinical vignette.')+'</p>'+pill+action('#study~case-'+c.id,r?'Practice again':'Start case')+'</article>';
            }).join('')+'</div>';
            return;
        }
        const p=short?.read()||{};
        const last=p.last && typeof p.last==='object'?p.last.route:p.last;
        const route=typeof last==='string'?last:'';
        const lastTopic=byId(route.split('~')[0]);
        let continueHtml='';
        // The workspace owns validation and session-only fallback; do not re-read storage here.
        const resume=window.EM_LEARNING?.activeCase?.();
        const active=(window.EM_LEARNING_DATA?.cases||[]).find(c=>c.id===resume?.id);
        if(active)continueHtml='<section class="design-continue"><div><span class="study-kicker">CASE IN PROGRESS · THIS BROWSER SESSION</span><h2>'+esc(active.title)+'</h2><p>Continue at decision '+(resume.index+1)+' of '+active.steps.length+'.</p></div>'+action('#learn~case-'+active.id,'Continue case',true)+'</section>';
        else if(lastTopic)continueHtml='<section class="design-continue"><div><span class="study-kicker">LAST OPENED</span><h2>'+esc(lastTopic.name)+'</h2><p>Return to your last reading location. This does not imply completion.</p></div>'+action('#'+route,'Continue reading',true)+'</section>';
        stage.innerHTML=header('THE EM POCKET · ACTIVE LEARNING','Learn','Choose a reading track, practice a decision, or review what you have saved.')+continueHtml+
            '<div class="design-grid learn-grid">'+card('6 evolving cases','Make a decision','Work through changing observations, decisions and reassessment.','#learn~practice','Choose a case')+card((short?.cases||[]).length+' short cases','Practice recall','Answer focused questions and check the reasoning.','#learn~short','Choose a short case')+card('6 reading tracks','Follow a track','Build a reading sequence through the existing library and ECG guide.','#learn~tracks','Browse tracks')+card('5 visual activities','Connect findings','Explore annotated diagrams and recorded ECGs with source and scope labels.','#learn~visuals','Explore visuals')+card('6 preparation modules','Prepare & discuss','Use structured exercises for supervised practice and communication.','#learn~skills','Open preparation')+card(ui.dueIds().length+' topics due','Due today','Review intervals follow your marked reviews: 1, 3, 7 and 14 days.','#study~due','Open Due today')+'</div>'+ '<section class="design-section"><h2>Your learning tools</h2><div class="design-links">'+action('#study~saved','Saved · '+ui.savedIds().length)+action('#learn~progress','Progress')+action('#learn~review','Weak spots')+action('#ecg-hub','ECG learning')+'</div><p class="clinical-safety-note">Progress records your attempts and self-assessment on this device. It is not a measure of clinical competence.</p></section>';
    }
    function ecg() {
        stage.innerHTML=header('THE EM POCKET · UNIFIED ECG STUDIO','ECG','One calm workspace for 3D cardiac vectors, synchronized POCUS echo, 73 teaching cases, 12 real PTB-XL recordings, and structured OSCE drills.')+'<div class="design-grid ecg-hub-grid">'
        +card('Interactive 3D · 12-Lead · POCUS Echo · Anatomy','Live 3D & Echo Studio','Simulate coronary occlusions alongside real-time 12-lead ECG, bedside TTE loops, and full 3D cardiac anatomy without modal interruptions.','#ecg-culprit','Open Live Studio')
        +card('73 simulated cases · 12 PTB-XL recordings','Cases & Real Recordings','Inspect interactive red-highlighted findings across 73 teaching tracings or switch directly to 12 de-identified clinical PTB-XL recordings.','#ecg-explorer','Browse cases & recordings')
        +card('Systematic 7 steps · 18 patterns · 27 figures','7-Step ECG Guide','Build a dependable bedside interpretation sequence with calibrated teaching strips, red flags, and emergency action criteria.','#ecg','Read 7-step guide')
        +card('ED Resus · Pattern Reflex · Board OSCE · Vector Guide','Practice & OSCE Drills','Test ST localization, pattern recognition speed, evolving ED decisions, and guideline pharmacology in one focused arena.','#ecg-culprit~practice','Start practice')
        +'</div><section class="settings-section"><h2>Read every signal with its context</h2><p>Simulated teaching tracings and recorded PTB-XL ECGs have different origins. Always verify speed, gain, calibration pulse, and the patient in front of you.</p>'+action('#learn~visual-ecg-pairs','Compare morphology pairs')+'</section>';
    }
    function search(query) {
        query=String(query||'').slice(0,120);
        stage.innerHTML=header('THE EM POCKET · SEARCH','Search','Find presentations, section headings, diagnoses, learning cases and ECG examples.')+'<form class="design-search-form"><label for="fullSearch">Search the local library</label><div><input id="fullSearch" type="search" maxlength="120" autocomplete="off" value="'+esc(query)+'"><button type="submit" class="design-action primary">Search</button></div></form><div class="design-search-filters" role="group" aria-label="Result type">'+[['all','All'],['library','Library'],['learn','Learn'],['ecg','ECG']].map(([value,label])=>'<button type="button" class="chip" data-search-type="'+value+'" aria-pressed="'+(value==='all')+'">'+label+'</button>').join('')+'</div><p class="design-search-count" role="status"></p><div class="design-search-results"></div><button type="button" class="design-action" data-search-more hidden>Show more results</button>';
        const hits=ui.findSearchHits(query);let type='all',shown=40;
        const category=h=>['learn','study'].includes(h.cpId)?'learn':['ecg','ecg-explorer','ecg-culprit'].includes(h.cpId)?'ecg':'library';
        function draw() {
            const selected=hits.filter(h=>type==='all'||category(h)===type);
            const hl=ui.highlightMatch||(s=>esc(s));
            stage.querySelector('.design-search-count').textContent=query.length<2?'Enter at least two characters.':'Showing '+Math.min(shown,selected.length)+' of '+selected.length+' results for “'+query+'”';
            stage.querySelector('.design-search-results').innerHTML=selected.length?selected.slice(0,shown).map(h=>'<a class="search-result-card" href="#'+esc(h.cpId)+(h.target?'~'+esc(h.target):'')+'"><span class="design-stat">'+esc(h.kind+(h.approximate?' · Approximate match':''))+'</span><h2>'+hl(h.title,query)+'</h2><p>'+hl(h.sub||'',query)+'</p></a>').join(''):'<div class="design-empty"><h2>'+ (query.length<2?'Start a search':'No matching results')+'</h2><p>'+ (query.length<2?'Use a topic, diagnosis, finding or activity name.':'Try another term or choose another result type.')+'</p></div>';
            stage.querySelector('[data-search-more]').hidden=shown>=selected.length;
        }
        stage.querySelector('form').onsubmit=e=>{e.preventDefault();location.hash='search~'+encodeURIComponent(stage.querySelector('#fullSearch').value.trim());};
        stage.querySelectorAll('[data-search-type]').forEach(b=>b.onclick=()=>{type=b.dataset.searchType;shown=40;stage.querySelectorAll('[data-search-type]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));draw();});
        stage.querySelector('[data-search-more]').onclick=()=>{
            const nextIndex=shown;shown+=40;draw();
            // Continue keyboard reading at the first newly revealed result.
            stage.querySelectorAll('.search-result-card')[nextIndex]?.focus();
        };draw();
    }
    function settings() {
        stage.innerHTML=header('THE EM POCKET · ON THIS DEVICE','Settings','Manage offline access, installation and your learning records on this device.')+'<div class="settings-grid"><section class="settings-section"><h2>Reading &amp; appearance</h2><p>Use Aa in the top bar to change text size, appearance and color without leaving your page.</p><div class="design-links"><button type="button" class="design-action" data-display-options>Open display options</button></div></section><section class="settings-section"><h2>Offline access & installation</h2><p class="settings-offline" id="offlineStatus">'+esc(ui.offlineStatus)+'</p><p data-connection-status role="status">'+esc(ui.connectionStatus())+'</p><p>The core library, presentations and learning activities are stored for offline use after setup. Recorded ECGs, the 3D cardiac anatomy atlas, and ECG Studio are optional extras: download them below while connected if you want them offline. External reference links require internet access.</p><div data-offline-panel></div><div id="settingsInstall"></div><details><summary>Install instructions</summary><p>On iPhone or iPad, open this site in Safari, choose Share, then Add to Home Screen. On supported desktop and Android browsers, use the browser’s Install app option.</p></details></section><section class="settings-section"><h2>Your learning records</h2><p>Export a backup or review an import before adding missing records. Existing records and preferences are preserved.</p><div class="design-links">'+action('#learn~progress','Progress')+'</div></section><section class="settings-section"><h2>About The EM Pocket</h2><p>An independent, free emergency medicine learning reference. No account is required.</p><div class="design-links"><button type="button" class="design-action" data-clinical-notice>Clinical notice</button><a class="design-action" href="mailto:apps@aamd.sa?subject=The%20EM%20Pocket%20feedback">Send feedback</a><button type="button" class="design-action" data-print>Print / Save as PDF</button></div><p class="settings-release">Release 20261215-atlas-v154 · Content sources and review dates are listed with each presentation.</p></section></div>';
        const back=settingsReturn || {hash:'#library',y:0,title:'Library'};
        const backButton=document.createElement('button');backButton.type='button';backButton.className='back-btn settings-return';backButton.textContent='Back to '+back.title;
        backButton.onclick=()=>{returningFromSettings=back;location.hash=back.hash;};stage.prepend(backButton);
        stage.querySelector('[data-display-options]').onclick=e=>ui.openReadingPanel(e.currentTarget);
        if(ui.bindOfflinePanel)ui.bindOfflinePanel(stage);
        const install=document.getElementById('installBtn');if(install)stage.querySelector('#settingsInstall').append(install);
        stage.querySelector('[data-clinical-notice]').onclick=()=>ui.showDisclaimer(true);
        stage.querySelector('[data-print]').onclick=()=>window.print();
    }
    function afterRoute() {
        const changed=stableUrl!==location.href;
        stableUrl=location.href;
        const n=stage.querySelector('#studyNote');
        if(n && !notes.has(n)) {
            notes.set(n,n.value);
            n.setAttribute('aria-describedby','noteStatus');
            const status=stage.querySelector('#noteStatus');if(status)status.setAttribute('role','status');
            n.addEventListener('input',()=>{if(status)status.textContent=n.value===notes.get(n)?'No unsaved changes.':'Unsaved changes · '+n.value.length+' / 800 characters';});
            n.addEventListener('note-saved',()=>notes.set(n,n.value));
        }
        const route=location.hash.slice(1).split('~');
        if((['ecg','ecg-explorer','ecg-culprit'].includes(route[0])||route.join('~')==='learn~visual-recordings')&&!stage.querySelector('.ecg-local-nav')) {
            const nav=document.createElement('nav');nav.className='ecg-local-nav';nav.setAttribute('aria-label','ECG workspace');
            const base=location.hash.split('~')[0],full='#'+route.join('~'),isAtlas=full==='#ecg~atlas',isPractice=route[0]==='ecg-culprit'&&['practice','cases','drill','challenge','course'].includes(route[1]);
            nav.innerHTML=[['#ecg-culprit','Live Studio'],['#ecg-explorer','Cases & Recordings'],['#ecg','7-Step Guide'],['#ecg-culprit~practice','Practice']].map(([href,label])=>{const cur=href==='#ecg-culprit'?((base==='#ecg-culprit'&&!isPractice)||isAtlas):href==='#ecg-explorer'?(base==='#ecg-explorer'||full==='#learn~visual-recordings'):href==='#ecg'?(base==='#ecg'&&!isAtlas):isPractice;return '<a href="'+href+'"'+(cur?' aria-current="page"':'')+'>'+label+'</a>';}).join('');stage.prepend(nav);
            const curTab=nav.querySelector?.('[aria-current="page"]');
            if(curTab&&nav.scrollWidth>nav.clientWidth+4)nav.scrollLeft=Math.max(0,curTab.offsetLeft-(nav.clientWidth-curTab.offsetWidth)/2);
            ui.syncNav('ecg');
        }
        if(changed && ['learn','settings','ecg-hub','study','search'].includes(route[0])) {window.scrollTo({top:0});const heading=stage.querySelector('h1');if(heading && !document.querySelector('dialog[open]')){heading.tabIndex=-1;heading.focus({preventScroll:true});}}
        if(returningFromSettings) {
            const back=returningFromSettings;returningFromSettings=null;
            if(location.hash===back.hash)requestAnimationFrame(()=>{if(location.hash===back.hash){window.scrollTo({top:back.y,behavior:'instant'});stage.focus({preventScroll:true});}});
        }
        const filterLabel=document.querySelector('.context-filters .cf-label');
        const selection=document.querySelector('#filterChips [aria-pressed="true"]');
        if(filterLabel)filterLabel.textContent='Severity'+(selection&&selection.dataset.sev!=='all'?' · '+selection.textContent.trim():'');
    }
    window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});
    window.POCKET_DESIGN={park,beforeRoute,afterRoute,learn,ecg,settings,search,dirty};
}());
