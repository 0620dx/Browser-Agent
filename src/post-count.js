// Shared by the dashboard and the API. Do not treat a year, URL or waiting
// time as a post count. Multiple conflicting counts require clarification.
export function countInGoal(goal){
  const parse=s=>{
    if(/^\d+$/.test(s))return Number(s);
    const digit=c=>c==='两'?2:'零一二三四五六七八九'.indexOf(c);
    if(s==='百'||s.includes('百'))return 100;
    if(s.includes('十')){
      const [a,b]=s.split('十');
      if(s.split('十').length!==2||a.length>1||b.length>1)return NaN;
      return 10*(a?digit(a):1)+(b?digit(b):0);
    }
    return Number([...s].map(digit).join(''));
  };
  const src=String(goal||'').normalize('NFKC');
  const nums=new Set();
  for(const m of src.matchAll(/([0-9]+|[零一二两三四五六七八九十百]+)\s*(?:个\s*(?:帖子|主题|贴子|帖|贴|记录)|篇|条|帖子|贴子|帖|贴|topics?\b|posts?\b|个(?=\s*(?:[，。,.!！]|$)))/gi)){
    if(/(?:每|第|前往第|后退)\s*$/.test(src.slice(0,m.index)))continue;
    nums.add(parse(m[1]));
  }
  if(nums.size>1)throw Error('要求中有多个帖子数量，请只写一个本轮目标。');
  if(!nums.size)return null;
  const [n]=nums;
  if(!Number.isInteger(n)||n<1||n>50)throw Error('当前仅支持本页 1–50 帖，未发送给模型。');
  return n;
}
export function checkCount(goal,target){
  const n=countInGoal(goal);
  if(!Number.isInteger(target)||target<1||target>50)throw Error('本轮目标应为 1–50 帖');
  if(n!==null&&n!==target)throw Error('文字要求 '+n+' 帖，与本轮目标 '+target+' 帖不一致。请先统一数量。');
  return target;
}
