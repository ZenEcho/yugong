# 前端部署到 Cloudflare，后端部署到自己的服务器

玩家只使用前端网址。Cloudflare Workers 托管页面、管理界面、模型、贴图和视频，将同域的 `/api/*` 和 `/ws` 转发到一台 Node.js 服务器。账号、会话和存档保存在服务器的 SQLite 数据库中。前端和服务器共用一个回源密钥，浏览器无需保存密钥。

## 1. 新服务器部署（Docker）

以下示例使用 Linux、Docker Compose v2 和 Caddy。将 `origin.example.com` 换成你的后端域名，在 DNS 中将它指向服务器公网 IP。使用 Cloudflare DNS 时，这条记录可选「仅 DNS」。开放 TCP 80 和 443 供 Caddy 申请证书并提供 HTTPS。前后端使用不同的域名。

解压后端包或克隆源码，进入包含 `compose.yaml` 的目录。**首次部署**运行以下命令生成仅当前用户可读的 `.env`。已有文件时请保留原密钥并手动补全配置。

```sh
(umask 077 && set -C && printf 'SITE_ADDRESS=%s\nORIGIN_SECRET=%s\n' origin.example.com "$(openssl rand -hex 32)" > .env)
docker compose -f compose.yaml -f compose.backend.yaml build game
docker compose -f compose.yaml -f compose.backend.yaml run --rm --no-deps game npm run start:backend -- --init-admin 山主
docker compose -f compose.yaml -f compose.backend.yaml --profile https up -d
```

将「山主」换成你的管理员用户名。**立即保存终端显示的初始密码和找回码**，首次登录后修改密码。空库在初始化前不会对外提供游戏服务。已有账号的存档跳过 `--init-admin`。游戏容器只向本机映射 3789，Caddy 转发 HTTP 和 WebSocket 请求。

访问 `https://origin.example.com/api/health`，确认 `ok` 和 `accounts` 为 `true`、`gm` 为 `false`。直接打开后端首页应返回 403。

已有 HTTPS 代理时，可省略 `--profile https`，将该域名的 `/api/*` 和 `/ws` 代理到 `http://127.0.0.1:3789`。保留 Host、Origin、Cookie、X-Yugong-* 请求头，支持 WebSocket 升级。

直接运行 Node.js 24 时，使用 `npm ci --omit=dev` 安装后端依赖，设置 `ORIGIN_SECRET`、`DATA_DIR` 和 `TRUST_PROXY=1`，按需指定 `HOST` 和 `PORT`。先执行 `npm run start:backend -- --init-admin 用户名` 初始化空库，再执行 `npm run start:backend`。也可改用一次性注册链接初始化空库，后端仅设置随机密钥的 SHA-256 摘要 `FIRST_ADMIN_SHA256`，首次注册成功后链接失效。重置空库时请重新生成密钥。

## 2. Cloudflare 前端

在 Cloudflare 的 Workers & Pages 中创建 **Worker**，连接你的游戏仓库，使用 [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) 自动部署。可在构建环境中设置 `YUGONG_SOURCE_URL` 指定主页的开源地址。

| 配置项 | 值 |
| --- | --- |
| Worker 名称 | 与 `wrangler.jsonc` 中的 `name` 一致 |
| 生产分支 | 你的发布分支 |
| 根目录 | 仓库根目录 |
| 构建环境变量 | `NODE_VERSION=24.22.1` |
| 构建命令 | `npm run build:cf` |
| 部署命令 | `npx wrangler@4.173.1 deploy` |

在 Worker 的 Settings → Variables and Secrets 中添加两个**运行时 Secret**，保存并部署。只在构建环境中设置时，Worker 运行时读不到这些值。

| 名称 | 值 |
| --- | --- |
| `ORIGIN_URL` | `https://origin.example.com`，也支持反向代理路径前缀，例如 `https://origin.example.com/game`，不加 `/api` |
| `ORIGIN_SECRET` | 服务器 `.env` 中同名字段等号后的 64 位十六进制字符串 |

使用 Worker 的 `workers.dev` 地址，或在 Domains & Routes 为它绑定 `game.example.com`。请使用 HTTPS。后端域名要保持指向服务器，避免回源循环。不要把回源密钥写入 Git、前端源码或 `VITE_*` 变量。

与其他服务共用一个 HTTPS 域名时，在现有 Caddy 站点内添加下面的规则，并使用带对应前缀的 `ORIGIN_URL`。Caddy 会在转发前移除前缀。

```caddyfile
handle_path /game/* {
    reverse_proxy 127.0.0.1:3789
}
```

[静态文件上限](https://developers.cloudflare.com/workers/platform/limits/)为 25 MiB。构建时自动将每个视频文件按 8 MiB 分片，Worker 支持[按字节范围读取](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)，无需额外创建存储桶。视频、API 和 WebSocket 握手会调用 Worker。

序章、终章和 8 段山志各有三档画质。更新 `public/` 下的原片时，同步替换 `public/hd/`（1280×576）和 `public/lite/`（800×360）下相同路径的 MP4，保持时间轴一致，使用 H.264、AAC 和 `-movflags +faststart`。浏览器根据网速选择画质，缓冲过久时从原进度切到轻量版。

## 3. 验证与更新

1. 打开**前端**域名下的 `/api/health`，核对上述三个字段。503 时检查两个运行时 Secret，403 时核对回源密钥，502 时检查后端域名、证书和代理。
2. 在前端 `/admin` 登录管理员，返回首页创建房间。用另一个浏览器账号加入同一房间，确认可以同步挖掘。检查序章能否播放、暂停和继续。
3. 向发布分支推送即可触发已连接的 Workers Builds。手动发布时在已授权的机器上运行 `npm ci`、`npm run test:cf` 和 `npx wrangler@4.173.1 deploy`。保留两个运行时 Secret。
4. 后端有变更时，先[备份存档](DEPLOY.md#存档备份与更新)，在原目录更新文件，保留 `.env` 和 `saves` 卷，再运行下方命令。修改了 `shared/` 中的通信协议时请同步更新两端。

```sh
docker compose -f compose.yaml -f compose.backend.yaml --profile https up -d --build
docker compose -f compose.yaml -f compose.backend.yaml --profile https ps
```

只运行一个游戏容器。不要执行 `docker compose down -v`，这会删除存档卷和证书卷。
