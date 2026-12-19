# 在 Cloudflare 用 GitHub 部署 minist

一个 Worker 同时提供酒馆网页、模型中转和云同步接口。整个流程在 GitHub 和 Cloudflare 网页完成，无需安装软件、上传压缩包或打开终端。

## 1　把源码放到自己的 GitHub

1. 登录 GitHub，打开 [tanqi625/minist-public](https://github.com/tanqi625/minist-public)。
2. 点右上角 **Fork → Create a new fork**。选择自己的账号，保留仓库名 **minist-public**，点击 **Create fork**。已经拥有仓库的维护者直接进入下一步。
3. 确认仓库首页显示自己的用户名，分支为 **main**，根目录能看到 [wrangler.toml](wrangler.toml)。

如果你的 Cloudflare 账号已经有同名 Worker，先在自己的 GitHub 仓库打开 wrangler.toml，点铅笔，把第一行 name 改成未使用的名称，再点 **Commit changes**。第 3 步的项目名称也要改成同一个值，避免影响旧站点。

## 2　连接 Cloudflare

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，选择自己的账户，打开 **Workers 和 Pages**。首次使用按提示设置 workers.dev 子域名。
2. 点 **创建应用程序 → 来自 Git 仓库 → 使用 GitHub 继续**。如果直接看到创建新项目页，选 **Continue with GitHub**。留在 Workers 流程。
3. 首次连接时按提示授权 Cloudflare GitHub 应用，选择 **Only select repositories**，只勾选自己的 minist-public。已连接的账号可以直接选仓库。
4. 在存储库列表选中 **自己的账号/minist-public**，点 **下一步**。列表里找不到时，请在 GitHub 已安装的 Cloudflare 应用中核对仓库授权。

## 3　核对设置并部署

在「设置您的应用程序」核对以下项目。表中的命令由 Cloudflare 在云端执行。

| 界面项目 | 如何设置 |
| --- | --- |
| 项目名称 | 保留 minist-public，与 wrangler.toml 第一行一致 |
| 构建命令（可选） | 清空自动填写的 npm run build，留空。仓库配置已包含前端构建 |
| 部署命令 | 保留系统默认值 npx wrangler deploy |
| 启用预览构建 | 关闭，个人使用只部署生产分支 |
| 高级设置 | 根目录保持 /，生产分支为 main，构建变量留空 |

点 **部署**，等待安装依赖、构建前端和部署全部完成。首次部署会自动创建独立的 SillyKV 和 SillyDB 绑定。网页资源由 ASSETS 提供。无需抄写资源 ID，也无需另建前端项目。

## 4　验证网页和接口

打开 Worker 的 **概述**，点击以 workers.dev 结尾的正式网址。下面三项都用同一个域名检查。

| 打开位置 | 首次部署的预期结果 |
| --- | --- |
| 首页 | 出现「欢迎使用 minist 酒馆」 |
| 在网址末尾加 /api/health | 返回 JSON，success 和 ok 均为 true |
| 在网址末尾加 /api/me | 默认返回 403，个人接口尚未开放 |

在酒馆点「去设置」，选择 **本地直连**，在「管理供应商」里填写支持浏览器跨域调用的 HTTPS 接口地址、模型和个人密钥。保持云同步关闭。可下载 [小满示例卡](examples/characters/sample-xiaoman.json)，点「角色 → 导入人物卡」试用。聊天记录保存在当前浏览器，清除站点数据前请先导出。

## 5　可选：启用个人中转和同步

个人站点只允许本人使用。Worker 依赖 Cloudflare Access 在入口验证身份，只读取 Access 注入的邮箱头。开关本身不能验证身份。

1. 打开 Worker 的 **设置 → 域和路由**，在正式 workers.dev 网址旁的菜单启用 **Cloudflare Access**。首次使用按提示设置 Zero Trust 团队。
2. 在 Zero Trust 的 **Access → Applications** 找到应用。将 Allow 策略限制为自己的邮箱，覆盖整个主机名，路径留空。移除更宽的放行条件。所有可访问该 Worker 的域名都要保护。
3. 打开未登录的无痕窗口，分别访问首页和 /api/me。两处都必须先要求登录。若仍直接显示页面或 JSON，请先修正访问策略。
4. 在 Worker **设置 → 变量和机密** 中添加文本变量 **ACCESS_READY**，值填 **true**，保存并部署。不要把它填进 Git 构建变量。登录正式网址后打开 /api/me，确认 source 为 access。再用无痕窗口复查登录保护。
5. 在酒馆选 **Cloudflare Worker** 作为聊天方式，中转地址留空，供应商地址仍填模型服务的 HTTPS 地址。云同步需单独选择 **Cloudflare Worker**，地址同样留空。先在「同步」页确认身份，再上传或恢复。

模型密钥请只填在自己设备的供应商设置里。使用中转时，请求和密钥会经过自己的 Worker。不要把密钥或聊天记录提交到 GitHub。

**可选图片存储**　如果需要 R2 图片接口，先在 Cloudflare 检查 R2 计费条件并自行启用。然后在 GitHub 打开根目录 wrangler.toml，点击铅笔，去掉文件末尾两行 R2 配置开头的井号和空格，保留 SillyR2 名称，点 **Commit changes**。部署会自动配置桶。基础部署无需启用 R2。

## 更新和排查

- **同步开源更新**　在自己的 GitHub 仓库点 **Sync fork → Update branch**。检查本地改过的 Worker 名和 R2 配置是否保留。main 有新提交时，Cloudflare 会自动构建，在 Worker 的部署记录中查看结果。
- **部署失败**　打开失败的构建日志，检查仓库根目录、项目名称和 GitHub 授权。不要把根目录改到 apps/tavern 或 packages/worker-cloudflare。
- **换域名或迁移旧站**　先在旧站导出记录，在新站导入。浏览器按域名隔离本地数据，新建的 KV 和 D1 也不会自动读取旧站数据。

Cloudflare 官方说明提供了 [Git 构建配置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)、[资源自动创建](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning) 和 [正式域名访问保护](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) 的详细介绍。
