# minist · Cloudflare 网页部署

[观看中文配音教程（1 分 43 秒）](release/minist-pages-tutorial.mp4) · [下载网页部署包](release/minist-pages.zip)

只需要浏览器、Cloudflare 账号和 [minist-pages.zip](release/minist-pages.zip)。在 GitHub 上打开这个文件后，点右上角的下载按钮。若拿到的是整个源码包，先解压外层，进入 release 文件夹。**上传时保留 minist-pages.zip 的压缩格式。**

## 第一步　拖入上传包

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，进入 **Workers & Pages**，点 **Create application（创建应用）**。
2. 如果出现「创建应用程序」下拉菜单，选 **上传您的静态文件**。若进入 Worker 的「上传并部署」，先点 **返回**，在「创建新项目」底部点 **继续前往 Pages**。在「拖放文件」这一栏点 **开始使用**。如果已看到 Pages 的拖放选项，可直接选择。
3. 输入一个可用的英文项目名，例如 minist-rose-27。点 **创建项目**，把 **minist-pages.zip** 拖到上传框。
4. 确认文件列表根层有 **index.html** 和 **_worker.js**，向下滚动，点 **部署站点**（部分界面显示 Save and Deploy）。
5. 部署成功后打开正式网址，例如 https://minist-rose-27.pages.dev 。在地址末尾加上 /api/health 打开，能看到带有 ok 的 JSON 就表示后端已加载。请保存不带版本前缀的正式网址。

## 第二步　开始聊天

点 **去设置 → 管理供应商**，填写供应商的 HTTPS 接口地址、模型 ID 和个人 API Key。聊天方式选 **本地直连**，云同步保持关闭。在「角色」中导入 [小满示例卡](examples/characters/sample-xiaoman.json)，发消息试用。

**只用本地直连，到这里就完成了。** 页面默认可以公开访问，记录保存在当前浏览器里。请使用自己的设备，并定期导出备份。模型供应商须支持浏览器跨域请求。如果遇到跨域错误，继续下面的步骤启用中转。

## 可选　开启个人中转和云同步

### 先保护正式网址

1. 在 Pages 项目打开 **Settings → General → Enable access policy**。首次使用时按提示创建 Zero Trust 团队。默认策略只保护带版本前缀的预览网址。
2. 点该策略的 **Manage**，在 Zero Trust 的 **Access → Applications** 找到项目，点 **Configure**。在 **Public hostname → Subdomain** 去掉通配符，让完整域名正好等于正式网址的主机名，例如 minist-rose-27.pages.dev。路径留空，保存。如提示重名，可修改应用名称。
3. 编辑应用的 **Policies**。只保留允许本人邮箱的策略，选择 **Allow → Include → Emails**，填入自己的邮箱并保存。返回 Pages 项目，再点一次 **Enable access policy** 保护预览网址。
4. 用未登录的无痕窗口分别打开正式网址和 /api/me。两处都应先出现登录页。若直接显示酒馆或 JSON，先检查正式域名和策略，暂时不要打开下面的开关。

### 用鼠标绑定存储

打开 Cloudflare 控制台的存储服务，按表创建资源。回到 **Workers & Pages → 你的 Pages 项目 → Settings → Bindings → Add**，选择生产环境 **Production**，逐个选择类型，填写变量名，选中刚建的资源并保存。变量名区分大小写。

| 功能 | 在控制台创建 | 绑定变量名 |
| --- | --- | --- |
| 云同步、角色和设置 | Workers KV → Create namespace，命名 minist-data | SillyKV |
| 独立聊天记录接口 | D1 → Create database，命名 minist-db | SillyDB |
| 图片存储 | R2 → Create bucket，取一个可用的桶名 | SillyR2 |

只用模型中转可跳过存储绑定。同步页的身份和备份检查需要 KV。完整功能请绑定三项。R2 可能要求开通计费，请先查看账户提示，桶保持私有。

### 开启接口并重新上传

在 **Settings → Variables and Secrets** 选择 **Production**，点 **Add**，添加两条文本变量并保存。

| 名称 | 填写内容 |
| --- | --- |
| SITE_HOST | 实际正式域名，例如 minist-rose-27.pages.dev，不带 https://、斜杠或路径 |
| ACCESS_READY | true |

回到 **Deployments → Create deployment**，选 **Production**，再次拖入同一个 minist-pages.zip，点 **Save and Deploy**。修改绑定或变量后都要重新部署。这个版本只允许指定正式域名使用个人接口，登录验证依赖 Cloudflare Access。

- **中转**　登录正式网址，在酒馆设置把聊天方式改为 **Cloudflare Worker**，中转地址留空，保留供应商地址、模型和密钥。中转会将请求和密钥转发给指定的模型服务。
- **云同步**　绑定 KV 后，在已登录的浏览器打开 /api/me，应看到 source 为 access。云同步后端选 **Cloudflare Worker**，地址留空，在「同步」页上传。换设备恢复前请先备份本地记录。
- **遇到 403**　检查是否打开了带版本前缀的预览网址，确认 SITE_HOST 与正式主机名相同、已通过 Access 登录，并且改完变量后重新上传过。

## 更新与参考

更新时打开原项目，点 **Create deployment** 上传新版网页包。沿用原域名和绑定，浏览器才能继续使用原站点的本地数据。上传前建议导出备份。

Cloudflare 官方说明涵盖 [ZIP 直接上传](https://developers.cloudflare.com/pages/get-started/direct-upload/)、[正式域名的 Access 设置](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain) 和 [控制台资源绑定](https://developers.cloudflare.com/pages/functions/bindings/)。

上游仓库为 [atlaswong2018-hash/minist](https://github.com/atlaswong2018-hash/minist)。许可和原项目说明见 [LICENSE](LICENSE)。
