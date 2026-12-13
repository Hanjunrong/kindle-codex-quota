# 故障排查

## 页面只有假数据

`npm run demo` 只用于演示。复制 `config.example.json` 为 `config.json`，显式开启需要的采集器，再运行 `npm run collect`。

## 页面显示“旧值”

说明这次采集失败，但程序保留了上一次成功结果。查看终端里的简短错误，先单独修复对应 CLI 的登录状态。

## Claude、Kimi 或 Google 显示未授权读取

这些采集器默认不读取本机登录文件。确认理解风险后，同时设置：

```json
{
  "enabled": true,
  "experimental": true,
  "allowLocalCredentialRead": true
}
```

不要把凭据复制进配置文件。

## Google 额度显示获取失败

Google 额度有三条来源，`google.mode` 控制用哪条：

| mode | 读取的凭据 | 输出 |
|------|-----------|------|
| `auto`（默认） | 依次尝试 `agy usage --json` → Antigravity 钥匙串 → Gemini CLI 文件 | 谁先可用用谁 |
| `agy` | 本机 `agy usage --json`（可通过 `google.agyPath` 或 `AGY_BIN` 指定路径） | 取各模型组中最紧的「周 / 5 小时」两档（含 Gemini 真实用量与重置时间） |
| `antigravity` | macOS 钥匙串 `gemini/antigravity` | 「周 / 5 小时」两档 |
| `gemini-cli` | `~/.gemini/oauth_creds.json` | 按模型列出额度桶 |

排查步骤：

1. 确认 Antigravity 处于登录状态：钥匙串里应存在 service `gemini`、account `antigravity` 的条目
   （`security find-generic-password -s gemini -a antigravity -w` 能打印出 `go-keyring-base64:...`）。
2. 配置里同时开启 `enabled`、`experimental`、`allowLocalCredentialRead`。
3. 走 `gemini-cli` 模式时如果提示缺少项目 ID，在 `google.projectId` 填入 Code Assist 项目，或设置环境变量 `GOOGLE_CLOUD_PROJECT`。
4. Antigravity 侧的 OAuth client 取自它自己的安装包，需要覆盖时设置 `ANTIGRAVITY_OAUTH_CLIENT_ID` / `ANTIGRAVITY_OAUTH_CLIENT_SECRET`。
5. 只支持 Google 账号登录；API Key / Vertex AI 模式没有统一的可读额度接口。

## Kindle 在同一 Wi‑Fi 能开，换 Wi‑Fi 后打不开

你使用的是局域网地址。要跨网络更新，需要一个 Kindle 能从公网访问的静态页面；使用公共托管前先阅读隐私文档。

## Kindle 退出后没有恢复主界面

通过 SSH 或 KTerm 执行安装后生成的“退出 AI 额度中控台”脚本，或手动启动 `lab126_gui`/framework。若设备型号或固件尚未验证，停止继续测试并提交设备信息，但不要附带序列号、MAC 或家庭网络数据。
