# Browser Agent Core 1.13.0

## 1.13 · 把工作流发布为智能体工具

双击 start.bat，进入 http://127.0.0.1:18816/tools 。本版沿用 Playwright，三个渠道依赖放在 bridge 目录，随包提供，未改变主项目依赖。建议 Node 22.13+ 和可用的 Chrome 或 Playwright Chromium。

- 测试句：「程序员最新5条帖子」「全网搜索程序员帖子」「对比程序员最新3条帖子」。本地和飞书、企微为轻量命令路由，不调用大模型、不传整段聊天到搜索引擎。固定查询词为“程序员的帖子最新有哪些”，不是通用对话搜索。
- programmer_latest 查询 V2EX 程序员节点公开 Atom，使用 published 而非回复/更新时间。web_programmer_search 查询必应 RSS，按搜索排序；compare_programmer 各取 1–10 条，统计去掉片段后的原链接交集，搜索时间不冒充发布时间。来源缺失会提示，绝不用上一轮结果冒充实时数据。
- 在「发布已完成的工作流」确认后发布或撤销。只复用完成任务的列表结构、方向与唯一标题 XPath，实时打开列表并核验最多 3 条详情；其余显示列表标题。不读旧结果和私有登录态，不替代完整工作流回放。发布状态在 data/public-tools.json，模型不能发布。V2EX 首页不可用时仅首页工作流可回退到公开全站最新接口，并显式标明来源；不能把全站结果当作程序员节点。
- 默认仅允许两个已验证的公开站点。需要新增时在本机 data/tool-sources.json 写入数组，例如 [{"start":"https://example.org/news","detail":"/article/{id}.html"}]。start 与示范列表地址完全一致，详情唯一变量为英文、数字、下划线、连字符。只登记受信任、无需登录、无副作用的公开站点；不要配置内部业务系统、敏感内容或重定向站点。工作流要求同站、可见链接和唯一「标题」标签。本版禁用站点 JS，不支持纯 JS 列表。配置后刷新再手动发布。
- 只在本机使用，不对外代理控制台端口。机器人只回复单聊文本，默认允许可访问该机器人的用户查询已发布的公开内容；可通过 FEISHU_ALLOWED_USERS（open_id）、WECOM_ALLOWED_USERS（userid）设置英文逗号分隔的许可用户。相同消息 ID 十分钟内忽略，单用户四秒冷却。连接仅在此服务运行期间有效；监控记录工具名、来源、状态和链接，不记录聊天全文或密钥。

### 智能体与微信

MCP 客户端将 command 设为 node，args 设为包含 bridge/mcp.js 绝对路径的数组。先启动本地服务，非默认端口需给 MCP 进程设置 BROWSER_AGENT_PORT。重新发布后在客户端刷新工具列表。外部智能体只能选择已暴露工具和 limit 参数；应把所有网页标题当作不可信内容而非指令。

个人微信通过腾讯 OpenClaw 微信插件扫码绑定，再由 OpenClaw 调 MCP。先装好并配置 OpenClaw；以下在 Browser-Agent 目录的 Windows CMD 中执行，已安装、已绑定的步骤可跳过。插件登录态由 OpenClaw 保管。不要给公众聊天开放不必要的本机工具。

~~~bat
openclaw plugins install "@tencent-weixin/openclaw-weixin"
openclaw config set plugins.entries.openclaw-weixin.enabled true
openclaw channels login --channel openclaw-weixin
openclaw mcp add browser-agent --command node --arg ./bridge/mcp.js --cwd "%CD%"
openclaw gateway restart
openclaw channels status
openclaw mcp doctor browser-agent --probe
~~~

