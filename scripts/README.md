# scripts/ 目录说明

本目录存放**运维脚本**。

| 脚本 | 用途 |
|---|---|
| `env.sh` | 本地环境切换（dev / prod / status） |
| `deploy_to_tencent_cdn.sh` | **SSL 证书续期后自动部署到腾讯云 CDN**（详见下文） |
| `watchdog_tencent_cdn.sh` | **每日自检 CDN 实际生效的证书**（不一致就自动重新部署） |
| `session.sh` | **多会话任务工位**：开工 / 提交 / 合并 / 清理（见 `docs/MULTI_SESSION_WORKFLOW.md`） |
| `gate.sh` | **共享出口门禁**：查看 / 占用 / 释放（合并、部署、上传、迁移） |
| `upload-trial.sh` | **上传小程序体验版**（固定动作，默认 `miniprogram-ci` 后台静默上传、不打开微信开发者工具，自动拿门禁） |

## 协作脚本测试

```bash
bash scripts/tests/collab-smoke.sh
```

在临时仓库里验证门禁释放、工位端口、并发推进后的 merge 恢复、cleanup；不碰真实仓库。

---

# deploy_to_tencent_cdn.sh

## 它解决什么问题

`img.sevenkitchen.cloud` 是小程序的图片 CDN 域名，所有食谱封面、商品图、分享图、狗狗头像都从这里加载。
证书由 **acme.sh** 自动续期（ZeroSSL），但**续期只负责签发新证书，不会自动装到 CDN 上**。
这个脚本就是补上"装到 CDN"这一步。

## 运行位置与触发方式

脚本**不在本仓库运行**，而是部署在**生产服务器**上：

| 项目 | 值 |
|---|---|
| 生产服务器 | `1.14.3.2`（`VM-0-13-ubuntu`） |
| 实际路径 | `/root/.acme.sh/deploy_to_tencent_cdn.sh` |
| 触发方式 | acme.sh 的 `Le_ReloadCmd` 钩子（证书**续期成功后**自动调用） |
| 定时检查 | root crontab：`34 0 * * * /root/.acme.sh/acme.sh --cron`（每日 00:34） |
| 运行日志 | `/var/log/tencent-cdn-deploy.log` |

钩子配置位于 `/root/.acme.sh/img.sevenkitchen.cloud/img.sevenkitchen.cloud.conf`：

```
Le_ReloadCmd='__ACME_BASE64__START_<base64>__ACME_BASE64__END_'
```

解码后为：`/root/.acme.sh/deploy_to_tencent_cdn.sh img.sevenkitchen.cloud`

## 依赖

- **`tccli`**（腾讯云 CLI）—— 已安装在 `/usr/local/bin/tccli`
- **腾讯云凭证** —— **从生产后端 `.env` 读 `COS_SECRET_ID` / `COS_SECRET_KEY`**
  （`/opt/sevenkitchen/SevenKitchen/backend/.env`，同一腾讯云账号），脚本只导出
  `TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY` 两个变量给 tccli 用。
  **不要依赖 `tccli configure` 的人工登录态**：续期钩子由 cron 触发，环境里没有登录态，
  2026-10-30 就是因为这个原因部署整段失败（日志只有一句 `secretId is invalid`）。
  需要覆盖路径时用环境变量 `BACKEND_ENV=/path/to/.env`。
- **`python3`** —— 用于拼装请求参数和解析回读结果
- 证书文件 —— `/etc/letsencrypt/live/img.sevenkitchen.cloud/{fullchain.pem,privkey.pem}`

脚本本身**不含任何密钥**，因此可以安全入库。

## 执行流程

1. **上传证书** —— `tccli ssl UploadCertificate`，得到一个 `CertId`
2. **绑定到 CDN** —— `tccli cdn UpdateDomainConfig`
3. **回读校验** —— `tccli cdn DescribeDomainsConfig`，确认 CDN **实际生效**的 `CertId` 与本次上传的一致；不一致则报错并以非 0 退出

## ⚠️ 两个必须保留的实现细节

改这个脚本前请务必理解以下两点，它们都是 2026-09-29 P0 事故的直接产物：

### 1. `CertId` 必须放在 `Https.CertInfo` 内

```jsonc
// ✅ 正确
{"Switch":"on", "CertInfo": {"CertId": "xxx"}}

// ❌ 错误 —— 腾讯云会静默忽略顶层 CertId，返回成功但证书不会变
{"Switch":"on", "CertId": "xxx"}
```

腾讯云 API 对**未知字段静默忽略**。旧脚本正是因为把 `CertId` 放在了顶层，导致
"上传成功、接口返回成功、脚本打印成功，但 CDN 一个月都没换证"，直到旧证书过期、图片全站不可用才暴露。

### 2. 必须保留回读校验

只判断接口是否返回 `RequestId` 是**不够的**（上述故障中它每次都返回成功）。
唯一可靠的判断是**回读 CDN 实际生效的证书**。这也让"假装成功"不再可能。

### 3. 凭证必须自给自足（2026-11-29）

