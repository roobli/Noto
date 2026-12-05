# Install and first open

Download builds from the
[releases page](https://github.com/roobli/Noto/releases). The current release
is `v0.1.1` (19 November 2026); the first outside alpha was `v0.0.3`. Alphas
between releases are labelled.

Each system gets the form its users expect: a disk image on macOS, a setup
wizard (or a portable zip) on Windows, and a deb, an rpm or an AppImage on
Linux. Releases up to `v0.1.1` came as a zip on macOS and as Squirrel's
`NotoSetup-<version>.exe` on Windows; the steps for those are at the end of
each section.

Builds are unsigned on purpose: on macOS they are ad-hoc signed and not
notarized, and on Windows the installer is not code-signed. Until Noto is
signed with an Apple Developer ID and notarized (and an equivalent Windows
certificate), each OS will warn once the first time you open a download. That
is expected. Follow the steps below so the first launch is smooth.

## macOS

1. Download `Noto-<version>-macos-arm64.dmg` (Apple silicon) or
   `Noto-<version>-macos-x64.dmg` (Intel).
2. Open it. A window shows Noto beside your Applications folder; drag Noto
   onto Applications, then eject the disk image.
3. **First open.** Double-click Noto in Applications once. macOS says it
   cannot check Noto for malicious software; click **Done**. Then open
   **System Settings → Privacy & Security**, scroll down to **Security**, and
   click **Open Anyway** next to the message about Noto. It is there for about
   an hour after you tried to open the app. Confirm in the dialog that follows
   and enter your login password. From then on Noto opens with a double-click.

   Or in Terminal:

   ```sh
   xattr -cr /Applications/Noto.app && open /Applications/Noto.app
   ```

   On macOS 14 Sonoma and older you can also Right-click (or Control-click)
   Noto, choose **Open**, then confirm **Open**. From macOS 15 Sequoia on
   that shortcut is gone; use **Open Anyway** or the Terminal line.

Noto appears under **Open With** for Markdown files in Finder. It does not
take them over: the app you already open Markdown with stays the one a
double-click uses, until you choose **Get Info → Open with → Change All…**.

Each release also carries `Noto-<version>-macos-arm64.zip` and `-x64.zip`,
which the in-app updater reads; up to `v0.1.1` they were the only Mac
download. Unzip one and move `Noto.app` to Applications.

### What the dialogs mean

| Dialog | What to do |
| --- | --- |
| **"Noto" Not Opened** / **Apple could not verify "Noto" is free of malware** / **unidentified developer** | Try to open Noto once, then **System Settings → Privacy & Security → Open Anyway** and enter your login password. Or run the `xattr` line above. On macOS 14 and older, Right-click → **Open** also works. After that, double-click works. |
| **"Noto" is damaged and can't be opened** | Download the disk image again from the current release (avoid an old cached copy). Builds from #66 onward are ad-hoc re-signed so this should not appear. If it still does, run `xattr -cr /Applications/Noto.app` and open it again. |

True notarization (no Gatekeeper prompt) needs an Apple Developer identity on
the release machine. See `docs/architecture/signing-review.md`.

## Windows

**Installer.** Download `Noto-<version>-windows-x64-setup.exe` and run it. If
SmartScreen says **Windows protected your PC**, click **More info**, then
**Run anyway**. The wizard follows the usual steps:

1. **Welcome**, then the **license** (Noto is AGPL-3.0); click **I Agree**.
2. **Only for me** (no administrator needed) or **Anyone who uses this
   computer** (asks for administrator rights).
3. **Destination folder.** The default is
   `%LOCALAPPDATA%\Programs\Noto` for you alone or `C:\Program Files\Noto`
   for everyone. **Browse…** to put it anywhere else, another drive
   included; picking `D:\Apps` installs into `D:\Apps\Noto`.
4. **Install**, then **Finish**, with **Run Noto** ticked.

The installer adds Noto to the Start menu and the desktop, lists it under
**Settings → Apps** for removal, and offers it under
**Open with** for Markdown files without changing which app opens them on a
double-click. Installing a later version over it keeps the folder you chose.
Removing Noto leaves your settings in `%APPDATA%\Noto`.

If Noto `v0.1.1` or earlier is installed (Squirrel's copy in
`%LOCALAPPDATA%\Noto`), the installer removes that copy; your settings are
not touched.

**Portable.** Download `Noto-<version>-windows-x64-portable.zip`, extract it
wherever you like, a USB drive included, and run `Noto.exe`. The `data`
folder beside it holds this copy's settings, history and plugins, so the whole
folder can move to another computer. Delete `data` to have it use
`%APPDATA%\Noto` like the installed app. A newer portable zip extracted over
the folder keeps `data`.

Up to `v0.1.1` the Windows download was `NotoSetup-<version>.exe`, which
installs without asking anything into `%LOCALAPPDATA%\Noto`.

## Linux

- **Debian / Ubuntu:** `sudo apt install ./noto_<version>_amd64.deb`
- **Fedora / openSUSE:** `sudo rpm -i noto-<version>-1.x86_64.rpm`
- **Any distribution:** `Noto-<version>-linux-x86_64.AppImage`. Make it
  executable (`chmod +x`) and run it. It needs FUSE, which most desktops
  have; without it, run it with `--appimage-extract-and-run`.

The deb and rpm put Noto in the application menu and declare it for Markdown
files, so it is offered under Open With. A default you chose yourself
(**Open With → Set as default**, or `xdg-mime default typora.desktop
text/markdown`) stays; on a desktop where nothing was chosen, Linux may pick
Noto, and the same command sets it back. No code signing is required on
typical Linux desktops for these packages.

## In-app updates

Packaged builds can check GitHub Releases from **Settings → Updates**:

- **Stable** (default): formal releases only
- **Testing**: includes prerelease alphas

Check-on-launch is off by default. Until builds are signed, Noto does not
install an update itself on any platform: a found update opens its download,
and you install it as above. The download is the one that fits the copy you
run: the disk image on a Mac, the setup wizard for an installed Noto on
Windows, the portable zip for a portable one, the deb (or rpm) for an
installed Linux Noto and the AppImage for an AppImage. That holds from the
first release after `v0.0.3` (#329), which also hides the setting to
download automatically. Details: `docs/architecture/updates.md`.

## Blurb for GitHub Releases

While builds are unsigned, the release workflow appends this block to the
release body when the changelog section has no first-open steps of its own:

```markdown
## First open (macOS / Windows)

Builds are not signed or Apple-notarized yet. **That is expected**, not a broken download.

**macOS:** open the `.dmg`, drag Noto to Applications, double-click it once, then System Settings → Privacy & Security → Open Anyway. Or:

`xattr -cr /Applications/Noto.app && open /Applications/Noto.app`

On macOS 14 and older, Right-click → Open also works.

**Windows:** run `…-windows-x64-setup.exe` (or extract the portable zip). SmartScreen → More info → Run anyway.

Full steps: https://github.com/roobli/Noto/blob/main/docs/install.md
```
