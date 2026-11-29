using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Setup
{
    // Windows argv quoting, passed directly to powershell.exe without a command shell.
    internal static string Quote(string value)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value)
        {
            if (c == '\\') { slashes++; continue; }
            result.Append('\\', c == '"' ? slashes * 2 + 1 : slashes);
            result.Append(c); slashes = 0;
        }
        result.Append('\\', slashes * 2); result.Append('"');
        return result.ToString();
    }

    private sealed class Result { internal int Code; internal string Output; internal string Error; }

    private sealed class Payload : IDisposable
    {
        internal string DirectoryPath;
        private bool owned;
        private static readonly string[] Files = { "install.ps1", "uninstall.ps1", "native-host/workbench-codex-host.exe", "native-host/zstd-x64.dll", "native-host/zstd-x86.dll", "native-host/zstd-LICENSE.txt" };
        internal static Payload Open()
        {
            var assembly = Assembly.GetExecutingAssembly();
            using (var marker = assembly.GetManifestResourceStream("payload.install.ps1"))
                if (marker == null) return new Payload { DirectoryPath = AppDomain.CurrentDomain.BaseDirectory };
            string parent = Path.Combine(Path.GetTempPath(), "ChatGPTSessionWorkbench");
            if (Directory.Exists(@"E:\")) parent = @"E:\Temp\ChatGPTSessionWorkbench";
            try { Directory.CreateDirectory(parent); }
            catch (UnauthorizedAccessException) { parent = Path.Combine(Path.GetTempPath(), "ChatGPTSessionWorkbench"); Directory.CreateDirectory(parent); }
            catch (IOException) { parent = Path.Combine(Path.GetTempPath(), "ChatGPTSessionWorkbench"); Directory.CreateDirectory(parent); }
            var payload = new Payload { DirectoryPath = Path.Combine(parent, "setup-" + Guid.NewGuid().ToString("N")), owned = true };
            try
            {
                Directory.CreateDirectory(payload.DirectoryPath);
                Directory.CreateDirectory(Path.Combine(payload.DirectoryPath, "native-host"));
                foreach (string file in Files)
                {
                    using (Stream resource = assembly.GetManifestResourceStream("payload." + file.Replace('/', '.')))
                    {
                        if (resource == null) throw new IOException("MISSING_INSTALL_FILES");
                        using (var output = new FileStream(Path.Combine(payload.DirectoryPath, file), FileMode.CreateNew, FileAccess.Write)) resource.CopyTo(output);
                    }
                }
                return payload;
            }
            catch { payload.Dispose(); throw; }
        }
        public void Dispose()
        {
            if (!owned) return;
            // Only delete the fixed extracted files and their now-empty owned
            // directories, never recursively delete a computed installation path.
            try
            {
                foreach (string file in Files) File.Delete(Path.Combine(DirectoryPath, file));
                if (Directory.Exists(Path.Combine(DirectoryPath, "native-host"))) Directory.Delete(Path.Combine(DirectoryPath, "native-host"));
                if (Directory.Exists(DirectoryPath)) Directory.Delete(DirectoryPath);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    private static string FailureText(string error)
    {
        if (error.Contains("CODEX_HOME_MISSING")) return "请先运行 Codex，或选择数据目录。";
        if (error.Contains("MISSING_INSTALL_FILES")) return "缺少完整安装文件";
        if (error.Contains("EXTENSION_DIRECTORY_MISSING")) return "请从工作台重新下载连接器并保留文件名，或将完整安装包解压后重试。";
        if (error.Contains("PermissionDenied") || error.Contains("UnauthorizedAccess") || error.Contains("SecurityError") || error.Contains("PSSecurityException")) return "权限或策略拒绝安装";
        if (error.Contains("SETUP_TIMEOUT")) return "安装超时，请重试";
        return "安装失败";
    }

    private static Result Run(Dictionary<string, string> options, bool planOnly)
    {
        var values = new Dictionary<string, string>(options);
        var name = Regex.Match(Path.GetFileName(Application.ExecutablePath), @"^codex-connector-([a-p]{32})(?: \([0-9]+\))?\.exe$", RegexOptions.CultureInvariant);
        if (!values.ContainsKey("ExtensionId") && name.Success) values["ExtensionId"] = name.Groups[1].Value;
        string extension = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "extension");
        if (Directory.Exists(extension)) values["DefaultExtensionDirectory"] = extension;
        using (var payload = Payload.Open())
        return RunScript(payload.DirectoryPath, values, planOnly);
    }

    private static Result RunScript(string directory, Dictionary<string, string> options, bool planOnly)
    {
        string script = Path.Combine(directory, "install.ps1");
        if (!File.Exists(script)) return new Result { Code = 1, Output = "", Error = "MISSING_INSTALL_FILES" };
        var args = new List<string> { "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script };
        if (planOnly) args.Add("-PlanOnly");
        foreach (var option in options) { args.Add("-" + option.Key); args.Add(option.Value); }
        var quoted = new List<string>();
        foreach (string arg in args) quoted.Add(Quote(arg));
        using (var process = new Process())
        {
            process.StartInfo = new ProcessStartInfo {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = string.Join(" ", quoted), WorkingDirectory = directory,
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            process.Start();
            Task<string> stdout = process.StandardOutput.ReadToEndAsync(), stderr = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(60000))
            {
                process.Kill(); process.WaitForExit();
                return new Result { Code = 1, Output = "", Error = "SETUP_TIMEOUT" };
            }
            return new Result { Code = process.ExitCode, Output = stdout.Result, Error = stderr.Result };
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        var options = new Dictionary<string, string>();
        bool headless = false, planOnly = false;
        string resultFile = null;
        try
        {
            for (int i = 0; i < args.Length; i++)
            {
                switch (args[i])
                {
                    case "--headless": headless = true; break;
                    case "--plan-only": planOnly = true; break;
                    case "--result": resultFile = args[++i]; break;
                    case "--install-directory": options["InstallDirectory"] = args[++i]; break;
                    case "--extension-directory": options["ExtensionDirectory"] = args[++i]; break;
                    case "--codex-home": options["CodexHome"] = args[++i]; break;
                    case "--plan-directory": options["PlanDirectory"] = args[++i]; break;
                    case "--extension-id": options["ExtensionId"] = args[++i]; break;
                    default: throw new ArgumentException("Unknown argument.");
                }
            }
            if (headless)
            {
                if (!planOnly || resultFile == null) return 2;
                var result = Run(options, true);
                File.WriteAllText(resultFile, result.Code == 0 ? result.Output : result.Error, new UTF8Encoding(false));
                return result.Code;
            }
            if (args.Length != 0) return 2;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var form = new InstallerForm(options)) Application.Run(form);
            return 0;
        }
        catch (Exception error)
        {
            if (headless && resultFile != null) File.WriteAllText(resultFile, error.Message);
            else if (args.Length == 0) MessageBox.Show("安装失败。", "Codex 配套程序", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private sealed class InstallerForm : Form
    {
        private readonly Dictionary<string, string> options;
        private readonly Label status = new Label { AutoSize = false, Dock = DockStyle.Fill, TextAlign = System.Drawing.ContentAlignment.MiddleCenter };
        private readonly Button action = new Button { AutoSize = true, Text = "关闭", Dock = DockStyle.Bottom, Height = 36 };
        private bool busy, missingHome, success;
        internal InstallerForm(Dictionary<string, string> values)
        {
            options = values; Text = "Codex 配套程序";
            ClientSize = new System.Drawing.Size(370, 135); Padding = new Padding(16);
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
            Controls.Add(status); Controls.Add(action);
            Shown += async delegate { await Install(); };
            FormClosing += delegate(object sender, FormClosingEventArgs e) { if (busy) e.Cancel = true; };
            action.Click += async delegate {
                if (success) { Close(); return; }
                if (missingHome)
                {
                    using (var picker = new FolderBrowserDialog { Description = "选择 Codex 数据目录", ShowNewFolderButton = false })
                    {
                        if (picker.ShowDialog(this) != DialogResult.OK) return;
                        options["CodexHome"] = picker.SelectedPath;
                    }
                }
                await Install();
            };
        }
        private async Task Install()
        {
            if (busy) return;
            busy = true; action.Enabled = false; status.Text = "正在安装…";
            try
            {
                var result = await Task.Run(() => Run(options, false));
                success = result.Code == 0;
                missingHome = result.Error.Contains("CODEX_HOME_MISSING");
                status.Text = success ? "安装完成" : FailureText(result.Error);
                action.Text = success ? "关闭" : missingHome ? "选择 Codex 目录" : "重试";
            }
            catch (Exception error)
            {
                var win32 = error as System.ComponentModel.Win32Exception;
                status.Text = FailureText(win32 != null && win32.NativeErrorCode == 5 ? "PermissionDenied" : error.ToString());
                action.Text = "重试";
            }
            finally { busy = false; action.Enabled = true; }
        }
    }
}