2026-10-30 00:36，acme.sh 正常续期、新证书也写到了服务器，但部署脚本调用
`tccli` 时报 `secretId is invalid`（当时 `tccli configure` 的凭证已失效/缺失），
部署失败；旧证书 2026-11-29 07:59 到期，`img.sevenkitchen.cloud` 上的图片
**再次全站打不开**（后台 AI 封面候选、小程序里的封面/头像都是裂图）。

续期钩子由 cron 触发，**不会有任何人工登录态**，所以凭证必须从文件读。
现在脚本从生产后端 `.env` 取同一腾讯云账号的密钥，只导出 tccli 需要的两个变量；
`.env` 里的数据库密码等不会被带进 tccli 子进程。

## 证书自检：watchdog_tencent_cdn.sh

即使部署脚本修好了，**"续期成功但没装上"仍然可能静默发生**（上面两次事故都是这样）。
所以另有一个每日自检：

| 项目 | 值 |
|---|---|
| 生产路径 | `/root/.acme.sh/watchdog_tencent_cdn.sh` |
| 定时 | root crontab：`10 3 * * *`（每日 03:10，在 acme.sh 00:34 续期之后） |
| 日志 | `/var/log/tencent-cdn-watchdog.log` |
| 判定依据 | 直连 `img.sevenkitchen.cloud:443` 握手拿到的证书指纹 vs `fullchain.pem` 指纹 |
| 不一致时 | 自动调用部署脚本，再回读最多 10 次（每次间隔 20 秒）确认已切换 |

它不看腾讯云控制台的"证书已上传"，只看**用户实际拿到的那个证书**——
这正是两次事故里控制台都没能反映出来的东西。

手动跑一次：

```bash
/root/.acme.sh/watchdog_tencent_cdn.sh
echo "退出码: $?"
tail -20 /var/log/tencent-cdn-watchdog.log
```

正常输出：

```
服务器证书指纹: 92:6D:...
CDN 实际指纹  : 92:6D:...
CDN 证书到期  : Jan 27 23:59:59 2027 GMT
✓ 一致：CDN 正在使用服务器上的最新证书
```


## 手动执行（排查用）

```bash
# 在生产服务器上
/root/.acme.sh/deploy_to_tencent_cdn.sh img.sevenkitchen.cloud
echo "退出码: $?"
tail -30 /var/log/tencent-cdn-deploy.log
```

正常输出应包含：

```
步骤 1: 上传证书 ... ✓ 证书已上传，CertId = xxxxxxxx
步骤 2: 绑定证书到 CDN ...
步骤 3: 回读校验 ... 期望 CertId: xxxxxxxx / 实际 CertId: xxxxxxxx
✓✓ 成功：证书已部署到 CDN 并校验通过
```

## 服务器重建时如何恢复

本脚本已纳入版本控制，服务器重建后按以下步骤恢复：

1. 安装 acme.sh 并配置 `img.sevenkitchen.cloud` 的续期（DNS 验证 `dns_dp`，CA 为 ZeroSSL）
2. 安装 tccli；**不用** `tccli configure` —— 部署脚本会从
   `/opt/sevenkitchen/SevenKitchen/backend/.env` 读 `COS_SECRET_ID` / `COS_SECRET_KEY`
3. 将两个脚本复制到服务器并赋予执行权限：
   ```bash
   install -m 755 scripts/deploy_to_tencent_cdn.sh /root/.acme.sh/deploy_to_tencent_cdn.sh
   install -m 755 scripts/watchdog_tencent_cdn.sh /root/.acme.sh/watchdog_tencent_cdn.sh
   ```
4. 设置 acme.sh 续期钩子：
   ```bash
   /root/.acme.sh/acme.sh --install-cert -d img.sevenkitchen.cloud \
     --key-file       /etc/letsencrypt/live/img.sevenkitchen.cloud/privkey.pem \
     --fullchain-file /etc/letsencrypt/live/img.sevenkitchen.cloud/fullchain.pem \
     --reloadcmd       "/root/.acme.sh/deploy_to_tencent_cdn.sh img.sevenkitchen.cloud"
   ```
5. 加每日自检（root crontab）：
   ```
   10 3 * * * /root/.acme.sh/watchdog_tencent_cdn.sh >/dev/null 2>&1
   ```
6. 手动跑一次验证：见上方「手动执行」与「证书自检」

## 相关文档

- 事故复盘（2026-09-29）：`docs/_archive/reports/2026-09-29-image-cdn-certificate-outage.md`
- 2026-11-29 同类事故（续期成功、部署因凭证失败）：见本文件「3. 凭证必须自给自足」

## 注意：本仓库还有另一套证书体系

除本脚本管理的 `img.sevenkitchen.cloud`（走 acme.sh + 腾讯云 CDN）外，
`api` / `dsh` / `sevenkitchen.cloud` / `www` 四个域名走的是 **Certbot + nginx**，
由 `certbot.timer` 自动续期，与本脚本无关。改动时请勿混淆。
