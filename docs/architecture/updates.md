# Application updates

Noto checks [GitHub Releases](https://github.com/roobli/Noto/releases) for newer
builds. There is no separate update server and no private token in the shipped
app: the repository is public, and `electron-updater` reads the same assets the
release workflow attaches.

## Channels

| Channel | What it follows | Default |
| ------- | --------------- | ------- |
| **Stable** | Non-prerelease GitHub releases only | Yes |
| **Testing** | Prereleases (for example `v0.0.2-alpha.x`) and later Stable cuts | Opt-in |

Day-to-day users stay on Stable. Alphas are never offered until Testing is
chosen in **Settings → Updates**. An alpha build itself will not see newer
alphas while Stable is selected — that is intentional.

What makes a release a prerelease is its version, not only the flag on
GitHub. A tag with a prerelease component (`v0.0.2-alpha.113`) is a
prerelease even if GitHub says otherwise, so Stable can never be handed an
alpha by a release made by hand with the wrong box ticked. That happened:
dozens of alphas once went out flagged as full releases, and Stable resolved
to `v0.0.2-alpha.109` until this rule and the integrity workflow below landed.

## Behaviour

- **Check on launch** (off by default): quiet. When nothing is new, nothing is
  shown. Status lives in Settings.
- **Download automatically** (off by default, and hidden while builds are
  unsigned): when a check finds a build on the chosen channel, fetch it
  without a prompt. Install still waits for Restart (or quit).
- **Check now** / Help → **Check for Updates…**: same check, status in Settings.
- No toast wall, no modal on every launch.

## Platforms

> **Unsigned builds never install themselves.** Until releases carry real
> Apple notarization / Windows code signing, auto-install is disabled on every
> platform (`SIGNED_BUILD_AUTO_INSTALL = false` in
> `src/main/updates/install-policy.ts`). Found updates open the matching
> download on the release page, and the "Download automatically" setting is
> hidden.
> `v0.0.3` predates this gate: on macOS and Windows it can still download and
> install an update itself. The gate ships in the first release after it.
> The table below describes behaviour once that flag is turned on for a
> signed release.

| Platform | Auto download / install | Fallback |
| -------- | ----------------------- | -------- |
| macOS | `electron-updater` via `latest-mac.yml` (the zips) | Open the release disk image |
| Windows, installed | `electron-updater` via `latest.yml` (the setup wizard) | Open `…-windows-x64-setup.exe` |
| Windows, portable zip | Check only | Open the portable zip |
| Linux (deb / rpm) | Check only | Open the matching package from the release |
| Linux (AppImage) | Check only | Open the AppImage |

Unpackaged (dev) builds can check the channel; they do not replace themselves.

## How a release feeds the updater

`.github/workflows/release.yml` first creates the release for the tag, or
corrects it if it already exists, with the prerelease flag taken from the tag.
`.github/workflows/release-integrity.yml` walks every release whenever one is
published or edited, flags each by its tag, and marks the highest full release
as Latest, which is what GitHub's "latest release" and `electron-updater` read.

The release workflow then attaches, per platform build:

1. The installers (`*.dmg` and `*.zip` for macOS, `*-setup.exe` and
   `*-portable.zip` for Windows, `*.deb`, `*.rpm` and `*.AppImage`).
2. `latest-mac.yml` / `latest.yml` from `scripts/write-update-metadata.mjs`.

Releases up to `v0.1.1` attached Squirrel's `RELEASES` and `.nupkg` instead of
a setup wizard; a Noto that old opens the setup wizard from a newer release.

No `GH_TOKEN` is required inside the app for public releases. CI uses
`secrets.GITHUB_TOKEN` only to upload artifacts to the tag's release.

`electron-updater` is pointed at the repository in code (`setFeedURL` in
`src/main/updates/app-updater.ts`), not by a `build.publish` key.
