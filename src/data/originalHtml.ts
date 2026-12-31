export const ORIGINAL_HTML_SOURCE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AVIATOR AI LAB — Demo</title>
<style>
:root{--bg:#090b10;--panel:#151923;--red:#ff344d;--muted:#9aa3b2;--line:#303746}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 50% -20%,#44202a 0,#090b10 45%);color:#f5f7fb;font:15px system-ui,Arial,sans-serif;min-height:100vh}
.wrap{max-width:520px;margin:auto;padding:20px 16px 36px}.brand{text-align:center;margin:10px 0 20px}.brand h1{margin:0;color:#ff465b;letter-spacing:2px;font-size:28px}.brand p{margin:6px 0;color:var(--muted);font-size:11px;letter-spacing:1.5px}
.notice{border:1px solid #8c5c24;background:#2b2114;color:#ffdca6;padding:11px 13px;border-radius:12px;font-size:12px;line-height:1.45;margin-bottom:14px}
.panel{background:linear-gradient(145deg,#191e29,#11151d);border:1px solid var(--line);border-radius:18px;padding:17px;margin:12px 0;box-shadow:0 12px 30px #0005}
.label{font-size:11px;color:var(--muted);letter-spacing:1.2px}.mult{font-size:54px;font-weight:800;text-align:center;color:#ff4b60;margin:8px 0}.sub{text-align:center;color:var(--muted);font-size:12px}
button{border:0;border-radius:12px;padding:13px 15px;background:var(--red);color:white;font-weight:750;font-size:14px;cursor:pointer;width:100%;margin-top:12px}button.secondary{background:#252c39;border:1px solid #414b5e}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.stat{background:#10151e;border:1px solid #293140;border-radius:12px;padding:12px}.stat b{display:block;font-size:20px;margin-top:5px}.muted{color:var(--muted);font-size:12px}
input{width:100%;background:#0c1119;color:#fff;border:1px solid #384151;border-radius:10px;padding:12px;margin-top:8px;font-size:15px}
ul{padding-left:19px;color:#c7ced8;line-height:1.7}.history{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}.chip{background:#252c39;border:1px solid #3c4658;border-radius:9px;padding:7px 10px;font-weight:700}
footer{text-align:center;color:#778191;font-size:11px;margin-top:20px}
</style></head>
<body><main class="wrap">
<header class="brand"><h1>AVIATOR AI LAB</h1><p>CRASH MULTIPLIER STATISTICS • DEMO</p></header>
<div class="notice"><b>Demo only:</b> This app cannot access or predict upcoming Aviator crash results. Generated values are simulated examples, not betting signals.</div>
<section class="panel">
<div class="label">SIMULATED MULTIPLIER</div><div class="mult" id="mult">—</div><div class="sub" id="status">Ready to generate a demo sample</div>
<button id="generate">GENERATE DEMO SAMPLE</button>
</section>
<section class="panel"><div class="label">SAMPLE STATISTICS</div><div class="grid" style="margin-top:12px">
<div class="stat"><span class="muted">Samples</span><b id="count">0</b></div>
<div class="stat"><span class="muted">Average</span><b id="avg">—</b></div>
<div class="stat"><span class="muted">Lowest</span><b id="low">—</b></div>
<div class="stat"><span class="muted">Highest</span><b id="high">—</b></div>
</div></section>
<section class="panel"><div class="label">ADD A PAST RESULT (OPTIONAL)</div>
<input id="manual" type="number" min="1" max="10000" step="0.01" placeholder="Example: 1.75">
<button class="secondary" id="add">ADD TO SAMPLE HISTORY</button>
<div class="label" style="margin-top:18px">LOCAL HISTORY</div><div class="history" id="history"><span class="muted">No samples yet</span></div>
<button class="secondary" id="clear">CLEAR HISTORY</button></section>
<section class="panel"><div class="label">HOW TO READ THIS</div><ul><li>All generated values are random demo samples.</li><li>Past multipliers do not reveal the next crash point.</li><li>Statistics describe only the values saved in this app.</li></ul></section>
<footer>AVIATOR AI LAB · EDUCATIONAL SIMULATOR · NO LIVE GAME CONNECTION</footer>
</main>
<script>
let values=[];
const $=id=>document.getElementById(id);
function render(){
 $('count').textContent=values.length;
 if(!values.length){$('avg').textContent=$('low').textContent=$('high').textContent='—';$('history').innerHTML='<span class="muted">No samples yet</span>';return;}
 const avg=values.reduce((a,b)=>a+b,0)/values.length;
 $('avg').textContent=avg.toFixed(2)+'x';$('low').textContent=Math.min(...values).toFixed(2)+'x';$('high').textContent=Math.max(...values).toFixed(2)+'x';
 $('history').innerHTML=values.slice().reverse().map(v=>'<span class="chip">'+v.toFixed(2)+'x</span>').join('');
}
function add(v){values.push(v);render();}
$('generate').onclick=()=>{
 // Simulated sample only; deliberately not derived from or connected to any live game.
 const v=Math.max(1,Math.min(25,Math.exp(Math.random()*1.5)));
 $('mult').textContent=v.toFixed(2)+'x';$('status').textContent='Random demo sample · not a real prediction';add(v);
};
$('add').onclick=()=>{const v=Number($('manual').value);if(Number.isFinite(v)&&v>=1&&v<=10000){add(v);$('manual').value='';$('status').textContent='Manual sample added to local statistics';}};
$('clear').onclick=()=>{values=[];$('mult').textContent='—';$('status').textContent='History cleared';render();};
</script></body></html>`;

export const ENHANCED_OFFLINE_HTML_SOURCE = ORIGINAL_HTML_SOURCE.replace(
  'let values=[];',
  `const STORAGE_KEY='aviator_ai_lab_values_v1';
let values=[];
try{const raw=localStorage.getItem(STORAGE_KEY);if(raw){const parsed=JSON.parse(raw);if(Array.isArray(parsed)){values=parsed.filter(n=>Number.isFinite(n)&&n>=1&&n<=10000);}}}catch(e){}
function persist(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(values));}catch(e){}}`
)
  .replace(
    'function add(v){values.push(v);render();}',
    'function add(v){values.push(v);persist();render();}'
  )
  .replace(
    "$('clear').onclick=()=>{values=[];$('mult').textContent='—';$('status').textContent='History cleared';render();};",
    "$('clear').onclick=()=>{values=[];persist();$('mult').textContent='—';$('status').textContent='History cleared';render();};render();"
  );
