# 宣传网站部署

公网地址为 `https://d.wotty.org`。网站运行在本机 `devwisp-site` 容器，局域网地址为 `http://192.168.15.22:28797`，EasyTier 地址为 `http://10.126.126.3:28797`。公网入口 `10.126.126.6` 通过既有 EasyTier 网络转发到本机。

## 构建与发布

在 pnpm workspace 根目录 `/mnt/data/code` 执行构建。

```sh
pnpm --config.verify-deps-before-run=false --filter devwisp site:build
```

进入 `/mnt/data/code/devwisp`，使用新的镜像标签保存每次发布。

```sh
export DEVWISP_SITE_IMAGE="devwisp-site:$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)"
docker build --pull=false -f site/deploy/Dockerfile -t "$DEVWISP_SITE_IMAGE" .
docker compose -f site/deploy/compose.yaml up -d --no-build --pull never --wait
curl --fail http://10.126.126.3:28797/health
```

当前发布记录、构建副本和固定的 Compose 配置保存在 `/mnt/data/apps/devwisp-site`。线上运行使用该目录的 `compose.yaml` 与 `.env`。`devwisp-site.service` 在 EasyTier 和 Docker 启动后恢复网站，启动失败时自动重试。容器中的 Nginx 退出后由 Docker 自动重启。

## 域名与证书

`d.wotty.org` 在 Cloudflare 解析到入口公网地址 `104.194.66.213`，启用代理。入口 HAProxy 按域名转发到 Nginx，再通过 EasyTier 访问 `10.126.126.3:28797`。

入口使用 `d.wotty.org` 独立证书，证书路径为 `/etc/container-domain-gateway/certs/devwisp-site`，由入口现有 acme.sh 定时任务续期。域名清单在 `/mnt/data/code/container-domain-gateway/routes.json`。入口当前配置在 `/etc/nginx/sites-available/container-domain-gateway` 与 `/etc/haproxy/haproxy.cfg`，发布前的备份路径记录在 `/var/lib/container-domain-gateway/devwisp-site/deployment.json`。

## 更新与回退

新版本先构建新标签，通过本机检查后更新 `/mnt/data/apps/devwisp-site/.env` 中的 `DEVWISP_SITE_IMAGE`，再使用该目录的 Compose 文件发布。入口路由继续指向固定端口。

回退时，将该变量改为发布记录中的上一个镜像标签，再执行 Compose 发布命令。历史镜像与发布副本可用于核对和恢复。
