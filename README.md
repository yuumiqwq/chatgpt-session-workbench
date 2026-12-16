# 工作台

工作台是用于 Windows 上 Microsoft Edge 的会话管理侧栏，把 ChatGPT 网页会话和本机 Codex 会话放在同一个收藏列表中。可以为会话设置自己的名称，按类别、项目或独立收藏库整理，并通过状态标记跟进回复与授权请求。

当前发布版本为 **0.4.69**，提供[完整源码](https://github.com/yuumiqwq/chatgpt-session-workbench/tree/main)与[安装包](https://github.com/yuumiqwq/chatgpt-session-workbench/releases/latest)。

## 主要功能

| 功能 | 使用方式 |
| --- | --- |
| 会话收藏与整理 | 收藏 ChatGPT 或 Codex 会话，为收藏单独命名，按类别和项目组织；也可以建立独立收藏库并手动切换。 |
| 搜索与快捷打开 | 搜索已有收藏。添加 Codex 时，输入本机会话名称即可搜索，下拉首屏最多 7 条，向下滚动继续加载；已有 ChatGPT 标签页可直接复用。 |
| 修改会话链接 | 在详情中替换链接，支持在 ChatGPT 链接和 Codex 深度链接之间切换，同时保留收藏名称、类别和项目。 |
| 回复与授权标记 | 红色 `!` 提示回复已完成，绿色 `?` 提示等待授权；ChatGPT 状态核对支持已打开和已关闭的收藏会话。 |
| 备份与恢复 | 导出或导入收藏备份，从“已移除”中恢复收藏。 |
| 本地统计与 Dots | 查看今日消息条数和字符数；具备相应账号功能时，可启用 Dots 入口及未读提示。 |

收藏名称与原会话标题相互独立。在添加 Codex 时，“名称”留空会优先使用原会话标题，填写后使用自定义名称。

0.4.69 已统一“工作台”名称并补充简体中文语言声明，也包含此前会话刷新、重新打开或关闭后完成红标恢复的修复。具体变更见[版本说明](https://github.com/yuumiqwq/chatgpt-session-workbench/releases/tag/v0.4.69)。

## 安装

目前可以从 GitHub Release 下载并手动安装。发布页的文件用途如下：

| 文件 | 用途 |
| --- | --- |
| `chatgpt-session-workbench-0.4.69-windows.zip` | Windows 手动安装包，包含扩展及可选 Codex 连接器安装程序。 |
| `chatgpt-session-workbench-0.4.69-edge-store.zip` | Edge 扩展商店上传包，根目录为扩展文件。 |
| 同名 `.sha256` 文件 | 对应压缩包的完整性校验值。 |

1. 下载 Windows ZIP，将整个压缩包解压到准备长期保留的目录。
2. 打开 `edge://extensions`，开启“开发人员模式”，点击“加载解压缩的扩展”，选择解压后的 `extension` 文件夹。
3. 从 Edge 扩展菜单打开“工作台”。进入自己的 ChatGPT 会话，点击“收藏当前对话”即可添加。

### 使用 Codex

Codex 桌面应用和工作台连接器需要分别安装。先在这台电脑上安装并运行一次 Codex，再点击工作台的“添加 Codex”；未连接时点击“下载连接器”，保留下载文件名并运行安装程序，完成后点击“重新检测”。

连接后，在“Codex 链接”框粘贴 `codex://threads/<会话 ID>`，或输入会话名称并从下拉列表中选择。选中结果后，输入框会自动填入对应深度链接。

只使用 ChatGPT 或 Dots 时可以跳过连接器。连接器安装与排错细节见[连接器文档](native-host/README.md)。

### 更新

将新版 `extension` 中的文件覆盖到原先加载的扩展目录，在 `edge://extensions` 点击“重新加载”，再重新打开侧栏。保持原加载目录和浏览器配置，可沿用原扩展 ID 与收藏数据；更新前也可以在设置中“导出备份”。

已打开的 ChatGPT 页面可在当前交互结束后刷新，以加载新版采集脚本。连接器需要更新时，从“添加 Codex”中的更新入口安装，再点击“重新检测”。

## 数据与隐私

收藏、偏好和使用统计保存在本机。扩展读取相关 ChatGPT 页面信息以识别会话及回复状态，可选 Codex 连接器通过本机通信读取会话索引和执行状态；当前版本没有用于接收这些数据的开发者服务器，也没有广告或第三方分析服务。

ChatGPT 与 Codex 本身仍按各自服务的规则处理数据。完整的数据用途、保留方式及用户控制说明见[隐私政策](docs/privacy-policy.md)。

## 开发

仓库包含 Manifest V3 扩展、C# 编写的 Codex 连接器和安装程序，以及构建脚本与回归测试。可将仓库根目录作为解压缩扩展加载；JavaScript 检查与测试需要 Node.js 24 或更高版本，Windows 构建脚本使用系统的 .NET Framework C# 编译器。

```powershell
npm run check
npm test
.\native-host\build.ps1 -OutputDirectory .\codex-generated\build
.\scripts\package-edge-store.ps1 -ExtensionDirectory .\codex-generated\build\chatgpt-session-workbench\extension -OutputDirectory .\codex-generated\edge-store
```

生成的安装包位于 `codex-generated` 下；Zstandard 依赖及其许可见 [native-host/vendor](native-host/vendor)。如需报告问题，可使用[项目问题页](https://github.com/yuumiqwq/chatgpt-session-workbench/issues)，分享诊断内容前请隐去私人聊天内容和凭据。
