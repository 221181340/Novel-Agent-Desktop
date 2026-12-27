# Novel Agent Desktop

中文长短篇小说创作桌面工作台，基于 [Pi Agent Desktop](https://github.com/Chasen-Liao/pi-agent-desktop) 开发。作者可以在本机管理小说项目，从一个故事想法写到分章正文，再根据审稿意见修订。

**[下载 Windows 64 位安装包（v0.8.4，约 171 MiB）](https://github.com/221181340/Novel-Agent-Desktop/releases/download/v0.8.4/Novel-Agent-Desktop-Setup-0.8.4.exe)**　·　[发行说明和 SHA-256 校验方法](https://github.com/221181340/Novel-Agent-Desktop/releases/tag/v0.8.4)

## 客户端预览

打开一章，左侧是分卷和章节目录，中间写正文，右侧可以和 AI 写作助手讨论人物动机或章末转折。

[![《雾港来信》第一章的写作工作台，左侧为章节目录，中间为正文编辑器，右侧为 AI 写作助手](docs/screenshots/chapter-editor.png)](docs/screenshots/chapter-editor.png)

| 项目中心 | 夜间模式下的全书大纲 | 短篇续写 |
| :---: | :---: | :---: |
| [![在项目卡片上查看各部小说的创作阶段和章节进度](docs/screenshots/project-center.png)](docs/screenshots/project-center.png) | [![在深色界面中编辑故事起点和分卷大纲](docs/screenshots/outline-night.png)](docs/screenshots/outline-night.png) | [![粘贴《风停在第七站》的开篇，准备规划后续剧情](docs/screenshots/short-continuation.png)](docs/screenshots/short-continuation.png) |

点击图片可查看大图。截图中的书名、正文和提问均为演示内容，全新安装时书架为空。

## 安装与首次使用

适用于 Windows 10 和 11 的 x64 电脑。安装包未签名，Windows 可能提示“未知发布者”。请先按发行说明核对文件，确认一致后双击安装，无需另装 Node.js 或 Git。

首次使用时，在模型设置中登录自己的服务账号或填写自己的 API 密钥，确认计费方式后再开始写作。反馈邮箱默认留空，按需填写。

## 可以做什么

- **长篇创作**　整理人物、全书大纲、分卷规划和章纲，跟踪已发生的事件和未收回的伏笔。
- **短篇创作**　选择故事方向，逐步确认大纲和章节计划，写作、审读和修改正文。续写、分析等工具可使用自己有权处理的资料。
- **本地管理**　通过工作台查看项目、笔记、章节和创作规则。模型、联网检索与扩展按需配置。

开源版从空书架和空学习索引开始。依赖个人案例库的示范、检索和训练结果需要使用者自行准备。审稿功能提供写作参考，不能代替平台审核。

## 在 Windows 上从源码构建

推荐 Windows 10 或 11、64 位 Node.js 24、npm 11 和 Git。下载仓库完整源码并解压，或克隆整个仓库。保留 `pi-agent` 和 `runtime` 两个同级目录。

在仓库根目录打开 PowerShell，依次运行以下命令。安装依赖和首次下载 Electron 需要网络。

```powershell
cd pi-agent
npm ci
npm run pack
& ".\release\win-unpacked\Novel Agent Desktop.exe"
```

打包命令准备创作模板、编译桌面端和本机服务，然后检查打包结果。需要生成 Windows 安装程序时，在同一目录运行 `npm run dist`。安装程序会出现在 `release` 目录。

第一次启动后，先在模型设置中配置自己的服务账号或 API 密钥，再到小说工作区新建项目，选择长篇或短篇。写作前核对所选模型、服务计费方式和将要发送的材料。

## 数据和隐私

| 内容 | 默认处理 |
| --- | --- |
| 小说、章纲、笔记和导出 | 桌面版在当前用户主目录下的 `Novel-Agent-Workspace` 创建工作区 |
| 模型登录与会话 | 默认使用主目录下的 `.novel-agent-desktop/agent`。显式设置的 `PI_CODING_AGENT_DIR` 可更改此位置 |
| 模型请求 | 使用者自行提供凭据。调用在线模型或联网工具时，相关输入会发给对应服务 |
| 意见反馈 | 收件邮箱与联系邮箱均选填，默认留空。预览后可手动复制，应用不自动发送。公开发帖前请移除邮箱和稿件内容 |

建议使用独立的工作区。请勿把工作区、登录信息、对话日志或私人书库放进 Git 仓库。若电脑已设置模型服务的环境变量，运行前请检查这些变量是否属于你打算使用的账号。

## 本地开发与测试

在 `pi-agent` 目录安装依赖后，可先初始化个人工作区，再启动本地开发服务器。

```powershell
npm run workspace:init
npm run dev
```

访问 [本机小说工作区](http://127.0.0.1:30141/novels)。使用 `NOVEL_AGENT_WORKSPACE_ROOT` 时，请指定一个独立工作区的绝对路径。开发服务器仅供本机使用。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 测试项目管理、短篇任务、空资料库、反馈隐私和部分桌面功能 |
| `npm run prepare:novel-runtime` | 从仓库的 `runtime` 生成包含校验清单的创作模板 |
| `npm run build:electron` | 编译 Electron 主进程 |
| `npm run build:standalone` | 构建并检查本机 Web 服务 |

Windows 窗口按钮的交互测试会操作测试窗口，仅在可交互的独立桌面上设置 `$env:NOVEL_UI_TESTS='1'` 后运行。日常测试不会启动该项。

## 源码和授权

- [pi-agent](pi-agent/) 包含 Electron 桌面端、Next.js 页面、本机 API、模型适配和打包脚本。
- [runtime](runtime/) 包含创作流程、长短篇规则、技能、检索逻辑及空白索引。请把个人材料保留在独立工作区。
- [MIT 许可证](LICENSE) 适用于本仓库的代码和随附文档。原作者声明见 [第三方说明](NOTICE.md)。使用者的作品和第三方模型服务有各自的授权条件。

