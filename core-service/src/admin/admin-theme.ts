/* Omnix-inspired Core console: precise navigation, calm canvas, crisp operational cards. */
export const CORE_ADMIN_THEME = String.raw`
:root {
  color-scheme: light;
  --bg: #f4f6fb;
  --panel: #ffffff;
  --panel2: #f7f8fc;
  --line: #e5e9f2;
  --text: #182338;
  --muted: #718096;
  --accent: #5269d8;
  --danger: #c34d63;
  --ok: #23845e;
}
html, body { min-height: 100%; background: #f4f6fb !important; color: #182338 !important; }
body {
  background:
    radial-gradient(ellipse at 78% -12%, rgba(106,126,225,.11), transparent 36%),
    #f4f6fb !important;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  letter-spacing: -.005em;
}
main { max-width: 1600px !important; padding: 28px clamp(16px, 3vw, 42px) 64px !important; }
.top {
  padding: 18px 22px !important;
  border: 1px solid #e6eaf2 !important;
  border-radius: 18px !important;
  background: rgba(255,255,255,.92) !important;
  box-shadow: 0 8px 28px rgba(31,45,75,.045) !important;
}
.mark {
  border-radius: 14px !important;
  background: linear-gradient(145deg,#5269d8,#8292ed) !important;
  color: #fff !important;
  box-shadow: 0 7px 18px rgba(82,105,216,.22) !important;
}
.eyebrow { color: #6477d8 !important; font-weight: 750; letter-spacing: .14em; }
.title { color: #182338 !important; font-weight: 760; letter-spacing: -.04em; }
.sub, .muted, .small, .foot { color: #718096 !important; }
.layout { grid-template-columns: 248px minmax(0,1fr) !important; gap: 22px !important; }
.nav, .panel, .auth {
  border: 1px solid #e6eaf2 !important;
  border-radius: 16px !important;
  background: #fff !important;
  box-shadow: 0 8px 26px rgba(31,45,75,.045) !important;
}
.nav { padding: 12px !important; top: 18px !important; }
.nav button, .nav-group>summary {
  color: #66748b !important;
  border-radius: 10px !important;
  font-weight: 560;
  transition: background .16s ease, color .16s ease;
}
.nav button.active, .nav button:hover, .nav-group.active>summary, .nav-group>summary:hover {
  color: #4358c3 !important;
  background: #eef1ff !important;
  box-shadow: inset 0 0 0 1px #e0e5ff !important;
}
.nav-group>summary::after { color: #8b96aa !important; }
.content { gap: 18px !important; }
.panel { padding: clamp(18px,2vw,26px) !important; }
.panel h2 { color: #1d2a40 !important; font-size: 18px !important; font-weight: 720; letter-spacing: -.025em; }
.panel h2:before { background: linear-gradient(#7185ed,#5269d8) !important; }
.grid { gap: 14px !important; }
.stat {
  padding: 18px !important;
  border: 1px solid #e8ecf4 !important;
  border-radius: 14px !important;
  background: linear-gradient(145deg,#fff,#f9faff) !important;
  box-shadow: inset 0 1px #fff, 0 5px 16px rgba(31,45,75,.025) !important;
  color: #182338 !important;
}
.stat b { color: #1b2940 !important; font-size: clamp(24px,2.1vw,30px) !important; font-weight: 760; letter-spacing: -.045em; }
.stat span { color: #7b879b !important; }
button, .btn {
  border: 1px solid #dce2ef !important;
  border-radius: 10px !important;
  background: #f7f8fc !important;
  color: #43516a !important;
  padding: 9px 14px !important;
  font-weight: 620;
  transition: transform .14s ease, box-shadow .14s ease, background .14s ease;
}
button:hover:not(:disabled), .btn:hover {
  transform: translateY(-1px);
  border-color: #c5cef2 !important;
  background: #f0f3ff !important;
  color: #4055c0 !important;
}
button.primary {
  border-color: #5269d8 !important;
  background: linear-gradient(120deg,#5269d8,#7184e8) !important;
  color: #fff !important;
  box-shadow: 0 5px 14px rgba(82,105,216,.2) !important;
}
button.primary:hover:not(:disabled) { background: linear-gradient(120deg,#465dc9,#6276dd) !important; color: #fff !important; }
button.danger { border-color: #f0d4dc !important; background: #fff3f5 !important; color: #b74660 !important; }
button:disabled { opacity: .48 !important; }
input, select, .page textarea {
  border: 1px solid #dfe5ef !important;
  border-radius: 10px !important;
  background: #fff !important;
  color: #1d2a40 !important;
  padding: 11px 12px !important;
}
input:focus, select:focus, .page textarea:focus {
  outline: none !important;
  border-color: #8797ed !important;
  box-shadow: 0 0 0 3px rgba(103,123,224,.13) !important;
}
label { color: #68768d !important; font-weight: 570; }
.notice { border-color: #e3e8f2 !important; background: #f8faff !important; color: #65738a !important; }
.pill { border: 1px solid #e1e6f1; background: #f2f4fa; color: #62718a; font-weight: 650; }
.pill.ok { border-color: #cdebdc; background: #eaf8f0; color: #247a57; }
.pill.bad { border-color: #f1d4dc; background: #fff0f3; color: #b74660; }
.error { color: #b74660 !important; }
.success { color: #23845e !important; }
.table-wrap { border: 1px solid #e8ecf3; border-radius: 12px; }
table { border-collapse: separate !important; border-spacing: 0 !important; min-width: 640px; }
th { background: #f6f8fc !important; color: #7b879b !important; font-size: 11px !important; letter-spacing: .055em; text-transform: uppercase; }
th, td { border-bottom: 1px solid #e9edf4 !important; }
td { color: #42516a !important; }
tbody tr:hover td { background: #f8f9ff !important; }
.code { border: 1px solid #e2e7f1; background: #f5f7fc !important; color: #4257c4 !important; }
.barrow .bartrack, .breakdown-track { background: #e9edf5 !important; }
.barrow .barfill, .breakdown-fill { background: linear-gradient(90deg,#8292ed,#5269d8) !important; }
.timeline-item { border-color: #a9b5f2 !important; }
.timeline-item time { color: #8995aa !important; }
.detail-block { border-color: #e6eaf2 !important; background: #fbfcff !important; }
.chart-wrap { border-color: #e6eaf2 !important; background: linear-gradient(180deg,#fff,#f8faff) !important; }
.chart-empty { color: #8793a8 !important; }
.chart-toolbar button.active { border-color: #5269d8 !important; background: #eef1ff !important; color: #4358c3 !important; }
.model-selection { border-color: #dfe4fa !important; background: linear-gradient(145deg,#f7f8ff,#eef1ff) !important; }
.model-selection .model-selection-accent { color: #5269d8 !important; }
.auth { max-width: 480px !important; padding: 32px !important; }
.auth h1 { color: #1d2a40; letter-spacing: -.035em; }
.foot { color: #8995aa !important; }
@media (max-width: 900px) {
  .layout { grid-template-columns: 1fr !important; }
  .nav { position: static !important; max-height: none !important; }
}
@media (max-width: 600px) {
  main { padding: 14px 12px 44px !important; }
  .top { padding: 14px !important; }
  .panel { padding: 15px !important; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { scroll-behavior: auto !important; animation-duration: .01ms !important; transition-duration: .01ms !important; }
}
`;
