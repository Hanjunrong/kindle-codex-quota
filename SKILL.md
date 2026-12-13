---
name: kindle-quota-skill
description: Kindle PW3 越狱下把 kindle-ai-quota-dashboard 部署到电子墨水屏（当前唯一走通的方案）。
---

# Kindle AI Quota Dashboard — 部署 Skill

## 目标
越狱 Kindle PW3（WinterBreak + KPM 0.2.x），把一个自托管的"AI 额度 + 天气 + 每日一句"面板显示到墨水屏上。本 skill 只记录 **当前跑通** 的路径与真实踩坑。

## 核心架构（当前唯一方案）
不走浏览器渲染复杂网页，也不走 GitHub。链路：

```
Mac 端 lived server (:8000，请求时实时采集 + 上次数据回退)
   │  HTTP /data.js  (JSONP window.DASH_DATA)
Kindle WAF app (file:/// 一个精简单页)  -- 先探测 MacBook-Pro.local，再依次回退局域网地址
   │  用 trick: 覆盖 store 缓存 → 重启 store → 打开 store 入口
```

## 部署文件（/Volumes/Kindle 挂载视角）
- 应用目录：`/mnt/us/apps/kindle-ai-quota-dashboard/`
  - `index.html` —— 精简块布局单页，三组额度纵向排列，每组 5 小时和周窗口并排
  - `dashboard-runtime.js` —— 渲染逻辑 + 轻量探测/长请求分离 + 记住成功地址
  - `live-endpoint.js` —— 首选 `http://MacBook-Pro.local:8000`，再回退 `192.168.0.100-120` 和 `0-20`
  - `data.js` —— 本地回退数据（服务不可达时仍能显示）
  - `manifest.json` —— `{"waf": true, "id":..., "version": 1}`
- Mac 静态探针：`/quota-probe.js` 只返回 `window.DASH_QUOTA_SERVER = 1`，设备先用约 4 秒探测，再用最多 75 秒请求实时采集，避免死地址触发长时间并发。
- 跳转页：`/mnt/us/dashboard-redirect.html`
- 入口包：`/mnt/us/kmc/kpm/packages/q/launch.sh`（store 缓存覆盖方案）
- 图书馆入口：`/mnt/us/documents/AIQuota.sh`（`#DontUseFBInk` 头 → `kpm launch q --asap`）

## 长时间显示（禁锁屏 / 禁休眠）
WAF 页面显示期间框架的屏保/休眠计时会把屏幕锁掉。启动时用 `powerd` 两个开关禁用（已写进 `q/launch.sh` 开头）：
```sh
lipc-set-prop com.lab126.powerd preventScreenSaver 1 2>/dev/null || true
lipc-set-prop com.lab126.powerd preventSleep 1 2>/dev/null || true
```
注意：这些命令只能在设备端 shell 跑；文件系统挂载无法直接执行，所以放进每次 Library 触发的脚本里。

**⚠️ 自动"离开即恢复"已尝试过，判定不可靠，放弃**：曾用 `lipc-get-prop com.lab126.windord fgApp` 判断前台来自动解锁，但该 prop 在真实设备上**恒返回空**（windord 无此属性），导致停留时也被误判离开而锁屏。Kindle 无可靠、公开的前台应用查询接口。**不要再用前台判定做自动恢复**——恢复只能靠手动入口或重启。

### 恢复锁屏 / 屏保（重要）
`preventScreenSaver`/`preventSleep` 一旦置 `1`，**只有设备重启才会复位**。进过 dashboard 后回到书库却发现没锁屏/屏保，就是这两开关还挂着。恢复方式：

- **图书馆入口**：`/mnt/us/documents/AIQuotaRestore.sh`（`#DontUseFBInk`）→ 调 `q/unlock.sh`，恢复两开关 + 清掉被覆盖的 store 缓存 + 拉回书架。
- **底层脚本**：`/mnt/us/kmc/kpm/packages/q/unlock.sh`（磁盘 `device/q-package/unlock.sh`）。
- 手动等效：设备端 `lipc-set-prop com.lab126.powerd preventScreenSaver 0; lipc-set-prop com.lab126.powerd preventSleep 0`。
- 教程位置：`SKILL.md`「长时间显示」处曾误删过 `unlock.sh`（commit `bf3e0a2`），导致退出后无法恢复，现已重建。**别再删**。

## Launch 机制（关键 trick）
`launch.sh` 逐行（set -e）：
```sh
#!/bin/sh
set -e
REDIRECT=/mnt/us/dashboard-redirect.html
CACHE=/mnt/us/.active_content_sandbox/store/resource/cachedResources
cp "$REDIRECT" "$CACHE/index.html" 2>/dev/null || true
cp "$REDIRECT" "$CACHE/secondaryStore.html" 2>/dev/null || true
restart stored 2>/dev/null || { stop stored 2>/dev/null; start stored 2>/dev/null; }
sleep 3
lipc-set-prop com.lab126.appmgrd start "app://com.lab126.store" 2>/dev/null || true
exit 0
```

跳转页 `dashboard-redirect.html` 必须做三件事：
1. 伪装 `window.storeContext.isStoreLoaded = true`（否则 store 弹"暂不可用"）。
2. `kindle.net.setWirelessPrompt('never')` 关掉无线提示。
3. `top.location.href = "file:///mnt/us/apps/kindle-ai-quota-dashboard/index.html"` 跳到 WAF app。

