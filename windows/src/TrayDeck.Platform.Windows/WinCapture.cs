using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using TrayDeck.Core.Platform;
using TrayDeck.Core.Protocol;

namespace TrayDeck.Platform.Windows;

/// <summary>
/// v2.0.0: the Windows clipboard for the deck's one-tap transfer. Text is read as CF_UNICODETEXT and written the same
/// way; images are exchanged as PNG (DIB on the clipboard, converted both directions) so the tablet never has to know
/// about Windows DIB layouts. Any failure — another app holding the clipboard, a locked session — is reported, never
/// silently dropped.
/// </summary>
public sealed class WinClipboard : IClipboard
{
    private const uint CF_TEXT = 1, CF_BITMAP = 2, CF_DIB = 8, CF_UNICODETEXT = 13, GMEM_MOVEABLE = 0x0002;
    private static long _localSeq;

    public bool Supported => true;

    /// <summary>Windows' own sequence number changes on every clipboard write by any app; ours covers our own writes too.</summary>
    public string? Token
    {
        get
        {
            try
            {
                var seq = GetClipboardSequenceNumber();
                return seq == 0 ? null : seq.ToString() + ":" + Interlocked.Read(ref _localSeq);
            }
            catch { return null; }
        }
    }

    [DllImport("user32.dll", SetLastError = true)] private static extern bool OpenClipboard(IntPtr hWndNewOwner);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool CloseClipboard();
    [DllImport("user32.dll", SetLastError = true)] private static extern bool EmptyClipboard();
    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr GetClipboardData(uint uFormat);
    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);
    [DllImport("user32.dll")] private static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalLock(IntPtr hMem);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GlobalUnlock(IntPtr hMem);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalFree(IntPtr hMem);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern UIntPtr GlobalSize(IntPtr hMem);

    /// <summary>Opens the clipboard with the retry budget Windows itself recommends (another app may hold it briefly).</summary>
    private static bool WithClipboard<T>(Func<T> body, out T value, out string? error)
    {
        value = default!;
        error = null;
        for (var attempt = 0; attempt < 6; attempt++)
        {
            if (OpenClipboard(IntPtr.Zero))
            {
                try { value = body(); return true; }
                catch (Exception ex) { error = ex.Message; return false; }
                finally { CloseClipboard(); }
            }
            Thread.Sleep(25 + attempt * 15);
        }
        error = "다른 프로그램이 클립보드를 사용 중입니다";
        return false;
    }

    public OpResult GetText(out string? text)
    {
        text = null;
        if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) { IsClipboardFormatAvailable(CF_TEXT); }
        if (!WithClipboard(() =>
            {
                var h = GetClipboardData(CF_UNICODETEXT);
                if (h == IntPtr.Zero) return null;
                var p = GlobalLock(h);
                if (p == IntPtr.Zero) return null;
                try { return Marshal.PtrToStringUni(p); }
                finally { GlobalUnlock(h); }
            }, out var v, out var err))
            return OpResult.Fail(ErrorCodes.ActionFailed, err);
        text = v;
        return v is null ? OpResult.Fail(ErrorCodes.TargetNotFound, "클립보드에 텍스트가 없습니다") : OpResult.Success;
    }

    public OpResult SetText(string text)
    {
        if (text.Length > 64 * 1024) return OpResult.Fail(ErrorCodes.PayloadTooLarge, "텍스트는 64KB까지입니다");
        var bytes = System.Text.Encoding.Unicode.GetBytes(text + "\0");
        var h = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)bytes.Length);
        if (h == IntPtr.Zero) return OpResult.Fail(ErrorCodes.ActionFailed, "메모리를 만들 수 없습니다");
        var p = GlobalLock(h);
        if (p == IntPtr.Zero) { GlobalFree(h); return OpResult.Fail(ErrorCodes.ActionFailed, "메모리를 잠글 수 없습니다"); }
        try { Marshal.Copy(bytes, 0, p, bytes.Length); }
        finally { GlobalUnlock(h); }
        var ok = WithClipboard(() =>
        {
            if (!EmptyClipboard()) return false;
            if (SetClipboardData(CF_UNICODETEXT, h) == IntPtr.Zero) return false;
            Interlocked.Increment(ref _localSeq);
            return true; // ownership of h moved to the clipboard
        }, out var done, out var err);
        if (!ok || !done) { GlobalFree(h); return OpResult.Fail(ErrorCodes.ActionFailed, err ?? "클립보드에 쓸 수 없습니다"); }
        return OpResult.Success;
    }

    public OpResult GetImagePng(out byte[]? png, out int width, out int height)
    {
        png = null; width = height = 0;
        // The clipboard body cannot capture out-parameters, so the result travels in a local record.
        (byte[]? bytes, int w, int h) found = (null, 0, 0);
        var ok = WithClipboard(() =>
        {
            var dib = GetClipboardData(CF_DIB);
            if (dib != IntPtr.Zero)
            {
                using var bmp = BitmapFromDib(dib);
                if (bmp is not null)
                {
                    using var ms = new MemoryStream();
                    bmp.Save(ms, ImageFormat.Png);
                    found = (ms.ToArray(), bmp.Width, bmp.Height);
                    return true;
                }
            }
            var hb = GetClipboardData(CF_BITMAP);
            if (hb != IntPtr.Zero)
            {
                using var bmp = Image.FromHbitmap(hb);
                using var ms = new MemoryStream();
                bmp.Save(ms, ImageFormat.Png);
                found = (ms.ToArray(), bmp.Width, bmp.Height);
                return true;
            }
            return false;
        }, out var done, out var err);
        if (!ok) return OpResult.Fail(ErrorCodes.ActionFailed, err);
        if (!done || found.bytes is not { Length: > 0 }) return OpResult.Fail(ErrorCodes.TargetNotFound, "클립보드에 이미지가 없습니다");
        png = found.bytes; width = found.w; height = found.h;
        return OpResult.Success;
    }

    public OpResult SetImagePng(byte[] png)
    {
        if (png.Length is 0 or > 8 * 1024 * 1024) return OpResult.Fail(ErrorCodes.PayloadTooLarge, "이미지는 8MB까지입니다");
        IntPtr hbmp = IntPtr.Zero;
        try
        {
            using var src = Image.FromStream(new MemoryStream(png, writable: false));
            using var bmp = new Bitmap(src.Width, src.Height, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(bmp)) { g.Clear(Color.Transparent); g.DrawImage(src, 0, 0, src.Width, src.Height); }
            hbmp = bmp.GetHbitmap(Color.FromArgb(0));
        }
        catch (Exception ex) { return OpResult.Fail(ErrorCodes.ActionFailed, "이미지를 읽을 수 없습니다: " + ex.Message); }
        var ok = WithClipboard(() =>
        {
            if (!EmptyClipboard()) return false;
            if (SetClipboardData(CF_BITMAP, hbmp) == IntPtr.Zero) return false;
            Interlocked.Increment(ref _localSeq);
            return true;
        }, out var done, out var err);
        if (!ok || !done) { if (hbmp != IntPtr.Zero) DeleteObject(hbmp); return OpResult.Fail(ErrorCodes.ActionFailed, err ?? "클립보드에 쓸 수 없습니다"); }
        return OpResult.Success;
    }

    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr hObject);

    /// <summary>CF_DIB is a BITMAPINFOHEADER without the 14-byte BITMAPFILEHEADER; prepend it and let GDI+ decode.</summary>
    private static Bitmap? BitmapFromDib(IntPtr dib)
    {
        var size = (int)(uint)GlobalSize(dib);
        if (size < 40) return null;
        var src = GlobalLock(dib);
        if (src == IntPtr.Zero) return null;
        try
        {
            var header = new byte[size];
            Marshal.Copy(src, header, 0, size);
            int biSize = BitConverter.ToInt32(header, 0);
            int bitCount = BitConverter.ToInt16(header, 14);
            int compression = BitConverter.ToInt32(header, 16);
            int clrUsed = BitConverter.ToInt32(header, 32);
            int palette = bitCount <= 8 ? (clrUsed > 0 ? clrUsed : 1 << bitCount) * 4 : compression == 3 ? 12 : 0;
            int offset = 14 + biSize + palette;
            var file = new byte[14 + size];
            file[0] = (byte)'B'; file[1] = (byte)'M';
            BitConverter.GetBytes(14 + size).CopyTo(file, 2);
            BitConverter.GetBytes(offset).CopyTo(file, 10);
            header.CopyTo(file, 14);
            var ms = new MemoryStream(file);
            var bmp = new Bitmap(ms);
            ms.Dispose();
            return bmp;
        }
        catch { return null; }
        finally { GlobalUnlock(dib); }
    }
}

