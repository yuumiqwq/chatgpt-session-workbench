using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace ChatGPTSessionWorkbench
{
    internal static class Program
    {
        private const int MaximumFrameBytes = 65536;
        private const int MaximumThreads = 200;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16777216, RecursionLimit = 128 };

        private static int Main(string[] args)
        {
            try
            {
                string configPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "host-config.json");
                if (args.Length == 2 && args[0] == "--config") configPath = Path.GetFullPath(args[1]);
                string home = LoadHome(configPath);
                DesktopApprovalSource approval = LoadApproval(configPath);
                using (var reader = new RolloutReader(home, Json, approval))
                using (Stream input = Console.OpenStandardInput())
                using (Stream output = Console.OpenStandardOutput())
                {
                    var header = new byte[4];
                    while (ReadHeader(input, header))
                    {
                        uint size = (uint)(header[0] | header[1] << 8 | header[2] << 16 | header[3] << 24);
                        if (size == 0 || size > MaximumFrameBytes) return 2;
                        var data = new byte[(int)size];
                        ReadExactly(input, data, data.Length);
                        object response;
                        try { response = Respond(Json.DeserializeObject(Utf8.GetString(data)), reader); }
                        catch (ArgumentException) { response = Error(null, "invalid_request"); }
                        catch (InvalidOperationException) { response = Error(null, "invalid_request"); }
                        byte[] encoded = Utf8.GetBytes(Json.Serialize(response));
                        int count = encoded.Length;
                        var prefix = new byte[] { (byte)count, (byte)(count >> 8), (byte)(count >> 16), (byte)(count >> 24) };
                        output.Write(prefix, 0, 4);
                        output.Write(encoded, 0, count);
                        output.Flush();
                    }
                }
                return 0;
            }
            catch (EndOfStreamException) { return 2; }
            catch (IOException) { return 3; }
            catch (UnauthorizedAccessException) { return 3; }
            catch (ArgumentException) { return 3; }
        }

        private static string LoadHome(string path)
        {
            if (!File.Exists(path)) return null;
            var config = Json.DeserializeObject(File.ReadAllText(path, Utf8)) as Dictionary<string, object>;
            string home = Value.String(config, "codexHome");
            if (String.IsNullOrWhiteSpace(home) || !Path.IsPathRooted(home)) return null;
            return Path.GetFullPath(home);
        }

        private static DesktopApprovalSource LoadApproval(string path)
        {
            if (!File.Exists(path)) return null;
            var config = Json.DeserializeObject(File.ReadAllText(path, Utf8)) as Dictionary<string, object>;
            object enabled;
            if (config == null || !config.TryGetValue("desktopApproval", out enabled) || !Object.Equals(enabled, true)) return null;
            string pipe = "codex-ipc";
            // Test endpoints are process-local opt-ins, never persisted host config.
            string fixture = Environment.GetEnvironmentVariable("WORKBENCH_APPROVAL_TEST_PIPE");
            if (Environment.GetEnvironmentVariable("WORKBENCH_APPROVAL_TEST_MODE") == "1"
                && fixture != null && Regex.IsMatch(fixture, @"^workbench-approval-test-[a-zA-Z0-9-]{1,64}$")) pipe = fixture;
            return new DesktopApprovalSource(pipe);
        }

        private static object Respond(object raw, RolloutReader reader)
        {
            var request = raw as Dictionary<string, object>;
            string requestId = Value.String(request, "requestId");
            if (request == null || Value.Integer(request, "version") != 1 || Value.String(request, "type") != "read"
                || String.IsNullOrEmpty(requestId) || requestId.Length > 96)
                return Error(requestId, "invalid_request");
            object rawIds;
            if (!request.TryGetValue("threadIds", out rawIds)) return Error(requestId, "invalid_thread_ids");
            var inputIds = rawIds as object[];
            if (inputIds == null || inputIds.Length > MaximumThreads) return Error(requestId, "invalid_thread_ids");
            var ids = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (object rawId in inputIds)
            {
                string id = rawId as string;
                Guid parsed;
                if (id == null || !Guid.TryParseExact(id, "D", out parsed)) return Error(requestId, "invalid_thread_ids");
                id = parsed.ToString("D");
                if (seen.Add(id)) ids.Add(id);
            }
            var catalog = Value.Object(request, "catalog");
            if (catalog != null && (Value.String(catalog, "query") == null || Value.String(catalog, "query").Length > 200
                || Value.Integer(catalog, "offset") < 0 || Value.Integer(catalog, "offset") > 100000)) return Error(requestId, "invalid_catalog_query");
            return reader.Snapshot(requestId, ids, catalog);
        }

        private static object Error(string requestId, string code)
        {
            return new Dictionary<string, object> { { "version", 1 }, { "type", "error" }, { "requestId", requestId }, { "code", code } };
        }

        private static bool ReadHeader(Stream input, byte[] header)
        {
            int first = input.ReadByte();
            if (first < 0) return false;
            header[0] = (byte)first;
            for (int i = 1; i < 4; i++)
            {
                int value = input.ReadByte();
                if (value < 0) throw new EndOfStreamException();
                header[i] = (byte)value;
            }
            return true;
        }

        private static void ReadExactly(Stream input, byte[] data, int count)
        {
            int offset = 0;
            while (offset < count)
            {
                int read = input.Read(data, offset, count - offset);
                if (read == 0) throw new EndOfStreamException();
                offset += read;
            }
        }
    }

    internal static class Value
    {
        internal static string String(Dictionary<string, object> obj, string name)
        {
            object value;
            return obj != null && obj.TryGetValue(name, out value) ? value as string : null;
        }

        internal static int Integer(Dictionary<string, object> obj, string name)
        {
            object value;
            return obj != null && obj.TryGetValue(name, out value) && value is int ? (int)value : 0;
        }

        internal static Dictionary<string, object> Object(Dictionary<string, object> obj, string name)
        {
            object value;
            return obj != null && obj.TryGetValue(name, out value) ? value as Dictionary<string, object> : null;
        }

        internal static long? Timestamp(string value)
        {
            DateTimeOffset parsed;
            if (!DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out parsed)) return null;
            return (parsed.UtcDateTime.Ticks - 621355968000000000L) / TimeSpan.TicksPerMillisecond;
        }
    }

    internal sealed class RolloutReader : IDisposable
    {
        // Resumed desktop runs append a session UUID; the preceding UUID remains
        // the thread identity and FileState also verifies session_meta.id.
        private static readonly Regex FileName = new Regex(@"^rollout-.+-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.jsonl(?:\.zst)?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private readonly string home;
        private readonly JavaScriptSerializer json;
        private readonly Dictionary<string, string> index = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, RolloutState> states = new Dictionary<string, RolloutState>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, long> used = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        private readonly List<FileSystemWatcher> watchers = new List<FileSystemWatcher>();
        private readonly HashSet<string> watched = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly object indexLock = new object();
        private DateTime indexAt = DateTime.MinValue;
        private bool completionAvailable;
        private long sequence;
        private volatile bool indexDirty;
        private readonly string hostInstanceId = Guid.NewGuid().ToString("D");
        private long snapshotSequence;
        private readonly DesktopApprovalSource approval;

        internal RolloutReader(string home, JavaScriptSerializer json, DesktopApprovalSource approval)
        {
            this.home = home;
            this.json = json;
            this.approval = approval;
        }

        internal object Snapshot(string requestId, List<string> ids, Dictionary<string, object> catalog = null)
        {
            double age = (DateTime.UtcNow - indexAt).TotalSeconds;
            if (age >= 60 || (indexDirty && age >= 10)) RefreshIndex();
            var results = new List<object>();
            long budget = 8 * 1024 * 1024;
            foreach (string id in ids)
            {
                string path;
                lock (indexLock) index.TryGetValue(id, out path);
                if (path == null) { Forget(id); results.Add(Unknown(id)); continue; }
                try
                {
                    RolloutState state;
                    if (!states.TryGetValue(id, out state) || state.Path != path)
                    {
                        if (state != null) state.Dispose();
                        state = path.EndsWith(".zst", StringComparison.OrdinalIgnoreCase) ? (RolloutState)new CompressedState(path, id, json) : new FileState(path, id, json);
                        states[id] = state;
                    }
                    used[id] = ++sequence;
                    state.Read(ref budget);
                    results.Add(state.Result());
                }
                catch (IOException) { Forget(id); results.Add(Unknown(id)); }
                catch (UnauthorizedAccessException) { Forget(id); results.Add(Unknown(id)); }
                catch (ArgumentException) { Forget(id); results.Add(Unknown(id)); }
            }
            while (states.Count > 1024)
            {
                string oldest = null;
                long oldestUse = Int64.MaxValue;
                foreach (string id in states.Keys)
                {
                    long value;
                    if (!used.TryGetValue(id, out value)) value = 0;
                    if (value < oldestUse) { oldest = id; oldestUse = value; }
                }
                if (oldest == null) break;
                Forget(oldest);
            }
            long now = (DateTime.UtcNow.Ticks - 621355968000000000L) / TimeSpan.TicksPerMillisecond;
            var approvals = approval == null ? new Dictionary<string, ApprovalObservation>() : approval.Read(ids);
            foreach (var raw in results)
            {
                var result = raw as Dictionary<string, object>;
                string id = Value.String(result, "threadId");
                ApprovalObservation observation;
                if (!approvals.TryGetValue(id, out observation)) continue;
                RolloutState state;
                states.TryGetValue(id, out state);
                // Rollout identity prevents a delayed desktop update for the previous
                // turn from reviving a marker after a new user message or turn start.
                bool sameTurn = state != null && observation.Turn == state.CurrentTurn;
                bool complete = Value.String(result, "phase") == "complete";
                object lastUpdate;
                bool newerTurn = !sameTurn && !String.IsNullOrEmpty(observation.Turn) && observation.TurnStartedAt > 0
                    && result.TryGetValue("updatedAt", out lastUpdate) && lastUpdate is long
                    && observation.TurnStartedAt > (long)lastUpdate;
                if (observation.Requests.Count > 0 && sameTurn && !complete && Value.String(result, "author") != "user")
                {
                    result["author"] = "tool";
                    result["phase"] = "awaiting_permission";
                }
                else if (observation.Active && (!complete && sameTurn || newerTurn))
                {
                    if (newerTurn) result["author"] = "tool";
                    result["phase"] = "generating";
                }
            }
            now = (DateTime.UtcNow.Ticks - 621355968000000000L) / TimeSpan.TicksPerMillisecond;
            var snapshot = new Dictionary<string, object>
            {
                { "version", 1 }, { "type", "snapshot" }, { "requestId", requestId }, { "observedAt", now }, { "threads", results },
                { "hostInstanceId", hostInstanceId }, { "sequence", ++snapshotSequence },
                { "hostVersion", System.Reflection.Assembly.GetExecutingAssembly().GetName().Version.ToString() },
                { "approvalSource", approval == null ? "disabled" : approval.Status },
                { "activeThreadId", null },
                { "capabilities", new Dictionary<string, object> { { "completion", completionAvailable }, { "approval", approvals.Count > 0 }, { "activeThread", false } } }
            };
            // Only an explicit picker request reads names; status polling never
            // returns titles, message text or paths.
            if (catalog != null) snapshot["catalog"] = SessionCatalog.Read(home, json, Value.String(catalog, "query"), Value.Integer(catalog, "offset"));
            return snapshot;
        }

        private void Watch(string root)
        {
            if (!watched.Add(root)) return;
            try
            {
                var watcher = new FileSystemWatcher(root, "rollout-*.jsonl*") { IncludeSubdirectories = true, NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.LastWrite };
                watcher.Created += delegate(object sender, FileSystemEventArgs e) { IndexFile(e.FullPath); };
                watcher.Deleted += delegate(object sender, FileSystemEventArgs e) { RemoveFile(e.FullPath); };
                watcher.Renamed += delegate(object sender, RenamedEventArgs e) { RemoveFile(e.OldFullPath); IndexFile(e.FullPath); };
                watcher.Changed += delegate(object sender, FileSystemEventArgs e)
                {
                    Match match = FileName.Match(System.IO.Path.GetFileName(e.FullPath));
                    if (!match.Success) return;
                    lock (indexLock)
                    {
                        string selected;
                        if (index.TryGetValue(match.Groups[1].Value, out selected) && String.Equals(selected, e.FullPath, StringComparison.OrdinalIgnoreCase)) return;
                    }
                    IndexFile(e.FullPath);
                };
                watcher.Error += delegate { indexDirty = true; };
                watcher.EnableRaisingEvents = true;
                watchers.Add(watcher);
            }
            catch (IOException) { watched.Remove(root); }
            catch (ArgumentException) { watched.Remove(root); }
            catch (UnauthorizedAccessException) { watched.Remove(root); }
        }

        private void IndexFile(string path)
        {
            Match match = FileName.Match(System.IO.Path.GetFileName(path));
            if (!match.Success) return;
            try
            {
                if (!File.Exists(path) || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return;
                string id = match.Groups[1].Value.ToLowerInvariant();
                lock (indexLock)
                {
                    string previous;
                    bool compressed = path.EndsWith(".zst", StringComparison.OrdinalIgnoreCase);
                    if (!index.TryGetValue(id, out previous) || !File.Exists(previous) ||
                        !compressed && previous.EndsWith(".zst", StringComparison.OrdinalIgnoreCase) ||
                        compressed == previous.EndsWith(".zst", StringComparison.OrdinalIgnoreCase) && File.GetLastWriteTimeUtc(path) >= File.GetLastWriteTimeUtc(previous)) index[id] = path;
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        private void RemoveFile(string path)
        {
            Match match = FileName.Match(System.IO.Path.GetFileName(path));
            if (!match.Success) return;
            string id = match.Groups[1].Value.ToLowerInvariant();
            bool removed = false;
            lock (indexLock)
            {
                string previous;
                if (index.TryGetValue(id, out previous) && String.Equals(previous, path, StringComparison.OrdinalIgnoreCase)) removed = index.Remove(id);
            }
            if (removed)
            {
                indexDirty = true;
                IndexFile(path.EndsWith(".zst", StringComparison.OrdinalIgnoreCase) ? path.Substring(0, path.Length - 4) : path + ".zst");
            }
        }

        private void RefreshIndex()
        {
            lock (indexLock) index.Clear();
            completionAvailable = false;
            indexAt = DateTime.UtcNow;
            indexDirty = false;
            if (String.IsNullOrEmpty(home)) return;
            foreach (string child in new string[] { "sessions", "archived_sessions" })
            {
                string root = System.IO.Path.Combine(home, child);
                if (!Directory.Exists(root)) continue;
                completionAvailable = true;
                Watch(root);
                var pending = new Stack<string>();
                pending.Push(root);
                while (pending.Count > 0)
                {
                    string directory = pending.Pop();
                    try
                    {
                        foreach (string path in Directory.GetFiles(directory, "rollout-*.jsonl*"))
                        {
                            IndexFile(path);
                        }
                        foreach (string path in Directory.GetDirectories(directory))
                            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0) pending.Push(path);
                    }
                    catch (IOException) { }
                    catch (UnauthorizedAccessException) { }
                }
            }
        }

        private void Forget(string id)
        {
            RolloutState state;
            if (states.TryGetValue(id, out state)) state.Dispose();
            states.Remove(id); used.Remove(id);
        }

        public void Dispose()
        {
            foreach (RolloutState state in states.Values) state.Dispose();
            foreach (FileSystemWatcher watcher in watchers) watcher.Dispose();
        }

        internal static object Unknown(string id, bool pending = false)
        {
            var result = new Dictionary<string, object> { { "threadId", id }, { "author", null }, { "phase", "unknown" }, { "messageId", null }, { "updatedAt", null } };
            if (pending) result["pending"] = true;
            return result;
        }
    }

    internal static class SessionCatalog
    {
        private const int MaximumBytes = 16 * 1024 * 1024;
        private sealed class Entry { internal string Id, Title; internal long UpdatedAt; }

        internal static object Read(string home, JavaScriptSerializer json, string query, int offset)
        {
            var entries = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
            string path = String.IsNullOrEmpty(home) ? null : Path.Combine(home, "session_index.jsonl");
            if (path != null && File.Exists(path))
            {
                using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    // The index contains only IDs/names/timestamps. Bound both
                    // the total read and individual records during concurrent writes.
                    long start = Math.Max(0, file.Length - MaximumBytes);
                    file.Seek(start, SeekOrigin.Begin);
                    var bytes = new byte[(int)Math.Min(file.Length - start, MaximumBytes)];
                    int count = 0, read;
                    while (count < bytes.Length && (read = file.Read(bytes, count, bytes.Length - count)) > 0) count += read;
                    string text = Encoding.UTF8.GetString(bytes, 0, count);
                    int position = start > 0 ? text.IndexOf('\n') + 1 : 0;
                    while (position < text.Length)
                    {
                        int end = text.IndexOf('\n', position);
                        if (end < 0) break; // An append still being written is not a complete record.
                        if (end - position <= 16384)
                        {
                            try
                            {
                                var item = json.DeserializeObject(text.Substring(position, end - position)) as Dictionary<string, object>;
                                Guid parsed;
                                string id = Value.String(item, "id"), title = Value.String(item, "thread_name");
                                if (Guid.TryParseExact(id, "D", out parsed) && !String.IsNullOrWhiteSpace(title))
                                {
                                    title = Regex.Replace(title, @"[\x00-\x1f\x7f]", " ").Trim();
                                    if (title.Length > 200) title = title.Substring(0, Char.IsHighSurrogate(title[199]) ? 199 : 200);
                                    if (title.Length > 0) entries[parsed.ToString("D")] = new Entry { Id = parsed.ToString("D"), Title = title, UpdatedAt = Value.Timestamp(Value.String(item, "updated_at")) ?? 0 };
                                }
                            }
                            catch (ArgumentException) { }
                            catch (InvalidOperationException) { }
                        }
                        position = end + 1;
                    }
                }
            }
            var ordered = new List<Entry>();
            foreach (Entry entry in entries.Values)
                if (entry.Title.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0 || entry.Id.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0) ordered.Add(entry);
            ordered.Sort(delegate(Entry first, Entry second) { int order = second.UpdatedAt.CompareTo(first.UpdatedAt); return order != 0 ? order : String.CompareOrdinal(first.Id, second.Id); });
            var result = new List<object>();
            int next = Math.Min(ordered.Count, offset + 100);
            for (int i = offset; i < next; i++) result.Add(new Dictionary<string, object> { { "threadId", ordered[i].Id }, { "title", ordered[i].Title } });
            return new Dictionary<string, object> { { "threads", result }, { "nextOffset", next < ordered.Count ? (object)next : null } };
        }
    }
}
