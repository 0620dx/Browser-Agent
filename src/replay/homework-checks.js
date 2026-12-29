// Additional assertions for the handoff's recorded workflow. Never executes an action.
export function homeworkChecks(flow, page, dialogs, until) {
  if (!flow?.evidence?.includes('workflows.jsonl#c144b386-2612-4755-a8a6-0cb94c634aaf')) return;
  if (flow.startUrl !== 'https://admin.yanquezhihong.cn/home' || flow.steps.length !== 10)
    throw new Error('Unexpected recorded workflow shape');
  const text = s => page.getByText(s,{exact:true});
  const title = flow.steps[4].target.text;
  const card = page.locator('.ant-card').filter({has:text('作业管理')});
  const rows = page.locator('li.ant-list-item:visible');
  const assignment = rows.filter({has:text(title)});
  const preview = text('预览附件');
  const listPath = new URL(flow.steps[3].target.url).pathname;
  const stats = text('总作业数');
  const visible = loc => loc.first().isVisible().catch(()=>false);
  const inList = async () => await visible(stats) && await visible(assignment);
  return {
    ready: () => visible(text(flow.steps[0].target.text)),
    scope(i) {
      if (i === 3) return [card,'homework-card'];
      if ([5,6,7].includes(i)) return [assignment,'assignment'];
      if (i === 8) return [dialogs.filter({has:preview}),'detail-dialog'];
    },
    async verify(i,timeout) {
      const path = i <= 2 ? new URL(flow.steps[1].target.url).pathname : listPath;
      const depth = ({7:1,8:2,9:1})[i] ?? 0;
      const check = ['','线下班入口','作业管理卡片','列表与统计','目标作业与统计',
        '标题点击后列表仍可见','再次点击后列表仍可见','详情含预览按钮',
        '附件正文已渲染','仅保留详情','已返回作业列表'][i];
      await until(async()=>{
        if (new URL(page.url()).pathname !== path || await dialogs.count() !== depth) return false;
        if (i <= 2) return await card.count()===1 && await visible(card);
        if (i === 7 || i === 9) return await visible(dialogs.getByText('预览附件',{exact:true}))
          && await visible(dialogs.getByText(title,{exact:false}));
        if (i === 8) {
          const body = dialogs.filter({has:page.getByText(/第\s*1\s*题/)});
          return await body.count()===1 && await visible(body.getByText(/第\s*2\s*题/));
        }
        return await inList() && await assignment.count()===1;
      },'未验证：'+check,timeout);
      return {check,path,dialogs:depth,...(i>=3 ? {visibleListItems:await rows.count()} : {})};
    }
  };
}

