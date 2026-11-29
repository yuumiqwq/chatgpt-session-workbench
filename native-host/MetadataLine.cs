using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace ChatGPTSessionWorkbench
{
    // Retain the JSON structure and state fields, but stream past message/tool text.
    // The resulting JSON is parsed normally; discarded strings are still validated.
    internal sealed class MetadataLine : IDisposable
    {
        private static readonly HashSet<string> Fields = new HashSet<string>(new[] { "type", "role", "phase", "turn_id", "thread_id", "id", "timestamp" });
        private readonly MemoryStream data = new MemoryStream();
        private readonly MemoryStream key = new MemoryStream();
        private readonly Stack<char> containers = new Stack<char>();
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private bool inString, escaped, isKey, keep, expectKey, invalid;
        private int unicode, utf8, low = 128, high = 191;
        private string field;
        internal long Length { get { return data.Length; } }
        internal void SetLength(long length)
        {
            data.SetLength(0); key.SetLength(0); containers.Clear();
            inString = escaped = isKey = keep = expectKey = invalid = false;
            unicode = utf8 = 0; low = 128; high = 191; field = null;
        }
        private void Write(byte value) { if (data.Length < 1048576) data.WriteByte(value); else invalid = true; }
        internal void WriteByte(byte value)
        {
            if (invalid) return;
            if (utf8 > 0)
            {
                if (value < low || value > high) { invalid = true; return; }
                utf8--; low = 128; high = 191;
            }
            else if (value >= 128)
            {
                if (value >= 194 && value <= 223) utf8 = 1;
                else if (value >= 224 && value <= 239) { utf8 = 2; if (value == 224) low = 160; if (value == 237) high = 159; }
                else if (value >= 240 && value <= 244) { utf8 = 3; if (value == 240) low = 144; if (value == 244) high = 143; }
                else { invalid = true; return; }
            }
            if (inString)
            {
                if (keep) Write(value);
                if (isKey) { if (key.Length >= 1024) { invalid = true; return; } key.WriteByte(value); }
                if (unicode > 0)
                {
                    if (!(value >= 48 && value <= 57 || value >= 65 && value <= 70 || value >= 97 && value <= 102)) invalid = true;
                    unicode--; return;
                }
                if (escaped)
                {
                    escaped = false;
                    if (value == 117) unicode = 4;
                    else if (value != 34 && value != 92 && value != 47 && value != 98 && value != 102 && value != 110 && value != 114 && value != 116) invalid = true;
                    return;
                }
                if (value == 92) { escaped = true; return; }
                if (value < 32) { invalid = true; return; }
                if (value != 34) return;
                inString = false;
                if (!keep) Write(value);
                if (isKey)
                {
                    try { field = json.DeserializeObject(Encoding.UTF8.GetString(key.ToArray())) as string; }
                    catch (ArgumentException) { invalid = true; }
                }
                return;
            }
            Write(value);
            if (value == 34)
            {
                inString = true; isKey = containers.Count > 0 && containers.Peek() == '{' && expectKey;
                keep = isKey || Fields.Contains(field ?? "");
                key.SetLength(0); if (isKey) key.WriteByte(value);
            }
            else if (value == 123 || value == 91)
            {
                if (containers.Count >= 128) { invalid = true; return; }
                containers.Push((char)value); expectKey = value == 123; field = null;
            }
            else if (value == 125 || value == 93)
            {
                if (containers.Count == 0 || containers.Pop() != (value == 125 ? '{' : '[')) invalid = true;
                expectKey = false; field = null;
            }
            else if (value == 44) { expectKey = containers.Count > 0 && containers.Peek() == '{'; field = null; }
            else if (value == 58) expectKey = false;
        }
        internal byte[] ToArray() { return invalid || inString || utf8 != 0 ? new byte[] { 33 } : data.ToArray(); }
        public void Dispose() { data.Dispose(); key.Dispose(); }
    }
}
