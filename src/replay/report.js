// Offline, no scripts or remote resources. All page/model-derived strings are escaped.
export function renderReport(report) {
  const escape = v => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;');
  const steps = report.steps || [];
  const passed = steps.filter(x=>x.ok).length;
  const label = report.ok ? '回放通过' : '回放未通过';
  const photo = s => /^step-\d+\.png$/.test(s.validation?.screenshot) ? s.validation.screenshot : '';
  const preview = steps.find(s=>s.validation?.dialogs===2 && photo(s));
  const rows = steps.map(s=>{
    const note = escape(s.error || s.validation?.check || s.action);
    return '<tr><td>'+s.index+'</td><td>'+escape(s.target?.text || s.target?.accessibleName || s.action)+'</td>'+
      '<td>'+escape(s.locatedBy)+'</td><td>'+(photo(s)?'<a href="'+photo(s)+'">'+note+'</a>':note)+'</td>'+
      '<td>'+escape(s.validation?.dialogs ?? '—')+'</td><td>'+escape(s.durationMs)+' ms</td></tr>';
  }).join('');
  const responses = (report.responses || []).map(r=>'<p><code>'+escape(r.path)+'</code>　HTTP '+escape(r.status)+
    (r.code?' · '+escape(r.code):'')+(r.count!=null?' · '+escape(r.count)+' 条':'')+'</p>').join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Browser Agent · ${label}</title>
<style>
body{background:#f4f6f9;color:#162e44;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif;margin:0}
main{max-width:1040px;margin:auto;padding:40px 4%}h1{margin:14px 0 5px;letter-spacing:-1px}
small{font-weight:650;color:#366579;letter-spacing:1px}h2{font-size:18px;margin:28px 0 10px}
section{background:white;border:1px solid #dbe4ea;padding:20px;border-radius:10px;overflow:auto}
a{color:#076a66;text-underline-offset:4px}p{margin:5px 0}table{border-collapse:collapse;width:100%;white-space:nowrap;text-align:left}
th,td{padding:9px;border-bottom:1px solid #edf1f5}th{color:#456276}img{display:block;width:100%;border-radius:8px}
b{color:${report.ok?'#087460':'#aa312e'}}code{word-break:break-word}
</style><main><small>BROWSER AGENT　/　UI REPLAY　·　${escape(report.startedAt)}</small>
<h1><b>${label}</b>　${passed} 步通过</h1><p>${escape(report.workflow)}</p>
<p>${escape(report.runtime?.channel)} ${escape(report.runtime?.browserVersion)}　·　Playwright ${escape(report.runtime?.playwrightVersion)}　·　${report.login?.required?'人工登录后继续':report.login?.completed?'起始页就绪':'登录未确认'}</p>
${report.error?'<p><b>'+escape(report.error)+'</b></p>':''}
<h2>执行记录</h2><section><table><thead><tr><th>步骤</th><th>目标</th><th>定位方式</th><th>验证结果 / 截图</th><th>弹窗数</th><th>耗时</th></tr></thead><tbody>${rows}</tbody></table></section>
${responses?'<h2>页面触发的响应</h2><section>'+responses+'</section>':''}
${preview?'<h2>附件预览 · 第 '+preview.index+' 步</h2><img src="'+photo(preview)+'" alt="浏览器实拍">':''}
<p><a href="report.json">原始报告</a>　<a href="replay.log">运行日志</a>　<a href="events.jsonl">事件明细</a></p></main></html>`;
}
