# 工作台

适用于 Windows 上的 Microsoft Edge 侧栏扩展。可收藏 ChatGPT 和 Codex 会话、按类别或项目整理，并在侧栏查看回复完成和待授权状态。只使用 ChatGPT 或 Dots 时无需安装 Codex 连接器。

## 安装

1. 从 [GitHub Releases](https://github.com/yuumiqwq/chatgpt-session-workbench/releases/latest) 下载 Windows ZIP，并解压到固定目录。
2. 打开 `edge://extensions`，开启「开发人员模式」，点击「加载解压缩的扩展」，选择包内的 `extension` 文件夹。
3. 在工具栏打开「工作台」。需要收藏本机 Codex 会话时，先运行一次 Codex，再从「添加 Codex」下载连接器。安装完成后点击「重新检测」。

在原目录更新扩展并在扩展管理页点击「重新加载」，可沿用原来的扩展 ID 和收藏。安装与排错细节见[连接器文档](native-host/README.md)。

## 使用

打开 ChatGPT 会话后，点击「收藏当前对话」。添加 Codex 时，在「Codex 链接」框直接粘贴深度链接，或输入会话名称并从下拉结果中选择。下拉首屏最多显示 7 条，向下滚动可继续加载。填写「名称」可自定义收藏标题，留空时优先使用会话原标题。

在收藏详情中可以直接修改链接，包括在 ChatGPT 链接与 Codex 深度链接之间切换，已有名称、类别和项目会保留。可以创建独立收藏库，在不同收藏库之间手动切换。

扩展及可选连接器的数据处理方式见[隐私政策](docs/privacy-policy.md)。

## 开发

扩展使用 Manifest V3 和原生 HTML、CSS、JavaScript。将仓库根目录作为解压缩扩展加载，即可运行侧栏。JavaScript 检查和测试需要 Node.js 24 或更高版本。

```powershell
npm run check
npm test
.\native-host\build.ps1 -OutputDirectory .\codex-generated\build
```

构建脚本使用 Windows 上的 .NET Framework C# 编译器。生成的 Windows ZIP 包含扩展和可选连接器。Zstandard 依赖及其许可见 [native-host/vendor](native-host/vendor)。
