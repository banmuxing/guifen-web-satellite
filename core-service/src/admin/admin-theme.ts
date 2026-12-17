/* Omnix-inspired Core console — black / midnight blue / violet palette. */
export const CORE_ADMIN_THEME = String.raw`
:root {
  color-scheme: dark;
  --bg: #080b16; --panel: #101629; --panel2: #151d35; --line: #263252;
  --text: #edf0ff; --muted: #9aa6c7; --accent: #9b7cff;
  --danger: #ff718f; --ok: #5ed6b0;
}
html, body { min-height:100%; background:#080b16!important; color:#edf0ff!important; }
body { background:radial-gradient(ellipse at 78% -12%,rgba(100,75,190,.2),transparent 38%),radial-gradient(ellipse at 8% 20%,rgba(36,76,150,.15),transparent 34%),#080b16!important; font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; letter-spacing:-.005em; }
main { max-width:1600px!important; padding:28px clamp(16px,3vw,42px) 64px!important; }
.top { padding:18px 22px!important; border:1px solid #263252!important; border-radius:18px!important; background:linear-gradient(120deg,rgba(18,28,53,.96),rgba(20,18,45,.94))!important; box-shadow:0 12px 34px rgba(0,0,0,.25)!important; }
.mark { border-radius:14px!important; background:linear-gradient(145deg,#315fae,#8759d8)!important; color:#fff!important; box-shadow:0 7px 22px rgba(117,83,220,.3)!important; }
.eyebrow { color:#a78bfa!important; font-weight:750; letter-spacing:.14em; }
.title { color:#f2f0ff!important; font-weight:760; letter-spacing:-.04em; }
.sub,.muted,.small,.foot { color:#9aa6c7!important; }
.layout { grid-template-columns:248px minmax(0,1fr)!important; gap:22px!important; }
.nav,.panel,.auth { border:1px solid #263252!important; border-radius:16px!important; background:linear-gradient(155deg,#111a30,#0e1528)!important; box-shadow:0 10px 30px rgba(0,0,0,.2)!important; }
.nav { padding:12px!important; top:18px!important; }
.nav button,.nav-group>summary { color:#aab5d2!important; border-radius:10px!important; font-weight:560; transition:background .16s ease,color .16s ease; }
.nav button.active,.nav button:hover,.nav-group.active>summary,.nav-group>summary:hover { color:#c7b5ff!important; background:linear-gradient(100deg,rgba(75,91,170,.3),rgba(126,79,195,.2))!important; box-shadow:inset 0 0 0 1px rgba(157,124,255,.22)!important; }
.nav-group>summary::after { color:#8491b5!important; }
.content { gap:18px!important; }
.panel { padding:clamp(18px,2vw,26px)!important; }
.panel h2 { color:#e8eaff!important; font-size:18px!important; font-weight:720; letter-spacing:-.025em; }
.panel h2:before { background:linear-gradient(#a98bff,#4c83db)!important; }
.grid { gap:14px!important; }
.stat { padding:18px!important; border:1px solid #293657!important; border-radius:14px!important; background:linear-gradient(145deg,#17213c,#11182d)!important; box-shadow:inset 0 1px rgba(255,255,255,.035),0 5px 18px rgba(0,0,0,.18)!important; color:#edf0ff!important; }
.stat b { color:#f2efff!important; font-size:clamp(24px,2.1vw,30px)!important; font-weight:760; letter-spacing:-.045em; }
.stat span { color:#9aa6c7!important; }
button,.btn { border:1px solid #354365!important; border-radius:10px!important; background:#18223c!important; color:#cbd4ee!important; padding:9px 14px!important; font-weight:620; transition:transform .14s ease,box-shadow .14s ease,background .14s ease; }
button:hover:not(:disabled),.btn:hover { transform:translateY(-1px); border-color:#806bd0!important; background:#242849!important; color:#e1d7ff!important; }
button.primary { border-color:#8c6bea!important; background:linear-gradient(120deg,#365fae,#8056d4)!important; color:#fff!important; box-shadow:0 5px 18px rgba(111,79,207,.28)!important; }
button.primary:hover:not(:disabled) { background:linear-gradient(120deg,#4774c7,#9568e9)!important; color:#fff!important; }
button.danger { border-color:#70364f!important; background:#351c31!important; color:#ff9bb0!important; }
button:disabled { opacity:.48!important; }
input,select,.page textarea { border:1px solid #344263!important; border-radius:10px!important; background:#0b1223!important; color:#edf0ff!important; padding:11px 12px!important; }
input:focus,select:focus,.page textarea:focus { outline:none!important; border-color:#9b7cff!important; box-shadow:0 0 0 3px rgba(155,124,255,.17)!important; }
label { color:#aab5d2!important; font-weight:570; }
.notice { border-color:#344263!important; background:#151e36!important; color:#aab5d2!important; }
.pill { border:1px solid #354365; background:#1b2540; color:#b7c3e2; font-weight:650; }
.pill.ok { border-color:#286b61; background:#12352f; color:#72e1bd; }
.pill.bad { border-color:#753c56; background:#3a2035; color:#ff9bb0; }
.error { color:#ff819b!important; } .success { color:#62dcb7!important; }
.table-wrap { border:1px solid #293657; border-radius:12px; overflow:auto; }
table { border-collapse:separate!important; border-spacing:0!important; min-width:640px; }
th { background:#17213a!important; color:#9ba9cb!important; font-size:11px!important; letter-spacing:.055em; text-transform:uppercase; }
th,td { border-bottom:1px solid #263252!important; } td { color:#c1cbe4!important; }
tbody tr:hover td { background:#192440!important; }
.code { border:1px solid #354365; background:#111b32!important; color:#b9a5ff!important; }
.barrow .bartrack,.breakdown-track { background:#273452!important; }
.barrow .barfill,.breakdown-fill { background:linear-gradient(90deg,#3977c9,#9b68e8)!important; }
.timeline-item { border-color:#806bd0!important; } .timeline-item time { color:#8998bc!important; }
.detail-block { border-color:#293657!important; background:#111a30!important; }
.chart-wrap { border-color:#293657!important; background:linear-gradient(180deg,#141e36,#0f172b)!important; }
.chart-empty { color:#8998bc!important; }
.chart-toolbar button.active { border-color:#9b7cff!important; background:#2a244b!important; color:#d0bcff!important; }
.model-selection { border-color:#51447e!important; background:linear-gradient(145deg,#1b2340,#282044)!important; }
.model-selection .model-selection-accent { color:#b49aff!important; }
.auth { max-width:480px!important; padding:32px!important; } .auth h1 { color:#f0edff; letter-spacing:-.035em; }
.foot { color:#8998bc!important; }
@media(max-width:900px){.layout{grid-template-columns:1fr!important}.nav{position:static!important;max-height:none!important}}
@media(max-width:600px){main{padding:14px 12px 44px!important}.top{padding:14px!important}.panel{padding:15px!important}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;animation-duration:.01ms!important;transition-duration:.01ms!important}}
`;