## 数据链路（Mac 端 serve.py）
- 每次收到 `/data.js`（或 `/data.txt`）请求时**实时采集**（天气 wttr + Codex 额度），采集失败/超时自动用磁盘上**上一次**的 data.js 回退。
- 完全不走外网 / GitHub。
- 天气中文：wttr 英文描述做**忽略大小写/空白**的查表（见踩坑）。
- 每日一句：`quotes.json` 池 + 按"天数 mod 池长"每天换一条，同日稳定。

## Codex 额度如何获取（实测 2026-08-16，codex-cli 0.143.0）
- 采集器 `app/src/collectors/codex.cjs`：`spawn` 子进程 `codex app-server --listen stdio://`，走 JSON-RPC
  `initialize`(id1) → `account/rateLimits/read`(id2)，超时 20s。
- 从返回 `rateLimitsByLimitId.codex`（或首个 cap）取 `primary`/`secondary` 两窗口：
  `usedPercent`→`usedPct`；`resetsAt`(秒)→`resetAt`；按 `windowDurationMins` 映射名字
  （`300`→5小时、`10080`→周、`1440*N`→N天、`60*N`→N小时，`durationName()`）。
- 当前实测账号返回 `primary` 和 `secondary` 两个窗口，分别显示为 Codex 5 小时与周额度。
- 早期 2026-08-16 的 Plus 账号快照只返回 `primary`（10080 分钟=周）且 `secondary=null`，当时没有 5 小时行属于历史现象，不代表解析逻辑应丢弃该窗口。

## Google / Antigravity 额度如何获取（实测 2026-12-11，Antigravity 1.24）
- 没有 gemini CLI 也能拿数据：Antigravity 把 OAuth 令牌放在 macOS 钥匙串
  `service=gemini`、`account=antigravity`，值是 `go-keyring-base64:<base64({token:{access_token,refresh_token,expiry}})>`。
  用 `/usr/bin/security find-generic-password -s gemini -a antigravity -w` 读取。
- 令牌过期用 Antigravity 安装包内的 OAuth client 刷新（`oauth2.googleapis.com/token`），
  client 可用 `ANTIGRAVITY_OAUTH_CLIENT_ID/SECRET` 覆盖。
- 额度接口：`POST cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary`，
  **`User-Agent` 必须是 `antigravity/<版本> <平台>`**，否则返回 401/403；body `{}` 即可，不需要 project。
  返回 `groups[].buckets[]`（`window: weekly|5h`、`remainingFraction`），`usedPct=(1-frac)*100`。
- 5 小时重置时间取自 `v1internal:retrieveUserQuota` 的 `buckets[].resetTime`；周重置时间接口不返回。
- 采集器 `app/src/collectors/google.cjs` 的 `mode`：`auto`（默认，先 Antigravity 再 Gemini CLI 文件）/
  `antigravity` / `gemini-cli`。`auto` 下不会因为一条来源失败就空掉卡片。
- 当前默认首选 `agy usage --json`，其输出包含 Gemini Models 与 Claude and GPT models 两个组；每组保留 5 小时和周窗口，再回退到钥匙串或 Gemini CLI 采集。

## 永久坑清单（别再踩）
- **PW3 浏览器是旧 mesquite/WebKit，渲染不了 `grid`/`flex`/`@media`**。用 `display:grid` 的"好看"页面到 Kindle 上直接空白/碎裂。必须用最朴素的 `block` + `float` + 固定 px 布局。
- **fbink 全屏纯文字面板 = 走不通的死路**（曾尝试用 `libkh/bin/fbink` 直接写 framebuffer、`wfb` 停 framework）。停 framework 极易白屏只能长按电源 40 秒硬重启。见 `macos/kindle-winterbreak-display` 残留，勿再复活。删掉的"商店/WAF/file://"被当过废弃，实为**正确**——是 fbink 路线被废弃。
- **GitHub Pages 每 3 分钟推送方案已废弃**：Mac IP/数据是本地 + 局域网，不走 github。不必再为它落盘/推送。
- **IP 写死必坏**：Mac 的局域网 IP 会变。设备侧优先 `MacBook-Pro.local`，失败后依次尝试 `192.168.0.100-120` 和 `0-20`，并把成功序号写入 `dash_idx`；每轮仍先探测主机名，再优先尝试上次成功地址。
- **单屏布局**：额度页使用 block/float，不依赖 grid、flex 或滚动。Codex、Gemini、Claude / GPT 三组纵向占满页面，每组的 5 小时与周窗口等宽显示；Google 窗口的 `group` 用于区分 Gemini Models 与 Claude and GPT models。
- **天气英文**：wttr 返回 `"Partly Cloudy "`（带空格/大小写），精确查表会漏 → 转小写+strip 再查。
- **每日一句写死**会被认为偷懒；本地用池子按日期轮换。
- **KPM 平台串没有 `kindlepw3`**，PW3 用 `kindlepw2`。
- **`kpm launch <id>` 读 packages 表**（PK `repository,id`），手摆包要两表都 INSERT，否则崩。
- 库图标入口 `#DontUseFBInk` 头要保留在 `documents/*.sh` 首行，否则图书馆不显示为可点。
- KPM 真实安装/打包（`kpm install file://`、手打 tar.gz、库图标注册）细节见 `references/kpm-install.md`；
  手动解包+只 INSERT db 行那种"伪注册"是死的，别用。
