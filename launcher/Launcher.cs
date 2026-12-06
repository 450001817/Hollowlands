// Hollowlands launcher: opens the live game in its own app window (Edge or Chrome app mode),
// or in the default browser if neither is installed. Built by launcher/build.ps1.
using System;
using System.Diagnostics;
using System.IO;

static class Launcher
{
    const string Url = "https://hollowlands.onrender.com/";

    [STAThread]
    static void Main()
    {
        string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] browsers = {
            Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(local, @"Google\Chrome\Application\chrome.exe"),
        };
        foreach (string b in browsers)
        {
            if (!File.Exists(b)) continue;
            try { Process.Start(new ProcessStartInfo(b, "--app=" + Url + " --window-size=1600,900") { UseShellExecute = false }); return; }
            catch { }
        }
        Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
    }
}
