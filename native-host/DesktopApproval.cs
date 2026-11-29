using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace ChatGPTSessionWorkbench
{
    // A read-only follower of the desktop's existing thread owner. This transport
    // never registers an owner, resumes a thread, or answers a server request.
    internal sealed class DesktopApprovalSource
    {
        private const int MaximumBytes = 16777216;
        private const int MaximumCursors = 1024;
        private readonly string pipeName;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = MaximumBytes, RecursionLimit = 128 };
        private readonly Dictionary<string, Cursor> cursors = new Dictionary<string, Cursor>();
        private readonly HashSet<string> retiredOwners = new HashSet<string>();
        private long cursorUse;
        internal string Status { get; private set; }
        private sealed class Cursor
        {
            internal string Owner;
            internal long Revision;
            internal long LastUsed;
            internal readonly HashSet<string> Resolved = new HashSet<string>();
            internal readonly HashSet<string> Retired = new HashSet<string>();
            internal HashSet<string> Pending = new HashSet<string>();
        }

        internal DesktopApprovalSource(string pipeName) { this.pipeName = pipeName; }

        internal Dictionary<string, ApprovalObservation> Read(List<string> ids)
        {
            var result = new Dictionary<string, ApprovalObservation>();
            Status = "not-checked";
            if (ids.Count == 0) return result;
            Status = "unavailable";
            var wanted = new HashSet<string>(ids);
            // Requests contain at most one batch, not the complete bookmark set.
            foreach (string id in ids)
            {
                Cursor existing;
                if (cursors.TryGetValue(id, out existing)) existing.LastUsed = ++cursorUse;
            }
            using (var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous))
            {
                var clock = Stopwatch.StartNew();
                string client = null;
                try
                {
                    pipe.Connect(120);
                    Status = "unconfirmed";
                    string request = Guid.NewGuid().ToString("D");
                    Send(pipe, new { type = "request", requestId = request, sourceClientId = "initializing-client", version = 0,
                        method = "initialize", @params = new { clientType = "workbench-readonly-status" } }, clock);
                    var hello = Receive(pipe, clock);
                    if (Value.String(hello, "type") != "response" || Value.String(hello, "requestId") != request
                        || Value.String(hello, "method") != "initialize" || Value.String(hello, "resultType") != "success") return result;
                    client = Value.String(Value.Object(hello, "result"), "clientId");
                    if (String.IsNullOrEmpty(client)) return result;
                    foreach (string id in ids) Follow(pipe, client, id, true, clock);
                    while (result.Count < ids.Count && clock.ElapsedMilliseconds < 700)
                    {
                        var message = Receive(pipe, clock);
                        string method = Value.String(message, "method");
                        var parameters = Value.Object(message, "params");
                        if (method == "ipc-connection-reset") { result.Clear(); break; }
                        if (method == "client-status-changed" && Value.String(parameters, "status") == "disconnected")
                        {
                            string owner = Value.String(parameters, "clientId");
                            if (owner != null) retiredOwners.Add(owner);
                            foreach (string id in new List<string>(result.Keys)) if (result[id].Owner == owner) result.Remove(id);
                            continue;
                        }
                        string thread = Value.String(parameters, "conversationId"), source = Value.String(message, "sourceClientId");
                        if (Value.String(message, "type") == "broadcast" && method == "thread-stream-state-changed"
                            && Value.Integer(message, "version") != 11) { Status = "unsupported-protocol"; continue; }
                        if (Value.String(message, "type") != "broadcast" || method != "thread-stream-state-changed"
                            || Value.String(parameters, "hostId") != "local"
                            || thread == null || !wanted.Contains(thread) || String.IsNullOrEmpty(source) || retiredOwners.Contains(source)) continue;
                        var change = Value.Object(parameters, "change");
                        long revision = Number(change, "revision");
                        Cursor cursor;
                        cursors.TryGetValue(thread, out cursor);
                        if (cursor != null && cursor.Retired.Contains(source)) continue;
                        if (revision < 0 || cursor != null && cursor.Owner == source && revision < cursor.Revision) continue;
                        // A patch cannot be applied to a projection of the full document.
                        // Invalidate and ask its existing owner for a fresh full snapshot.
                        if (Value.String(change, "type") == "patches")
                        {
                            result.Remove(thread);
                            if (cursor != null && cursor.Owner == source) cursor.Revision = revision;
                            Follow(pipe, client, thread, true, clock);
                            continue;
                        }
                        if (Value.String(change, "type") != "snapshot") continue;
                        var observation = Project(thread, Value.Object(change, "conversationState"));
                        if (observation == null) continue;
                        if (cursor == null || cursor.Owner != source)
                        {
                            var replacement = new Cursor { Owner = source, LastUsed = ++cursorUse };
                            if (cursor != null)
                            {
                                replacement.Retired.UnionWith(cursor.Retired);
                                replacement.Retired.Add(cursor.Owner);
                            }
                            cursor = replacement;
                            cursors[thread] = cursor;
                            if (cursors.Count > MaximumCursors)
                            {
                                string oldest = null;
                                long oldestUse = Int64.MaxValue;
                                foreach (var entry in cursors)
                                    if (entry.Value.LastUsed < oldestUse) { oldest = entry.Key; oldestUse = entry.Value.LastUsed; }
                                if (oldest != null) cursors.Remove(oldest);
                            }
                        }
                        foreach (string pending in cursor.Pending) if (!observation.Requests.Contains(pending)) cursor.Resolved.Add(pending);
                        observation.Requests.RemoveWhere(cursor.Resolved.Contains);
                        cursor.Pending = observation.Requests;
                        cursor.Revision = revision;
                        if (cursor.Resolved.Count > 4096 || cursor.Retired.Count > 256) continue;
                        observation.Owner = source;
                        result[thread] = observation;
                    }
                    // Explicitly release only our own follower subscriptions.
                    foreach (string id in ids) Follow(pipe, client, id, false, clock);
                }
                catch (IOException) { result.Clear(); Status = "unavailable"; }
                catch (UnauthorizedAccessException) { result.Clear(); Status = "unavailable"; }
                // A missing/unloaded thread must not discard other fresh snapshots.
                catch (TimeoutException) { }
                catch (ArgumentException) { result.Clear(); }
                catch (InvalidOperationException) { result.Clear(); }
                catch (AggregateException) { result.Clear(); }
            }
            // No cached pending state survives an unavailable connection.
            if (result.Count > 0) Status = "available";
            return result;
        }

        private void Follow(Stream pipe, string client, string id, bool following, Stopwatch clock)
        {
            Send(pipe, new { type = "broadcast", method = "thread-stream-following-changed", sourceClientId = client, version = 1,
                @params = new { conversationId = id, hostId = "local", following = following } }, clock);
        }

        private void Send(Stream pipe, object value, Stopwatch clock)
        {
            byte[] data = Encoding.UTF8.GetBytes(json.Serialize(value));
            byte[] frame = new byte[data.Length + 4];
            Array.Copy(BitConverter.GetBytes(data.Length), frame, 4);
            Array.Copy(data, 0, frame, 4, data.Length);
            Await(pipe.WriteAsync(frame, 0, frame.Length), clock);
        }

        private static void Await(Task task, Stopwatch clock)
        {
            if (!task.Wait((int)Math.Max(1, 700 - clock.ElapsedMilliseconds))) throw new TimeoutException();
        }

        private Dictionary<string, object> Receive(Stream pipe, Stopwatch clock)
        {
            byte[] header = new byte[4];
            ReadExactly(pipe, header, clock);
            int size = BitConverter.ToInt32(header, 0);
            if (size <= 0 || size > MaximumBytes) throw new IOException();
            byte[] data = new byte[size];
            ReadExactly(pipe, data, clock);
            return json.DeserializeObject(new UTF8Encoding(false, true).GetString(data)) as Dictionary<string, object>;
        }

        private static void ReadExactly(Stream pipe, byte[] buffer, Stopwatch clock)
        {
            int offset = 0;
            while (offset < buffer.Length)
            {
                var task = pipe.ReadAsync(buffer, offset, buffer.Length - offset);
                Await(task, clock);
                if (task.Result == 0) throw new EndOfStreamException();
                offset += task.Result;
            }
        }

        private static long Number(Dictionary<string, object> value, string key)
        {
            object number;
            if (value == null || !value.TryGetValue(key, out number)) return -1;
            if (number is int) return (int)number;
            if (number is long) return (long)number;
            return -1;
        }

        private static object[] ArrayValue(Dictionary<string, object> value, string key)
        {
            object array;
            return value != null && value.TryGetValue(key, out array) ? array as object[] : null;
        }

        private static ApprovalObservation Project(string id, Dictionary<string, object> state)
        {
            if (Value.String(state, "id") != id || Value.String(state, "hostId") != "local"
                || Value.String(state, "resumeState") != "resumed") return null;
            var requests = ArrayValue(state, "requests");
            var runtime = Value.Object(state, "threadRuntimeStatus");
            if (requests == null || runtime == null) return null;
            string runtimeType = Value.String(runtime, "type");
            if (runtimeType != "active" && runtimeType != "idle" && runtimeType != "notLoaded" && runtimeType != "systemError") return null;
            var observation = new ApprovalObservation { Active = runtimeType == "active" };
            var turns = ArrayValue(state, "turns");
            Dictionary<string, object> latest = null;
            var history = Value.Object(state, "turnHistory");
            if (Value.String(history, "kind") == "canonical")
            {
                var canonical = Value.Object(history, "history");
                var islands = ArrayValue(canonical, "islands");
                var entities = Value.Object(canonical, "entitiesByKey");
                if (islands == null || entities == null) return null;
                // Only the island whose newer edge is exhausted contains the current turn.
                foreach (var raw in islands)
                {
                    var island = raw as Dictionary<string, object>;
                    if (Value.String(Value.Object(island, "newerBoundary"), "status") != "exhausted") continue;
                    var entries = ArrayValue(island, "entries");
                    if (entries == null) return null;
                    foreach (var entry in entries)
                    {
                        string key = Value.String(entry as Dictionary<string, object>, "value");
                        if (key != null) latest = Value.Object(entities, key);
                    }
                }
            }
            else if (turns != null && turns.Length > 0) latest = turns[turns.Length - 1] as Dictionary<string, object>;
            // Optimistic new user turns supersede the canonical history tail.
            if (turns != null && turns.Length > 0)
            {
                var overlay = turns[turns.Length - 1] as Dictionary<string, object>;
                if (Value.String(overlay, "status") == "inProgress"
                    && (latest == null || Value.String(overlay, "turnId") == null
                        || Value.String(overlay, "turnId") == Value.String(latest, "turnId")
                        || Number(overlay, "turnStartedAtMs") > Number(latest, "turnStartedAtMs"))) latest = overlay;
            }
            observation.Turn = Value.String(latest, "turnId");
            observation.TurnStartedAt = Number(latest, "turnStartedAtMs");
            if (!observation.Active || Value.String(latest, "status") != "inProgress" || String.IsNullOrEmpty(observation.Turn)) return observation;
            foreach (var raw in requests)
            {
                var request = raw as Dictionary<string, object>;
                string method = Value.String(request, "method");
                if (method != "item/commandExecution/requestApproval" && method != "item/fileChange/requestApproval"
                    && method != "item/permissions/requestApproval") continue;
                var parameters = Value.Object(request, "params");
                object requestId;
                if (request == null || !request.TryGetValue("id", out requestId)
                    || !(requestId is string || requestId is int || requestId is long)
                    || Value.String(parameters, "threadId") != id || Value.String(parameters, "turnId") != observation.Turn
                    || String.IsNullOrEmpty(Value.String(parameters, "itemId"))) continue;
                observation.Requests.Add((requestId is string ? "s:" : "n:") + Convert.ToString(requestId, System.Globalization.CultureInfo.InvariantCulture));
            }
            return observation;
        }
    }

    internal sealed class ApprovalObservation
    {
        internal string Owner;
        internal string Turn;
        internal bool Active;
        internal long TurnStartedAt;
        internal HashSet<string> Requests = new HashSet<string>();
    }
}