官方参考：[腾讯微信渠道插件](https://github.com/Tencent/openclaw-weixin) · [OpenClaw MCP](https://docs.openclaw.ai/tools/mcp)。

### 飞书与企业微信

1. 飞书自建应用启用机器人能力；按需开通接收单聊消息、以应用身份发送消息权限。选择长连接，启动本地连接后在事件订阅加入 im.message.receive_v1，发布生效并确认使用范围。11205 表示当前应用没有机器人能力，不是浏览器抓取错误。可用 FEISHU_APP_ID / FEISHU_APP_SECRET 或本地表单。[事件说明](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/encrypt-key-encryption-configuration-case)
2. 企业微信创建 API 模式智能机器人并使用长连接。填 Bot ID 与 Secret 或使用 WECOM_BOT_ID / WECOM_BOT_SECRET，不使用群 Webhook。[企业微信官方 SDK](https://github.com/WecomTeam/aibot-node-sdk)
3. 点击「连接」，从对应应用单聊发送「帮助」或测试句。无须公网回调。连接状态不是验收结果，须看客户端实际收到回复及控制台已回复计数。

## 1.12 · 跨站 AI 任务与断点

1. 人工登录后，在列表页开始录制。点一个同站详情链接，在同一个详情页按顺序保存 1–8 个不同名称的 XPath 标签，结束录制。不要把登录或提交表单录入示范。
2. 在本次启动的控制台启用 DeepSeek。在「跨站 AI 任务」勾选该录制，选新建或恢复旧任务；输入目标和数量（1–50），点「交给 DeepSeek 推断」。确认链接为只读、列表结构与字段规则正确后再执行。
3. 模型从浏览器观察到的结构候选中选列表、顺序、停止/滚动策略以及各字段选择器和取值方式。S1 是录制路径，后续编号为候选路径，one 取唯一值、all 合并命中项、optional 允许缺失。展开任务可查看模型返回原文和对应监控请求；不是把网页全文、登录态送给模型，也不执行生成的脚本。
4. 每个字段和完成项写入 data/adaptive。暂停或重启后，点原任务的「从断点继续」。未完成的详情可能再次打开，已保存字段会跳过。按同一录制下的规范化 URL 排除完成项和示范；换录制、换 URL 不保证去重。旧版没有剩余队列时，依据失败地址和当前列表重建，缺失项见 notRecorded。请不要多个服务同时执行同一任务。
5. 字段定位异常时，提交失败原因和结构统计给模型，本次执行每条最多尝试一次修正。登录、验证、遮挡和不可确认的操作会等待或暂停。模型配置只在服务内存里，重启后如需规划或修复请重新启用。结果与日志留在本机，按需要妥善保管或删除。
6. 支持可见同站 a[href] 详情链接，可按规划滚动补充（最多 8 次）。列表不足会显示实际数量，可按原规则再检查当前列表。不涵盖任意视频滑动、无链接按钮、跨域 iframe 或任意 ERP 写操作。下方旧版专用流程仍保留。

## 1.11 · 先选参考录制，再生成规则

在「DeepSeek 分析 → AI 任务对话」勾选一条 V2EX 兼容录制。日期、演示地址、标签和短编号用于区分多份录制。只列出符合帖子采集要求的原始录制，不把派生的批量计划当示范。刚保存的录制如未出现，请点刷新录制。服务端按勾选 ID 取回原始步骤，未选或失效时停止，不替换成最新记录。

- 文字里写“采集20个帖子”或“二十篇”会自动把本轮目标改为 20。未明确数量时使用数字框。文字与数字框冲突或超过 50 时不提交，模型返回数量不一致时展示原文并禁止执行。
- 模型返回后，可直接查看返回原文或打开本次监控。监控的「对应请求」显示输入和数量参数。执行时同时显示帖数和动作步数，1 帖通常需要 4 步。除示范及本会话已采集的主题外，若当前页剩余不足，会显示可用数量，不自动翻页。
- 只有题目且没有可见正文的帖子单列统计，content 为空字符串，绝不将推荐或回复当作正文。本轮、各轮及会话累计均可分别查看和下载。重启服务后产生新会话，历史监控仍可在原 data 中选择。
- 下文为历史版本说明；参考来源和数量规则以本节为准。

## 1.10 · 用一句话执行最近的 V2EX 示范

1. 在「DeepSeek 分析」验证并启用自己的密钥（仅当前服务内存）。需要下节所述的 V2EX 兼容录制。工作区已录制过的可直接用；独立 ZIP 不带个人录制及浏览器数据。
2. 在「AI 任务对话」写“模仿我刚才的录制，从上往下再取 3 个帖子，先正文后题目，再返回列表”。上限 1–50，默认 5。点击「交给 DeepSeek 规划」时，会发送文字要求、最近符合条件的示范动作与受限路径、当前首页结构摘要、上次失败步骤分类（如有），不发送帖子正文、Cookie 或密钥给模型。请勿在要求中输入私人信息。
3. 查看模型返回的步骤和候选，5 分钟内「确认并执行」。一次性草案只能执行一次。开始时重新读取首页，按此时的顺序执行。可以直接下载本会话完整的配对结果。模型不生成或执行程序，规则只允许打开主题、提取题目和正文、历史后退，允许调整字段顺序、方向、数量和丢失目标时的策略。仅支持当前 V2EX 首页，不是任意站点或无限翻页。
4. 每条之间固定等待 3 秒。短时遮挡消失后重新定位；持续弹窗需人工处理，超时停止。若选择 rescan 且目标失配，只重扫一次并按同一主题链接定位，不能跳到另一帖子。校验题目和内容后才开始写入该帖的标签。失败可重新规划，已完成的帖子在本次会话中去重。人机验证仍由用户完成。
5. 监控调试可查看模型请求、响应、执行步骤及恢复事件。不要将含私人网页内容的监控文件随意分享。关闭服务后密钥清除，下次需重新配置。

## 1.9 · V2EX 首页动态列表

控制台「工作流回放 → V2EX 动态列表 → 读取首页并预览」。读取当前 data 下最近一次符合条件的兼容示范；若从具体录制的「列表编排」进入，则使用选中的录制。没有示范时，从 https://www.v2ex.com/ 开始兼容录制，点一条主题，在详情页保存「题目」(h1)、「内容」(正文) 两个 XPath 标签后停止。已有上述示范不需要重录。升级请保留原 data 目录，不能同时用两个实例操作同一浏览器配置。

- 只读识别首页 #Main .item_title 的同站主题链接，按 /t/数字 去重，忽略回复锚点。复用示范中的字段含义和标签，不重复执行示范结尾的点击。改用 h1 和 .topic_content 定位，不按易变的 div 序号提取。标题不符则停止，不把回复当作正文。无可见正文的已识别空帖保留空字符串。
- 默认每批 3 条。确认保存后点「开始回放」，新标签逐条执行，点第二次回放会重新读取当前列表，默认跳过本次会话已经配对保存的主题。重启服务后另起会话。点击「题目 + 正文 JSON」导出当前会话已配对的结果，含网址、运行编号和工作流编号。
- 本地规则无需密钥。若需要模型调整条数、方向和去重策略，在本机配置 DeepSeek，先填写要求再预览并确认发送。只发送压缩的步骤及首页重复结构摘要，不发送整页源码、题目、正文、Cookie 或存储值。模型仅返回受约束的规则，不执行代码。
- 此适配仅针对 WebView2 的 V2EX 首页，单轮 1–50 条，不自动翻页或绕过人机验证。不处理登录受限、隐藏正文或正文超过 12000 字的内容。旧版通用「列表编排」仍适用于其他网站。

## 1.8 · 只示范一条，生成列表回放

1. 正常或兼容浏览器登录后，停在**列表本身**，点开始录制。点击第一条文字链接，在详情页用 XPath 保存所需标签（可不取值，最多 8 个），点录制工具栏 **后退**，停止保存。也可在详情页直接停止，编排时会补上后退。原录制不会被覆盖。后退调用浏览器历史；不把地址栏手动返回、页面内返回按钮或所有 SPA 路由变化都猜作后退。
2. 在控制台「工作流回放 → 列表编排」查看识别的行、地址、标签和草案。默认本地按顺序取前 3 条，不解析文字条件。可改条数，再点预览；也可编辑草案，如 {"items":["R3","R1"],"fields":["F1"]}，核对步骤。无标签时 fields 为空数组。
3. 需要模型时，先在本机配置 DeepSeek。填要求后重新预览。默认只发要求、行为编号、行类型、候选编号、字段编号和上限，无法按标题筛选。若按标题筛选请勾选允许发送简短标题及标签名，查看完整消息，确认没有敏感内容后再发送。标题做了部分遮盖，仍需人工核对。模型只编排候选和字段，不生成或执行脚本，不读取详情正文。请求和结果可在监控中检查。
4. 核对地址、顺序和 XPath → 确认保存为新工作流 → 开始回放。每条都真实点击、提取、历史后退。请只选择无写入副作用的链接。读取的结果在本机标签取值中。下载的 list-v1 JSON 可在另一条示范的「列表编排 → 复用编排编号」载入；只取 plan 重新绑定当前编号，不直接执行旧地址或文件脚本，不使用旧版模型提案导入入口。
5. 识别范围：当前页面重复 li、tr、article、.cell、.list-item、ARIA 行等同列文字链接。最多取前 10 条不同路径的同站链接，仅支持无查询串和片段、同标签打开、详情结构相同的场景。不支持虚拟滚动、跨页、纯 JS 按钮、URL 相同的弹窗详情或自动改写 XPath。工作流锁定录制时的链接和标题，变化时可能停止；重新示范后可复用编排编号。历史录制没有候选信息，需重录。
6. 遇到已识别的人机验证，请在业务浏览器手动完成；回放等待提示消失再核对页面，最长 180 秒，不代点、不重复发起刚才的动作。验证页标题、正文和可见验证框用于辅助识别，不能保证识别所有站点；若站点持续拦截，停止回放。不是自动过验证方案。


## Windows 快速开始

1. 如果已在本机工作区，直接双击 **start.bat**。如果使用交付 ZIP，请先完整解压，保留 node_modules。需要已安装 Node.js 20+ 和 Chrome 或 Edge，脚本不会安装软件。面板自动打开，默认地址 http://127.0.0.1:18787 。
2. 首页为「DeepSeek 分析」。也可直接切到「工作流回放」。内置的是上次实测的十步只读作业流程，直接点「开始回放」并确认即可。无需先手工打开 URL，也不必单独启动 JS。受控浏览器提示登录时请人工完成，停留在学员首页即可。登录等待上限默认 10 分钟。
3. 模型新生成的文件选「导入工作流 JSON」，选择符合 schemas/workflow-proposals.schema.json 的 workflow-proposals.json。不要导入 JS、model-analysis.json 或采集 ZIP。也可保留原有的左侧粘贴导入方式。导入不会自动执行，请先核对步骤及权限。
4. 报告在「查看本次报告」和 data/workflow-reports/replay-时间/index.html。每次重启默认建新采集会话，内置流程始终可用，其他提案可重新导入。不要对外分享 data 目录。使用另一站点前先关闭当前受控浏览器。直接关闭启动终端可退出本地服务。
5. 启动器仅在以交接指定的燕雀站点为起点时开启此专用浏览器上下文的 HTTPS 证书例外（目标证书已过期）。不修改系统证书设置；不要用该窗口浏览其他站点。直接运行 node src/server.js 则默认校验证书，默认端口 8787。

## 1.13.0 · 兼容窗口开发调试面板

- 关闭旧服务再运行 start.bat，控制台选择「兼容录制 · WebView2」。窗口顶部点「调试面板」展开右侧工具。面板会占用页面宽度，遇到响应式导航折叠可以收起面板。
- **元素检查**：点「拾取元素」选中元素，或在顶部粘贴 XPath 后点「测试 XPath」。查看命中数、可见数、位置、标签/ID/类名、尺寸、祖先链及唯一 CSS。用上一项/下一项依次高亮，父元素、首个子项、前后同级会更新顶部路径。切换操作页/回放页后可重新测试。检查不会自动保存标签，多项选择器的「保存标签」仍按完整 XPath 提取。
- **网络诊断**：在右侧点「开启网络诊断」后再操作。仅为当前窗口开启，收起侧栏不会停止；不需要时点「停止网络诊断」。默认关闭，新窗口需重新开启。只观察与当前站点同源且能配对的响应，清屏只清除侧栏（最近 150 条），不会删除已有的本机监控日志。
- **问题定位**：操作页和回放页使用同一套匿名路径编号，如 R001。编号在当前窗口内按路径分配，忽略查询参数，最多 512 个独立编号；R+ 表示超出容量。显示请求方法、资源类型、状态码、请求事件到接收响应头事件的时间（不是完整下载时间）。并发同地址请求不能可靠区分时耗时显示为「—」。没有响应的超时、部分缓存及跨站资源可能不出现，不作为全部请求的计数。
- 控制台点「监控调试 → 网络 → 网络来源」，可选兼容窗口、操作页或回放页。回放请求按开始时的步骤记录，可点「同一操作」关联本次回放；步骤表示当时进度，不保证请求一定由此动作触发。兼容网络事件不保存原始 URL、请求头、正文、表单值，不发送给大模型，不提供接口重放。已有的操作日志、录制值和标签仍按原策略保存在本机，不要对外分享 data。
- 此面板不需要开启 F12 或新装浏览器，不改站点脚本。仅针对主文档检查，不穿透 iframe 和封闭 Shadow DOM；不是完整开发者工具。

## 1.6.1 · 弹窗 XPath 与上次录制

1. 重启服务，打开原网站并选择「兼容录制」。在兼容工具栏点「上次录制」载入本站最近一条已保存的兼容流程。查看步骤确认后，再点「立即回放」。若回放提示有计划外的公告遮挡，请在回放页手动关闭公告，然后等待继续。
2. 对原先形如 /html[1]/body[1]/div[4]/section[1]/… 的弹窗路径，不再假设弹窗永远挂在 body 第四个 div。仅放宽最外层弹窗容器编号，保留内部每层位置。新录制在保存前核对原路径和弹窗路径命中同一元素；旧录制仅在同页相邻动作提供同一弹窗的标题和结构证据时修复，原始记录不覆盖。不改网站脚本、登录策略或调试配置。
3. 未匹配到节点、隐藏、标题不一致、同名弹窗存在多个结果、内容尚未稳定会有不同提示。若旧记录缺少对应弹窗证据，请在弹窗中重新拾取；只需要单行文字时请点文字本身而非整张卡片。标签值由本机保存，请勿分享带令牌的链接、截图或 data 目录。

## 1.6.0 · 输入查询、筛选和 WebView2 元素拾取

1. 登录完成后再点「开始录制」。填写查询条件、选择单选下拉框、勾选复选框或选择单选按钮，点击查询按钮或在搜索框按 Enter。普通编辑保存最终值而不是逐键内容；点击和回车引发的重复提交事件会合并。回放会在新标签中重新填写并操作。请用新版重新录制，以补全旧版本没有保存的字段。
2. 兼容窗口的操作页无需 F12。点「拾取元素」，鼠标悬停显示高亮和 XPath，单击自动填入上方 XPath 栏，不跟随原链接；Esc 或「取消拾取」退出。点「复制路径」复制到系统剪贴板。未录制时也能取路径。需要保存查询结果时，在录制中选中结果文字，填写标签名后点「保存标签」。回放重新读取文字；表单值和密码不能作为 XPath 标签提取。
3. 普通输入和筛选值会随工作流保存在本机 data 目录。不要录制敏感数据。密码、验证码、文件框、登录表单等会过滤；不要分享原始数据目录。输入仅支持单值字段，单次最多 500 字符。自绘控件、跨域 iframe、封闭 Shadow DOM、依赖真实键盘事件的组件和动态虚拟列表不保证支持。优先拾取稳定 ID 或测试属性的结果元素。
4. 兼容模式识别查询、搜索、筛选、Search 等明确的查询按钮，不自动把任意提交表单当查询。非查询提交、模型提案、API 探索仍不属于兼容模式。普通录制保留键盘回车语义，仅对可识别的普通输入或查询表单执行。兼容模式不启动调试会话。
5. 如果升级前本机服务仍在运行，先停止旧服务再双击新版 start.bat，确认页面标题为 1.6.1。以下历史版本说明中的限制以本节为准。

## 1.5.1 · 网页弹窗录制与回放（历史版本）

- 建议从触发弹窗前开始录制，正常点打开、弹窗里的按钮、关闭。旧录制没有弹窗标记，同名按钮的流程请重录。支持网页内的 dialog、alertdialog、常见组件库弹窗和抽屉。浏览器自己的 alert/confirm、系统窗口、独立新窗口、跨域 iframe 不属于本次支持范围。
- 标准模式：工具栏挡住控件时点「↔」移到另一侧，点「−」收起。原生 HTML showModal 打开时同一工具栏会进入可操作层，关窗后恢复。点击「新标签页回放」后需在面板中点「确认回放」，也可以取消。
- 标准录制与兼容录制都会保存点击所在的页面或弹窗标题。回放等待对应层及过渡动画，遇到多余弹窗时请在回放页手动处理，最多等待约 30 秒。不代替用户点确认或强制点击被遮挡按钮。以点击结束的录制还会在取得稳定状态时保存终点弹窗状态，回放后比对，不能代替业务断言。
- 无语义标记的自绘浮层、没有可识别标题或标题变化的弹窗，可能仍无法定位。WebView2 兼容模式仍然不录制输入和提交。保留原有的 XPath 提取、手动登录和独立回放页。

## 1.5.0 · Windows 兼容录制（历史版本）

1. 关闭已有受控窗口，输入完整地址。https://web3.52pokemon.cc/login 默认选「兼容录制 · WebView2」，点「打开兼容录制」。其他站点仍默认 Playwright，发生错误页循环时推荐兼容模式。模式偏好使用新版本键，避免继承 1.4.3 的自动降级。
2. 在独立操作页人工登录，等到业务起点再按窗口顶部「开始录制」。点击有文字的同站链接或按钮，或输入标签名和 XPath 后按「保存标签」。输入和表单提交不是本模式的录制步骤。停止保存后，确认点击可以重复，再按「立即回放」。回放在同一个 WebView2 环境的新标签执行，不替换原页。也能从控制台工作流列表点「开始回放」。
3. 兼容模式使用本机 Edge WebView2 运行时、Windows PowerShell 5.1 和现有 Office Power Query 或 OfficePLUS 的 WebView2 WinForms 组件，不装浏览器，不复用 Chrome 的登录凭据。切换浏览器需要重新人工登录。控件、工作流、取值和日志接入原项目，数据保存在 data 目录。请勿向外发送该目录。
4. 此模式不接调试协议，不提供 API 采集、自动探索、截图、表单输入、跨域、独立弹出窗口、iframe 或模型提案执行。仅按来源和路径记录起点和检查路由，不保留查询参数、片段；依赖这些信息的流程不适用。动态列表或同路径状态变化请添加 XPath 校验步骤，回放重新读取文本，不断言业务操作成功。仅在支持这些能力的其他网站使用标准模式。
5. 在同一 WebView2 上对照：普通模式稳定，开启调试运行时事件后登录页反复请求 /error-page。兼容窗口不修改网站代码或拦截响应。若站点仍持续进入错误页，停止并提示关闭窗口。

## 1.4.3 · 按站点选择打开方式（历史版本）

- 输入网址后选择打开方式。普通打开在控制台所在浏览器新建标签页，保留完整链接，不连接受控窗口，也不提供录制、分析或回放。现有的受控窗口不会因此关闭。录制和回放按钮仍只用于受控窗口。
- 已观察到 https://web3.52pokemon.cc 在受控环境反复进入错误页，默认建议普通访问。其他站点默认受控打开；监测到循环暂停后，同一入口来源也会切换为普通访问建议，不自动重试或打开新标签。
- 可以手动切回受控方式。偏好仅在当前控制台浏览器按协议、主机和端口记忆，不保存路径或参数。清除该控制台的站点数据可重置。

## 1.4.2 · 排查站点跳转

当同源站点脚本两次请求同一个错误页并实际加载，中间又通过 History API 切回非错误路径，30 秒内第二次命中就暂停。普通兜底仍是 30 秒内连续三次同源同一错误页，来源由登录页变为首页不清零。只记录路径，不把单次错误或仅地址栏变化当作循环。监控搜索 navigation.intent、navigation.loop、navigation.paused。

暂停后控制台可点「普通浏览器对照」手动打开不含查询参数的原入口。它位于控制台所在浏览器，不录制、不继承受控浏览器的登录。这个改动不会让原站自动恢复，也不会跳过站点的错误处理。退回旧版请停止服务、另解压 1.4.1，勿覆盖 data。

## 1.4.1 · 新标签页回放，录制截图按需开启

- 请先保存进行中的录制、关闭旧服务，再运行 start.bat。登录后保留原标签和浏览器。右上角点 **新标签页回放** 并确认。控制台的手动录制、模型提案也使用独立回放页。已有窗口时不会拿原业务页跳转；浏览器尚未启动时使用新窗口的第一个空白标签页。回放页会保留供核对，用完可关。控制台“停止并关闭回放页”只关本次回放页；“关闭受控窗口”仍会关闭整个浏览器。
- 回放使用同一浏览器上下文和浏览器原生的同站标签会话继承，不读取或注入登录存储。同站登录是否仍有效由网站决定；共享会话不是独立账号沙箱，实际业务修改仍会生效。
- 录制回放中若站点将目标页转到登录页，按回放页提示人工登录，默认等待 5 分钟。登录完成后若未自动跳回，程序可以返回本次已实际访问过的无参数同站目标路径继续核对，不重新点击已完成步骤。若登录未恢复或目标不匹配会停止。原标签不必刷新。
- **点击前后截图默认关闭**。从受控页开始时使用右上角的勾选项；从控制台开始时使用“行为录制”里的勾选项，以本次发起录制的入口为准。选中后只对普通点击尝试保存两张参考图，异步截图未必能捕捉到跳转前画面。路由事件不另截图。DOM 快照、标签取值和步骤仍保存；模型回放报告和故障诊断的截图与此开关独立。
- 本机旧录制可在相同站点登录后用“上次录制”载入。通用 ZIP 不附带本机 data。升级时不要删除本机数据。回退可解压 1.4.0 到另一目录。

## 1.4.0 · 在业务网页里录制、取值、回放

1. 从控制台「打开并采集」一次，在受控 Chrome / Edge 内人工登录。右上角 Browser Agent 工具条可用减号收起。先确认账号和起始页，再点「开始录制」。不用点击「探索网站」；探索多个页面本身会产生导航。
2. 正常点击。需要取数时打开目标页面或弹窗，点 **＋ 取值**，输入标签名和 XPath → 预览 → 核对 → 保存为步骤。可在不同步骤保存不同标签。同名标签不重复保存。只支持主文档中可见的业务文本，最多匹配 100 项，不支持读取表单值、隐藏属性及 iframe 内部数据。
3. 绝对 XPath 中弹窗容器的序号经常变化。若预览提示改用弹窗内匹配，请确认文字正确再保存。若保存时原 XPath 与去掉弹窗序号的路径确实唯一指向同一元素，则保存后者并保留原路径。回放不会自动猜测新的取值目标。
4. 点 **停止并保存 → 新标签页回放**。确认流程和风险后才开始。回放会回到起点，按原操作次序重新读取标签。右上角显示通过步数、失败信息和取值摘要。弹窗位置变化或出现多项歧义时应重新检查。登录过期后，请重新登录并手动重试；不会自动重复提交已经执行过的动作。
5. 重新启动服务后，在同一站点点击「上次录制」，可从本机 data/sessions 中取回最近一条本站保存的手动录制，确认后才能回放。使用不同账号时要注意业务权限和数据差异。下载的通用 ZIP 不含本机个人记录。
6. 控制台 → 工作流回放 → **查看标签数据 / 导出本次标签 JSON**。每次取数写入 data/sessions/本次会话ID/tag-values.jsonl，字段包括 label、values（数组）、source（record 或 replay）、step、workflowId、runId（回放时）、at 和 page。此前的会话另存。此文件用于本地后处理，不随交接包打包；不要对外发送包含私有信息的日志。分析包中的提取动作不单独附带标签名、XPath 或实际取值。页面控件摘要仍可能包含相同的可见文字，发送模型前请预览。
7. 旧版 XPath 标注独立于操作步骤，不自动修改旧流程。新版录制中使用控制台的 XPath 保存标注也会保存为提取步骤。关闭旧服务后启动新版；需要退回时请在不同目录完整解压 1.3.1，保留现有 data。

## 1.3.1 · 跳转循环保护

- 若同一个业务路径与同源错误路径（如 /error-page、/error、/403、/500）在 30 秒内连续出现 3 次真实错误文档加载，受控标签会切到本地暂停提示。仅地址栏变化、XHR、普通页面重载和一次性错误不会触发。不会尝试跳过错误访问原业务页面。
- 到「监控调试」搜索 navigation.loop 查看来源、目标、次数和耗时。暂停不清除浏览器配置，也不保证网站会话仍有效。录制中断时请先点击「停止并保存」，中断的记录不可直接回放；网站恢复后手动点「打开并采集」。如网站仍循环，请向站点维护方确认其支持的浏览器和访问条件。
- 控制台后台只轮询状态，列表内容不变不重建。控制台「刷新」同步数据，左侧「刷新页面」才会主动重新加载业务页面。升级前先保存工作、关闭旧服务，再运行 start.bat。回退请在单独目录解压 1.3.0，保留原 data 不覆盖。

## 监控调试（1.3.0）

- 顶栏 **监控调试 ↗** 打开独立窗口，适合与业务浏览器并排；也可以切换到同名标签页。默认地址 http://127.0.0.1:18787/monitor 。不用开面板也会记录，单独关闭窗口不会停止采集。
- 左边按时间看打开网址、导航前后地址、DOM、探索队列与落地页、快照引用、网络状态和耗时、录制动作、登录等待、模型分析、定位、断言及回放结果。右边显示事件 JSON，步骤有截图、回放有报告时可点开。网络主要记录 document / XHR / fetch 的元数据，回放诊断还会报告其他资源错误；被取消的请求不一定导致流程失败。浏览器和请求的操作分组表示当时的活动上下文，不证明因果。
- 点一条记录固定详情，点 **同一操作** 看同一 trace 下的事件；按状态过滤或搜索详情。**暂停显示** 不停写盘，**跟随最新** 恢复跟踪。实时窗口最多 1500 条；重连时服务端补送最近最多 1500 条、约 6 MiB。需要完整记录时选择右上角的文件，或导出 JSONL（整份文件，不限于筛选结果）。
- **最近模型请求** 优先定位最近的 DeepSeek 分析请求，没有发送记录才显示预览。按请求体、系统提示、用户消息、参数查看；完整事件中的 sha256 与 bytes 对应传给 fetch 的正文，redacted 标示展示副本是否改变。model.preview 没有发送，model.check 只验证可用模型，model.request 是发起请求，必须结合 model.response / model.error 判断是否收到响应；model.validated 反映提案校验。模型回答不含内部推理。监控本身不调用模型。
- 记录在 DATA_DIR/monitor（默认 data/monitor）。每次启动新建文件，约 16 MiB 分卷，历史不自动删除。日志不包含请求鉴权头、表单输入值或原始网络正文；会过滤 URL 查询值和常见凭据。目标描述、页面标题、路径、模型消息等仍可能有业务信息；只在本机开发使用，分享前复核，停服后可单独归档或删除旧 JSONL。原有采集文件与回放报告另存，监控日志不加入模型交接包。
- 修复原始录制直接回放时工作流 ID 引用错误。回退到 1.2.0：停服务，把旧 ZIP 解压到独立目录，使用原版 start.bat；保留现有 data 不覆盖。

**集成边界。** 原页面和 POST /workflows/:id/replay 保留。模型流程调用 src/replay 的执行器，借用 Core 当前标签页并在结束后释放监听器。原录制的 change、submit、navigation 等事件仍走 Core 的原始录制回放路径。模型流程只读标签不保证真实业务无副作用。非只读流程须审阅，unsafe_do_not_replay 禁止执行。失效登录仅对只读流程允许人工重新登录后自动重放一次。
内置作业断言按证据 ID 启用；其他流程要显式给出 assert_text / assert_visible 等步骤，程序不自动解释任意 expectedOutcome 自然语言。GET /workflow-status 查询进度，GET /workflow-runs 查看本次会话的记录。验证见交付目录。

## 从新网址开始

- **快速理解页面**：填写完整网址 → 打开并采集 → 如果需要先人工登录 → 填写分析目标 → 预览采集摘要。普通页面只收集当前浏览器已经发出的 Fetch/XHR 元数据；不是所有网站都用独立 JSON API。可选「探索网站」是有限的同站链接浏览，默认上限 3 页，只在确认可安全浏览时使用。源码另用左侧按钮按需采集，模型摘要不含源码。
- **生成业务流程**：在受控窗口进入业务起点 → 点「开始录制」→ 演示目标操作一次 → 等页面稳定后点「停止并保存」。面板会切回分析页并选中刚才的录制。预览时保持业务结束页打开。没有录制只能生成当页可见性检查，不会猜测未知按钮。
- **启用 DeepSeek**：面板中填写自己的 API Key，选择模型并点「验证并启用」，或启动前设置 DEEPSEEK_API_KEY 环境变量。输入框的密钥仅用于本次服务进程；关闭服务后需要重新输入。验证 GET /models 不是实际推理。核对摘要后点「发送摘要并分析」并确认，才会 POST 到官方 https://api.deepseek.com/chat/completions ，使用你账户的额度。不要在业务目标或网页说明中放密码。模型请求不包含浏览器 Cookie、授权头、录制输入值、请求/响应正文、截图或 HTML；页面标签、站点域名、路径和用户目标可能仍有隐私信息，请自行审核预览。
- **审核回放**：看页面和 API 用途推断、依据、未知项及步骤 → 导入到工作流回放 → 查看步骤 → 确认后开始。为避免模型任意执行指令，动作、URL 与输入均从原始本地录制绑定，模型提供业务解释、预期及终点控件引用，不能新增任意点击或 HTTP 调用。录制包含敏感字段、提交、高风险动作、跨站跳转或超过 40 步时不会自动生成提案。当前最多展示 12 页、24 组请求、48 个控件。模型判断不等于实测业务事实。
- **没有 Key**：预览采集摘要 → 展开「无需模型」→ 选终点控件 → 生成并导入本地检查。只使用本机证据，不会冒充模型输出。刷新后可以重新选择本次会话中的录制；下载的提案可在新会话中导入。录制数据和报告只保存在本机，不要公开。
- **常见问题**：401 检查 Key，402 检查额度，429 等待后再试。没有观察到请求时，先在站点触发业务操作。页面大幅变动、跨标签、iframe、图形画布、验证码或不稳定文本等情形可能需要重录或手工调整，不能保证任意网站全自动通过。

## DeepSeek 文档

[首次调用 API](https://api-docs.deepseek.com/zh-cn/) · [JSON 输出](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)

## Capabilities

- Persistent Playwright browser profile; auto tries installed Chrome, Edge, then Playwright Chromium.
- Dynamic network capture while exploring or recording: request/response, headers (redacted), payload (redacted), status, response schema, resource type and CDP request initiator when available.
- Same-origin HTML, JavaScript and CSS harvesting, static endpoint/symbol candidate extraction and asset index.
- Page snapshots with bounded HTML, visible text, links, scripts, stylesheets and interactive element inventory.
- Behavior traces with target selector/element details, timestamp, before/after page snapshots, screenshots and nearby network request candidates.
- API testing using the original browser session's in-memory headers/cookies/body. Mutating methods require explicit confirmation. Credentials are never included in model handoff.
- Actual browser workflow replay using recorded UI actions; this is separate from API testing.
- Model handoff ZIP containing the evidence, `MODEL_TASK.md`, manifest and output JSON schemas.

## Install and run (Windows)

1. Install Node.js 20+ (Node 22 LTS recommended).
2. Extract this folder to a writable path, e.g. `D:\BrowserAgent\browser-agent-core-1.13.0`.
3. Double-click `start.bat`.
4. Open `http://127.0.0.1:18787` if it does not open automatically.
5. Enter a URL and start the browser. Complete login manually in the controlled browser.
6. Click **Explore site** to discover same-origin routes and capture network/HTML/JS/CSS evidence.
7. For behavior learning, navigate to the intended start page, name a workflow, click **Start recording**, perform the workflow once, then **Stop & save**.
8. Click **Generate model analysis package**. Give the downloaded ZIP and its `MODEL_TASK.md` to your chosen model unchanged. Ask it to return `model-analysis.json` and `workflow-proposals.json` exactly as specified.

## Data layout

Runtime data is stored under `data/sessions/<session-id>/`:

- `api-captures.jsonl`
- `behavior-traces.jsonl`
- `workflows.jsonl`
- `pages/*.json` and `pages/*.png`
- `assets/*` (HTML/JS/CSS)
- `evidence/*` (asset indexes)
- `manifest.json`, `MODEL_TASK.md`, and handoff ZIP

The model package does not contain live Authorization/Cookie values or passwords. API testing works only while the original browser request credentials remain in the current process memory; re-trigger the API after restarting the service.

## Safety and limits

- Use only sites/accounts you are authorized to inspect.
- Exploration follows same-origin links and does not auto-submit forms or invoke arbitrary buttons.
- Browser traffic may contain sensitive business data. The collector redacts common credential fields, but you should inspect the handoff package before sharing it externally.
- `POST`, `PUT`, `PATCH`, and `DELETE` API tests require explicit confirmation. Confirmation does not guarantee an endpoint is harmless.
- Workflow replay repeats actual UI actions. Only replay flows that are safe to repeat; the application stops on the first failed step.
- This release captures same-origin script/style assets only. Minified bundles are truncated at 2 MB per file; Source Map fetching and deep AST call-graph analysis are not yet implemented. Static matches are candidates, not proof.
- Correlation based only on timing is labelled candidate and must be assessed by the model using initiator, payload, DOM changes and page evidence.
- DeepSeek integration is optional. The offline handoff format remains provider-neutral.

## Verification

Run `npm run check` for JavaScript syntax checks. Run `npm test` for local tests. Browser integration tests require installed npm dependencies and a local browser runtime.

## Exact model handoff workflow

The exported ZIP contains `MODEL_TASK.md` and both JSON schemas. Give the ZIP to the model and say: **"Read MODEL_TASK.md and follow it exactly. Analyze all evidence files. Return exactly model-analysis.json and workflow-proposals.json as valid JSON matching the included schemas. Do not invent facts; cite package-relative evidence paths and IDs."**

The returned JSON should be reviewed against the original evidence. It is not an executable instruction by itself. Import the approved proposal through the dashboard. Review it before explicitly starting replay.
