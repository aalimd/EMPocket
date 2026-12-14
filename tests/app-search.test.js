'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8');
const start=source.lastIndexOf("        const input = document.getElementById('searchInput');");
const end=source.indexOf("        document.getElementById('printBtn').addEventListener",start);
assert.ok(start>=0&&end>start);
function bind(){
 const listeners={},opened=[],queries=[];let popup=null;
 const input={value:'',addEventListener(type,fn){listeners[type]=fn;},blur(){},focus(){}};
 const context=vm.createContext({setTimeout,clearTimeout,input,searchCursor:-1,
  document:{getElementById:id=>id==='searchInput'?input:null,querySelector:selector=>selector==='.searchwrap'?{addEventListener(){}}:popup},
  runSearch(q){queries.push(q);const items=q.length>=2?[{dataset:{id:q,target:''}}]:[];popup={style:{display:q.length>=2?'block':'none'},querySelectorAll:()=>items,querySelector:()=>items[0]};},
  hideSearchResults(p){if(p)p.style.display='none';},
  paintSearchCursor(){},openSearchHit(id){opened.push(id);}
 });
 vm.runInContext(source.slice(start,end),context);
 return {input,listeners,opened,queries,context,get popup(){return popup;},key(key){listeners.keydown({key,preventDefault(){}});},type(value){input.value=value;listeners.input();}};
}
const settle=()=>new Promise(resolve=>setTimeout(resolve,180));
test('rapid Enter opens the latest search once and the pending timer cannot reopen results',async()=>{
 const x=bind();x.type('chest pain');x.key('Enter');await settle();
 assert.deepEqual(x.opened,['chest pain']);assert.deepEqual(x.queries,['chest pain']);assert.equal(x.popup.style.display,'none');
});
test('Enter after changing a visible query selects the new results, not a stale topic',async()=>{
 const x=bind();x.type('chest pain');await settle();x.type('dyspnea');x.key('Enter');await settle();
 assert.deepEqual(x.opened,['dyspnea']);assert.deepEqual(x.queries,['chest pain','dyspnea']);assert.equal(x.popup.style.display,'none');
});
test('Escape cancels the delayed query and does not reopen the search',async()=>{
 const x=bind();x.type('headache');x.key('Escape');await settle();
 assert.equal(x.input.value,'');assert.deepEqual(x.queries,[]);assert.deepEqual(x.opened,[]);
});

test('prepared search results are cached by query and returned as independent arrays',()=>{
 let calls=0;
 const begin=source.indexOf('    const searchHitCache ='),finish=source.indexOf('    function runSearch(',begin);
 const ctx={window:{SEARCH_CORE:{}},SEARCH_INDEX:[],preparedSearch:{search(q){calls++;return [{title:q}];}}};
 vm.runInNewContext(source.slice(begin,finish)+'this.search=findSearchHits;',ctx);
 const first=ctx.search('Chest Pain');first.length=0;
 const second=ctx.search(' chest pain ');
 assert.equal(calls,1);assert.equal(second.length,1);
 for(let i=0;i<13;i++)ctx.search('query '+i);
 ctx.search('chest pain');assert.equal(calls,15,'query cache evicts old entries');
});

test('only the latest live-region announcement lands and clearing removes stale counts',()=>{
 const start=source.indexOf('    let announceGeneration'),end=source.indexOf('\n    const GROUPS',start);
 assert.ok(start>=0&&end>start);
 const frames=[];let el=null;
 const ctx=vm.createContext({document:{getElementById:()=>el,createElement:()=>({setAttribute(){}}),body:{appendChild(node){el=node;}}},
  requestAnimationFrame:fn=>frames.push(fn)});
 vm.runInContext(source.slice(start,end)+'this.announce=announce;this.clearAnnouncement=clearAnnouncement;',ctx);
 ctx.announce('12 results found');
 ctx.announce('No results found');
 frames.splice(0).forEach(fn=>fn());
 assert.equal(el.textContent,'No results found','a queued earlier announcement must not resurrect');
 ctx.announce('12 results found');
 ctx.clearAnnouncement();
 frames.splice(0).forEach(fn=>fn());
 assert.equal(el.textContent,'','hiding search clears the stale count');
});
test('search result activation survives a re-render between pointerdown and click',()=>{
 assert.match(source,/pop\.addEventListener\('pointerup'/,'activation is delegated to the persistent popup');
 assert.match(source,/pendingHit = \{ id: btn\.dataset\.id, target: btn\.dataset\.target/);
 assert.match(source,/Math\.hypot\(e\.clientX - hit\.x, e\.clientY - hit\.y\) > 12/,
  'a scroll gesture over the results must not navigate');
 assert.doesNotMatch(source,/pop\.querySelectorAll\('\.res-item\[data-id\]'\)\.forEach\(el =>\s*el\.addEventListener\('click'/,
  'per-item click listeners are lost when results re-render mid-tap');
});
