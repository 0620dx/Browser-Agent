using System;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

// Private stdin/stdout protocol. Page messages supply recording or picker data only,
// never toolbar actions or host commands. No CDP; network metrics are opt-in.
public sealed partial class AgentHost : Form {
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly TabControl tabs = new TabControl { Dock=DockStyle.Fill };
    readonly FlowLayoutPanel bar = new FlowLayoutPanel { Dock=DockStyle.Top, Height=48, Padding=new Padding(4) };
    readonly Label status = new Label { Dock=DockStyle.Top, Height=32, Padding=new Padding(9,3,0,0), AutoEllipsis=true };
    readonly TextBox label = new TextBox { Width=120,MaxLength=60, AccessibleName="标签名" };
    readonly TextBox xpath = new TextBox { Width=310,MaxLength=2048, AccessibleName="XPath" };
    readonly Button start,stop,play,save,pick,copy,restore,back;
    readonly WebView2[] views = new WebView2[2];
    CoreWebView2Environment env;
    string origin;
    void Send(object data){ Console.WriteLine(json.Serialize(data)); }
    Button ActionButton(string title,string cmd) {
        var b=new Button {Text=title,AutoSize=true,Enabled=false};
        b.Click+=(o,e)=>{
            if((cmd=="back"||cmd=="save"||cmd=="pick")&&tabs.SelectedIndex!=0){status.Text="请切回操作页进行拾取或保存";return;}
            Send(new {action=cmd,label=label.Text,xpath=xpath.Text});
        };
        bar.Controls.Add(b);return b;
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool ShowWindow(IntPtr hwnd,int cmd);
    public AgentHost(string dir) {
        Text="Browser Agent · 兼容录制";
        Width=Math.Min(Screen.PrimaryScreen.WorkingArea.Width,1480); Height=Math.Min(Screen.PrimaryScreen.WorkingArea.Height,930); MinimumSize=new Size(960,600);
        Font=new Font("Microsoft YaHei UI",10);
        Controls.Add(tabs); Controls.Add(status); Controls.Add(bar);
        start=ActionButton("开始录制","start"); stop=ActionButton("停止保存","stop");
        restore=ActionButton("上次录制","restore");
        play=ActionButton("立即回放","play");
        back=ActionButton("后退","back");
        pick=ActionButton("拾取元素","pick");
        bar.Controls.Add(new Label {Text="标签名",AutoSize=true,Padding=new Padding(0,5,0,0)});
        bar.Controls.Add(label);
        bar.Controls.Add(new Label {Text="XPath",AutoSize=true,Padding=new Padding(0,5,0,0)});
        bar.Controls.Add(xpath);
        copy=new Button {Text="复制路径",AutoSize=true,Enabled=false};
        xpath.TextChanged+=(o,e)=>copy.Enabled=xpath.TextLength>0;
        copy.Click+=(o,e)=>{
            try{Clipboard.SetText(xpath.Text);status.Text="已复制 XPath";}
            catch{xpath.Focus();xpath.SelectAll();status.Text="剪贴板正忙，请按 Ctrl+C 复制";}
        };
        bar.Controls.Add(copy);save=ActionButton("保存标签","save");
        BuildInspector();bar.AutoSize=true;
        status.Text="正在启动 WebView2…";
        Shown+=async (o,e)=>{
            try{
                env=await CoreWebView2Environment.CreateAsync(null,dir,null);
                ShowWindow(Handle,5);Activate();
                Send(new {ready=true});
                while(!IsDisposed) {
                    var line=await Task.Run(()=>Console.ReadLine());
                    if(line==null)break;
                    var cmd=json.Deserialize<Dictionary<string,object>>(line);
                    try {
                        var value=await Run(cmd);
                        Send(new {id=cmd["id"],value=value});
                    }catch(Exception err){Send(new {id=cmd["id"],error=err.GetBaseException().Message});}
                }
            }catch(Exception err){Console.Error.WriteLine(err.GetBaseException().Message);}
            if(!IsDisposed)Close();
        };
    }
    bool Same(string url){
        Uri u;
        return Uri.TryCreate(url,UriKind.Absolute,out u) && u.UserInfo=="" &&
            u.GetLeftPart(UriPartial.Authority)==origin;
    }
    async Task Open(int idx,string url){
        if(origin==null)origin=new Uri(url).GetLeftPart(UriPartial.Authority);
        if(!Same(url))throw new Exception("请重新打开目标网站");
        if(views[idx]!=null){var old=tabs.TabPages[idx];tabs.TabPages.Remove(old);old.Dispose();}
        var page=new TabPage(idx==0?"操作页":"回放页");
        WebView2 w=views[idx]=new WebView2 { Dock=DockStyle.Fill };
        page.Controls.Add(w);tabs.TabPages.Add(page);tabs.SelectedTab=page;
        await w.EnsureCoreWebView2Async(env);
        var core=w.CoreWebView2;
        AttachDiagnostics(w,idx);
        core.NewWindowRequested+=(o,e)=>{e.Handled=true;status.Text="兼容模式不自动打开弹出窗口";};
        var recent=new Queue<DateTime>();
        core.NavigationStarting+=(o,e)=>{
            if(!Same(e.Uri)){e.Cancel=true;status.Text="仅支持同站操作，已停止跨站跳转";return;}
            var path=new Uri(e.Uri).AbsolutePath;
            if(path.TrimEnd('/').EndsWith("/error-page",StringComparison.OrdinalIgnoreCase)){
                var now=DateTime.UtcNow;
                while(recent.Count>0&&(now-recent.Peek()).TotalSeconds>30)recent.Dequeue();
                recent.Enqueue(now);
                if(recent.Count>=3){
                    e.Cancel=true;
                    status.Text="站点连续进入错误页，已暂停。请关闭兼容窗口。";
                    Send(new {blocked=idx});
                    return;
                }
            }
            Send(new {nav=idx,path=path});
        };
        core.NavigationCompleted+=(o,e)=>{
            if(w==views[idx]){
                if(idx==tabs.SelectedIndex)ResetInspector();
                Send(new {loaded=idx,success=e.IsSuccess});
            }
        };
        if(idx==0)core.WebMessageReceived+=(o,e)=>{
            if(!Same(e.Source))return;
            var data=e.WebMessageAsJson;
            if(data.Length<14000)Send(new {click=data});
        };
        core.Navigate(url);
    }
    async Task<object> Run(Dictionary<string,object> cmd) {
        int i=Convert.ToInt32(cmd["tab"]);
        switch((string)cmd["op"]){
        case "open":await Open(i,(string)cmd["url"]);return true;
        case "back":
            if(!views[i].CoreWebView2.CanGoBack)throw new Exception("没有可返回的历史页面");
            views[i].CoreWebView2.GoBack();return true;
        case "eval":
            var core=views[i].CoreWebView2;
            if(!Same(core.Source))return null;
            return await core.ExecuteScriptAsync((string)cmd["script"]);
        case "details": Display(cmd);return true;
        case "path": xpath.Text=(string)cmd["xpath"];xpath.SelectAll();return true;
        case "state":
            step=Convert.ToInt32(cmd["step"]);run=Get(cmd,"run");
            bool rec=(bool)cmd["recording"], picking=(bool)cmd["picking"], free=!(bool)cmd["busy"]&&!picking;
            pick.Enabled=!(bool)cmd["busy"];pick.Text=picking?"取消拾取":"拾取元素";
            if(picking)views[0].Focus();
            back.Enabled=free&&rec;
            restore.Enabled=free&&!rec;
            start.Enabled=free&&!rec; stop.Enabled=save.Enabled=rec&&free;
            play.Enabled=free&&!rec&&(bool)cmd["saved"];
            status.Text=(string)cmd["message"];return true;
        case "select": tabs.SelectedIndex=i;Activate();return true;
        default:throw new Exception("未知指令");
        }
    }
}
