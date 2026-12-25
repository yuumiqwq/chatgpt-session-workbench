using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace ChatGPTSessionWorkbench
{
    internal abstract class RolloutState : IDisposable
    {
        internal abstract string Path { get; }
        internal abstract string CurrentTurn { get; }
        internal abstract void Read(ref long budget);
        internal abstract object Result();
        public virtual void Dispose() { }
    }
    internal sealed class FileState : RolloutState
    {
        private const int MaximumLineBytes = 1048576;
        private const int HistoryChunkBytes = 1048576;
        private const int ForwardChunkBytes = 4194304;
        private const int MaximumMetadataBytes = 1048576;
        private const int RewriteGuardBytes = 2048;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        private readonly string path;
        internal override string Path { get { return path; } }
        internal override string CurrentTurn { get { return deferred || replaying || backfill ? null : turn; } }
        private readonly MetadataLine pendingLine = new MetadataLine();
        private readonly string id;
        private readonly JavaScriptSerializer json;
        private long offset;
        private long observedLength;
        private DateTime modified;
        private DateTime created;
        private string author;
        private string phase = "unknown";
        private string turn;
        private bool finalInTurn;
        private bool sessionValid;
        private bool sessionSeen;
        private long? updatedAt;
        private long messagePosition;
        private string messageId;
        private bool initialized;
        private bool discardLine;
        private bool skipPrefix;
        private bool replaying;
        private bool backfill;
        private bool deferred;
        private long metadataEnd;
        private long historyBefore;
        private byte[] prefixGuard;
        private byte[] endGuard;

        internal FileState(string path, string id, JavaScriptSerializer json)
        {
            this.path = path;
            this.id = id;
            this.json = json;
        }

        private void Reset()
        {
            LoseCertainty();
            offset = 0;
            sessionValid = false;
            sessionSeen = false;
            initialized = false;
            discardLine = false;
            skipPrefix = false;
            replaying = false;
            backfill = false;
            deferred = false;
            metadataEnd = 0;
            historyBefore = 0;
            prefixGuard = null;
            endGuard = null;
            pendingLine.SetLength(0);
        }

        internal override void Read(ref long budget)
        {
            var info = new FileInfo(Path);
            if (!info.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException();
            long length = info.Length;
            DateTime writeTime = info.LastWriteTimeUtc;
            DateTime creation = info.CreationTimeUtc;
            if (length < observedLength || creation != created || (length == observedLength && modified != writeTime)) Reset();
            bool changed = !initialized || length != observedLength || modified != writeTime;
            if (initialized && !changed && !backfill && !replaying && !deferred) return;
            bool verifyGrowth = initialized && length > observedLength && prefixGuard != null && endGuard != null;
            int guardLength = (int)Math.Min(length, RewriteGuardBytes);
            long captureBytes = changed ? 2L * guardLength : 0;
            long verifyBytes = verifyGrowth ? prefixGuard.Length + endGuard.Length : 0;
            if (budget < captureBytes + verifyBytes
                || ((!initialized || (!sessionValid && changed)) && budget - captureBytes - verifyBytes < Math.Min(length, MaximumMetadataBytes))) { deferred = true; return; }
            deferred = false;
            budget -= captureBytes;
            using (var file = new FileStream(Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                // A larger file can also be an in-place rewrite between polls.
                // Compare bounded old regions; unchanged files still perform no content reads.
                if (verifyGrowth)
                {
                    byte[] prefix = ReadGuard(file, 0, prefixGuard.Length);
                    byte[] end = ReadGuard(file, observedLength - endGuard.Length, endGuard.Length);
                    budget -= verifyBytes;
                    if (!EqualBytes(prefix, prefixGuard) || !EqualBytes(end, endGuard)) Reset();
                }
                if (!initialized || (!sessionValid && changed))
                {
                    if (budget < Math.Min(length, MaximumMetadataBytes)) { deferred = true; return; }
                    Reset();
                    ReadMetadata(file, length, ref budget);
                    initialized = true;
                    if (sessionValid)
                    {
                        offset = metadataEnd;
                        if (length - offset > HistoryChunkBytes)
                        {
                            offset = length - HistoryChunkBytes;
                            historyBefore = offset;
                            skipPrefix = true;
                            backfill = true;
                        }
                    }
                    changed = true;
                }
                if (sessionValid)
                {
                    if (changed || replaying) ReadForward(file, length, ref budget);
                    if (turn != null && !replaying) backfill = false;
                    if (backfill && !replaying && budget >= Math.Min(historyBefore - metadataEnd, HistoryChunkBytes))
                    {
                        SearchBackward(file, ref budget);
                        if (replaying && budget > 0) ReadForward(file, length, ref budget);
                    }
                }
                if (changed)
                {
                    prefixGuard = ReadGuard(file, 0, guardLength);
                    endGuard = ReadGuard(file, length - guardLength, guardLength);
                }
            }
            observedLength = length;
            modified = writeTime;
            created = creation;
        }

        private static byte[] ReadGuard(FileStream file, long position, int length)
        {
            file.Seek(position, SeekOrigin.Begin);
            var bytes = new byte[length];
            int offset = 0;
            while (offset < length)
            {
                int count = file.Read(bytes, offset, length - offset);
                if (count == 0) throw new EndOfStreamException();
                offset += count;
            }
            return bytes;
        }

        private static bool EqualBytes(byte[] first, byte[] second)
        {
            if (first.Length != second.Length) return false;
            for (int i = 0; i < first.Length; i++) if (first[i] != second[i]) return false;
            return true;
        }

        private void ReadMetadata(FileStream file, long length, ref long budget)
        {
            file.Seek(0, SeekOrigin.Begin);
            using (var metadata = new MemoryStream())
            {
                int next;
                while (metadata.Length < MaximumMetadataBytes && file.Position < length && (next = file.ReadByte()) >= 0)
                {
                    budget--;
                    if (next == 10)
                    {
                        metadataEnd = file.Position;
                        Apply(metadata.ToArray(), metadataEnd);
                        return;
                    }
                    metadata.WriteByte((byte)next);
                }
            }
        }

        private void ReadForward(FileStream file, long length, ref long budget)
        {
            long available = length - offset;
            if (available <= 0) { replaying = false; return; }
            if (budget < Math.Min(available, MaximumLineBytes)) { replaying = true; return; }
            long end = offset + Math.Min(available, Math.Min(budget, ForwardChunkBytes));
            file.Seek(offset, SeekOrigin.Begin);
            var buffer = new byte[32768];
            long position = offset;
            var line = pendingLine;
            {
                int count;
                while (file.Position < end && (count = file.Read(buffer, 0, (int)Math.Min(buffer.Length, end - file.Position))) > 0)
                {
                    budget -= count;
                    for (int i = 0; i < count; i++)
                    {
                        position++;
                        byte value = buffer[i];
                        if (value == 10)
                        {
                            if (skipPrefix) historyBefore = position;
                            else if (!discardLine) Apply(line.ToArray(), position);
                            else LoseCertainty();
                            offset = position;
                            line.SetLength(0);
                            discardLine = false;
                            skipPrefix = false;
                        }
                        else if (!discardLine && !skipPrefix)
                        {
                            if (line.Length < MaximumLineBytes) line.WriteByte(value);
                            else { line.SetLength(0); discardLine = true; }
                        }
                    }
                }
                offset = position;
            }
            replaying = position < length;
        }

        private void SearchBackward(FileStream file, ref long budget)
        {
            if (historyBefore <= metadataEnd) { backfill = false; return; }
            long end = historyBefore;
            long begin = Math.Max(metadataEnd, end - HistoryChunkBytes);
            bool skip = begin > metadataEnd;
            bool oversized = false;
            long boundary = begin;
            long latestStart = -1;
            long lineStart = begin;
            long position = begin;
            file.Seek(begin, SeekOrigin.Begin);
            var buffer = new byte[32768];
            using (var line = new MetadataLine())
            {
                int count;
                while (file.Position < end && (count = file.Read(buffer, 0, (int)Math.Min(buffer.Length, end - file.Position))) > 0)
                {
                    budget -= count;
                    for (int i = 0; i < count; i++)
                    {
                        position++;
                        byte value = buffer[i];
                        if (value == 10)
                        {
                            if (skip) boundary = position;
                            else if (!oversized && IsTaskStart(line.ToArray())) latestStart = lineStart;
                            skip = false;
                            oversized = false;
                            line.SetLength(0);
                            lineStart = position;
                        }
                        else if (!skip && !oversized)
                        {
                            if (line.Length < MaximumLineBytes) line.WriteByte(value);
                            else { line.SetLength(0); oversized = true; }
                        }
                    }
                }
            }
            if (latestStart >= 0)
            {
                LoseCertainty();
                offset = latestStart;
                discardLine = false;
                skipPrefix = false;
                backfill = false;
                replaying = true;
                pendingLine.SetLength(0);
            }
            else
            {
                historyBefore = boundary < end ? boundary : begin;
                backfill = historyBefore > metadataEnd;
            }
        }

        private bool IsTaskStart(byte[] bytes)
        {
            try
            {
                string text = Utf8.GetString(bytes);
                if (text.IndexOf("task_started", StringComparison.Ordinal) < 0) return false;
                var record = json.DeserializeObject(text) as Dictionary<string, object>;
                var payload = Value.Object(record, "payload");
                return Value.String(record, "type") == "event_msg" && Value.String(payload, "type") == "task_started"
                    && !String.IsNullOrEmpty(Value.String(payload, "turn_id"));
            }
            catch (ArgumentException) { return false; }
            catch (InvalidOperationException) { return false; }
        }

        private void LoseCertainty(bool keepTurn = false)
        {
            phase = "unknown";
            if (!keepTurn) turn = null;
            finalInTurn = false;
            author = null;
            updatedAt = null;
            messagePosition = 0;
            messageId = null;
        }

        private void Activity(string role)
        {
            if (phase == "complete") turn = null;
            phase = "generating";
            author = role;
            finalInTurn = false;
        }

        internal void Apply(byte[] bytes, long position)
        {
            if (bytes.Length == 0) return;
            Dictionary<string, object> record;
            try { record = json.DeserializeObject(Utf8.GetString(bytes).TrimStart('\uFEFF')) as Dictionary<string, object>; }
            catch (ArgumentException) { LoseCertainty(); return; }
            catch (InvalidOperationException) { LoseCertainty(); return; }
            if (record == null) { LoseCertainty(); return; }
            string type = Value.String(record, "type");
            var payload = Value.Object(record, "payload");
            if (type == "session_meta")
            {
                sessionSeen = true;
                sessionValid = String.Equals(Value.String(payload, "id"), id, StringComparison.OrdinalIgnoreCase);
                if (!sessionValid) LoseCertainty();
                return;
            }
            if (!sessionSeen || !sessionValid || payload == null) return;
            string item = Value.String(payload, "type");
            string suppliedTurn = Value.String(payload, "turn_id");
            if (suppliedTurn != null && turn != null && suppliedTurn != turn && item != "task_started" && item != "task_complete")
            {
                LoseCertainty();
                return;
            }
            bool relevant = false;
            if (type == "event_msg" && item == "task_started")
            {
                turn = suppliedTurn;
                finalInTurn = false;
                phase = String.IsNullOrEmpty(turn) ? "unknown" : "generating";
                author = null;
                relevant = true;
            }
            else if (type == "event_msg" && item == "task_complete")
            {
                bool complete = !String.IsNullOrEmpty(turn) && suppliedTurn == turn && finalInTurn;
                phase = complete ? "complete" : "unknown";
                if (complete) author = "assistant";
                relevant = true;
            }
            else if (type == "event_msg" && item == "user_message")
            {
                Activity("user");
                relevant = true;
            }
            else if (type == "event_msg" && item == "turn_aborted")
            {
                LoseCertainty();
                relevant = true;
            }
            else if (type == "event_msg" && item == "item_completed")
            {
                // Current desktop rollouts also persist canonical thread items.
                // A completed tool item is not an approval request or a completed turn.
                var completed = Value.Object(payload, "item");
                string threadId = Value.String(payload, "thread_id");
                if (completed == null || !String.Equals(threadId, id, StringComparison.OrdinalIgnoreCase))
                {
                    LoseCertainty();
                    return;
                }
                string kind = Value.String(completed, "type");
                if (kind == "UserMessage") { Activity("user"); relevant = true; }
                else if (kind == "AgentMessage")
                {
                    Activity("assistant");
                    finalInTurn = !String.IsNullOrEmpty(turn) && suppliedTurn == turn && Value.String(completed, "phase") == "final_answer";
                    relevant = true;
                }
                // Compaction continues the current task, but any earlier final
                // must be superseded before a matching task_complete can finish it.
                else if (kind == "Reasoning" || kind == "ContextCompaction") { Activity("assistant"); relevant = true; }
                else if (kind == "CommandExecution" || kind == "FileChange" || kind == "McpToolCall" || kind == "FunctionCallOutput"
                    || kind == "Extension" || kind == "ImageView" || kind == "SubAgentActivity")
                {
                    Activity("tool");
                    relevant = true;
                }
                else
                {
                    // A new item type can interrupt an answer without erasing a verified
                    // task start. Require a fresh final and completion in that same turn.
                    LoseCertainty(keepTurn: phase != "complete" && !String.IsNullOrWhiteSpace(kind)
                        && !String.IsNullOrEmpty(turn) && suppliedTurn == turn);
                    relevant = true;
                }
            }
            else if (type == "response_item" && item == "message")
            {
                string role = Value.String(payload, "role");
                if (role == "user" || role == "tool") { Activity(role); relevant = true; }
                else if (role == "assistant")
                {
                    Activity("assistant");
                    finalInTurn = !String.IsNullOrEmpty(turn) && Value.String(payload, "phase") == "final_answer";
                    relevant = true;
                }
            }
            else if (type == "response_item" && item == "reasoning")
            {
                Activity("assistant");
                relevant = true;
            }
            else if (type == "response_item" && (item == "function_call" || item == "function_call_output" || item == "custom_tool_call" || item == "custom_tool_call_output"))
            {
                Activity("tool");
                relevant = true;
            }
            if (!relevant) return;
            updatedAt = Value.Timestamp(Value.String(record, "timestamp"));
            messagePosition = position;
            messageId = null;
        }

        internal override object Result()
        {
            if (!sessionSeen || !sessionValid || deferred || replaying || backfill) return RolloutReader.Unknown(id, deferred || replaying || backfill);
            if (messageId == null && messagePosition != 0)
            {
                using (SHA256 hash = SHA256.Create())
                {
                    byte[] value = hash.ComputeHash(Utf8.GetBytes(id + ":" + messagePosition.ToString(CultureInfo.InvariantCulture)));
                    messageId = BitConverter.ToString(value, 0, 16).Replace("-", "").ToLowerInvariant();
                }
            }
            return new Dictionary<string, object> { { "threadId", id }, { "author", author }, { "phase", phase }, { "messageId", messageId }, { "updatedAt", updatedAt } };
        }
    }
}
