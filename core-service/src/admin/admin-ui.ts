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

/* Modern Core control plane refresh */
:root{color-scheme:dark;--bg:#0b1220;--panel:#111c2e;--panel2:#17263b;--line:#263a55;--text:#edf4ff;--muted:#91a4bd;--accent:#8ab8ff;--danger:#ff929e;--ok:#68d9a0}
body{background:radial-gradient(900px 520px at 12% -12%,#203b61 0%,transparent 62%),radial-gradient(760px 420px at 100% 0%,#172d4a 0%,transparent 58%),var(--bg);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.005em}
main{max-width:1440px;padding:34px 28px 76px}.top{margin-bottom:30px}.mark{width:50px;height:50px;border-radius:16px;background:linear-gradient(145deg,#c3dcff,#7da7ef);box-shadow:0 8px 26px #6da8ff30}
.title{font-size:27px;letter-spacing:-.035em}.sub{font-size:13px}.layout{grid-template-columns:238px minmax(0,1fr);gap:22px}
.nav,.panel,.auth{background:linear-gradient(155deg,#142239f2,#101a2bf2);border:1px solid #2b405d;border-radius:20px;box-shadow:0 18px 55px #02081755}
.nav{padding:13px}.nav button{padding:12px 13px;border-radius:12px;transition:background .18s ease,color .18s ease,transform .18s ease}.nav button:hover{transform:translateX(2px)}.nav button.active,.nav button:hover{background:#263c59;color:#f3f7ff}
.nav-group>summary{padding:12px 13px;border-radius:12px}.nav-group-items{padding-left:8px}.content{gap:20px}.page{display:grid;gap:20px}.panel{padding:24px;backdrop-filter:blur(14px)}.panel h2{font-size:17px;letter-spacing:-.015em;margin-bottom:16px}
.grid{gap:14px}.stat{padding:19px;border:1px solid #2b405d;background:linear-gradient(145deg,#1b2c45,#142238);border-radius:16px;min-height:100px}.stat b{font-size:28px;letter-spacing:-.04em;font-weight:700}.stat span{font-size:12px;line-height:1.5}
button,.btn{border:1px solid #3a5272;background:#1c304b;padding:10px 15px;border-radius:11px;transition:all .18s ease}button:hover,.btn:hover{border-color:#7399ca;background:#263f60;transform:translateY(-1px)}
button.primary{background:linear-gradient(135deg,#b9d6ff,#8fb8f7);color:#10213a;border-color:#b9d6ff;box-shadow:0 7px 20px #75a9f52b}button.primary:hover{background:linear-gradient(135deg,#d0e4ff,#a6c9ff)}button.danger{background:#402532;border-color:#754452}
input,select{background:#0c1728;border:1px solid #334b6b;border-radius:11px;padding:12px}input:focus,select:focus{outline:2px solid #79aef6;outline-offset:1px;border-color:#79aef6}
label{gap:8px}.form{gap:15px}.notice{background:#14243a;border-color:#304968;border-radius:13px;padding:14px 16px}
.table-wrap{border:1px solid #2a3e59;border-radius:13px}table{min-width:640px}th,td{padding:13px 12px}th{background:#14243a}tbody tr:hover{background:#1a2b42}
.pill{background:#263b58;border:1px solid #3a5272}.pill.ok{background:#173e35;border-color:#28634f}.pill.bad{background:#482934;border-color:#794451}
.model-chart-panel{overflow:hidden}.usage-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:4px 0 18px}
.range-switch{display:inline-flex;gap:4px;padding:4px;border:1px solid #304764;border-radius:12px;background:#0d192b}.range-switch button{border:0;background:transparent;padding:7px 13px;border-radius:8px;color:var(--muted)}.range-switch button.active{background:#29476b;color:#eff6ff;box-shadow:inset 0 0 0 1px #45658e}
.chart-wrap{width:100%;overflow:hidden;border:1px solid #263d5b;border-radius:15px;background:linear-gradient(180deg,#122139,#0f1b2d);padding:12px 12px 6px}.chart-wrap svg{display:block;width:100%;height:auto;min-height:190px}
.chart-legend{display:flex;gap:18px;flex-wrap:wrap;margin:12px 4px 4px;color:var(--muted);font-size:12px}.legend-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px}
.chart-empty{min-height:190px;display:grid;place-items:center;text-align:center;color:var(--muted);padding:24px}.chart-note{font-size:12px;color:var(--muted);margin:10px 2px 0}
@media(max-width:900px){main{padding:22px 16px 56px}.layout{grid-template-columns:1fr}.nav{position:static;display:flex;flex-wrap:wrap;gap:4px}.nav button{width:auto}.nav-group{flex:0 0 auto}.content{min-width:0}}
@media(max-width:600px){main{padding:16px 12px 44px}.top{align-items:flex-start}.title{font-size:22px}.panel{padding:17px;border-radius:16px}.stat{min-height:88px;padding:15px}.stat b{font-size:24px}.range-switch{width:100%;justify-content:space-between}.range-switch button{flex:1;padding:8px 5px}.chart-wrap{padding:8px 5px}.chart-wrap svg{min-height:160px}}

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
  <div class="panel">
    <div class="row"><h2>模型供应商</h2><button id="reloadModelProviders" type="button">刷新状态</button></div>
    <p class="muted">管理 Core 服务端保存的供应商凭据。当前仅接入 DeepSeek；本阶段只建立安全保管能力，尚未接入模型运行时。保存密钥不会触发模型调用，也不会改变正在使用的模型。</p>
    <div id="modelMasterKeyNotice" class="notice">正在检查凭据加密状态……</div>
  </div>
  <div class="panel">
    <div class="row"><h2>DeepSeek</h2><span id="deepseekCredentialState" class="pill">检查中</span></div>
    <p id="deepseekCredentialMeta" class="muted">正在读取凭据状态……</p>
    <form id="modelCredentialForm" class="form">
      <label class="wide">API Key（仅在此处提交，保存后不会再次显示）
        <input id="modelApiKey" type="password" minlength="1" maxlength="4096" autocomplete="new-password" placeholder="粘贴 DeepSeek API Key" required>
      </label>
      <p class="notice wide">密钥由 Core 服务端使用 AES-256-GCM 加密后写入本地数据库。浏览器不会保存或回显密钥；请求日志会对密钥字段脱敏。</p>
      <div class="actions wide"><button id="saveModelCredential" class="primary" type="submit">加密保存 Key</button><button id="deleteModelCredential" class="danger" type="button" disabled>删除已保存 Key</button></div>
      <p id="modelCredentialMessage" class="wide muted" aria-live="polite"></p>
    </form>
  </div>
  <div class="panel">
    <div class="row"><h2>真实 Token 用量</h2><button id="reloadModelUsage" type="button">刷新统计</button></div>
    <p class="muted">直接读取 Core 的模型调用账本，只读统计，不触发模型请求。统计范围按调用创建时间（UTC）筛选。</p>
    <div class="form">
      <label>开始日期（UTC）<input id="usageFrom" type="date"></label>
      <label>结束日期（UTC，含当天）<input id="usageTo" type="date"></label>
      <label>调用状态<select id="usageStatus"><option value="">全部状态</option><option value="completed">成功</option><option value="failed">失败</option><option value="indeterminate">结果不确定</option><option value="pending">处理中</option></select></label>
      <div class="actions" style="align-items:end"><button id="applyModelUsage" class="primary" type="button">应用筛选</button><button id="resetModelUsage" type="button">最近 30 天</button></div>
    </div>
    <p id="modelUsageMessage" class="muted" aria-live="polite">正在读取真实用量……</p>
  </div>
  <div class="panel">
    <h2>用量概览</h2>
    <div id="modelUsageSummary" class="grid"></div>
    <p id="modelUsageQuality" class="notice">未知值会单独统计，不会补零。</p>
  </div>

  <div class="panel model-chart-panel">
    <div class="row"><div><h2>Token 使用趋势</h2><p class="muted">按 UTC 日期展示真实账本中的输入与输出 Token；无记录日期显示为零，有记录但用量未知的日期不会伪造数值。</p></div></div>
    <div class="usage-toolbar">
      <div class="range-switch" role="group" aria-label="趋势时间范围">
        <button type="button" id="usageRange7">近 7 天</button>
        <button type="button" id="usageRange30" class="active">近 30 天</button>
        <button type="button" id="usageRangeCustom">自定义</button>
      </div>
      <span id="usageChartMeta" class="small">等待统计数据</span>
    </div>
    <div id="modelUsageChart" class="chart-wrap"><div class="chart-empty">正在读取真实用量数据……</div></div>
    <div class="chart-legend"><span><i class="legend-dot" style="background:#79adff"></i>输入 Token</span><span><i class="legend-dot" style="background:#48d6ad"></i>输出 Token</span></div>
    <p class="chart-note">图表只使用供应商实际返回且已持久化的 Token 值；未知值保持断点，不按 0 补齐。缓存命中/未命中是输入 Token 的细分，不重复计入输入总量。</p>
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
    <div class="notice">目前完成的是凭据安全保管，不是完整模型切换，也不会自动把已保存 Key 用于推理。下一步再接入运行时凭据读取、Provider 注册与模型选择；连通性测试、价格目录、成本与预算分阶段实现。真实 Token 用量已在下方提供只读统计。在对应账本和接口完成前，不显示推测数据。</div>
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
function showPage(name){document.querySelectorAll('.page').forEach(x=>x.classList.add('hidden'));$('page-'+name).classList.remove('hidden');document.querySelectorAll('.nav button').forEach(x=>x.classList.toggle('active',x.dataset.page===name));const growthPages=['analytics','timeline','growth'];const inGrowth=growthPages.includes(name);$('growthNavGroup').classList.toggle('active',inGrowth);if(inGrowth)$('growthNavGroup').open=true;if(name==='devices')loadDevices();if(name==='events')loadEvents()}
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
showPage=function(name){originalShowPage(name);if(name==='identity')loadIdentity();if(name==='memory')loadMemories();if(name==='analytics')loadAnalytics();if(name==='timeline')loadTimeline();if(name==='growth')loadGrowth();if(name==='model'){loadModelProviders();loadModelUsage()}};


resetUsageDates();
async function loadModelProviders(){
  const state=$('deepseekCredentialState'),meta=$('deepseekCredentialMeta'),notice=$('modelMasterKeyNotice'),save=$('saveModelCredential'),remove=$('deleteModelCredential');
  state.textContent='读取中';state.className='pill';
  try{
    const data=await api('/model/providers');
    const provider=data.providers.find(x=>x.providerId==='deepseek');
    if(!provider)throw new Error('Core 尚未注册 DeepSeek Provider');
    if(!data.masterKeyAvailable){
      notice.textContent='凭据主密钥尚未配置：当前不能保存或解密 API Key。请先完成 Core 的密钥文件配置；不会以明文方式降级。';
      notice.className='notice error';
    }else{
      notice.textContent='凭据加密主密钥已加载。API Key 只在 Core 服务端解密使用，管理页面不会读取或展示明文。';
      notice.className='notice success';
    }
    if(provider.configured){
      state.textContent=provider.credentialAccessible?'已保存 · 主密钥已加载':'已保存 · 当前锁定';
      state.className='pill '+(provider.credentialAccessible?'ok':'bad');
      meta.textContent='创建时间：'+(provider.credentialCreatedAt?new Date(provider.credentialCreatedAt).toLocaleString():'未知')+' · 最近更新：'+(provider.credentialUpdatedAt?new Date(provider.credentialUpdatedAt).toLocaleString():'未知');
    }else{
      state.textContent='尚未配置';state.className='pill';
      meta.textContent='尚未保存供应商凭据。';
    }
    save.disabled=!data.masterKeyAvailable;
    remove.disabled=!provider.configured;
  }catch(error){
    state.textContent='读取失败';state.className='pill bad';meta.textContent=error.message;
    notice.textContent='无法读取模型供应商状态。请确认管理员会话有效，并检查 Core 服务。';notice.className='notice error';
    save.disabled=true;remove.disabled=true;
  }
}
$('modelCredentialForm').onsubmit=async e=>{
  e.preventDefault();
  const apiKey=$('modelApiKey').value;
  if(!apiKey.trim()){message($('modelCredentialMessage'),'请输入有效的 API Key。');return}
  const button=$('saveModelCredential');button.disabled=true;
  try{
    await api('/model/providers/deepseek/credential',{method:'PUT',body:JSON.stringify({apiKey})});
    $('modelApiKey').value='';
    message($('modelCredentialMessage'),'Key 已加密保存。没有发起模型调用。','success');
    await loadModelProviders();
  }catch(error){$('modelApiKey').value='';message($('modelCredentialMessage'),error.message)}
  finally{button.disabled=!$('modelMasterKeyNotice').classList.contains('success')}
};
$('deleteModelCredential').onclick=async()=>{
  if(!confirm('确定删除 Core 中保存的 DeepSeek API Key？此操作不会影响供应商账户本身。'))return;
  const confirmation=prompt('为确认删除，请原样输入：DELETE PROVIDER KEY');
  if(confirmation!=='DELETE PROVIDER KEY')return;
  const button=$('deleteModelCredential');button.disabled=true;
  try{
    await api('/model/providers/deepseek/credential',{method:'DELETE',body:JSON.stringify({confirmation})});
    message($('modelCredentialMessage'),'已删除本地加密凭据。','success');
    await loadModelProviders();
  }catch(error){message($('modelCredentialMessage'),error.message);await loadModelProviders()}
};
$('reloadModelProviders').onclick=loadModelProviders;
function formatCount(value){return value===null||value===undefined?'未知':new Intl.NumberFormat('zh-CN').format(value)}
function usageCard(label,field){const box=document.createElement('div');box.className='stat';addText(box,'b',formatCount(field.knownTotal));addText(box,'span',label+' · 已知 '+field.knownRecords+' 条 / 未知 '+field.unknownRecords+' 条');return box}
function renderUsageRows(targetId,rows,columns,emptyText){const root=$(targetId);root.innerHTML='';if(!rows.length){const tr=document.createElement('tr');addText(tr,'td',emptyText,'muted');tr.firstChild.colSpan=columns.length;root.append(tr);return}for(const row of rows){const tr=document.createElement('tr');for(const col of columns)addText(tr,'td',col.format?col.format(row):formatCount(row[col.key]));root.append(tr)}}

function renderUsageChart(rows,from,to){
 const root=$('modelUsageChart'),meta=$('usageChartMeta');
 const start=from?new Date(from+'T00:00:00.000Z'):new Date(Date.now()-29*86400000);
 const end=to?new Date(to+'T00:00:00.000Z'):new Date();
 const dayMs=86400000,days=Math.max(1,Math.min(90,Math.floor((end-start)/dayMs)+1));
 const byDay=new Map(rows.map(row=>[row.day,row])),points=[];
 for(let i=0;i<days;i++){const date=new Date(start.getTime()+i*dayMs).toISOString().slice(0,10),row=byDay.get(date);points.push({date,input:row?(row.inputTokens===null?null:Number(row.inputTokens)):0,output:row?(row.outputTokens===null?null:Number(row.outputTokens)):0,calls:row?Number(row.invocationCount):0})}
 meta.textContent=points.length+' 天 · UTC';
 if(!points.some(p=>p.input!==null||p.output!==null)){root.innerHTML='<div class="chart-empty"><div><strong>暂无可绘制的 Token 趋势</strong><p>当前范围没有调用记录，或供应商没有返回可用 Token 数值。运行隔离测试数据后即可查看图表效果。</p></div></div>';return}
 const w=900,h=250,l=62,r=18,t=18,b=36,pw=w-l-r,ph=h-t-b,vals=points.flatMap(p=>[p.input,p.output]).filter(v=>v!==null&&Number.isFinite(v)),max=Math.max(1,...vals),cap=Math.pow(10,Math.ceil(Math.log10(max))),maxY=max>cap*.55?cap*1.15:cap*.65;
 const x=i=>l+(points.length===1?pw/2:i/(points.length-1)*pw),y=v=>t+ph-(v/maxY)*ph;
 const path=k=>{let d='',open=false;points.forEach((p,i)=>{const v=p[k];if(v===null||!Number.isFinite(v)){open=false;return}d+=(open?' L ':'M ')+x(i).toFixed(1)+' '+y(v).toFixed(1);open=true});return d};
 const grid=Array.from({length:5},(_,i)=>{const val=maxY*(4-i)/4,yy=t+i*ph/4;return '<line x1="'+l+'" y1="'+yy+'" x2="'+(w-r)+'" y2="'+yy+'" stroke="#607894" opacity=".22" stroke-dasharray="4 5"/><text x="'+(l-10)+'" y="'+(yy+4)+'" text-anchor="end" fill="#8fa4bf" font-size="11">'+formatCount(Math.round(val))+'</text>'}).join('');
 const labels=[0,Math.floor((points.length-1)/2),points.length-1].filter((v,i,a)=>a.indexOf(v)===i).map(i=>'<text x="'+x(i)+'" y="'+(h-10)+'" text-anchor="'+(i===0?'start':i===points.length-1?'end':'middle')+'" fill="#8fa4bf" font-size="11">'+points[i].date.slice(5)+'</text>').join('');
 const dots=(k,color)=>points.map((p,i)=>p[k]===null||!Number.isFinite(p[k])?'':'<circle cx="'+x(i)+'" cy="'+y(p[k])+'" r="3.2" fill="'+color+'"><title>'+p.date+' · '+(k==='input'?'输入':'输出')+' '+formatCount(p[k])+' Token</title></circle>').join('');
 root.innerHTML='<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="输入和输出 Token 每日趋势">'+grid+'<path d="'+path('input')+'" fill="none" stroke="#79adff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="'+path('output')+'" fill="none" stroke="#48d6ad" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'+dots('input','#79adff')+dots('output','#48d6ad')+labels+'</svg>';
}
function setUsageRange(days){
 const to=new Date(),from=new Date(to.getTime()-(days-1)*86400000);
 $('usageFrom').value=from.toISOString().slice(0,10);$('usageTo').value=to.toISOString().slice(0,10);
 $('usageRange7').classList.toggle('active',days===7);$('usageRange30').classList.toggle('active',days===30);$('usageRangeCustom').classList.remove('active');loadModelUsage();
}

function resetUsageDates(){const now=new Date(),to=now.toISOString().slice(0,10),fromDate=new Date(now.getTime()-29*86400000),from=fromDate.toISOString().slice(0,10);$('usageFrom').value=from;$('usageTo').value=to;$('usageStatus').value=''}
async function loadModelUsage(){const messageEl=$('modelUsageMessage');messageEl.textContent='正在读取真实用量……';try{const q=new URLSearchParams();if($('usageFrom').value)q.set('from',$('usageFrom').value);if($('usageTo').value)q.set('to',$('usageTo').value);if($('usageStatus').value)q.set('status',$('usageStatus').value);const d=await api('/model/usage?'+q.toString());const s=d.summary;renderUsageChart(d.daily,$('usageFrom').value,$('usageTo').value);$('modelUsageSummary').innerHTML='';for(const [label,field] of [['输入 Token',s.inputTokens],['输出 Token',s.outputTokens],['供应商总 Token',s.totalTokens]])$('modelUsageSummary').append(usageCard(label,field));const quality=['调用 '+formatCount(s.invocationCount),'成功 '+formatCount(s.status.completed),'失败 '+formatCount(s.status.failed),'结果不确定 '+formatCount(s.status.indeterminate),'处理中 '+formatCount(s.status.pending)];$('modelUsageQuality').textContent=quality.join(' · ')+'。未知用量不会计为 0；显示的已知合计可能不覆盖所有调用。';$('modelUsageDetails').innerHTML='';for(const [label,field] of [['缓存命中输入 Token',s.cacheHitInputTokens],['缓存未命中输入 Token',s.cacheMissInputTokens],['推理 Token',s.reasoningTokens],['调用耗时合计（毫秒）',s.durationMs]])$('modelUsageDetails').append(usageCard(label,field));const tokenCell=(row,key,knownKey)=>row[key]===null?'未知':formatCount(row[key])+'（已知 '+row[knownKey]+' / 调用 '+row.invocationCount+'）';renderUsageRows('modelUsageDaily',d.daily,[{key:'day'},{key:'invocationCount'},{format:r=>tokenCell(r,'inputTokens','inputKnown')},{format:r=>tokenCell(r,'outputTokens','outputKnown')},{format:r=>tokenCell(r,'totalTokens','totalKnown')}],'所选时间范围没有调用记录。');renderUsageRows('modelUsageBreakdown',d.byProviderModel,[{key:'provider'},{key:'model'},{key:'invocationCount'},{format:r=>tokenCell(r,'inputTokens','inputKnown')},{format:r=>tokenCell(r,'outputTokens','outputKnown')},{format:r=>tokenCell(r,'totalTokens','totalKnown')}],'暂无 Provider / 模型记录。');messageEl.textContent=d.filters.from||d.filters.to?'已按 UTC 日期筛选。':'当前显示全部历史记录。';if(d.dailyTruncated)messageEl.textContent+=' 日期趋势仅显示最近 90 天。';if(d.breakdownTruncated)messageEl.textContent+=' Provider / 模型分布仅显示前 50 组。'}catch(error){messageEl.textContent='用量读取失败：'+error.message;$('modelUsageSummary').innerHTML='';$('modelUsageDetails').innerHTML='';renderUsageRows('modelUsageDaily',[],[],'读取失败');renderUsageRows('modelUsageBreakdown',[],[],'读取失败')}}
$('usageRange7').onclick=()=>setUsageRange(7);$('usageRange30').onclick=()=>setUsageRange(30);$('usageRangeCustom').onclick=()=>{$('usageRange7').classList.remove('active');$('usageRange30').classList.remove('active');$('usageRangeCustom').classList.add('active')};$('usageFrom').onchange=()=>$('usageRangeCustom').click();$('usageTo').onchange=()=>$('usageRangeCustom').click();
$('reloadModelUsage').onclick=loadModelUsage;$('applyModelUsage').onclick=loadModelUsage;$('resetModelUsage').onclick=()=>{resetUsageDates();loadModelUsage()};

$('refresh').onclick=()=>loadAll();$('reloadDevices').onclick=()=>loadDevices();$('reloadEvents').onclick=()=>loadEvents();init();
</script></body></html>`;
