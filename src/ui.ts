/** The admin dashboard, served at `/` once authenticated. Vanilla JS + fetch. */
export const ADMIN_HTML = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Uptimer · 대시보드</title>
<style>
  :root{color-scheme:dark}
  *{box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:0}
  header{display:flex;align-items:center;justify-content:space-between;padding:1rem 1.5rem;border-bottom:1px solid #1e293b;background:#0b1220;position:sticky;top:0;z-index:5}
  header h1{font-size:1.15rem;margin:0}
  header a{color:#94a3b8;text-decoration:none;font-size:.9rem}
  main{max-width:1100px;margin:0 auto;padding:1.5rem}
  .card{background:#1e293b;border:1px solid #243042;border-radius:12px;padding:1.25rem;margin-bottom:1.25rem}
  .card h2{margin:0 0 1rem;font-size:1rem}
  .grid{display:grid;grid-template-columns:1fr 2fr 90px 110px 110px;gap:.6rem}
  label{display:block;font-size:.72rem;color:#94a3b8;margin-bottom:.25rem}
  input,select{width:100%;padding:.5rem;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0}
  button{padding:.5rem .9rem;border:0;border-radius:8px;font-weight:600;cursor:pointer}
  .btn-primary{background:#3b82f6;color:#fff}
  .btn-ghost{background:#334155;color:#e2e8f0}
  .btn-sm{padding:.3rem .55rem;font-size:.78rem}
  .btn-danger{background:#7f1d1d;color:#fecaca}
  table{width:100%;border-collapse:collapse;font-size:.88rem}
  th,td{text-align:left;padding:.6rem .5rem;border-bottom:1px solid #243042;vertical-align:middle}
  th{color:#94a3b8;font-weight:600;font-size:.72rem;text-transform:uppercase;letter-spacing:.04em}
  .url{color:#93c5fd;word-break:break-all}
  .badge{display:inline-block;padding:.15rem .5rem;border-radius:999px;font-size:.72rem;font-weight:600}
  .ok{background:#064e3b;color:#6ee7b7}
  .fail{background:#7f1d1d;color:#fca5a5}
  .pending{background:#334155;color:#cbd5e1}
  .off{opacity:.5}
  .muted{color:#64748b;font-size:.8rem}
  .actions{display:flex;gap:.35rem;flex-wrap:wrap}
  .row-actions{display:flex;gap:.5rem;align-items:end}
  #msg{min-height:1.2rem;font-size:.85rem;margin-bottom:.5rem}
  .err{color:#f87171}.success{color:#34d399}
  @media(max-width:760px){.grid{grid-template-columns:1fr 1fr}}
</style>
</head>
<body>
<header>
  <h1>🔭 Uptimer</h1>
  <div><span class="muted" id="tick"></span> · <a href="/logout">로그아웃</a></div>
</header>
<main>
  <div class="card">
    <h2>새 모니터 등록</h2>
    <div id="msg"></div>
    <form id="add-form">
      <div class="grid">
        <div><label>이름</label><input name="name" placeholder="My API" required></div>
        <div><label>URL</label><input name="url" placeholder="https://example.com/health" required></div>
        <div><label>주기(분)</label><input name="intervalMinutes" type="number" min="1" value="5" required></div>
        <div><label>메서드</label>
          <select name="method"><option>GET</option><option>HEAD</option><option>POST</option></select>
        </div>
        <div class="row-actions">
          <div style="flex:1"><label>기대 상태(0=2xx/3xx)</label><input name="expectStatus" type="number" min="0" value="0"></div>
          <button class="btn-primary" type="submit">추가</button>
        </div>
      </div>
    </form>
  </div>

  <div class="card">
    <h2>등록된 모니터</h2>
    <table>
      <thead><tr>
        <th>상태</th><th>이름 / URL</th><th>주기</th><th>마지막 결과</th><th>마지막 확인</th><th></th>
      </tr></thead>
      <tbody id="rows"><tr><td colspan="6" class="muted">불러오는 중…</td></tr></tbody>
    </table>
  </div>
</main>

<script>
const $ = (s, r=document) => r.querySelector(s);
const msg = (t, cls="") => { const m=$("#msg"); m.textContent=t; m.className=cls; if(t) setTimeout(()=>{if(m.textContent===t){m.textContent="";m.className="";}}, 4000); };

function ago(ts){
  if(!ts) return "—";
  const s = Math.floor((Date.now()-ts)/1000);
  if(s<60) return s+"초 전";
  if(s<3600) return Math.floor(s/60)+"분 전";
  if(s<86400) return Math.floor(s/3600)+"시간 전";
  return Math.floor(s/86400)+"일 전";
}
function esc(s){ return String(s).replace(/[&<>"]/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }

async function api(path, opts){
  const res = await fetch(path, {headers:{"Content-Type":"application/json"}, ...opts});
  if(res.status===401){ location.href="/"; return; }
  const data = await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error || ("HTTP "+res.status));
  return data;
}

function statusBadge(m){
  if(!m.enabled) return '<span class="badge pending">중지됨</span>';
  if(m.lastOk===null) return '<span class="badge pending">대기</span>';
  return m.lastOk ? '<span class="badge ok">정상</span>' : '<span class="badge fail">실패</span>';
}
function resultCell(m){
  if(m.lastOk===null) return '<span class="muted">아직 없음</span>';
  const code = m.lastStatus!=null ? ("HTTP "+m.lastStatus) : "오류";
  const dur = m.lastDurationMs!=null ? (" · "+m.lastDurationMs+"ms") : "";
  const err = m.lastError ? ('<div class="muted">'+esc(m.lastError)+'</div>') : "";
  return '<div>'+code+dur+'</div>'+err;
}

async function load(){
  try{
    const {monitors} = await api("/api/monitors");
    const rows = $("#rows");
    if(!monitors.length){ rows.innerHTML='<tr><td colspan="6" class="muted">등록된 모니터가 없습니다.</td></tr>'; return; }
    rows.innerHTML = monitors.map(m=>{
      const cls = m.enabled? "" : "off";
      return '<tr class="'+cls+'">'
        + '<td>'+statusBadge(m)+'</td>'
        + '<td><div><strong>'+esc(m.name)+'</strong></div><div class="url">'+esc(m.method)+' '+esc(m.url)+'</div></td>'
        + '<td>'+m.intervalMinutes+'분</td>'
        + '<td>'+resultCell(m)+'</td>'
        + '<td>'+ago(m.lastRun)+'</td>'
        + '<td><div class="actions">'
          + '<button class="btn-ghost btn-sm" data-act="run" data-id="'+m.id+'">지금 실행</button>'
          + '<button class="btn-ghost btn-sm" data-act="toggle" data-id="'+m.id+'">'+(m.enabled?"중지":"시작")+'</button>'
          + '<button class="btn-danger btn-sm" data-act="del" data-id="'+m.id+'">삭제</button>'
        + '</div></td>'
        + '</tr>';
    }).join("");
  }catch(e){ msg(e.message, "err"); }
}

$("#add-form").addEventListener("submit", async (e)=>{
  e.preventDefault();
  const f = e.target;
  const body = {
    name: f.name.value, url: f.url.value,
    intervalMinutes: Number(f.intervalMinutes.value),
    method: f.method.value, expectStatus: Number(f.expectStatus.value),
  };
  try{ await api("/api/monitors", {method:"POST", body:JSON.stringify(body)});
    f.reset(); f.intervalMinutes.value=5; f.expectStatus.value=0;
    msg("추가되었습니다.", "success"); load();
  }catch(err){ msg(err.message, "err"); }
});

$("#rows").addEventListener("click", async (e)=>{
  const btn = e.target.closest("button[data-act]");
  if(!btn) return;
  const {act, id} = btn.dataset;
  try{
    if(act==="del"){ if(!confirm("정말 삭제할까요?")) return; await api("/api/monitors/"+id, {method:"DELETE"}); }
    if(act==="toggle"){ await api("/api/monitors/"+id+"/toggle", {method:"POST"}); }
    if(act==="run"){ btn.textContent="실행 중…"; await api("/api/monitors/"+id+"/run", {method:"POST"}); }
    load();
  }catch(err){ msg(err.message, "err"); }
});

setInterval(()=>{ $("#tick").textContent = "자동 새로고침 "+new Date().toLocaleTimeString("ko-KR"); }, 1000);
setInterval(load, 15000);
load();
</script>
</body>
</html>`;
