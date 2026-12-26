export const CORE_ADMIN_HTML = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>桂芬儿 Core 管理中心</title>
<style>
:root{color-scheme:dark;--bg:#10151f;--panel:#192231;--panel2:#202c3d;--line:#34445b;--text:#edf3fb;--muted:#a7b5c8;--accent:#9bc4ff;--danger:#ff9a9a;--ok:#8fe0b0}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at top,#1b2b42 0,#10151f 55%);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1120px;margin:auto;padding:28px 18px 64px}.top{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:24px}.brand{display:flex;align-items:center;gap:14px}.mark{width:46px;height:46px;border-radius:15px;background:linear-gradient(135deg,#b5d3ff,#8d9de8);color:#15243b;display:grid;place-items:center;font-size:24px;font-weight:800}.eyebrow{color:var(--accent);font-size:12px;letter-spacing:.12em;text-transform:uppercase}.title{margin:0;font-size:25px}.sub{margin:3px 0 0;color:var(--muted)}.layout{display:grid;grid-template-columns:220px minmax(0,1fr);gap:18px}.nav,.panel,.auth{background:#192231eF;border:1px solid var(--line);border-radius:18px;box-shadow:0 18px 60px #0003}.nav{padding:12px;height:max-content;position:sticky;top:16px}.nav button{width:100%;text-align:left;background:transparent;border:0;color:var(--muted);padding:11px 12px;border-radius:10px}.nav button.active,.nav button:hover{background:var(--panel2);color:var(--text)}
.nav-group{margin:3px 0;border-radius:10px}
.nav-group>summary{list-style:none;cursor:pointer;padding:11px 12px;border-radius:10px;color:var(--muted);font-weight:600;user-select:none}
.nav-group>summary::-webkit-details-marker{display:none}
.nav-group>summary::after{content:"＋";float:right;color:var(--muted);font-size:12px}
.nav-group[open]>summary::after{content:"－"}
.nav-group.active>summary,.nav-group>summary:hover{background:var(--panel2);color:var(--text)}
.nav-group-items{display:grid;gap:3px;padding:3px 0 4px 10px}
.nav-group-items button{font-size:13px;padding:9px 10px}
.nav button:focus-visible,.nav-group>summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.content{display:grid;gap:16px}.panel{padding:20px}.panel h2{margin:0 0 12px;font-size:18px}.muted{color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.stat{background:var(--panel2);padding:15px;border-radius:13px}.stat b{display:block;font-size:25px}.stat span{color:var(--muted);font-size:13px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.actions{display:flex;gap:8px;flex-wrap:wrap}button,.btn{cursor:pointer;border:1px solid #60738e;background:#293a50;color:var(--text);padding:9px 13px;border-radius:10px;font:inherit}button.primary{background:#b4d0ff;color:#17243a;border-color:#b4d0ff;font-weight:650}button.danger{border-color:#8d535a;color:#ffc0c0;background:#482a34}button:disabled{opacity:.5;cursor:not-allowed}input,select{width:100%;background:#111a27;color:var(--text);border:1px solid #52647d;border-radius:10px;padding:11px;font:inherit}label{display:grid;gap:6px;color:var(--muted);font-size:13px}.form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.form .wide{grid-column:1/-1}.checks{display:flex;gap:18px;flex-wrap:wrap}.checks label{display:flex;align-items:center;gap:7px}.checks input{width:auto}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;min-width:620px}th,td{text-align:left;padding:11px 9px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-size:12px;font-weight:600}.pill{display:inline-block;padding:3px 8px;border-radius:20px;background:#35445a;color:#dce8f7;font-size:12px}.pill.ok{background:#1d4b3b;color:var(--ok)}.pill.bad{background:#512e38;color:var(--danger)}.notice{padding:12px 14px;border:1px solid var(--line);border-radius:12px;color:var(--muted)}.error{color:var(--danger)}.success{color:var(--ok)}.hidden{display:none!important}.code{font:700 22px ui-monospace,monospace;letter-spacing:.08em;overflow-wrap:anywhere;background:#101a29;padding:16px;border-radius:12px}.auth{max-width:460px;margin:9vh auto;padding:26px}.auth h1{margin-top:0}.auth form{display:grid;gap:14px}.foot{color:var(--muted);font-size:12px;margin-top:18px}
.barrow{display:grid;grid-template-columns:minmax(110px,180px) 1fr 54px;gap:10px;align-items:center;margin:8px 0}.bartrack{height:12px;border-radius:8px;background:#101a29;overflow:hidden}.barfill{height:100%;background:linear-gradient(90deg,#7ea8e8,#9bc4ff)}.timeline-item{border-left:2px solid #526c91;padding:3px 0 16px 16px;margin:10px 0 10px 8px}.timeline-item time{font-size:12px;color:var(--muted)}.timeline-item h3{margin:4px 0;font-size:15px}.detail-block{padding:10px;border:1px solid var(--line);border-radius:10px;margin:8px 0;overflow-wrap:anywhere}.detail-block pre{white-space:pre-wrap;overflow-wrap:anywhere}.small{font-size:12px;color:var(--muted)}.page textarea{max-width:100%}.nav{max-height:calc(100vh - 32px);overflow:auto}@media(max-width:760px){.layout{grid-template-columns:1fr}.nav{position:static;display:flex;flex-wrap:wrap;overflow:visible}.nav button{white-space:nowrap;width:auto}.nav-group{flex:0 0 auto}.grid{grid-template-columns:1fr}.form{grid-template-columns:1fr}.top{align-items:flex-start}.title{font-size:21px}}

/* 2026 visual refresh */
.model-selection{border-color:#514078;background:linear-gradient(145deg,#19172d,#111827)}
.model-selection .panel h2:before{background:linear-gradient(#c29bff,#8f83ff)}
.model-selection .model-selection-accent{color:#c9b4ff}
:root{color-scheme:dark;--bg:#080d18;--panel:#111a2b;--panel2:#17243a;--line:#273852;--text:#edf4ff;--muted:#91a4bf;--accent:#83c9ff;--danger:#ff8f9b;--ok:#6ee7b7;--glow:#6c8cff}
html{scroll-behavior:smooth}body{min-height:100vh;background:radial-gradient(900px 520px at 12% -8%,#203d68 0%,transparent 65%),radial-gradient(700px 420px at 92% 5%,#30275c 0%,transparent 62%),#080d18;letter-spacing:.01em}
main{max-width:1500px;padding:34px clamp(16px,3vw,44px) 72px}
.top{padding:20px 24px;margin-bottom:22px;border:1px solid #263955;border-radius:22px;background:linear-gradient(120deg,#121f34eF,#151b30eF);box-shadow:0 18px 70px #0005;backdrop-filter:blur(18px)}
.mark{width:52px;height:52px;border-radius:17px;background:linear-gradient(145deg,#8be0ff,#8f9cff 60%,#c29bff);box-shadow:0 8px 30px #7b9dff45;color:#091426}
.title{font-size:clamp(22px,2vw,29px);letter-spacing:-.035em}.eyebrow{font-weight:750;letter-spacing:.16em;color:#9edcff}
.layout{grid-template-columns:238px minmax(0,1fr);gap:22px;align-items:start}
.nav,.panel,.auth{background:linear-gradient(155deg,#141f32f5,#101827f5);border:1px solid #2a3c58;border-radius:20px;box-shadow:0 18px 60px #0004}
.nav{padding:13px;top:18px}.nav button{padding:12px 13px;border-radius:12px;font-weight:550;transition:background .18s,color .18s,transform .18s}
.nav button.active,.nav button:hover{background:linear-gradient(100deg,#24446a,#273457);color:#fff;box-shadow:inset 0 0 0 1px #5779a3}
.nav-group>summary{padding:12px 13px;border-radius:12px}.nav-group.active>summary{color:#d9eaff}
.content{gap:20px}.panel{padding:clamp(18px,2vw,26px);background:linear-gradient(150deg,#141f32f5,#101827f5);transition:border-color .2s}.panel:hover{border-color:#3b5275}
.panel h2{font-size:18px;letter-spacing:-.02em}.panel h2:before{content:"";display:inline-block;width:4px;height:17px;margin:0 10px -3px 0;border-radius:5px;background:linear-gradient(#7bdcff,#9c9bff)}
.grid{gap:14px}.stat{position:relative;overflow:hidden;padding:19px;border:1px solid #2a3d59;border-radius:16px;background:linear-gradient(145deg,#1a2a42,#152136);box-shadow:inset 0 1px #ffffff08}
.stat:after{content:"";position:absolute;width:110px;height:110px;right:-55px;top:-65px;border-radius:50%;background:#77baff12;filter:blur(2px)}
.stat b{font-size:clamp(23px,2.2vw,30px);letter-spacing:-.04em;font-variant-numeric:tabular-nums}.stat span{font-size:12px;letter-spacing:.035em}
button,.btn{border:1px solid #3a5274;background:#1c2d47;border-radius:11px;padding:10px 15px;transition:transform .16s,border-color .16s,background .16s}
button:hover:not(:disabled){transform:translateY(-1px);border-color:#7bbdff;background:#294365}
button.primary{background:linear-gradient(115deg,#85d9ff,#a6b5ff);border:0;color:#091426;box-shadow:0 7px 22px #76baff30}
button.primary:hover:not(:disabled){background:linear-gradient(115deg,#a0e5ff,#bac5ff)}
button.danger{background:#3b202d;border-color:#754253;color:#ffb9c3}
input,select{background:#0c1524;border-color:#344a68;border-radius:11px;padding:12px 13px;outline:none;transition:border-color .16s,box-shadow .16s}
input:focus,select:focus{border-color:#80caff;box-shadow:0 0 0 3px #65baff1c}
label{color:#a8bad2;font-weight:550}.muted{color:#91a4bf}.notice{background:#15243a;border-color:#304968;border-radius:14px;line-height:1.7}
.pill{background:#263a56;border:1px solid #3a5274;border-radius:99px;padding:4px 10px;font-weight:650}.pill.ok{background:#123c35;border-color:#236c5d;color:#83f0c4}.pill.bad{background:#482632;border-color:#844453;color:#ffb2bd}
table{border-collapse:separate;border-spacing:0;min-width:640px}th{background:#152238;color:#9fb2cc;font-size:11px;letter-spacing:.08em;text-transform:uppercase}th:first-child{border-radius:9px 0 0 0}th:last-child{border-radius:0 9px 0 0}td{border-bottom:1px solid #263750}tbody tr:hover td{background:#ffffff05}
.auth{max-width:500px;margin:10vh auto;padding:34px}.auth form{gap:16px}
.foot{padding-top:8px;color:#7085a2}
.chart-panel{overflow:hidden}.chart-toolbar{display:flex;gap:7px;flex-wrap:wrap}.chart-toolbar button{padding:7px 12px;font-size:12px}.chart-toolbar button.active{background:#31517a;border-color:#80caff;color:#fff}
.chart-wrap{position:relative;width:100%;min-height:270px;margin-top:14px;padding:16px 12px 8px;border:1px solid #34415d;border-radius:16px;background:linear-gradient(180deg,#171e31,#121a2b);box-shadow:inset 0 1px #ffffff08}
/* Model-center dashboard: cost estimate spans the left column; three compact charts stack on the right. */
#page-model .model-chart-grid{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);grid-template-rows:repeat(3,minmax(190px,auto));gap:14px;align-items:stretch}
#page-model .model-chart-grid>.chart-panel{min-width:0;min-height:0;margin:0}
#page-model .model-chart-grid>.chart-panel:first-child{grid-column:1;grid-row:1 / span 3}
#page-model .model-chart-grid>.chart-panel:not(:first-child){grid-column:2}
#page-model .model-chart-grid .chart-wrap{width:100%;min-width:0;max-width:none;min-height:170px}
#page-model .model-chart-grid .chart-empty{min-height:140px}.chart-panel .stat{background:linear-gradient(145deg,#20263b,#191f33);border-color:#343b58}.chart-panel .stat b{font-size:clamp(25px,2.5vw,34px)}.chart-panel .chart-wrap svg{overflow:visible}.chart-panel .chart-legend{gap:22px;padding:0 5px}.chart-panel .chart-empty{min-height:230px}.chart-toolbar{align-items:center}.chart-toolbar button{border-radius:999px}.chart-toolbar button.active{background:linear-gradient(120deg,#49366f,#3b477c);border-color:#a88cff;color:#f6f0ff;box-shadow:0 4px 16px #8060cf22}
.chart-wrap svg{display:block;width:100%;height:auto;overflow:visible}.chart-legend{display:flex;gap:18px;flex-wrap:wrap;margin:12px 4px 0;color:#a7bad2;font-size:12px}.legend-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px}
.chart-empty{display:grid;place-items:center;min-height:210px;color:#8ea2bf;text-align:center}
.breakdown-list{display:grid;gap:13px;margin-top:16px}.breakdown-item{display:grid;grid-template-columns:minmax(110px,190px) 1fr auto;gap:12px;align-items:center;font-size:13px}.breakdown-track{height:9px;border-radius:99px;background:#0b1422;overflow:hidden}.breakdown-fill{height:100%;border-radius:99px;background:linear-gradient(90deg,#72d7ff,#9a9bff,#c19cff)}
.model-hero{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;flex-wrap:wrap}.model-hero-copy{max-width:720px}.model-hero-tag{display:inline-flex;align-items:center;gap:7px;padding:6px 11px;border:1px solid #365b78;border-radius:99px;background:#102b40;color:#a7e3ff;font-size:12px;font-weight:700}
@media(max-width:900px){.layout{grid-template-columns:1fr}.nav{position:static;max-height:none;display:flex;flex-wrap:wrap;gap:4px}.nav button{width:auto}.nav-group{flex:0 0 auto}.nav-group-items{display:flex;flex-wrap:wrap}.top{padding:16px 18px}}
@media(max-width:900px){#page-model .model-chart-grid{grid-template-columns:minmax(0,1fr);grid-template-rows:none}#page-model .model-chart-grid>.chart-panel:first-child,#page-model .model-chart-grid>.chart-panel:not(:first-child){grid-column:1;grid-row:auto}#page-model .model-chart-grid .chart-wrap{min-height:200px}}
@media(max-width:600px){main{padding:14px 12px 48px}.top{align-items:flex-start}.top .brand{gap:10px}.mark{width:43px;height:43px}.nav{padding:8px}.nav button,.nav-group>summary{padding:9px 10px;font-size:13px}.panel{padding:16px;border-radius:16px}.form{grid-template-columns:1fr}.breakdown-item{grid-template-columns:1fr auto}.breakdown-track{grid-column:1/-1;grid-row:2}.chart-wrap{min-height:180px}}



/* Omnix dark-violet system — single authoritative management-center theme. */
:root{
  color-scheme:dark;
  --bg:#090713;
  --panel:#171326;
  --panel2:#211a35;
  --line:#40345d;
  --text:#f2edff;
  --muted:#b6a9ce;
  --accent:#b99aff;
  --danger:#ff9aaa;
  --ok:#83e0b5;
  --glow:#9c79e8;
}
html,body{
  background:#090713!important;
  color:#f2edff!important;
}
body{
  background:
    radial-gradient(ellipse at 12% -8%,#30204f 0,transparent 52%),
    radial-gradient(ellipse at 92% 4%,#251a43 0,transparent 48%),
    #090713!important;
}
.top{
  background:linear-gradient(120deg,#1c1730f5,#171326f5)!important;
  border-color:#493967!important;
  box-shadow:0 14px 42px #0007!important;
}
.mark{
  background:linear-gradient(145deg,#d2b8ff,#a987ed 60%,#805bd0)!important;
  color:#170f27!important;
  box-shadow:0 7px 24px #9c79e84a!important;
}
.eyebrow{color:#c4a8ff!important}
.title,.panel h2,.panel h3,.panel h4{color:#f2edff!important}
.sub,.muted,.small,.foot{color:#b6a9ce!important}
.nav,.panel,.auth{
  color:#f2edff!important;
  background:linear-gradient(155deg,#1c1730f7,#151124f7)!important;
  border-color:#40345d!important;
  box-shadow:0 12px 38px #0005!important;
}
.nav button{color:#b6a9ce!important}
.nav button.active,.nav button:hover,
.nav-group.active>summary,.nav-group>summary:hover{
  color:#fff!important;
  background:linear-gradient(100deg,#49336f,#342951)!important;
  box-shadow:inset 0 0 0 1px #7659a8!important;
}
.nav-group>summary,.nav-group>summary::after{color:#b6a9ce!important}
.panel{color:#f2edff!important}
.panel h2:before{background:linear-gradient(#d0b5ff,#8f70df)!important}
.stat,.detail-block,.code{
  color:#f2edff!important;
  background:linear-gradient(145deg,#29203f,#1d1730)!important;
  border:1px solid #493967!important;
  box-shadow:inset 0 1px #ffffff0d,0 8px 22px #0003!important;
}
.stat b,.stat strong{color:#fff!important}
.stat span,.detail-block .muted{color:#b6a9ce!important}
button,.btn{
  color:#e9ddff!important;
  background:#2b2142!important;
  border-color:#594477!important;
}
button:hover:not(:disabled),.btn:hover{
  color:#fff!important;
  background:#3a2b58!important;
  border-color:#a98be8!important;
}
button.primary{
  color:#1a1029!important;
  background:linear-gradient(120deg,#d0b5ff,#a98be8)!important;
  border-color:#b99aff!important;
  box-shadow:0 6px 20px #9c79e83b!important;
}
button.primary:hover:not(:disabled){
  background:linear-gradient(120deg,#decaff,#b99aff)!important;
}
button.danger{
  color:#ffc0cb!important;
  background:#482333!important;
  border-color:#865064!important;
}
button:disabled{opacity:.48}
input,select,.page textarea{
  color:#f2edff!important;
  background:#100c1d!important;
  border-color:#51416e!important;
}
input::placeholder,.page textarea::placeholder{color:#8f82a8!important}
input:focus,select:focus,.page textarea:focus{
  border-color:#b99aff!important;
  box-shadow:0 0 0 3px #b99aff30!important;
  outline:none;
}
label{color:#c0b3d7!important}
th{color:#c4b5df!important;background:#29203f!important}
td{color:#e3d9f3!important;border-color:#40345d!important}
tbody tr:hover td{background:#ffffff0a!important}
.pill{
  color:#e8dcff!important;
  background:#302447!important;
  border-color:#594477!important;
}
.pill.ok{color:#9bf0c8!important;background:#173c34!important;border-color:#286b58!important}
.pill.bad{color:#ffb8c4!important;background:#482333!important;border-color:#865064!important}
.notice{
  color:#d1c5e5!important;
  background:linear-gradient(145deg,#211a35,#191429)!important;
  border-color:#493967!important;
}
.error{color:#ff9aaa!important}
.success{color:#83e0b5!important}
.code{color:#e4d8fa!important}
.barrow .bartrack,.breakdown-track{background:#100c1d!important}
.barrow .barfill,.breakdown-fill{background:linear-gradient(90deg,#8d70d1,#b99aff,#d0b5ff)!important}
.timeline-item{border-color:#8f70df!important}
.timeline-item time{color:#a99bbf!important}
.detail-block{border-color:#493967!important}
.model-selection{
  color:#f2edff!important;
  background:linear-gradient(145deg,#211a38,#171326)!important;
  border-color:#594477!important;
}
.model-selection .model-selection-accent{color:#c4a8ff!important}
.model-hero-tag{
  color:#e2d3ff!important;
  background:#302447!important;
  border-color:#594477!important;
}
.chart-wrap{
  color:#e3d9f3!important;
  background:linear-gradient(180deg,#211a35,#171326)!important;
  border-color:#493967!important;
  box-shadow:inset 0 1px #ffffff0d!important;
}
.chart-legend,.chart-empty{color:#b6a9ce!important}
.chart-toolbar button{
  color:#d8c9ef!important;
  background:#302447!important;
  border-color:#594477!important;
}
.chart-toolbar button.active{
  color:#fff!important;
  background:linear-gradient(120deg,#7656ad,#59458e)!important;
  border-color:#b99aff!important;
}
.chart-panel .stat{
  color:#f2edff!important;
  background:linear-gradient(145deg,#29203f,#1d1730)!important;
  border-color:#493967!important;
}
.chart-panel .stat b,.chart-panel .stat strong{color:#fff!important}
.chart-panel .stat span{color:#b6a9ce!important}
.chart-panel .chart-wrap{
  background:linear-gradient(180deg,#211a35,#171326)!important;
  border-color:#493967!important;
}
.chart-panel .chart-wrap svg text{
  fill:#b6a9ce!important;
  color:#b6a9ce!important;
}
.chart-panel .chart-wrap svg line,
.chart-panel .chart-wrap svg .grid-line{
  stroke:#493967!important;
}
.chart-panel .chart-wrap svg path,
.chart-panel .chart-wrap svg polyline{
  vector-effect:non-scaling-stroke;
}
#page-model .model-chart-grid>.chart-panel{
  color:#f2edff!important;
  background:linear-gradient(155deg,#1c1730f7,#151124f7)!important;
  border:1px solid #493967!important;
  box-shadow:0 12px 38px #0005!important;
}
#page-model .model-chart-grid>.chart-panel h2,
#page-model .model-chart-grid>.chart-panel h3,
#page-model .model-chart-grid>.chart-panel h2 *,
#page-model .model-chart-grid>.chart-panel h3 *{
  color:#f2edff!important;
  -webkit-text-fill-color:#f2edff!important;
  opacity:1!important;
  text-shadow:none!important;
}
#page-model .model-chart-grid>.chart-panel .small,
#page-model .model-chart-grid>.chart-panel .muted,
#page-model .model-chart-grid>.chart-panel .chart-legend,
#page-model .model-chart-grid>.chart-panel .stat span{
  color:#b6a9ce!important;
  -webkit-text-fill-color:#b6a9ce!important;
  opacity:1!important;
}
#page-model .model-chart-grid>.chart-panel .stat{
  color:#f2edff!important;
  background:linear-gradient(145deg,#29203f,#1d1730)!important;
  border-color:#493967!important;
}
#page-model .model-chart-grid>.chart-panel .stat b,
#page-model .model-chart-grid>.chart-panel .stat strong{
  color:#fff!important;
  -webkit-text-fill-color:#fff!important;
}
#page-model .model-chart-grid .chart-wrap{
  color:#e3d9f3!important;
  background:linear-gradient(180deg,#211a35,#171326)!important;
  border-color:#493967!important;
}
#page-model .model-chart-grid .chart-wrap svg text{
  fill:#b6a9ce!important;
  color:#b6a9ce!important;
}
#page-model .model-chart-grid .chart-wrap svg line{stroke:#493967!important}
#page-model .model-chart-grid .chart-empty{color:#b6a9ce!important}
#page-model .model-chart-grid .breakdown-track{background:#100c1d!important}
#page-model .model-chart-grid .breakdown-fill{background:linear-gradient(90deg,#8d70d1,#b99aff,#d0b5ff)!important}
#page-model .model-chart-grid table th{background:#29203f!important;color:#c4b5df!important}
#page-model .model-chart-grid table td{color:#e3d9f3!important;border-color:#40345d!important}
#page-model .model-chart-grid tbody tr:hover td{background:#ffffff0a!important}
#page-model .model-chart-grid a{color:#c4a8ff!important}
#page-model .model-chart-grid .chart-toolbar button{
  color:#d8c9ef!important;background:#302447!important;border-color:#594477!important;
}
#page-model .model-chart-grid .chart-toolbar button.active{
  color:#fff!important;background:linear-gradient(120deg,#7656ad,#59458e)!important;border-color:#b99aff!important;
}
@media(prefers-color-scheme:light){
  :root{color-scheme:dark}
}
/* Final model dashboard chart readability pass: give all three right-column charts real plotting space. */
#page-model .model-chart-grid{
  grid-template-rows:repeat(3,minmax(330px,auto));
  gap:16px;
}
#page-model .model-chart-grid>.chart-panel:not(:first-child){
  min-height:330px;
  padding:22px;
}
#page-model .model-chart-grid>.chart-panel:not(:first-child) .chart-wrap{
  min-height:250px;
  padding:18px 14px 12px;
}
#page-model .model-chart-grid>.chart-panel:not(:first-child) .chart-wrap svg{
  width:100%;
  height:auto;
  min-height:0;
}
#page-model .model-chart-grid>.chart-panel:not(:first-child) .chart-legend{
  margin-top:16px;
  gap:24px;
  font-size:13px;
}
#page-model .model-chart-grid .breakdown-list{gap:18px;margin-top:22px}
#page-model .model-chart-grid .breakdown-item{gap:14px;font-size:14px}
#page-model .model-chart-grid .breakdown-track{height:12px}
@media(max-width:900px){
  #page-model .model-chart-grid{grid-template-rows:none;gap:14px}
  #page-model .model-chart-grid>.chart-panel:not(:first-child){min-height:290px}
  #page-model .model-chart-grid>.chart-panel:not(:first-child) .chart-wrap{min-height:220px}
}
@media(max-width:600px){
  #page-model .model-chart-grid>.chart-panel:not(:first-child){min-height:260px;padding:16px}
  #page-model .model-chart-grid>.chart-panel:not(:first-child) .chart-wrap{min-height:190px;padding:12px 8px 8px}
}


/* Model-center chart typography: enforce readable foreground contrast on lavender panels. */
#page-model .model-chart-grid>.chart-panel h2,
#page-model .model-chart-grid>.chart-panel h3,
#page-model .model-chart-grid>.chart-panel h2 *,
#page-model .model-chart-grid>.chart-panel h3 *{
  color:#29243a!important;
  -webkit-text-fill-color:#29243a!important;
  opacity:1!important;
  text-shadow:none!important;
}
#page-model .model-chart-grid>.chart-panel .stat,
#page-model .model-chart-grid>.chart-panel .stat b,
#page-model .model-chart-grid>.chart-panel .stat strong{
  color:#302744!important;
  -webkit-text-fill-color:#302744!important;
  opacity:1!important;
  text-shadow:none!important;
}
#page-model .model-chart-grid>.chart-panel .stat span,
#page-model .model-chart-grid>.chart-panel .small,
#page-model .model-chart-grid>.chart-panel .muted,
#page-model .model-chart-grid>.chart-panel .chart-legend{
  color:#625875!important;
  -webkit-text-fill-color:#625875!important;
  opacity:1!important;
}

#page-model .model-chart-grid>.chart-panel h2{font-size:20px}
#page-model .model-chart-grid .chart-wrap svg text{font-size:16px!important}
#page-model .model-chart-grid .chart-legend{font-size:15px!important;gap:22px}
#page-model .model-chart-grid .breakdown-item{font-size:16px!important;gap:14px}
#page-model .model-chart-grid .chart-empty{font-size:15px}
#page-model .model-chart-grid .chart-toolbar button{font-size:14px;padding:8px 13px}
@media(max-width:600px){
  #page-model .model-chart-grid .chart-wrap svg text{font-size:15px!important}
  #page-model .model-chart-grid .chart-legend{font-size:14px!important}
  #page-model .model-chart-grid .breakdown-item{font-size:15px!important}
}
</style></head>
<body><div id="auth" class="auth"><div class="brand"><div class="mark">桂</div><div><div class="eyebrow">CORE CONTROL PLANE</div><h1 class="title">桂芬儿 Core 管理中心</h1></div></div><p id="authHint" class="muted">正在检查管理入口……</p><form id="authForm" class="hidden"><label id="passwordLabel">管理员密码<input id="password" type="password" minlength="12" maxlength="256" autocomplete="current-password" required></label><label id="confirmLabel" class="hidden">再次输入密码<input id="confirm" type="password" minlength="12" maxlength="256" autocomplete="new-password"></label><button class="primary" id="authSubmit">登录</button></form><p id="authError" class="error"></p><p class="foot">仅限局域网访问。管理员会话在 Core 重启后自动失效。</p></div>
<main id="app" class="hidden"><header class="top"><div class="brand"><div class="mark">桂</div><div><div class="eyebrow">CORE CONTROL PLANE</div><h1 class="title">桂芬儿 Core 管理中心</h1><p class="sub">身份、记忆、设备权限与成长管理</p></div></div><button id="logout">退出管理</button></header>
<div class="layout"><nav class="nav" aria-label="Core 管理导航"><button class="active" data-page="overview">总览</button><button data-page="devices">设备与配对</button><button data-page="identity">人格管理</button><button data-page="memory">记忆管理</button><details class="nav-group" id="growthNavGroup"><summary>成长管理</summary><div class="nav-group-items"><button data-page="analytics">成长数据</button><button data-page="timeline">成长时间线</button><button data-page="growth">成长事件</button></div></details><button data-page="events">审计记录</button><button data-page="model">模型中心</button></nav><section class="content">
<div id="page-overview" class="page"><div class="panel"><div class="row"><h2>Core 运行状态</h2><button id="refresh">刷新</button></div><div class="grid"><div class="stat"><b id="health">—</b><span>服务状态</span></div><div class="stat"><b id="principalCount">—</b><span>Principal</span></div><div class="stat"><b id="deviceCount">—</b><span>设备总数</span></div></div><p id="healthDetail" class="muted">管理界面不会自动激活人格或创建记忆。</p></div><div class="panel"><h2>管理原则</h2><div class="notice">Core 是设备身份、权限、配对和审计的唯一权威。Satellite 只负责终端配对与交互，不拥有 Core 管理权限。</div><p class="muted">此管理中心统一管理身份、记忆、成长、设备与审计。打开页面不会自动激活人格、写入记忆、调用模型或执行工具。</p></div></div>
<div id="page-devices" class="page hidden"><div class="panel"><div class="row"><h2>主体与设备</h2><button id="reloadDevices">刷新列表</button></div><div class="form"><label>选择 Principal<select id="principal"></select></label><label>新增 Principal<button id="createPrincipal" type="button">创建主体</button></label></div><div id="principalMeta" class="muted"></div><div class="table-wrap"><table><thead><tr><th>设备</th><th>状态</th><th>权限</th><th>最近活动</th><th>操作</th></tr></thead><tbody id="deviceRows"><tr><td colspan="5" class="muted">加载中……</td></tr></tbody></table></div></div>
<div class="panel"><h2>生成一次性配对码</h2><p class="muted">在 Core 管理中心指定设备名称和权限；Satellite 页面只需输入配对码。配对码有效期 5 分钟、只能使用一次，生成后仅显示一次。</p><form id="pairForm" class="form"><label>设备名称<input id="deviceName" maxlength="80" required placeholder="例如：书房电脑"></label><div><span class="muted">授权范围</span><div class="checks"><label><input type="checkbox" checked disabled> 对话读取</label><label><input type="checkbox" checked disabled> 对话发送</label></div><div class="checks"><label><input id="memoryRead" type="checkbox"> 记忆读取</label><label><input id="memoryWrite" type="checkbox"> 记忆写入</label><label><input id="memoryDeleteScope" type="checkbox"> 记忆删除</label></div></div><div class="wide"><button class="primary" type="submit">生成配对码</button></div></form><div id="pairResult" class="hidden"><p class="success">配对码已生成。请立即复制到目标 Satellite，不要发送到聊天或写入日志。</p><div id="pairCode" class="code"></div><p id="pairExpiry" class="muted"></p><button id="copyCode">复制配对码</button></div></div></div>

<div id="page-identity" class="page hidden">
  <div class="panel"><div class="row"><h2>Identity 人格版本</h2><button id="reloadIdentity">刷新</button></div><p class="muted">每个版本创建后不可修改。编辑只会产生新草稿；审核、激活和回滚均需核对 SHA-256 并输入确认语句。V3 不会被原位修改。</p><div id="identityCurrent" class="notice">读取中……</div><div class="table-wrap"><table><thead><tr><th>版本</th><th>状态</th><th>变更摘要</th><th>创建时间</th><th>操作</th></tr></thead><tbody id="identityRows"></tbody></table></div></div>
  <div class="panel"><h2>人格版本详情</h2><div id="identityDetail" class="muted">请选择一个版本。</div><pre id="identityDocument" class="notice" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:480px;overflow:auto"></pre><div class="actions"><button id="identityReview">提交审核</button><button id="identityActivate" class="primary">明确激活此版本</button><button id="identityRollback">从此版本创建回滚草稿</button></div><div class="form" style="margin-top:16px"><label>比较起始版本<select id="identityDiffFrom"></select></label><label>比较目标版本<select id="identityDiffTo"></select></label><div class="wide"><button id="identityCompare">比较人格差异</button></div></div><pre id="identityDiffResult" class="notice" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto"></pre></div>
  <div class="panel"><h2>创建新人格草稿</h2><form id="identityDraftForm" class="form"><label class="wide">变更摘要<input id="identitySummary" maxlength="1000" required placeholder="说明本次人格调整的原因"></label><label class="wide">人格文档 JSON<textarea id="identityDraftDocument" rows="12" style="width:100%;background:#111a27;color:var(--text);border:1px solid #52647d;border-radius:10px;padding:11px;font:13px ui-monospace,monospace"></textarea></label><div class="wide"><button class="primary" type="submit">创建不可变新版本草稿</button></div></form><p id="identityDraftResult" class="muted"></p></div>
</div>
<div id="page-memory" class="page hidden">
  <div class="panel"><div class="row"><h2>Memory 记忆列表</h2><button id="reloadMemories">刷新</button></div><div class="form"><label>Principal<select id="memoryPrincipal"></select></label><label>状态<select id="memoryStatus"><option value="">全部</option><option>proposed</option><option>active</option><option>superseded</option><option>retracted</option></select></label></div><div class="table-wrap"><table><thead><tr><th>类型</th><th>状态</th><th>当前内容</th><th>更新时间</th><th>详情</th></tr></thead><tbody id="memoryRows"></tbody></table></div></div>
  <div class="panel"><div class="row"><h2>记忆详情：来源、版本与删除审计</h2><button id="memoryDelete" class="danger" disabled>删除记忆</button></div><div id="memoryDetail" class="muted">请选择一条记忆。</div><div class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr))"><div><h3>来源记录</h3><div id="memorySources"></div></div><div><h3>版本历史</h3><div id="memoryVersions"></div></div></div><h3>记忆事件</h3><div id="memoryEvents"></div><h3>删除账本审计</h3><div id="memoryDeletionAudit"></div></div>
</div>
<div id="page-analytics" class="page hidden">
  <div class="panel"><div class="row"><h2>成长数据中心</h2><button id="reloadAnalytics">刷新数据</button></div><label style="max-width:360px">统计范围 Principal<select id="analyticsPrincipal"><option value="">全部主体</option></select></label><p class="notice">只展示 Core 已持久化记录的数量、分布和用量，不计算人格分数、成长分数或主观排名。</p><div id="analyticsSummary" class="grid"></div></div>
  <div class="panel"><h2>人格版本分布</h2><div id="chartIdentity"></div></div><div class="panel"><h2>记忆状态与类型</h2><div id="chartMemory"></div></div><div class="panel"><h2>记忆来源及核实状态</h2><div id="chartSources"></div></div><div class="panel"><h2>成长事件及证据状态</h2><div id="chartGrowth"></div></div><div class="panel"><h2>对话、模型调用与设备</h2><div id="chartUsage"></div><div id="analyticsLedger" class="notice"></div></div>
</div>
<div id="page-timeline" class="page hidden">
  <div class="panel"><div class="row"><h2>统一成长时间线</h2><button id="reloadTimeline">刷新</button></div><label style="max-width:360px">Principal<select id="timelinePrincipal"><option value="">全部主体</option></select></label><div id="timelineRows"></div></div>
</div>
<div id="page-growth" class="page hidden">
  <div class="panel"><h2>登记桂芬儿自身经历与偏好</h2><p class="muted">事件记录者与事件主体分开：这里登记的是桂芬儿自身的经历、兴趣、偏好或观点变化。初始均为未核实，只有 Core 能核对的真实记录或用户明确确认后才会标记。</p><form id="growthForm" class="form">
    <label>Principal<select id="growthPrincipal"></select></label><label>事件类型<select id="growthType"><option value="experience_recorded">经历记录</option><option value="preference_formed">形成偏好</option><option value="preference_changed">偏好变化</option><option value="viewpoint_changed">观点修正</option><option value="interest_explored">兴趣探索</option><option value="activity_completed">活动完成</option></select></label>
    <label>主题<input id="growthSubject" maxlength="200" required placeholder="例如：对开源硬件的兴趣"></label><label>发生时间<input id="growthOccurredAt" type="datetime-local" required></label>
    <label class="wide">事件说明<textarea id="growthSummary" rows="3" maxlength="2000" required style="width:100%;background:#111a27;color:var(--text);border:1px solid #52647d;border-radius:10px;padding:11px"></textarea></label>
    <label>证据类型<select id="growthEvidenceKind"><option value="dialogue_message">Core 对话消息 ID</option><option value="model_invocation">Core 模型调用 ID</option><option value="device_event">Core 设备事件 ID</option><option value="external_record">外部记录（需 HTTPS 链接）</option><option value="user_confirmation">用户明确确认</option></select></label>
    <label>证据引用<input id="growthEvidenceRef" maxlength="2048" required placeholder="真实记录 ID 或证据说明"></label>
    <label class="wide">证据链接 / 定位（外部记录必填）<input id="growthEvidenceLocator" maxlength="2048" placeholder="https://..."></label>
    <div class="wide"><button class="primary" type="submit">登记为待核实事件</button></div></form><p id="growthResult" class="muted"></p></div>
  <div class="panel"><div class="row"><h2>成长事件与证据核实</h2><button id="reloadGrowth">刷新</button></div><div id="growthRows"></div></div>
</div>
<div id="page-events" class="page hidden"><div class="panel"><div class="row"><h2>最近管理事件</h2><button id="reloadEvents">刷新</button></div><div class="table-wrap"><table><thead><tr><th>时间</th><th>事件</th><th>主体</th><th>设备</th><th>操作者</th><th>原因</th></tr></thead><tbody id="eventRows"><tr><td colspan="6" class="muted">加载中……</td></tr></tbody></table></div></div></div>
<div id="page-model" class="page hidden">
  <div class="panel model-selection">
    <div class="row"><h2>供应商与模型</h2><span id="modelSelectionState" class="pill">读取中</span></div>
    <p class="muted">在这里选择 Core 实际使用的供应商和模型。切换只影响后续新请求，不会改变正在执行的请求；Satellite 不能自行覆盖选择。</p>
    <div class="form">
      <label>供应商<select id="modelProvider"><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option><option value="gemini">Google Gemini</option></select></label>
      <label>默认模型<select id="modelSelection"><option value="">正在读取模型目录……</option></select></label>
      <div id="modelSelectionDetails" class="notice wide">模型能力与上下文信息将在目录加载后显示。</div>
      <div class="actions wide"><button id="saveModelSelection" class="primary" type="button" disabled>保存并立即切换</button><button id="resetModelSelection" type="button" disabled>恢复当前生效模型</button><button id="reloadModelProviders" type="button">刷新状态</button></div>
      <p id="modelSelectionMessage" class="wide muted" aria-live="polite"></p>
    </div>
    <div id="modelMasterKeyNotice" class="notice">正在检查凭据加密状态……</div>
    <div class="row"><h3 id="modelCredentialTitle">DeepSeek API Key</h3><span id="deepseekCredentialState" class="pill">检查中</span></div>
    <p id="deepseekCredentialMeta" class="muted">正在读取凭据状态……</p>
    <form id="modelCredentialForm" class="form">
      <label class="wide">API Key（仅在此处提交，保存后不会再次显示）
        <input id="modelApiKey" type="password" minlength="1" maxlength="4096" autocomplete="new-password" placeholder="粘贴供应商 API Key" required>
      </label>
      <p class="notice wide">密钥由 Core 服务端使用 AES-256-GCM 加密保存。浏览器不会保存或回显密钥；请求日志会对密钥字段脱敏。保存、替换或删除密钥都不会触发模型调用。</p>
      <div class="actions wide"><button id="saveModelCredential" class="primary" type="submit">加密保存 Key</button><button id="deleteModelCredential" class="danger" type="button" disabled>删除已保存 Key</button></div>
      <p id="modelCredentialMessage" class="wide muted" aria-live="polite"></p>
    </form>
    <p class="notice">当前可选：DeepSeek、OpenAI、Google Gemini 和局域网 Ollama。Ollama 无需 API Key；本地模型费用不按云端 Token 价格估算。OpenAI 与 Gemini 未纳入人民币硬预算估算。</p>
  </div>
  <div class="panel model-selection">
    <div class="row"><h2>DeepSeek 账户余额</h2><button id="refreshDeepseekBalance" type="button">刷新余额</button></div>
    <p class="muted"><a href="https://platform.deepseek.com/top_up" target="_blank" rel="noopener noreferrer">前往 DeepSeek 官方充值页面</a>（充值需在供应商网站完成，桂芬儿不会代扣款）</p>
    <p class="muted">通过 DeepSeek 官方只读余额接口查询。不会发起模型生成请求，不会因查询余额产生 Token 消费。</p>
    <div id="deepseekBalanceSummary" class="grid"><div class="notice">尚未查询余额。点击右上角按钮手动刷新。</div></div>
    <p id="deepseekBalanceMessage" class="muted" aria-live="polite">余额查询不会自动轮询。</p>
  </div>
  <div class="panel">
    <div class="row"><h2>真实 Token 用量</h2><button id="reloadModelUsage" type="button">刷新统计</button></div>
    <p class="muted">直接读取 Core 的模型调用账本，只读统计，不触发模型请求。统计范围按调用创建时间（UTC）筛选。</p>
    <div class="form">
      <label>开始日期（UTC）<input id="usageFrom" type="date"></label>
      <label>结束日期（UTC，含当天）<input id="usageTo" type="date"></label>
      <label>调用状态<select id="usageStatus"><option value="">全部状态</option><option value="completed">成功</option><option value="failed">失败</option><option value="indeterminate">结果不确定</option><option value="pending">处理中</option></select></label>
      <div class="actions" style="align-items:end"><button id="applyModelUsage" class="primary" type="button">应用筛选</button><button id="resetModelUsage" type="button">重置日期</button></div><div class="wide chart-toolbar" role="group" aria-label="快捷统计范围"><button type="button" data-usage-range="7">近 7 天</button><button type="button" data-usage-range="30" class="active">近 30 天</button><button type="button" data-usage-range="90">近 90 天</button></div>
    </div>
    <p id="modelUsageMessage" class="muted" aria-live="polite">正在读取真实用量……</p>
  </div>
  <div class="panel">
    <div class="row"><h2>用量概览</h2><span class="model-hero-tag">● 真实账本 · 只读统计</span></div>
    <div id="modelUsageSummary" class="grid"></div>
    <p id="modelUsageQuality" class="notice">未知值会单独统计，不会补零。</p>
  </div>
  <div class="panel">
    <div class="row"><h2>最近模型调用</h2><button id="reloadModelInvocations" type="button">刷新记录</button></div>
    <div id="modelInvocationHistory" class="table-wrap"><div class="chart-empty">等待调用记录</div></div>
    <div class="actions"><button id="previousModelInvocations" type="button" disabled>上一页</button><button id="nextModelInvocations" type="button" disabled>下一页</button><span id="modelInvocationPage" class="muted">第 1 页</span></div>
    <p class="muted">只显示调用元数据、Token、耗时、标准化错误码和估算费用；不展示对话内容、请求 ID、供应商响应 ID 或密钥。</p>
  </div>
  <div class="panel model-selection">
    <div class="row"><h2>预算与消费保护</h2><span id="modelBudgetMode" class="pill">读取中</span></div>
    <p class="muted">预算以 CNY 估算费用为准，按 UTC 自然日 / 月统计。默认是提醒模式；硬预算会在达到上限、存在未完成调用或费用数据不完整时阻止新的模型请求。</p>
    <div id="modelBudgetSummary" class="grid"><div class="notice">正在读取预算状态……</div></div>
    <div class="form">
      <label>每日预算（CNY）<input id="dailyModelBudget" type="number" min="0" step="0.01" placeholder="留空表示不限制"></label>
      <label>每月预算（CNY）<input id="monthlyModelBudget" type="number" min="0" step="0.01" placeholder="留空表示不限制"></label>
      <label class="wide"><input id="hardModelBudget" type="checkbox"> 启用硬预算拦截（达到上限后阻止新请求）</label>
      <div class="actions wide"><button id="saveModelBudget" class="primary" type="button">保存预算设置</button></div>
      <p id="modelBudgetMessage" class="wide muted" aria-live="polite"></p>
    </div>
    <p class="notice">硬预算使用估算上限判断。若有未定价模型、缺失 Token 或其他请求仍在执行，为避免超支，系统会暂时拒绝新请求。预算只阻止 Core 发起新的模型请求，无法预知下一次生成的 Token 数，因此单次请求仍可能跨过预算上限；也不能撤销已发送给供应商的请求或保证取消后不计费。</p>
  </div>
  <div class="panel model-selection">
    <div class="row"><h2>任务型模型路由</h2><span id="modelRoutingMode" class="pill">读取中</span></div>
    <p class="muted">默认关闭。启用后，Core 会在已核价的 DeepSeek Flash / Pro 之间按任务类型和复杂度选择模型；高复杂度任务启用 reasoning。DeepSeek 工具调用可路由，原生联网和其他供应商保持当前选择。预算守卫仍在请求发送前执行。</p>
    <div class="actions"><button id="toggleModelRouting" type="button" disabled>读取中</button><button id="reloadModelRouting" type="button">刷新路由状态</button></div>
    <p id="modelRoutingMessage" class="muted" aria-live="polite">正在读取自动路由状态……</p>
    <div class="table-wrap"><table><thead><tr><th>任务</th><th>复杂度</th><th>模型选择</th><th>模式 / 原因</th><th>预算门控</th><th>时间</th></tr></thead><tbody id="modelRoutingDecisions"><tr><td colspan="6" class="muted">读取中……</td></tr></tbody></table></div>
  </div>
  <div class="model-chart-grid">
    <div class="panel chart-panel model-selection">
      <div class="row"><h2>费用估算</h2><span class="model-hero-tag">● Core 估算 · 非官方账单</span></div>
      <div id="modelCostSummary" class="grid"><div class="notice">等待用量数据</div></div>
      <p id="modelCostQuality" class="notice">DeepSeek 官方余额接口不提供周期消费账单。这里仅按模型 Token 用量和官方公开单价估算，不代表供应商实际扣款；不包含 Search/Fetch、文件解析/OCR、TTS/ASR 等其他计费项目。</p>
      <p class="muted"><a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noopener noreferrer">查看 DeepSeek 官方模型价格</a></p>
      <div class="row"><h3>每日费用估算区间</h3><span class="small">CNY · 下限 / 上限</span></div>
      <div id="modelCostTrend" class="chart-wrap"><div class="chart-empty">等待真实调用记录</div></div>
      <div class="row"><h3>按供应商 / 模型估算</h3><span class="small">仅显示已支持价格目录的估算范围</span></div>
      <div id="modelCostBreakdown" class="table-wrap"><div class="chart-empty">等待真实调用记录</div></div>
    </div>
    <div class="panel chart-panel"><div class="row"><h2>Token 使用趋势</h2><span class="small">UTC · 按天聚合</span></div><div id="modelTokenTrend" class="chart-wrap"><div class="chart-empty">等待真实调用记录</div></div><div id="modelTokenLegend" class="chart-legend"></div></div>
    <div class="panel chart-panel"><div class="row"><h2>每日调用趋势</h2><span class="small">包含所有调用状态</span></div><div id="modelCallTrend" class="chart-wrap"><div class="chart-empty">等待真实调用记录</div></div></div>
    <div class="panel chart-panel"><div class="row"><h2>Provider / 模型调用分布</h2><span class="small">按真实调用次数</span></div><div id="modelProviderChart" class="breakdown-list"><p class="muted">等待真实调用记录</p></div></div>
  </div>
  <div class="panel">
    <h2>缓存与推理用量</h2>
    <div id="modelUsageDetails" class="grid"></div>
    <p class="muted">缓存命中和未命中是输入 Token 的组成部分，不能再次加到输入总量上。各字段只汇总供应商实际返回的值。</p>
  </div>
  <div class="panel">
    <h2>按日期汇总</h2>
    <div class="table-wrap"><table><thead><tr><th>日期（UTC）</th><th>调用</th><th>输入 Token</th><th>输出 Token</th><th>总 Token</th></tr></thead><tbody id="modelUsageDaily"><tr><td colspan="5" class="muted">加载中……</td></tr></tbody></table></div>
  </div>
  <div class="panel">
    <h2>Provider / 模型分布</h2>
    <div class="table-wrap"><table><thead><tr><th>Provider</th><th>模型</th><th>调用</th><th>输入 Token</th><th>输出 Token</th><th>总 Token</th></tr></thead><tbody id="modelUsageBreakdown"><tr><td colspan="6" class="muted">加载中……</td></tr></tbody></table></div>
  </div>
  <div class="panel">
    <h2>当前阶段说明</h2>
    <div class="notice">当前已支持 DeepSeek API Key 的 AES-256-GCM 加密保存，并在保存后更新当前运行时 Provider；Core 重启时使用数据库密文与 Master Key 恢复凭据。官方余额需手动刷新；真实 Token 用量与费用估算基于 Core 调用账本。</div>
  </div>
</div>
</section></div><p class="foot">桂芬儿 Core · 管理操作会写入审计记录 · 管理员会话仅保存在当前 Core 进程中</p></main>
<script>
const $=id=>document.getElementById(id);let setupRequired=false,authenticated=false,principals=[];
async function api(path,options={}){const response=await fetch('/admin/api'+path,{...options,credentials:'same-origin',cache:'no-store',headers:{'content-type':'application/json',...(options.headers||{})}});let data={};if(response.status!==204){try{data=await response.json()}catch{throw new Error('服务器返回了无法识别的响应')}}if(!response.ok)throw new Error(data.error||('HTTP '+response.status));return data}
function message(el,text,kind='error'){el.textContent=text;el.className=kind}
async function init(){try{const s=await api('/session');setupRequired=s.setupRequired;authenticated=s.authenticated;if(authenticated){$('auth').classList.add('hidden');$('app').classList.remove('hidden');await loadAll();return}$('authHint').textContent=setupRequired?'首次使用：请设置一个至少 12 位的管理员密码。':'请输入管理员密码登录。';$('authForm').classList.remove('hidden');$('confirmLabel').classList.toggle('hidden',!setupRequired);$('password').autocomplete=setupRequired?'new-password':'current-password';$('authSubmit').textContent=setupRequired?'创建管理员并进入':'登录';}catch(e){message($('authError'),e.message)}}
$('authForm').addEventListener('submit',async e=>{e.preventDefault();$('authSubmit').disabled=true;try{const password=$('password').value;if(setupRequired&&password!==$('confirm').value)throw new Error('两次输入的密码不一致');await api(setupRequired?'/setup':'/login',{method:'POST',body:JSON.stringify({password})});$('password').value='';$('confirm').value='';await init()}catch(e){message($('authError'),e.message)}finally{$('authSubmit').disabled=false}});
$('logout').onclick=async()=>{await api('/logout',{method:'POST'});location.reload()};
function showPage(name){document.querySelectorAll('.page').forEach(x=>x.classList.add('hidden'));$('page-'+name).classList.remove('hidden');document.querySelectorAll('.nav button').forEach(x=>x.classList.toggle('active',x.dataset.page===name));const growthPages=['analytics','timeline','growth'];const inGrowth=growthPages.includes(name);$('growthNavGroup').classList.toggle('active',inGrowth);if(inGrowth)$('growthNavGroup').open=true;if(name==='devices')loadDevices();if(name==='events')loadEvents();if(name==='model'){loadModelCatalog();loadModelUsage();loadModelBudget();loadModelInvocations()}}
document.querySelectorAll('.nav button').forEach(b=>b.onclick=()=>showPage(b.dataset.page));
async function loadAll(){await loadOverview();await loadPrincipals();await loadEvents()}
async function loadOverview(){const d=await api('/overview');$('health').textContent=d.health.status;$('health').style.color=d.health.status==='ready'?'var(--ok)':'var(--danger)';$('principalCount').textContent=d.principalCount;$('deviceCount').textContent=d.deviceCount;$('healthDetail').textContent='数据库：'+d.health.database+' · 记忆账本：'+d.health.memoryLedger+' · Schema v'+d.schemaVersion+' · 人格不会因打开管理中心而激活。'}
async function loadPrincipals(){const d=await api('/principals');principals=d.principals;const s=$('principal'),old=s.value;s.innerHTML='';for(const p of principals){const o=document.createElement('option');o.value=p.id;o.textContent=p.id.slice(0,8)+' · '+new Date(p.createdAt).toLocaleString();s.append(o)}if(principals.some(p=>p.id===old))s.value=old;$('principalMeta').textContent=principals.length?'当前主体 ID：'+s.value:'尚无 Principal，请先创建主体。';await loadDevices()}
$('principal').onchange=()=>{$('principalMeta').textContent='当前主体 ID：'+$('principal').value;loadDevices()};
async function loadDevices(){const id=$('principal').value;if(!id){$('deviceRows').innerHTML='<tr><td colspan="5" class="muted">尚无 Principal。</td></tr>';return}const d=await api('/principals/'+encodeURIComponent(id)+'/devices');$('deviceRows').innerHTML='';if(!d.devices.length){$('deviceRows').innerHTML='<tr><td colspan="5" class="muted">该主体还没有设备。</td></tr>';return}for(const x of d.devices){const tr=document.createElement('tr'),status=x.revokedAt?'已撤销':Date.parse(x.expiresAt)<=Date.now()?'已过期':'有效';tr.innerHTML='<td><b></b><br><small class="muted"></small></td><td><span class="pill"></span></td><td></td><td></td><td></td>';tr.children[0].children[0].textContent=x.deviceName;tr.children[0].children[1].textContent=x.id;tr.children[1].firstChild.textContent=status;tr.children[1].firstChild.className='pill '+(status==='有效'?'ok':status==='已撤销'?'bad':'');tr.children[2].textContent=x.scopes.join(', ');tr.children[3].textContent=x.lastUsedAt?new Date(x.lastUsedAt).toLocaleString():'尚未使用';if(!x.revokedAt&&Date.parse(x.expiresAt)>Date.now()){const b=document.createElement('button');b.className='danger';b.textContent='撤销';b.onclick=async()=>{if(!confirm('确定撤销设备「'+x.deviceName+'」？撤销后该设备必须重新配对。'))return;await api('/principals/'+encodeURIComponent(id)+'/devices/'+encodeURIComponent(x.id)+'/revoke',{method:'POST',body:'{}'});await loadDevices();await loadOverview();await loadEvents()};tr.children[4].append(b)}else tr.children[4].textContent='—';$('deviceRows').append(tr)}}
$('createPrincipal').onclick=async()=>{if(!confirm('创建一个新的 Core Principal？这不会激活人格或创建记忆。'))return;const d=await api('/principals',{method:'POST',body:'{}'});await loadPrincipals();$('principal').value=d.principal.id;await loadDevices();await loadOverview();await loadEvents()};
$('pairForm').onsubmit=async e=>{e.preventDefault();const id=$('principal').value;if(!id){alert('请先创建或选择 Principal');return}const scopes=['dialogue:read','dialogue:write'];if($('memoryRead').checked)scopes.push('memory:read');if($('memoryWrite').checked){if(!$('memoryRead').checked){alert('记忆写入必须同时授予记忆读取');return}scopes.push('memory:write')}if($('memoryDeleteScope').checked){if(!$('memoryRead').checked){alert('记忆删除权限必须同时授予记忆读取');return}scopes.push('memory:delete')}const b=e.submitter;b.disabled=true;try{const d=await api('/principals/'+encodeURIComponent(id)+'/pairing-codes',{method:'POST',body:JSON.stringify({deviceName:$('deviceName').value,scopes})});$('pairCode').textContent=d.pairingCode;$('pairExpiry').textContent='有效截止：'+new Date(d.expiresAt).toLocaleString()+'（5 分钟后失效）';$('pairResult').classList.remove('hidden');$('memoryRead').checked=false;$('memoryWrite').checked=false;$('memoryDeleteScope').checked=false;await loadEvents()}catch(err){alert(err.message)}finally{b.disabled=false}};
$('copyCode').onclick=async()=>{const value=$('pairCode').textContent;try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(value);else throw new Error('clipboard unavailable')}catch{const field=document.createElement('textarea');field.value=value;field.setAttribute('readonly','');field.style.position='fixed';field.style.opacity='0';document.body.append(field);field.select();const copied=document.execCommand('copy');field.remove();if(!copied){alert('自动复制失败，请手动选中配对码复制。');return}}$('copyCode').textContent='已复制';setTimeout(()=>$('copyCode').textContent='复制配对码',1600)};
async function loadEvents(){const d=await api('/events');$('eventRows').innerHTML='';if(!d.events.length){$('eventRows').innerHTML='<tr><td colspan="6" class="muted">暂无事件。</td></tr>';return}for(const x of d.events){const tr=document.createElement('tr');for(const v of [new Date(x.recordedAt).toLocaleString(),x.eventType,x.principalId,x.deviceId||'—',x.actorType+':'+(x.actorId||'—'),x.reasonCode]){const td=document.createElement('td');td.textContent=v;tr.append(td)}$('eventRows').append(tr)}}

let selectedIdentityVersion=null,selectedMemoryId=null;
function safeJson(value){try{return JSON.stringify(value,null,2)}catch{return String(value)}}
function addText(parent,tag,text,className){const el=document.createElement(tag);el.textContent=text??'—';if(className)el.className=className;parent.append(el);return el}
function renderBars(target,groups){const root=$(target);root.innerHTML='';let any=false;for(const [title,rows] of groups){addText(root,'h3',title);if(!rows||!rows.length){addText(root,'p','暂无记录','muted');continue}any=true;const max=Math.max(1,...rows.map(x=>Number(x.count)||0));for(const row of rows){const line=document.createElement('div');line.className='barrow';addText(line,'span',String(row.label));const track=document.createElement('div');track.className='bartrack';const fill=document.createElement('div');fill.className='barfill';fill.style.width=Math.max(0,Math.min(100,(Number(row.count)||0)/max*100))+'%';track.append(fill);line.append(track);addText(line,'b',String(row.count));root.append(line)}}if(!any&&groups.length===0)addText(root,'p','暂无记录','muted')}
async function loadIdentity(){const d=await api('/identity');const orderedVersions=[...d.versions].sort((a,b)=>a.version-b.version);$('identityCurrent').textContent=d.current?'当前生效版本：v'+d.current.version+' · '+d.current.contentHash:'当前没有已激活人格。所有版本均保留为草稿或审核状态。';$('identityRows').innerHTML='';for(const id of ['identityDiffFrom','identityDiffTo']){$(id).innerHTML='';for(const v of orderedVersions){const option=document.createElement('option');option.value=String(v.version);option.textContent='v'+v.version+' · '+v.status;$(id).append(option)}}for(const v of d.versions){const tr=document.createElement('tr');for(const val of ['v'+v.version,v.status,v.changeSummary,new Date(v.createdAt).toLocaleString()])addText(tr,'td',val);const td=document.createElement('td'),b=document.createElement('button');b.textContent='查看';b.onclick=()=>loadIdentityDetail(v.version);td.append(b);tr.append(td);$('identityRows').append(tr)}if(d.versions.length){const preferred=d.versions.find(x=>x.version===3)||d.versions[0];await loadIdentityDetail(preferred.version);if(d.versions.length>1){$('identityDiffFrom').value=String(orderedVersions[0].version);$('identityDiffTo').value=String(orderedVersions[orderedVersions.length-1].version)}}else{$('identityDocument').textContent='尚无人格版本';$('identityDetail').textContent='暂无版本'}}
async function loadIdentityDetail(version){const d=await api('/identity/'+version);selectedIdentityVersion=d.version;$('identityDetail').textContent='v'+d.version.version+' · '+d.version.status+' · SHA-256 '+d.version.contentHash+' · '+d.version.changeSummary;$('identityDocument').textContent=safeJson(d.version.document);$('identityDraftDocument').value=safeJson(d.version.document);$('identityReview').disabled=d.version.status!=='draft';$('identityActivate').disabled=d.version.status!=='review';$('identityRollback').disabled=d.version.status!=='archived';}
async function identityAction(action){const v=selectedIdentityVersion;if(!v)return;const hash=prompt('请核对当前 SHA-256：\n'+v.contentHash+'\n\n确认后原样输入哈希：');if(hash!==v.contentHash)return;const confirmation=action==='review'?'REVIEW v'+v.version:action==='activate'?'ACTIVATE v'+v.version:'ROLLBACK DRAFT FROM v'+v.version;if(prompt('请输入明确确认语句：\n'+confirmation)!==confirmation)return;const data=await api('/identity/'+v.version+'/'+(action==='rollback'?'rollback-draft':action),{method:'POST',body:JSON.stringify({expectedHash:hash,confirmation})});alert('操作成功：'+(data.version?.status||data.version?.version||'已创建'));await loadIdentity()}
$('identityCompare').onclick=async()=>{const from=$('identityDiffFrom').value,to=$('identityDiffTo').value;if(!from||!to)return;try{const d=await api('/identity/diff/'+from+'/'+to);$('identityDiffResult').textContent='v'+d.from.version+' → v'+d.to.version+'\n'+d.changes.map(x=>x.path+'\n  旧：'+safeJson(x.before)+'\n  新：'+safeJson(x.after)).join('\n\n')+(d.truncated?'\n\n差异超过 300 项，已截断。':'')||'两个版本内容完全一致。'}catch(err){$('identityDiffResult').textContent=err.message}};
$('reloadIdentity').onclick=()=>loadIdentity();$('identityReview').onclick=()=>identityAction('review');$('identityActivate').onclick=()=>identityAction('activate');$('identityRollback').onclick=()=>identityAction('rollback');
$('identityDraftForm').onsubmit=async e=>{e.preventDefault();try{const doc=JSON.parse($('identityDraftDocument').value);const d=await api('/identity/drafts',{method:'POST',body:JSON.stringify({document:doc,summary:$('identitySummary').value})});$('identityDraftResult').textContent='已创建不可变草稿 v'+d.version.version+'，SHA-256：'+d.version.contentHash;await loadIdentity()}catch(err){$('identityDraftResult').textContent=err.message}};
async function loadMemories(){const id=$('memoryPrincipal').value;if(!id){$('memoryRows').innerHTML='<tr><td colspan="5">请先选择 Principal</td></tr>';return}const q=new URLSearchParams({principalId:id,limit:'200'});if($('memoryStatus').value)q.set('status',$('memoryStatus').value);const d=await api('/memories?'+q);$('memoryRows').innerHTML='';for(const entry of d.items){const item=entry.item,version=entry.currentVersion,tr=document.createElement('tr');for(const val of [item.memoryType,item.status,version?.content||'（没有当前版本）',new Date(item.updatedAt).toLocaleString()])addText(tr,'td',val);const td=document.createElement('td'),b=document.createElement('button');b.textContent='详情';b.onclick=()=>loadMemoryDetail(item.id);td.append(b);tr.append(td);$('memoryRows').append(tr)}if(!d.items.length)addText($('memoryRows'),'tr','暂无记忆','muted')}
async function loadMemoryDetail(id){selectedMemoryId=id;$('memoryDelete').disabled=false;const principalId=$('memoryPrincipal').value;const d=await api('/memories/'+encodeURIComponent(id)+'?principalId='+encodeURIComponent(principalId));$('memoryDetail').innerHTML='';if(d.deleted){addText($('memoryDetail'),'p','该记忆已删除；仅保留删除审计，不恢复正文。','muted');$('memoryDelete').disabled=true}else{addText($('memoryDetail'),'pre',safeJson(d.memory.item),'detail-block');const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.textContent='修正记忆内容';edit.onclick=async()=>{const current=d.memory.currentVersion?.content||'';const content=prompt('请输入修正后的记忆内容：',current);if(content===null||!content.trim())return;const reason=prompt('请说明修正原因：');if(!reason)return;const confirmation='CORRECT MEMORY '+id;if(prompt('请输入确认语句：\n'+confirmation)!==confirmation)return;try{await api('/memories/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({principalId,content,reason,confirmation})});await loadMemories();await loadMemoryDetail(id)}catch(err){alert(err&&err.message?err.message:String(err))}};actions.append(edit);if(d.memory.item.status==='proposed'){const confirmBtn=document.createElement('button');confirmBtn.textContent='确认记忆';confirmBtn.onclick=async()=>{const confirmation='CONFIRM MEMORY '+id;if(prompt('请输入确认语句：\n'+confirmation)!==confirmation)return;try{await api('/memories/'+encodeURIComponent(id)+'/confirm',{method:'POST',body:JSON.stringify({principalId,confirmation})});await loadMemories();await loadMemoryDetail(id)}catch(err){alert(err&&err.message?err.message:String(err))}};actions.append(confirmBtn)}if(['proposed','active'].includes(d.memory.item.status)){const retract=document.createElement('button');retract.textContent='撤回记忆';retract.onclick=async()=>{const confirmation='RETRACT MEMORY '+id;if(prompt('撤回后该记忆不再参与检索。请输入：\n'+confirmation)!==confirmation)return;try{await api('/memories/'+encodeURIComponent(id)+'/retract',{method:'POST',body:JSON.stringify({principalId,confirmation})});await loadMemories();await loadMemoryDetail(id)}catch(err){alert(err&&err.message?err.message:String(err))}};actions.append(retract)}$('memoryDetail').append(actions)}for(const [target,items] of [['memorySources',d.memory?.sources||[]],['memoryVersions',d.versions||[]],['memoryEvents',d.events||[]],['memoryDeletionAudit',d.deletionAudit||[]]]){const root=$(target);root.innerHTML='';if(!items.length){addText(root,'p','暂无记录','muted');continue}for(const item of items){const block=document.createElement('div');block.className='detail-block';addText(block,'b',target==='memorySources'?item.sourceKind+' · '+item.validationStatus:target==='memoryVersions'?'版本 '+item.versionNo:target==='memoryEvents'?item.eventType:item.eventType+' · 序号 '+item.sequence);addText(block,'div',safeJson(item),'small');root.append(block)}}}
$('reloadMemories').onclick=loadMemories;$('memoryStatus').onchange=loadMemories;
$('memoryDelete').onclick=async()=>{if(!selectedMemoryId)return;const principalId=$('memoryPrincipal').value,reasonCode=prompt('请输入删除原因代码（大写字母、数字、下划线）：','USER_REQUESTED_DELETE');if(!reasonCode||!/^[A-Z0-9_]{1,80}$/.test(reasonCode))return;const confirmation='DELETE MEMORY '+selectedMemoryId;if(prompt('删除不可恢复。请输入确认语句：\n'+confirmation)!==confirmation)return;try{await api('/memories/'+encodeURIComponent(selectedMemoryId),{method:'DELETE',body:JSON.stringify({principalId,reasonCode,confirmation})});alert('记忆已删除，删除账本已写入。');$('memoryDelete').disabled=true;await loadMemories();await loadMemoryDetail(selectedMemoryId)}catch(err){alert(err.message)}};
async function loadAnalytics(){const id=$('analyticsPrincipal').value,q=id?'?principalId='+encodeURIComponent(id):'';const d=await api('/analytics'+q);$('analyticsSummary').innerHTML='';const stats=[['模型调用',d.model.invocations??0],['成功调用',d.model.completed??0],['失败调用',d.model.failed??0],['平均耗时 ms',Math.round(d.model.averageDurationMs??0)],['输入 Token',d.model.inputTokens===null?'未知':formatCount(d.model.inputTokens)+'（已知 '+d.model.inputTokensKnown+' / 未知 '+d.model.inputTokensUnknown+'）'],['输出 Token',d.model.outputTokens===null?'未知':formatCount(d.model.outputTokens)+'（已知 '+d.model.outputTokensKnown+' / 未知 '+d.model.outputTokensUnknown+'）'],['设备总数',d.devices.total??0],['有效设备',d.devices.active??0],['删除账本记录',d.deletionLedger.totalEntries??0]];for(const [label,value] of stats){const box=document.createElement('div');box.className='stat';addText(box,'b',String(value));addText(box,'span',label);$('analyticsSummary').append(box)}renderBars('chartIdentity',[['版本状态',d.identity.byStatus]]);renderBars('chartMemory',[['记忆状态',d.memory.byStatus],['记忆类型',d.memory.byType]]);renderBars('chartSources',[['来源类别',d.memory.sourcesByKind],['来源核实状态',d.memory.sourcesByValidation]]);renderBars('chartGrowth',[['成长事件类型',d.growth.byType],['证据核实状态',d.growth.byVerification]]);renderBars('chartUsage',[['对话状态',d.dialogue.byStatus]]);$('analyticsLedger').textContent='账本序号 '+d.deletionLedger.sequence+' · 活跃抑制 '+d.deletionLedger.activeTombstones+' · 已释放 '+d.deletionLedger.releasedTombstones+'。'+d.metricPolicy}
$('reloadAnalytics').onclick=loadAnalytics;$('analyticsPrincipal').onchange=loadAnalytics;
async function loadTimeline(){const id=$('timelinePrincipal').value,q=new URLSearchParams({limit:'200'});if(id)q.set('principalId',id);const d=await api('/timeline?'+q);const root=$('timelineRows');root.innerHTML='';if(!d.events.length){addText(root,'p','暂无成长或系统事件','muted');return}for(const event of d.events){const item=document.createElement('article');item.className='timeline-item';addText(item,'time',new Date(event.occurredAt).toLocaleString()+' · '+event.sourceDomain+' · '+event.eventType);addText(item,'h3',event.subject||event.summary||event.eventType);addText(item,'p',event.summary||'');addText(item,'p','记录时间：'+new Date(event.recordedAt).toLocaleString()+' · 主体：'+(event.principalId||'全局')+' · 核实：'+(event.verificationStatus||'不适用')+' · 脱敏：'+(event.redactionState||'none'),'small');if(event.evidenceRefs?.length)addText(item,'p','证据引用：'+safeJson(event.evidenceRefs),'small');root.append(item)}}
$('reloadTimeline').onclick=loadTimeline;$('timelinePrincipal').onchange=loadTimeline;
async function loadGrowth(){const id=$('growthPrincipal').value,q=id?'?principalId='+encodeURIComponent(id):'';const d=await api('/growth-events'+q);const root=$('growthRows');root.innerHTML='';if(!d.events.length){addText(root,'p','暂无成长事件','muted');return}for(const event of d.events){const block=document.createElement('div');block.className='detail-block';addText(block,'b',event.eventType+' · '+event.subject);addText(block,'p',event.summary);addText(block,'p','证据：'+event.evidenceKind+' / '+event.evidenceRef+' · 状态：'+event.verificationStatus,'small');addText(block,'p','发生：'+event.occurredAt+' · 记录：'+event.recordedAt,'small');if(event.verificationStatus==='unverified'){const b=document.createElement('button');b.textContent='核实证据';b.onclick=async()=>{let confirmation='VERIFY GROWTH EVENT '+event.id;if(event.evidenceKind==='external_record'||event.evidenceKind==='user_confirmation'){confirmation='CONFIRM EVIDENCE FOR GROWTH EVENT '+event.id;if(prompt('请确认你已检查并认可该外部/人工证据。输入：\n'+confirmation)!==confirmation)return}else if(prompt('Core 将查验该记录 ID 是否真实存在且属于此主体。输入确认语句：\n'+confirmation)!==confirmation)return;try{await api('/growth-events/'+event.id+'/verify',{method:'POST',body:JSON.stringify({confirmation})});await loadGrowth();await loadTimeline()}catch(err){alert(err.message)}};block.append(b)}root.append(block)}}
$('growthForm').onsubmit=async e=>{e.preventDefault();const occurredAt=new Date($('growthOccurredAt').value).toISOString();const body={principalId:$('growthPrincipal').value,eventType:$('growthType').value,subject:$('growthSubject').value,summary:$('growthSummary').value,evidenceKind:$('growthEvidenceKind').value,evidenceRef:$('growthEvidenceRef').value,evidenceLocator:$('growthEvidenceLocator').value||null,occurredAt};try{const d=await api('/growth-events',{method:'POST',body:JSON.stringify(body)});$('growthResult').textContent='已登记，待核实。事件 ID：'+d.event.id;await loadGrowth();await loadTimeline()}catch(err){$('growthResult').textContent=err.message}};
$('reloadGrowth').onclick=loadGrowth;
const originalLoadPrincipals=loadPrincipals;
loadPrincipals=async function(){await originalLoadPrincipals();for(const id of ['memoryPrincipal','analyticsPrincipal','timelinePrincipal','growthPrincipal']){const el=$(id),old=el.value;el.innerHTML='';if(id==='analyticsPrincipal'||id==='timelinePrincipal'){const all=document.createElement('option');all.value='';all.textContent='全部主体';el.append(all)}for(const p of principals){const o=document.createElement('option');o.value=p.id;o.textContent=p.id;el.append(o)}if([...el.options].some(x=>x.value===old))el.value=old}if(principals.length){await loadMemories();await loadGrowth()}};
const originalShowPage=showPage;
showPage=function(name){originalShowPage(name);if(name==='identity')loadIdentity();if(name==='memory')loadMemories();if(name==='analytics')loadAnalytics();if(name==='timeline')loadTimeline();if(name==='growth')loadGrowth();if(name==='model'){loadModelProviders();loadModelUsage();loadModelCatalog();loadModelBudget();loadModelRouting();loadModelInvocations()}};


resetUsageDates();
let modelCatalogState=null,modelProviderStatuses=[],ollamaProviderStatus=null;
function fillModelOptions(providerId,preferredModelId){
  const select=$('modelSelection');select.innerHTML='';
  const models=(modelCatalogState?.models||[]).filter(model=>model.providerId===providerId);
  for(const model of models){const option=document.createElement('option');option.value=model.modelId;option.textContent=model.displayName+' · '+model.modelId;select.append(option)}
  if(models.some(model=>model.modelId===preferredModelId))select.value=preferredModelId;
  else if(models.length)select.value=models[0].modelId;
  renderSelectedModelDetails();
}
function renderSelectedModelDetails(){
  if(!modelCatalogState)return;
  const providerId=$('modelProvider').value,modelId=$('modelSelection').value;
  const active=modelCatalogState.models.find(model=>model.modelId===modelId&&model.providerId===providerId);
  $('modelSelectionDetails').textContent=active
    ? '供应商：'+active.providerName+' · 上下文：'+formatCount(active.contextWindow)+' Tokens · 最大输出：'+formatCount(active.maxOutputTokens)+' Tokens · 能力：'+active.capabilities.join('、')+' · 价格目录：'+(active.pricingStatus==='verified'?'已核验':'尚未纳入费用估算')
    : '该供应商暂无可选模型。';
}
async function loadModelCatalog(){
  const state=$('modelSelectionState'),save=$('saveModelSelection'),reset=$('resetModelSelection');
  state.textContent='读取中';state.className='pill';save.disabled=true;reset.disabled=true;
  try{
    modelCatalogState=await api('/model/catalog');
    const selection=modelCatalogState.selection;
    $('modelProvider').value=selection.providerId;
    fillModelOptions(selection.providerId,selection.modelId);
    state.textContent='运行中 · '+selection.providerId+' / '+selection.modelId;state.className='pill ok';
    $('modelSelectionMessage').textContent=selection.updatedAt?'最近修改：'+new Date(selection.updatedAt).toLocaleString()+'。新选择立即作用于后续请求。':'当前使用 Core 默认模型。';
    save.disabled=false;reset.disabled=false;
    await loadModelProviders();
  }catch(error){state.textContent='读取失败';state.className='pill bad';$('modelSelectionDetails').textContent=error.message;$('modelSelectionMessage').textContent='无法读取模型目录。'}
}
$('modelProvider').onchange=()=>{fillModelOptions($('modelProvider').value);renderCredentialStatus()};
$('modelSelection').onchange=renderSelectedModelDetails;
$('saveModelSelection').onclick=async()=>{
  const modelId=$('modelSelection').value,providerId=$('modelProvider').value;
  if(!modelId)return;
  const providerStatus=modelProviderStatuses.find(item=>item.providerId===providerId);
  if(providerId!=='deepseek'&&providerId!=='ollama'&&(!providerStatus?.configured||!providerStatus.credentialAccessible)){
    message($('modelSelectionMessage'),providerStatus?.configured?'凭据主密钥不可用，请先恢复 Core 凭据主密钥。':'请先在下方保存该供应商的 API Key，再切换模型。');
    return;
  }
  if(!confirm('确认将 Core 后续新请求切换到 '+providerId+' / '+modelId+'？当前正在执行的请求不会改变。'))return;
  const button=$('saveModelSelection');button.disabled=true;
  try{const result=await api('/model/selection',{method:'PUT',body:JSON.stringify({modelId})});message($('modelSelectionMessage'),'已保存并立即生效：'+result.selection.providerId+' / '+result.selection.modelId+'。','success');await loadModelCatalog()}
  catch(error){message($('modelSelectionMessage'),error.message)}
  finally{button.disabled=false}
};
$('resetModelSelection').onclick=()=>{if(modelCatalogState){$('modelProvider').value=modelCatalogState.selection.providerId;fillModelOptions(modelCatalogState.selection.providerId,modelCatalogState.selection.modelId)}};
function renderCredentialStatus(){
  const providerId=$('modelProvider').value,provider=modelProviderStatuses.find(item=>item.providerId===providerId);
  const state=$('deepseekCredentialState'),meta=$('deepseekCredentialMeta');
  $('modelCredentialTitle').textContent=providerId==='ollama'?'Ollama 本地连接':provider?.displayName+' API Key';
  $('modelApiKey').placeholder='粘贴 '+(provider?.displayName||'供应商')+' API Key';
  $('modelApiKey').value='';
  if(providerId==='ollama'){
    $('modelCredentialForm').hidden=true;$('modelApiKey').disabled=true;$('saveModelCredential').disabled=true;$('deleteModelCredential').disabled=true;
    state.textContent=ollamaProviderStatus?.available?'在线 · 无需 API Key':'离线 · 无需 API Key';
    state.className='pill '+(ollamaProviderStatus?.available?'ok':'bad');
    meta.textContent=ollamaProviderStatus?.available?'Ollama '+ollamaProviderStatus.version+' · 已安装：'+(ollamaProviderStatus.models.join('、')||'未检测到模型'):'无法连接本地 Ollama。请检查 Windows 服务、防火墙和 Core 到 Windows 的网络连通性。';
    return;
  }
  $('modelCredentialForm').hidden=false;$('modelApiKey').disabled=false;
  $('saveModelCredential').disabled=!$('modelMasterKeyNotice').classList.contains('success');
  $('modelApiKey').value='';
  if(!provider){state.textContent='未注册';state.className='pill bad';meta.textContent='当前供应商未注册。';$('deleteModelCredential').disabled=true;return}
  if(provider.configured){state.textContent=provider.credentialAccessible?'已保存 · 可解密':'已保存 · 主密钥未加载';state.className='pill '+(provider.credentialAccessible?'ok':'bad');meta.textContent='创建：'+(provider.credentialCreatedAt?new Date(provider.credentialCreatedAt).toLocaleString():'未知')+' · 更新：'+(provider.credentialUpdatedAt?new Date(provider.credentialUpdatedAt).toLocaleString():'未知')}
  else{state.textContent='尚未配置';state.className='pill';meta.textContent='尚未保存 '+provider.displayName+' 凭据。'}
  $('deleteModelCredential').disabled=!provider.configured;
}
async function loadModelProviders(){
  const notice=$('modelMasterKeyNotice');
  try{
    const data=await api('/model/providers');modelProviderStatuses=data.providers;
    try{ollamaProviderStatus=await api('/model/providers/ollama/status')}catch{ollamaProviderStatus={available:false,version:null,models:[]}}
    const select=$('modelProvider'),previous=select.value;
    select.innerHTML='';
    for(const provider of data.providers){const option=document.createElement('option');option.value=provider.providerId;option.textContent=provider.displayName+(provider.providerId==='ollama'?' · 无需 API Key':provider.configured?' · 已配置':' · 未配置');select.append(option)}
    const desired=modelCatalogState?.selection.providerId||previous||'deepseek';
    select.value=data.providers.some(provider=>provider.providerId===desired)?desired:'deepseek';
    if(!data.masterKeyAvailable){notice.textContent='凭据主密钥尚未配置：当前不能保存或解密 API Key。不会以明文方式降级。';notice.className='notice error'}
    else{notice.textContent='凭据加密主密钥已加载。所有供应商 Key 均由 Core 使用 AES-256-GCM 加密保存，浏览器不会读取或回显明文。';notice.className='notice success'}
    $('saveModelCredential').disabled=!data.masterKeyAvailable;
    renderCredentialStatus();
  }catch(error){notice.textContent='无法读取供应商状态：'+error.message;notice.className='notice error';$('saveModelCredential').disabled=true;$('deleteModelCredential').disabled=true}
}
$('modelCredentialForm').onsubmit=async e=>{
  e.preventDefault();const apiKey=$('modelApiKey').value,providerId=$('modelProvider').value;
  if(!apiKey.trim()){message($('modelCredentialMessage'),'请输入有效的 API Key。');return}
  const button=$('saveModelCredential');button.disabled=true;
  try{await api('/model/providers/'+encodeURIComponent(providerId)+'/credential',{method:'PUT',body:JSON.stringify({apiKey})});$('modelApiKey').value='';message($('modelCredentialMessage'),'Key 已加密保存。若该供应商当前正在使用，后续新请求会立即使用新 Key；保存本身不会发起模型调用。','success');await loadModelProviders()}
  catch(error){$('modelApiKey').value='';message($('modelCredentialMessage'),error.message)}
  finally{button.disabled=!$('modelMasterKeyNotice').classList.contains('success')}
};
$('deleteModelCredential').onclick=async()=>{
  const providerId=$('modelProvider').value,provider=modelProviderStatuses.find(item=>item.providerId===providerId);
  if(!confirm('确定删除 Core 中保存的 '+(provider?.displayName||providerId)+' API Key？此操作不会影响供应商账户本身。'))return;
  const confirmation=prompt('为确认删除，请原样输入：DELETE PROVIDER KEY');if(confirmation!=='DELETE PROVIDER KEY')return;
  const button=$('deleteModelCredential');button.disabled=true;
  try{await api('/model/providers/'+encodeURIComponent(providerId)+'/credential',{method:'DELETE',body:JSON.stringify({confirmation})});message($('modelCredentialMessage'),'已删除本地加密凭据。若该供应商正在使用，Core 会按安全规则回退或拒绝删除。','success');await loadModelCatalog()}
  catch(error){message($('modelCredentialMessage'),error.message);await loadModelProviders()}
};
$('reloadModelProviders').onclick=()=>{loadModelProviders();loadModelCatalog()};
function renderDeepSeekBalance(data){
  const root=$('deepseekBalanceSummary');root.innerHTML='';
  const status=document.createElement('div');status.className='notice wide';
  status.textContent=(data.isAvailable?'账户当前可用于 API 调用':'账户当前不可用')+' · 查询时间：'+new Date(data.checkedAt).toLocaleString();
  root.append(status);
  for(const item of data.balances){
    const group=document.createElement('div');group.className='stat';
    addText(group,'b',item.totalBalance+' '+item.currency);
    addText(group,'span','可用余额 · 总额');
    root.append(group);
    const granted=document.createElement('div');granted.className='stat';
    addText(granted,'b',item.grantedBalance+' '+item.currency);
    addText(granted,'span','赠金余额');
    root.append(granted);
    const topped=document.createElement('div');topped.className='stat';
    addText(topped,'b',item.toppedUpBalance+' '+item.currency);
    addText(topped,'span','充值余额');
    root.append(topped);
  }
}
$('refreshDeepseekBalance').onclick=async()=>{
  const button=$('refreshDeepseekBalance');
  if(!confirm('将使用当前可用的 DeepSeek API Key 查询官方账户余额。此操作不会发起模型生成请求，也不会产生 Token 消费。继续吗？'))return;
  button.disabled=true;$('deepseekBalanceMessage').textContent='正在向 DeepSeek 官方余额接口查询……';
  try{
    const data=await api('/model/providers/deepseek/balance/refresh',{method:'POST',body:'{}'});
    renderDeepSeekBalance(data);
    $('deepseekBalanceMessage').textContent='数据来源：'+data.source+'。这是余额快照，不是消费账单。';
  }catch(error){
    $('deepseekBalanceMessage').textContent='余额查询失败：'+error.message+'。如果密钥刚刚保存，请确认 master key 可用。';
  }finally{button.disabled=false}
};
function formatCount(value){return value===null||value===undefined?'未知':new Intl.NumberFormat('zh-CN').format(value)}
function usageCard(label,field){const box=document.createElement('div');box.className='stat';addText(box,'b',formatCount(field.knownTotal));addText(box,'span',label+' · 已知 '+field.knownRecords+' 条 / 未知 '+field.unknownRecords+' 条');return box}
function renderUsageRows(targetId,rows,columns,emptyText){const root=$(targetId);root.innerHTML='';if(!rows.length){const tr=document.createElement('tr');addText(tr,'td',emptyText,'muted');tr.firstChild.colSpan=columns.length;root.append(tr);return}for(const row of rows){const tr=document.createElement('tr');for(const col of columns)addText(tr,'td',col.format?col.format(row):formatCount(row[col.key]));root.append(tr)}}
function setUsageRange(days){const now=new Date(),to=now.toISOString().slice(0,10),fromDate=new Date(now.getTime()-(days-1)*86400000),from=fromDate.toISOString().slice(0,10);$('usageFrom').value=from;$('usageTo').value=to;document.querySelectorAll('[data-usage-range]').forEach(b=>b.classList.toggle('active',Number(b.dataset.usageRange)===days))}
function resetUsageDates(){setUsageRange(30);$('usageStatus').value=''}
function svgNode(name,attrs={},textValue){const node=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));if(textValue!==undefined)node.textContent=textValue;return node}
function renderLineChart(targetId,rows,series){
  const root=$(targetId);root.innerHTML='';
  if(!rows.length){const empty=document.createElement('div');empty.className='chart-empty';empty.textContent='当前时间范围没有真实调用记录，产生调用后趋势会显示在这里。';root.append(empty);return}
  const W=960,H=360,L=72,R=24,T=24,B=54,innerW=W-L-R,innerH=H-T-B;
  const vals=[];
  for(const item of series){for(const row of rows){const value=row[item.key];if(value!==null&&value!==undefined&&Number.isFinite(Number(value)))vals.push(Number(value))}}
  const max=Math.max(1,...vals);
  const svg=svgNode('svg',{viewBox:'0 0 '+W+' '+H,role:'img','aria-label':'真实 Token 趋势图'});
  for(let i=0;i<=4;i++){
    const y=T+innerH*i/4;
    svg.append(svgNode('line',{x1:L,y1:y,x2:W-R,y2:y,stroke:'#ded6ed','stroke-width':1}));
    svg.append(svgNode('text',{x:L-14,y:y+4,'text-anchor':'end',fill:'#706783','font-size':11},formatCount(Math.round(max*(4-i)/4))));
  }
  const xAt=function(i){return L+(rows.length===1?innerW/2:i*innerW/(rows.length-1))};
  for(let i=0;i<rows.length;i++){
    if(i===0||i===rows.length-1||i===Math.floor(rows.length/2)){
      const anchor=i===0?'start':i===rows.length-1?'end':'middle';
      svg.append(svgNode('text',{x:xAt(i),y:H-12,'text-anchor':anchor,fill:'#706783','font-size':11},String(rows[i].day).slice(5)));
    }
  }
  for(const item of series){
    let segment=[];
    const segments=[];
    for(let i=0;i<rows.length;i++){
      const raw=rows[i][item.key];
      if(raw===null||raw===undefined||!Number.isFinite(Number(raw))){if(segment.length)segments.push(segment);segment=[];continue}
      segment.push({x:xAt(i),y:T+innerH-(Number(raw)/max)*innerH,row:rows[i],raw:raw});
    }
    if(segment.length)segments.push(segment);
    for(const points of segments){
      if(points.length>1){
        let line='';
        for(let i=0;i<points.length;i++){line+=(i?' L':' M')+points[i].x.toFixed(1)+' '+points[i].y.toFixed(1)}
        const area=line+' L '+points[points.length-1].x.toFixed(1)+' '+(T+innerH)+' L '+points[0].x.toFixed(1)+' '+(T+innerH)+' Z';
        svg.append(svgNode('path',{d:area,fill:item.color,'fill-opacity':series.length===1?'.18':'.08',stroke:'none'}));
        svg.append(svgNode('path',{d:line,fill:'none',stroke:item.color,'stroke-width':3,'stroke-linecap':'round','stroke-linejoin':'round'}));
      }
      for(const point of points){
        const circle=svgNode('circle',{cx:point.x,cy:point.y,r:points.length===1?4:3.5,fill:item.color,stroke:'#f7f4fc','stroke-width':2});
        circle.append(svgNode('title',{},point.row.day+' · '+item.label+'：'+formatCount(point.raw)));
        svg.append(circle);
      }
    }
  }
  root.append(svg);
}
function renderCostLineChart(targetId,rows){
  const root=$(targetId);root.innerHTML='';
  if(!rows.length){const empty=document.createElement('div');empty.className='chart-empty';empty.textContent='当前时间范围没有可估价的调用记录。';root.append(empty);return}
  const W=960,H=270,L=82,R=24,T=20,B=44,innerW=W-L-R,innerH=H-T-B;
  const vals=[];
  for(const row of rows){vals.push(Number(row.minCost),Number(row.maxCost))}
  const max=Math.max(0.01,...vals.filter(Number.isFinite));
  const svg=svgNode('svg',{viewBox:'0 0 '+W+' '+H,role:'img','aria-label':'每日模型费用估算区间（人民币）'});
  for(let i=0;i<=4;i++){
    const y=T+innerH*i/4,value=max*(4-i)/4;
    svg.append(svgNode('line',{x1:L,y1:y,x2:W-R,y2:y,stroke:'#ded6ed','stroke-width':1}));
    svg.append(svgNode('text',{x:L-14,y:y+4,'text-anchor':'end',fill:'#706783','font-size':11},value.toFixed(2)));
  }
  const xAt=function(i){return L+(rows.length===1?innerW/2:i*innerW/(rows.length-1))};
  for(let i=0;i<rows.length;i++){
    if(i===0||i===rows.length-1||i===Math.floor(rows.length/2)){
      const anchor=i===0?'start':i===rows.length-1?'end':'middle';
      svg.append(svgNode('text',{x:xAt(i),y:H-12,'text-anchor':anchor,fill:'#706783','font-size':11},String(rows[i].day).slice(5)));
    }
  }
  const upper=[],lower=[];
  for(let i=0;i<rows.length;i++){
    const hi=Number(rows[i].maxCost),lo=Number(rows[i].minCost);
    if(Number.isFinite(hi))upper.push({x:xAt(i),y:T+innerH-(hi/max)*innerH});
    if(Number.isFinite(lo))lower.push({x:xAt(i),y:T+innerH-(lo/max)*innerH});
  }
  if(upper.length&&lower.length){
    let area='';
    for(let i=0;i<upper.length;i++)area+=(i?' L':' M')+upper[i].x.toFixed(1)+' '+upper[i].y.toFixed(1);
    for(let i=lower.length-1;i>=0;i--)area+=' L '+lower[i].x.toFixed(1)+' '+lower[i].y.toFixed(1);
    area+=' Z';
    svg.append(svgNode('path',{d:area,fill:'#b89be8','fill-opacity':'.20',stroke:'none'}));
  }
  const items=[{key:'minCost',label:'估算下限',color:'#9270cf'},{key:'maxCost',label:'估算上限',color:'#b89be8'}];
  for(const item of items){
    let path='',active=false;
    for(let i=0;i<rows.length;i++){
      const raw=Number(rows[i][item.key]);
      if(!Number.isFinite(raw)){active=false;continue}
      path+=(active?' L':' M')+xAt(i).toFixed(1)+' '+(T+innerH-(raw/max)*innerH).toFixed(1);
      active=true;
    }
    if(path){
      svg.append(svgNode('path',{d:path,fill:'none',stroke:item.color,'stroke-width':3,'stroke-linecap':'round','stroke-linejoin':'round'}));
      for(let i=0;i<rows.length;i++){
        const raw=Number(rows[i][item.key]);if(!Number.isFinite(raw))continue;
        const circle=svgNode('circle',{cx:xAt(i),cy:T+innerH-(raw/max)*innerH,r:3.5,fill:item.color,stroke:'#f7f4fc','stroke-width':2});
        circle.append(svgNode('title',{},rows[i].day+' · '+item.label+'：'+raw.toFixed(6)+' CNY'));
        svg.append(circle);
      }
    }
  }
  root.append(svg);
}
function renderProviderChart(rows){const root=$('modelProviderChart');root.innerHTML='';if(!rows.length){addText(root,'p','当前时间范围没有 Provider / 模型记录。','chart-empty');return}const max=Math.max(1,...rows.map(x=>Number(x.invocationCount)||0));for(const row of rows){const item=document.createElement('div');item.className='breakdown-item';addText(item,'span',(row.provider||'unknown')+' / '+(row.model||'unknown'));const track=document.createElement('div');track.className='breakdown-track';const fill=document.createElement('div');fill.className='breakdown-fill';fill.style.width=Math.max(2,Number(row.invocationCount)/max*100)+'%';track.append(fill);item.append(track);addText(item,'b',formatCount(row.invocationCount)+' 次');root.append(item)}}
let modelInvocationOffset=0;
async function loadModelInvocations(){
  const root=$('modelInvocationHistory');root.innerHTML='';
  try{
    const data=await api('/model/invocations?limit=20&offset='+modelInvocationOffset);
    const table=document.createElement('table'),head=document.createElement('thead'),headRow=document.createElement('tr');
    for(const label of ['时间','状态','模型','输入 / 输出 Token','缓存命中 / 未命中','耗时','费用估算','错误码']){const th=document.createElement('th');th.textContent=label;headRow.append(th)}
    head.append(headRow);table.append(head);
    const body=document.createElement('tbody');
    for(const row of data.invocations){
      const tr=document.createElement('tr');
      const statusMap={pending:'处理中',completed:'成功',failed:'失败',indeterminate:'结果未确定'};
      const values=[
        new Date(row.createdAt).toLocaleString(),
        statusMap[row.status]||row.status,
        row.provider+' / '+row.model,
        (row.inputTokens===null?'未知':formatCount(row.inputTokens))+' / '+(row.outputTokens===null?'未知':formatCount(row.outputTokens)),
        (row.cacheHitInputTokens===null?'未知':formatCount(row.cacheHitInputTokens))+' / '+(row.cacheMissInputTokens===null?'未知':formatCount(row.cacheMissInputTokens)),
        row.durationMs===null?'未知':formatCount(row.durationMs)+' ms',
        row.estimatedCost?row.estimatedCost.minCny+' – '+row.estimatedCost.maxCny+' CNY':'未知',
        row.errorCode||'—'
      ];
      for(const value of values){const td=document.createElement('td');td.textContent=String(value);tr.append(td)}
      body.append(tr);
    }
    if(!data.invocations.length){const empty=document.createElement('div');empty.className='chart-empty';empty.textContent='当前没有调用记录。';root.append(empty)}
    else{table.append(body);root.append(table)}
    $('previousModelInvocations').disabled=!data.hasPrevious;
    $('nextModelInvocations').disabled=!data.hasNext;
    $('modelInvocationPage').textContent='第 '+(Math.floor(modelInvocationOffset/20)+1)+' 页 · 共 '+formatCount(data.total)+' 条';
  }catch(error){const empty=document.createElement('div');empty.className='notice';empty.textContent='读取调用记录失败：'+error.message;root.append(empty)}
}
$('reloadModelInvocations').onclick=loadModelInvocations;
$('previousModelInvocations').onclick=()=>{modelInvocationOffset=Math.max(0,modelInvocationOffset-20);loadModelInvocations()};
$('nextModelInvocations').onclick=()=>{modelInvocationOffset+=20;loadModelInvocations()};
function microsToCny(value){
  if(value===null||value===undefined)return '';
  return (Number(value)/1000000).toFixed(6).replace(/0+$/,'').replace(/\.$/,'');
}
function renderModelBudget(data){
  const settings=data.settings,usage=data.usage,root=$('modelBudgetSummary');root.innerHTML='';
  $('dailyModelBudget').value=microsToCny(settings.dailyLimitMicros);
  $('monthlyModelBudget').value=microsToCny(settings.monthlyLimitMicros);
  $('hardModelBudget').checked=settings.hardLimitEnabled;
  $('modelBudgetMode').textContent=settings.hardLimitEnabled?'硬预算保护已启用':'提醒模式';
  $('modelBudgetMode').className='pill '+(settings.hardLimitEnabled?'ok':'');
  const cards=[
    ['今日估算上限',usage.dailyMaxCny+' CNY'],
    ['本月估算上限',usage.monthlyMaxCny+' CNY'],
    ['今日预算进度',usage.dailyPercent===null?'未设置':usage.dailyPercent.toFixed(1)+'%'],
    ['本月预算进度',usage.monthlyPercent===null?'未设置':usage.monthlyPercent.toFixed(1)+'%']
  ];
  for(const [label,value] of cards){const box=document.createElement('div');box.className='stat';addText(box,'b',value);addText(box,'span',label);root.append(box)}
  const warnings=[];
  if(usage.dailyWarning==='half')warnings.push('今日费用已达到预算的 50%');
  if(usage.dailyWarning==='high')warnings.push('今日费用已达到预算的 80%');
  if(usage.dailyWarning==='limit')warnings.push('今日费用估算已达到或超过预算');
  if(usage.monthlyWarning==='half')warnings.push('本月费用已达到预算的 50%');
  if(usage.monthlyWarning==='high')warnings.push('本月费用已达到预算的 80%');
  if(usage.monthlyWarning==='limit')warnings.push('本月费用估算已达到或超过预算');
  if(usage.pendingInvocations>0)warnings.push('当前有 '+usage.pendingInvocations+' 条模型调用正在执行');
  if(usage.dailyUnpricedCalls>0||usage.monthlyUnpricedCalls>0)warnings.push('存在未定价调用，硬预算将阻止新请求');
  if(usage.dailyUnknownTokenCalls>0||usage.monthlyUnknownTokenCalls>0)warnings.push('存在 Token 用量未知的调用，硬预算将阻止新请求');
  if(usage.dailyTruncated||usage.monthlyTruncated)warnings.push('预算统计记录超过处理上限，硬预算将阻止新请求');
  $('modelBudgetMessage').textContent=warnings.length?warnings.join('；'):'当前没有预算预警。预算统计为 Core 估算，不是供应商账单。';
}
async function loadModelBudget(){
  try{renderModelBudget(await api('/model/budget'))}
  catch(error){$('modelBudgetMode').textContent='读取失败';$('modelBudgetMessage').textContent=error.message}
}
let modelRoutingEnabled=false;
function renderModelRouting(settings,decisions){
  modelRoutingEnabled=settings.enabled;
  $('modelRoutingMode').textContent=settings.enabled?'自动路由已启用':'自动路由已关闭';
  $('modelRoutingMode').className='pill '+(settings.enabled?'ok':'');
  $('toggleModelRouting').textContent=settings.enabled?'关闭自动路由':'启用自动路由';
  $('toggleModelRouting').disabled=false;
  $('modelRoutingMessage').textContent='策略版本 '+settings.policyVersion+' · 仅 DeepSeek Flash / Pro 自动路由；其他 Provider 和原生联网保持当前模型。';
  const body=$('modelRoutingDecisions');body.innerHTML='';
  if(!decisions.length){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=6;cell.className='muted';cell.textContent='尚无模型路由决策记录。';row.append(cell);body.append(row);return}
  for(const item of decisions.slice(0,10)){
    const row=document.createElement('tr');
    for(const value of [item.taskType+' / '+item.complexity,item.complexity,item.providerId+' / '+item.selectedModelId,item.mode+' · '+item.reason,(item.budgetGateResult||'待执行')+(item.budgetGateErrorCode?' · '+item.budgetGateErrorCode:''),new Date(item.createdAt).toLocaleString()]){
      const cell=document.createElement('td');cell.textContent=value;row.append(cell)
    }
    body.append(row)
  }
}
async function loadModelRouting(){
  $('toggleModelRouting').disabled=true;
  try{
    const [state,audit]=await Promise.all([api('/model/routing'),api('/model/routing/decisions')]);
    renderModelRouting(state.settings?{...state.settings,policyVersion:state.policyVersion}:state,audit.decisions||[]);
  }catch(error){
    $('modelRoutingMode').textContent='读取失败';$('modelRoutingMessage').textContent=error.message;
    $('toggleModelRouting').disabled=true;
  }
}
$('toggleModelRouting').onclick=async()=>{
  const enabled=!modelRoutingEnabled;
  if(enabled){
    const confirmation=prompt('自动路由只在已核价的 DeepSeek Flash / Pro 间选择。请输入 ENABLE AUTOMATIC MODEL ROUTING 以启用：');
    if(confirmation!=='ENABLE AUTOMATIC MODEL ROUTING')return;
  }else if(!confirm('关闭自动模型路由？Core 将恢复使用管理员选择的模型。'))return;
  const button=$('toggleModelRouting');button.disabled=true;
  try{
    await api('/model/routing',{method:'PUT',body:JSON.stringify({enabled,...(enabled?{confirmation:'ENABLE AUTOMATIC MODEL ROUTING'}:{})})});
    await loadModelRouting();
  }catch(error){$('modelRoutingMessage').textContent='保存失败：'+error.message;button.disabled=false}
};
$('reloadModelRouting').onclick=loadModelRouting;
$('saveModelBudget').onclick=async()=>{
  const daily=$('dailyModelBudget').value.trim(),monthly=$('monthlyModelBudget').value.trim(),hard=$('hardModelBudget').checked;
  let confirmation;
  if(hard){
    confirmation=prompt('硬预算会阻止后续新模型请求。请输入 ENABLE HARD MODEL BUDGET 以明确启用：');
    if(confirmation!=='ENABLE HARD MODEL BUDGET')return;
  }
  const button=$('saveModelBudget');button.disabled=true;
  try{
    const data=await api('/model/budget',{method:'PUT',body:JSON.stringify({
      dailyLimitCny:daily===''?null:daily,
      monthlyLimitCny:monthly===''?null:monthly,
      hardLimitEnabled:hard,
      ...(confirmation?{confirmation}:{})
    })});
    renderModelBudget(data);
    $('modelBudgetMessage').textContent='预算设置已保存。';
  }catch(error){$('modelBudgetMessage').textContent='保存失败：'+error.message}
  finally{button.disabled=false}
};
function renderCostSummary(estimate,truncated){
  const root=$('modelCostSummary');root.innerHTML='';
  const total=estimate.total;
  const cards=[
    ['估算费用区间',total.minCny+' – '+total.maxCny+' CNY'],
    ['可估价调用',formatCount(total.pricedCalls)+' 次'],
    ['信息不完整',formatCount(total.incompleteCalls)+' 次'],
    ['无价格目录',formatCount(total.unpricedCalls)+' 次']
  ];
  for(const [label,value] of cards){const box=document.createElement('div');box.className='stat';addText(box,'b',value);addText(box,'span',label);root.append(box)}
  const note='价格核验：'+estimate.priceVerifiedAt+' · 价格来源：DeepSeek 官方公开价格表。'+
    ' 工作日北京时间高峰时段按区间估算，未接入法定节假日日历；缓存细分未知时扩大区间。'+
    (truncated?' 本次估算只处理最近 100,000 条调用记录。':'');
  $('modelCostQuality').textContent=note+' 官方周期消费账单：当前接口未提供；当前估算只覆盖模型 Token 费用，不含其他 API、文件和语音服务计费。';
  const chartRows=estimate.daily.map(row=>({day:row.day,minCost:Number(row.minCny),maxCost:Number(row.maxCny)}));
  renderCostLineChart('modelCostTrend',chartRows);
  const breakdown=$('modelCostBreakdown');breakdown.innerHTML='';
  if(!estimate.byProviderModel.length){const empty=document.createElement('div');empty.className='chart-empty';empty.textContent='当前没有可估价的模型调用。';breakdown.append(empty)}
  else{
    const table=document.createElement('table'),head=document.createElement('thead'),headRow=document.createElement('tr');
    for(const label of ['供应商','模型','估算下限','估算上限','可估价调用','未定价调用']){const th=document.createElement('th');th.textContent=label;headRow.append(th)}
    head.append(headRow);table.append(head);
    const body=document.createElement('tbody');
    for(const row of estimate.byProviderModel){const tr=document.createElement('tr');for(const value of [row.provider,row.model,row.minCny+' CNY',row.maxCny+' CNY',formatCount(row.pricedCalls),formatCount(row.unpricedCalls)]){const td=document.createElement('td');td.textContent=value;tr.append(td)}body.append(tr)}
    table.append(body);breakdown.append(table);
  }
}
async function loadModelUsage(){const messageEl=$('modelUsageMessage');messageEl.textContent='正在读取真实用量……';try{const q=new URLSearchParams();if($('usageFrom').value)q.set('from',$('usageFrom').value);if($('usageTo').value)q.set('to',$('usageTo').value);if($('usageStatus').value)q.set('status',$('usageStatus').value);const d=await api('/model/usage?'+q.toString());const s=d.summary;renderCostSummary(d.costEstimate,d.costEstimateTruncated);$('modelUsageSummary').innerHTML='';for(const [label,field] of [['输入 Token',s.inputTokens],['输出 Token',s.outputTokens],['供应商总 Token',s.totalTokens]])$('modelUsageSummary').append(usageCard(label,field));const quality=['调用 '+formatCount(s.invocationCount),'成功 '+formatCount(s.status.completed),'失败 '+formatCount(s.status.failed),'结果不确定 '+formatCount(s.status.indeterminate),'处理中 '+formatCount(s.status.pending)];$('modelUsageQuality').textContent=quality.join(' · ')+'。未知用量不会计为 0；显示的已知合计可能不覆盖所有调用。';$('modelUsageDetails').innerHTML='';for(const [label,field] of [['缓存命中输入 Token',s.cacheHitInputTokens],['缓存未命中输入 Token',s.cacheMissInputTokens],['推理 Token',s.reasoningTokens],['调用耗时合计（毫秒）',s.durationMs]])$('modelUsageDetails').append(usageCard(label,field));const tokenCell=(row,key,knownKey)=>row[key]===null?'未知':formatCount(row[key])+'（已知 '+row[knownKey]+' / 调用 '+row.invocationCount+'）';renderUsageRows('modelUsageDaily',d.daily,[{key:'day'},{key:'invocationCount'},{format:r=>tokenCell(r,'inputTokens','inputKnown')},{format:r=>tokenCell(r,'outputTokens','outputKnown')},{format:r=>tokenCell(r,'totalTokens','totalKnown')}],'所选时间范围没有调用记录。');renderUsageRows('modelUsageBreakdown',d.byProviderModel,[{key:'provider'},{key:'model'},{key:'invocationCount'},{format:r=>tokenCell(r,'inputTokens','inputKnown')},{format:r=>tokenCell(r,'outputTokens','outputKnown')},{format:r=>tokenCell(r,'totalTokens','totalKnown')}],'暂无 Provider / 模型记录。');renderLineChart('modelTokenTrend',d.daily,[{key:'inputTokens',label:'输入 Token',color:'#9270cf'},{key:'outputTokens',label:'输出 Token',color:'#b89be8'}]);$('modelTokenLegend').innerHTML='';for(const item of [{label:'输入 Token',color:'#9270cf'},{label:'输出 Token',color:'#b89be8'}]){const span=document.createElement('span');const dot=document.createElement('i');dot.className='legend-dot';dot.style.background=item.color;span.append(dot,document.createTextNode(item.label));$('modelTokenLegend').append(span)}renderLineChart('modelCallTrend',d.daily,[{key:'invocationCount',label:'调用次数',color:'#9c80d0'}]);renderProviderChart(d.byProviderModel);messageEl.textContent=d.filters.from||d.filters.to?'已按 UTC 日期筛选。':'当前显示全部历史记录。';if(d.dailyTruncated)messageEl.textContent+=' 日期趋势仅显示最近 90 天。';if(d.breakdownTruncated)messageEl.textContent+=' Provider / 模型分布仅显示前 50 组。'}catch(error){messageEl.textContent='用量读取失败：'+error.message;$('modelUsageSummary').innerHTML='';$('modelUsageDetails').innerHTML='';renderUsageRows('modelUsageDaily',[],[],'读取失败');renderUsageRows('modelUsageBreakdown',[],[],'读取失败')}}
$('reloadModelUsage').onclick=loadModelUsage;$('applyModelUsage').onclick=loadModelUsage;$('resetModelUsage').onclick=()=>{resetUsageDates();loadModelUsage()};document.querySelectorAll('[data-usage-range]').forEach(b=>b.onclick=()=>{setUsageRange(Number(b.dataset.usageRange));loadModelUsage()});

$('refresh').onclick=()=>loadAll();$('reloadDevices').onclick=()=>loadDevices();$('reloadEvents').onclick=()=>loadEvents();init();
</script></body></html>`;
