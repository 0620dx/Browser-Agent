// Compiled alongside WebViewHost.cs. The panel is outside the business DOM.
public sealed partial class AgentHost {
    readonly Panel side=new Panel {Dock=DockStyle.Right,Width=392,Visible=false,BackColor=Color.FromArgb(240,245,249)};
    readonly FlowLayoutPanel content=new FlowLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(10),AutoScroll=true,WrapContents=false,FlowDirection=FlowDirection.TopDown};
    readonly ListBox network=new ListBox {Width=348,Height=162,HorizontalScrollbar=true,IntegralHeight=false,Font=new Font("Consolas",9)};
    readonly Dictionary<string,string> routes=new Dictionary<string,string>();
    readonly Dictionary<string,Pending> inflight=new Dictionary<string,Pending>();
    readonly string salt=Guid.NewGuid().ToString();
    readonly Label result=new Label(),nodeInfo=new Label(),attributes=new Label(),crumbs=new Label(),summary=new Label();
    readonly TextBox cssBox=new TextBox {Width=347,ReadOnly=true,BackColor=Color.White,AccessibleName="CSS 选择器"};
    Button switchPanel,toggleNet;
    int observed,failed,position,step;
    string run="";
    bool watching;
    class Pending {
        public long start;
        public string category;
        public int copies,step;
        public string run;
    }
    static string Get(Dictionary<string,object> msg,string name){
        object value;
        return msg.TryGetValue(name,out value)?Convert.ToString(value):"";
    }
    Button Tool(string text,Control row,Action act){
        var b=new Button {Text=text,AutoSize=true,MinimumSize=new Size(64,28),FlatStyle=FlatStyle.Flat,BackColor=Color.White,ForeColor=Color.FromArgb(18,58,79)};
        b.FlatAppearance.BorderColor=Color.FromArgb(191,210,220);
        b.Click+=(o,e)=>act();row.Controls.Add(b);return b;
    }
    void Caption(Label label,string text,int height,bool heading=false){
        label.Width=346;label.Height=height;label.AutoEllipsis=true;label.Text=text;
        label.ForeColor=heading?Color.FromArgb(1,100,98):Color.FromArgb(34,56,77);
        if(heading)label.Font=new Font(Font,FontStyle.Bold);
        content.Controls.Add(label);
    }
    FlowLayoutPanel Row(){
        var row=new FlowLayoutPanel {Width=350,Height=38,Margin=Padding.Empty,WrapContents=false};
        content.Controls.Add(row);return row;
    }
    void PanelVisible(bool visible){
        side.Visible=visible;
        switchPanel.Text=visible?"收起面板":watching?"调试面板 · 记录中":"调试面板";
    }
    void Inspect(string move,int index){
        if(!pick.Enabled||pick.Text=="取消拾取"){status.Text="请先结束拾取或等待回放完成";return;}
        if(tabs.SelectedIndex<0)return;
        Send(new {action="inspect",tab=tabs.SelectedIndex,xpath=xpath.Text,move=move,index=index});
    }
    void ResetInspector(){
        position=0;cssBox.Clear();result.Text="拾取元素或测试工具栏里的 XPath";
        nodeInfo.Text=attributes.Text=crumbs.Text="";
    }
    void Display(Dictionary<string,object> cmd){
        if(Convert.ToInt32(cmd["tab"])!=tabs.SelectedIndex||xpath.Text!=Get(cmd,"original"))return;
        string path=Get(cmd,"path");
        if(path.Length>0&&path.Length<=2048)xpath.Text=path;
        position=Convert.ToInt32(cmd["index"]);
        result.Text=Get(cmd,"message");nodeInfo.Text=Get(cmd,"node");
        attributes.Text=Get(cmd,"attrs");crumbs.Text=Get(cmd,"tree");cssBox.Text=Get(cmd,"css");
        status.Text=result.Text;
    }
    void BuildInspector(){
        side.Controls.Add(content);Controls.Add(side);
        Controls.SetChildIndex(side,1); // dock top controls, then side, then fill the remaining space with tabs
        switchPanel=Tool("调试面板",bar,()=>PanelVisible(!side.Visible));
        Tool("测试 XPath",bar,()=>{PanelVisible(true);Inspect("",0);});
        Caption(new Label(),"元素检查     /     当前标签页",28,true);
        Caption(result,"拾取元素或测试工具栏里的 XPath",27);
        var row=Row();
        Tool("上一项",row,()=>Inspect("",position-1));Tool("下一项",row,()=>Inspect("",position+1));
        Tool("重新检测",row,()=>Inspect("",0));
        Caption(nodeInfo,"",26,true);Caption(attributes,"",65);Caption(crumbs,"",49);
        var tree=Row();
        Tool("父元素",tree,()=>Inspect("parent",0));Tool("首个子项",tree,()=>Inspect("child",0));
        Tool("前同级",tree,()=>Inspect("prev",0));Tool("后同级",tree,()=>Inspect("next",0));
        Caption(new Label(),"CSS 选择器",24,true);
        content.Controls.Add(cssBox);
        Tool("复制 CSS",Row(),()=>{
            if(cssBox.TextLength==0)return;
            try{Clipboard.SetText(cssBox.Text);status.Text="已复制 CSS";}
            catch{cssBox.Focus();cssBox.SelectAll();status.Text="请按 Ctrl+C 复制";}
        });
        Caption(new Label(),"网络诊断     /     操作页 + 回放页",30,true);
        var controls=Row();
        toggleNet=Tool("开启网络诊断",controls,ToggleDiagnostics);
        Tool("清屏",controls,()=>{network.Items.Clear();observed=failed=0;Totals();});
        Caption(summary,"默认关闭 · 只记录开启后的同站请求",26);
        content.Controls.Add(network);
        Caption(new Label(),"序号为匿名路径编号。仅记录类型、方法、状态和响应头耗时。清屏不删除监控日志。",59);
        xpath.TextChanged+=(o,e)=>ResetInspector();
        tabs.SelectedIndexChanged+=(o,e)=>ResetInspector();
    }
    void Totals(){
        summary.Text=(watching?"记录中":"已停止")+"  ·  已响应 "+observed+"  ·  异常 "+failed;
    }
    string Fingerprint(string value){
        using(var h=System.Security.Cryptography.SHA256.Create()){
            return Convert.ToBase64String(h.ComputeHash(System.Text.Encoding.UTF8.GetBytes(salt+value)));
        }
    }
    void EnableFilter(CoreWebView2 core,bool enable){
        if(enable)core.AddWebResourceRequestedFilter(origin+"/*",CoreWebView2WebResourceContext.All);
        else core.RemoveWebResourceRequestedFilter(origin+"/*",CoreWebView2WebResourceContext.All);
    }
    void ToggleDiagnostics(){
        bool desired=!watching;
        try {
            foreach(var w in views)if(w!=null&&!w.IsDisposed&&w.CoreWebView2!=null)EnableFilter(w.CoreWebView2,desired);
        }catch{
            watching=false;inflight.Clear();toggleNet.Text="开启网络诊断";summary.Text="诊断未启用 · 请重新打开窗口";Send(new {diagnostics=false});return;
        }
        watching=desired;inflight.Clear();
        toggleNet.Text=watching?"停止网络诊断":"开启网络诊断";Totals();
        Send(new {diagnostics=watching});
    }
    void AttachDiagnostics(WebView2 w,int idx){
        var core=w.CoreWebView2;
        if(watching)EnableFilter(core,true);
        core.WebResourceRequested+=(o,e)=>{
            if(!watching||views[idx]!=w)return;
            try{
                var req=e.Request;
                if(!Same(req.Uri))return;
                string key=Fingerprint(idx+"|"+req.Method+"|"+req.Uri);
                Pending p;
                if(inflight.TryGetValue(key,out p)){p.copies++;p.step=0;p.run="";return;}
                if(inflight.Count>=512)inflight.Clear();
                inflight[key]=new Pending{start=System.Diagnostics.Stopwatch.GetTimestamp(),category=e.ResourceContext.ToString(),copies=1,step=idx==1?step:0,run=idx==1?run:""};
            }catch{/* Observational only: never change a request or its response. */}
        };
        core.WebResourceResponseReceived+=(o,e)=>{
            if(!watching||views[idx]!=w)return;
            try{
                var req=e.Request;
                if(!Same(req.Uri))return;
                string key=Fingerprint(idx+"|"+req.Method+"|"+req.Uri);
                Pending p;
                if(!inflight.TryGetValue(key,out p))return;
                // Overlapping identical requests have no reliable one-to-one timing.
                if(p.copies>1)p.start=0;
                if(--p.copies==0)inflight.Remove(key);
                var elapsed=p.start==0?-1:(System.Diagnostics.Stopwatch.GetTimestamp()-p.start)*1000/System.Diagnostics.Stopwatch.Frequency;
                if(elapsed>120000)elapsed=-1;
                string route,keyPath=Fingerprint(new Uri(req.Uri).AbsolutePath);
                if(!routes.TryGetValue(keyPath,out route)){
                    if(routes.Count>=512)route="R+";
                    else {route="R"+(routes.Count+1).ToString("000");routes[keyPath]=route;}
                }
                var code=e.Response.StatusCode;
                string method=req.Method;
                if(Array.IndexOf(new[]{"GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"},method)<0)method="OTHER";
                observed++;if(code>=400||code==0)failed++;
                Totals();
                if(network.Items.Count>=150)network.Items.RemoveAt(0);
                network.Items.Add((idx==0?"操作 ":p.step>0?"回放"+p.step+" ":"回放 ")+route+" "+method+" "+code+" "+(elapsed<0?"—":elapsed+"ms")+" "+p.category);
                network.TopIndex=Math.Max(0,network.Items.Count-network.ClientSize.Height/network.ItemHeight);
                Send(new {resource=true,tab=idx,method=method,route=route,code=code,duration=elapsed,category=p.category,step=p.step,run=p.run});
            }catch{/* No raw URL, header, body or exception text is logged. */}
        };
    }
}
