import { execFile } from "node:child_process";
import { join } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";

const navigation = ["PageUp", "PageDown", "End", "Home", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"] as const;

// Use client coordinates for capture and input. Deliver messages to the verified
// handle only, so a focus change cannot redirect input to the desktop or another app.
const native = `
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class Target {
  [DllImport("user32")] static extern bool GetClientRect(IntPtr h, out Rectangle rect);
  [DllImport("user32")] static extern bool ClientToScreen(IntPtr h, ref Point p);
  [DllImport("user32")] static extern bool ScreenToClient(IntPtr h, ref Point p);
  [DllImport("user32")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint process);
  [DllImport("user32")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32")] static extern bool PrintWindow(IntPtr window, IntPtr hdc, uint flags);
  [DllImport("user32")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint message, IntPtr w, IntPtr l,
    uint flags, uint ms, out IntPtr result);

  public static Rectangle Bounds(IntPtr window) {
    Rectangle r;
    if (!GetClientRect(window, out r) || r.Width <= 0 || r.Height <= 0 || r.Width > 4096 || r.Height > 4096)
      throw new Exception("Invalid size");
    return r;
  }
  public static void Check(IntPtr window, IntPtr recipient, uint pid) {
    uint process;
    if (window == IntPtr.Zero || GetForegroundWindow() != window || GetAncestor(recipient, 2) != window ||
        GetWindowThreadProcessId(recipient, out process) == 0 || process != pid) throw new Exception("Wrong target");
    foreach (int key in new int[]{16, 17, 18, 91, 92}) if (GetAsyncKeyState(key) < 0) throw new Exception("Modifier held");
  }
  public static string Capture(IntPtr h) {
    Rectangle size = Bounds(h);
    using (Bitmap source = new Bitmap(size.Width, size.Height)) {
      using (Graphics g = Graphics.FromImage(source)) {
        IntPtr dc = g.GetHdc();
        try {
          if (!PrintWindow(h, dc, 1)) throw new Exception("No capture");
        } finally { g.ReleaseHdc(dc); }
      }
      double scale = Math.Min(1.0, 1280.0 / Math.Max(size.Width, size.Height));
      using (Bitmap preview = new Bitmap(source, Math.Max(1,(int)(size.Width*scale)), Math.Max(1,(int)(size.Height*scale))))
      using (MemoryStream data = new MemoryStream()) {
        preview.Save(data, ImageFormat.Jpeg);
        return Convert.ToBase64String(data.ToArray());
      }
    }
  }
  public static IntPtr Hit(IntPtr window, int x, int y, uint pid) {
    Point pos = new Point(x,y);
    if (!Bounds(window).Contains(pos) || !ClientToScreen(window, ref pos)) throw new Exception("Outside");
    IntPtr h = WindowFromPoint(pos);
    Check(window,h,pid);
    return h;
  }
  static void Send(IntPtr h, uint msg, int w, int l) {
    IntPtr result;
    if (SendMessageTimeoutW(h,msg,new IntPtr(w),new IntPtr(l),34,750,out result) == IntPtr.Zero)
      throw new Exception("Delivery unknown");
  }
  public static void Pointer(IntPtr window, IntPtr h, int x, int y, int delta, uint pid) {
    if (Hit(window,x,y,pid) != h) throw new Exception("Hit target changed");
    Point p = new Point(x,y);
    if (!ClientToScreen(window, ref p) || (delta == 0 && !ScreenToClient(h,ref p))) throw new Exception("Coordinates");
    if (p.X < -32768 || p.Y < -32768 || p.X > 32767 || p.Y > 32767) throw new Exception("Coordinates");
    int point = (p.Y << 16) | (p.X & 65535);
    if (delta != 0) Send(h,0x20A,(delta * 120) << 16,point);
    else { Send(h,0x201,1,point); Send(h,0x202,0,point); }
  }
  public static void Key(IntPtr window, IntPtr h, int key, uint pid) {
    Check(window,h,pid);
    if (key < 33 || key > 40) throw new Exception("Restricted key");
    Send(h,0x100,key,0x01000001);
    Send(h,0x101,key,unchecked((int)0xC1000001));
  }
}
'@
`;

// Requests arrive as data over stdin. Only this fixed script is passed to PowerShell.
const script = `
using namespace System.Windows.Automation
using namespace System.Windows.Forms
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())) | ConvertFrom-Json
$lock = [Threading.Mutex]::new($false, 'Local\\dots.code-device')
if (!$lock.WaitOne(0)) { throw 'Device busy' }
function approve([string]$description) {
  $answer = [MessageBox]::Show($description, 'dots.code - Allow once?', 'YesNo', 'Question', 'Button2')
  if ($answer -ne 'Yes') { throw 'Declined' }
}
function listWindows {
  [AutomationElement]::RootElement.FindAll([TreeScope]::Children, [Condition]::TrueCondition)
}
function identity($element) { $element.GetRuntimeId() -join '.' }
try {
  if ($request.action -eq 'windows') {
    approve 'Share titles and identifiers of open windows with the model?'
    $rows = @(foreach ($window in listWindows) {
      if ($window.Current.Name) { @{ window = identity $window; title = $window.Current.Name } }
    })
  } else {
    $matchesFound = @(listWindows | Where-Object { (identity $_) -ceq $request.window })
    if ($matchesFound.Count -ne 1) { throw 'Window unavailable' }
    $window = $matchesFound[0]
    $title = $window.Current.Name
    $target = 'Window: ' + ($title | ConvertTo-Json -Compress) + [Environment]::NewLine + 'PID: ' + $window.Current.ProcessId
    if ($title -eq 'dots.code - Allow once?') { throw 'Cannot target approval' }
    if ($request.action -in 'screenshot','click','scroll','key') {
      ${native}
      $h = [IntPtr]$window.Current.NativeWindowHandle
      $process = $window.Current.ProcessId
      $bounds = [Target]::Bounds($h)
      switch ($request.action) {
        'screenshot' { $action = 'Share a screenshot of this window with the model, including any sensitive visible data?' }
        'key' {
          $focus = [AutomationElement]::FocusedElement
          if ($focus.Current.IsPassword) { throw 'Restricted field' }
          $recipient = [IntPtr]$focus.Current.NativeWindowHandle
          [Target]::Check($h,$recipient,$process)
          $action = 'Press ' + $request.key
        }
        default {
          $recipient = [Target]::Hit($h,$request.x,$request.y,$process)
          $action = $request.action + ' at client coordinates ' + $request.x + ', ' + $request.y
          if ($request.action -eq 'scroll') { $action += ' by ' + $request.delta + ' wheel steps' }
        }
      }
      approve ($action + [Environment]::NewLine + $target)
      if ($window.Current.Name -cne $title -or $window.Current.NativeWindowHandle -ne $h.ToInt32() -or
          $window.Current.ProcessId -ne $process -or !([Target]::Bounds($h)).Equals($bounds)) { throw 'Target changed' }
      $rows = @{ dispatched = $true }
      switch ($request.action) {
        'screenshot' { $rows = @{ image = [Target]::Capture($h); width = $bounds.Width; height = $bounds.Height } }
        'key' {
          $current = [AutomationElement]::FocusedElement
          if ($current.Current.IsPassword -or (identity $current) -cne (identity $focus)) { throw 'Focus changed' }
          [Target]::Key($h,$recipient,$request.code,$process)
        }
        default {
          $delta = if ($request.action -eq 'scroll') { $request.delta } else { 0 }
          [Target]::Pointer($h,$recipient,$request.x,$request.y,$delta,$process)
        }
      }
    } elseif ($request.action -eq 'inspect') {
      approve ('Share visible control names and identifiers with the model?' + [Environment]::NewLine + $target)
      if ($window.Current.Name -cne $title) { throw 'Window changed' }
      $rows = @($window.FindAll([TreeScope]::Descendants, [Condition]::TrueCondition) |
        Where-Object { !$_.Current.IsPassword -and !$_.Current.IsOffscreen -and $_.Current.Name } |
        Select-Object -First 150 | ForEach-Object {
          @{ control = identity $_; label = $_.Current.Name; type = $_.Current.ControlType.ProgrammaticName }
        })
    } else {
      $found = @($window.FindAll([TreeScope]::Descendants, [Condition]::TrueCondition) |
        Where-Object { (identity $_) -ceq $request.control })
      if ($found.Count -ne 1) { throw 'Control unavailable' }
      $item = $found[0]
      $name = $item.Current.Name
      if (!$name -or $item.Current.IsPassword -or $item.Current.IsOffscreen) { throw 'Restricted control' }
      $action = if ($request.action -eq 'invoke') { 'Invoke control' } else { 'Replace text with ' + ($request.text | ConvertTo-Json -Compress) }
      approve ($action + [Environment]::NewLine + $target + [Environment]::NewLine + 'Control: ' + ($name | ConvertTo-Json -Compress))
      if ($window.Current.Name -cne $title -or $item.Current.Name -cne $name -or $item.Current.IsPassword -or $item.Current.IsOffscreen) { throw 'Target changed' }
      if ($request.action -eq 'invoke') { $item.GetCurrentPattern([InvokePattern]::Pattern).Invoke() }
      elseif ($request.action -eq 'set') { $item.GetCurrentPattern([ValuePattern]::Pattern).SetValue($request.text) }
      else { throw 'Invalid action' }
      $rows = @{ dispatched = $true }
    }
  }
  [Console]::Write((ConvertTo-Json -InputObject $rows -Compress))
} finally {
  $lock.ReleaseMutex()
  $lock.Dispose()
}
`;

export function deviceTools(mode: "observe" | "control", vision = true) {
  if (process.platform !== "win32") throw new Error("Device control requires Windows.");
  const permission = new AbortController();
  const actions = ["windows", "inspect"];
  if (vision) actions.push("screenshot");
  if (mode === "control") actions.push("invoke", "set", "click", "scroll", "key");
  const parameters = obj({
    action: oneOf(actions),
    window: opt(str()), control: opt(str()), text: opt(str()),
    x: opt(int()), y: opt(int()), delta: opt(int()), key: opt(oneOf(navigation)),
  });
  const tool: AgentTool<typeof parameters> = {
    name: "device", label: "Device", parameters, executionMode: "sequential", replay: "never",
    description: "Use Windows UI Automation with local approval each time. List windows, then inspect by window ID." +
      (vision ? " Screenshot returns only the selected window's client area." : "") +
      (mode === "control" ? " Invoke or set by control ID. For the foreground window, click or scroll at original client x,y (delta -5..5 wheel steps, positive up), or send a navigation key. Do not retry uncertain input." : ""),
    async execute(_, request, signal) {
      const { action, window, control, text, x, y, delta, key } = request;
      const input = ["invoke", "set", "click", "scroll", "key"].includes(action);
      if (input && mode !== "control") throw new Error("Device is observation-only.");
      if (!actions.includes(action)) throw new Error("Device action unavailable.");
      if (action !== "windows" && !window) throw new Error("Select a window.");
      if ((action === "invoke" || action === "set") && !control) throw new Error("Select a control.");
      if ((action === "click" || action === "scroll") &&
          ![x, y].every(n => n !== undefined && Number.isInteger(n) && n >= 0 && n < 4096)) {
        throw new Error("Select client coordinates.");
      }
      if (action === "scroll" && (!delta || !Number.isInteger(delta) || Math.abs(delta) > 5)) throw new Error("Invalid wheel steps.");
      const index = key ? navigation.indexOf(key) : -1;
      if (action === "key" && index < 0) throw new Error("Expected a navigation key.");
      if (action === "set" && (text === undefined || text.length > 300)) throw new Error("Supply up to 300 characters.");
      const stop = signal ? AbortSignal.any([signal, permission.signal]) : permission.signal;
      stop.throwIfAborted();
      const executable = join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const result = await new Promise<string>((resolve, reject) => {
        const child = execFile(executable, ["-NoProfile", "-NonInteractive", "-EncodedCommand",
          Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, signal: stop, timeout: 90_000, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout) => {
          if (error) reject(new Error(input
            ? "Device action declined or interrupted. Verify its outcome before retrying."
            : "Device observation declined or unavailable."));
          else resolve(stdout);
        });
        child.stdin!.on("error", reject);
        child.stdin!.end(Buffer.from(JSON.stringify({ ...request, code: 33 + index })).toString("base64") + "\n");
      });
      if (action === "screenshot") {
        const { width, height, image } = JSON.parse(result);
        return { content: [
          { type: "text", text: "Original client size: " + width + " × " + height + ". Scale coordinates to this size." },
          { type: "image", mimeType: "image/jpeg", data: image },
        ], details: { action } };
      }
      return { content: [{ type: "text", text: result }], details: { action } };
    },
  };
  const tools: AgentTool[] = [tool];
  return Object.assign(tools, { revoke: () => permission.abort() });
}