/// <summary>
/// v2.0.0: PC screen region capture for the deck's mini-view. GDI CopyFromScreen into a 32-bit bitmap, downscaled with
/// high-quality bicubic to the requested width, then JPEG-encoded. Only the primary monitor is captured unless the deck
/// asks for a specific one; nothing is stored on disk.
/// </summary>
public sealed class WinScreenCapture : IScreenCapture
{
    public bool Supported => true;

    public OpResult CaptureJpeg(string? monitor, int maxWidth, int quality, out CaptureFrame? frame)
    {
        frame = null;
        try
        {
            maxWidth = Math.Clamp(maxWidth <= 0 ? 960 : maxWidth, 160, 1920);
            quality = Math.Clamp(quality <= 0 ? 60 : quality, 20, 90);
            var rect = ScreenRect(monitor);
            if (rect.Width <= 0 || rect.Height <= 0) return OpResult.Fail(ErrorCodes.TargetNotFound, "모니터를 찾을 수 없습니다");
            using var shot = new Bitmap(rect.Width, rect.Height, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(shot))
            {
                g.CopyFromScreen(rect.Left, rect.Top, 0, 0, new Size(rect.Width, rect.Height), CopyPixelOperation.SourceCopy);
            }
            var scale = Math.Min(1.0, (double)maxWidth / rect.Width);
            var w = Math.Max(16, (int)Math.Round(rect.Width * scale));
            var h = Math.Max(9, (int)Math.Round(rect.Height * scale));
            using var output = new Bitmap(w, h, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(output))
            {
                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
                g.CompositingQuality = System.Drawing.Drawing2D.CompositingQuality.HighSpeed;
                g.DrawImage(shot, 0, 0, w, h);
            }
            var codec = ImageCodecInfo.GetImageEncoders().FirstOrDefault(c => c.FormatID == ImageFormat.Jpeg.Guid);
            using var ms = new MemoryStream(64 * 1024);
            if (codec is not null)
            {
                using var ps = new EncoderParameters(1);
                ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                output.Save(ms, codec, ps);
            }
            else output.Save(ms, ImageFormat.Jpeg);
            frame = new CaptureFrame(ms.ToArray(), w, h, Environment.TickCount64);
            return OpResult.Success;
        }
        catch (Exception ex) { return OpResult.Fail(ErrorCodes.ActionFailed, "화면 캡처 실패: " + ex.Message); }
    }

    private static Rectangle ScreenRect(string? monitor)
    {
        var screens = Screen.AllScreens;
        if (screens.Length == 0) return Rectangle.Empty;
        if (!string.IsNullOrEmpty(monitor) && monitor != "all")
        {
            if (int.TryParse(monitor, out var idx) && idx >= 0 && idx < screens.Length) return screens[idx].Bounds;
            var byName = screens.FirstOrDefault(s => s.DeviceName.Contains(monitor, StringComparison.OrdinalIgnoreCase));
            if (byName is not null) return byName.Bounds;
        }
        return Screen.PrimaryScreen?.Bounds ?? screens[0].Bounds;
    }
}
