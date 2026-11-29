using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

namespace ChatGPTSessionWorkbench
{
    internal sealed class CompressedState : RolloutState
    {
        private readonly string path, id;
        private readonly JavaScriptSerializer json;
        private FileState state;
        private ZstdInput input;
        private readonly MetadataLine line = new MetadataLine();
        private readonly byte[] buffer = new byte[32768];
        private long length = -1, position;
        private DateTime modified, created;
        private bool finished;
        internal CompressedState(string path, string id, JavaScriptSerializer json) { this.path = path; this.id = id; this.json = json; }
        internal override string Path { get { return path; } }
        internal override string CurrentTurn { get { return finished ? state.CurrentTurn : null; } }
        internal override object Result() { return finished ? state.Result() : RolloutReader.Unknown(id, true); }
        internal override void Read(ref long budget)
        {
            var info = new FileInfo(path);
            if (!info.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException();
            if (info.Length != length || info.LastWriteTimeUtc != modified || info.CreationTimeUtc != created)
            {
                Dispose(); line.SetLength(0); position = 0; finished = false;
                length = info.Length; modified = info.LastWriteTimeUtc; created = info.CreationTimeUtc;
                state = new FileState(path, id, json);
                input = new ZstdInput(path);
            }
            if (finished) return;
            long remaining = Math.Min(budget, 4194304);
            while (remaining > 0)
            {
                int count = input.Read(buffer, (int)Math.Min(buffer.Length, remaining));
                if (count == 0)
                {
                    // Archives must end on a complete record, never a partial write.
                    if (line.Length != 0) throw new IOException();
                    var after = new FileInfo(path);
                    if (after.Length != length || after.LastWriteTimeUtc != modified || after.CreationTimeUtc != created) throw new IOException();
                    finished = true; input.Dispose(); input = null; break;
                }
                remaining -= count; budget -= count;
                for (int i = 0; i < count; i++)
                {
                    position++;
                    if (buffer[i] == 10) { state.Apply(line.ToArray(), position); line.SetLength(0); }
                    else line.WriteByte(buffer[i]);
                }
            }
        }
        public override void Dispose() { if (input != null) { input.Dispose(); input = null; } }
    }

    internal sealed class ZstdInput : IDisposable
    {
        [StructLayout(LayoutKind.Sequential)] private struct Buffer { internal IntPtr Data; internal UIntPtr Size, Position; }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate IntPtr Create();
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate UIntPtr Free(IntPtr context);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate UIntPtr Set(IntPtr context, int parameter, int value);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate UIntPtr Decompress(IntPtr context, ref Buffer output, ref Buffer input);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate uint IsError(UIntPtr code);
        [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
        [DllImport("kernel32", CharSet = CharSet.Ansi, ExactSpelling = true)] private static extern IntPtr GetProcAddress(IntPtr module, string name);
        private static readonly IntPtr Library = LoadLibraryEx(System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, IntPtr.Size == 8 ? "zstd-x64.dll" : "zstd-x86.dll"), IntPtr.Zero, 0x1100);
        private static T Function<T>(string name) where T : class
        {
            if (Library == IntPtr.Zero) throw new IOException("zstd-unavailable");
            IntPtr address = GetProcAddress(Library, name);
            if (address == IntPtr.Zero) throw new IOException("zstd-unavailable");
            return Marshal.GetDelegateForFunctionPointer(address, typeof(T)) as T;
        }
        private readonly Create create;
        private readonly Free free;
        private readonly Decompress decompress;
        private readonly IsError error;
        private readonly FileStream file;
        private readonly byte[] source = new byte[65536];
        private IntPtr context;
        private int available, consumed;
        private ulong remaining = 1;
        private long compressedBytes;
        internal ZstdInput(string path)
        {
            create = Function<Create>("ZSTD_createDStream"); free = Function<Free>("ZSTD_freeDStream");
            decompress = Function<Decompress>("ZSTD_decompressStream"); error = Function<IsError>("ZSTD_isError");
            context = create();
            if (context == IntPtr.Zero) throw new IOException("zstd-unavailable");
            try
            {
                Check(Function<Set>("ZSTD_DCtx_setParameter")(context, 100, 27));
                file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            }
            catch { free(context); context = IntPtr.Zero; throw; }
        }
        private ulong Check(UIntPtr value) { if (error(value) != 0) throw new IOException("zstd-invalid"); return value.ToUInt64(); }
        internal int Read(byte[] target, int count)
        {
            var src = GCHandle.Alloc(source, GCHandleType.Pinned);
            var dst = GCHandle.Alloc(target, GCHandleType.Pinned);
            try
            {
                var output = new Buffer { Data = dst.AddrOfPinnedObject(), Size = (UIntPtr)count, Position = UIntPtr.Zero };
                while (output.Position.ToUInt64() < (ulong)count)
                {
                    if (consumed == available)
                    {
                        available = file.Read(source, 0, source.Length); consumed = 0; compressedBytes += available;
                        if (available == 0)
                        {
                            if (remaining != 0 || compressedBytes == 0) throw new IOException("zstd-truncated");
                            break;
                        }
                    }
                    var input = new Buffer { Data = src.AddrOfPinnedObject(), Size = (UIntPtr)available, Position = (UIntPtr)consumed };
                    ulong before = output.Position.ToUInt64(); int prior = consumed;
                    remaining = Check(decompress(context, ref output, ref input)); consumed = (int)input.Position.ToUInt64();
                    if (prior == consumed && before == output.Position.ToUInt64()) throw new IOException("zstd-stalled");
                }
                return (int)output.Position.ToUInt64();
            }
            finally { src.Free(); dst.Free(); }
        }
        public void Dispose() { if (context != IntPtr.Zero) { free(context); context = IntPtr.Zero; } if (file != null) file.Dispose(); }
    }
}
