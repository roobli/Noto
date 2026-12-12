import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerZIP } from '@electron-forge/maker-zip';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

const packageVariant = process.env.NTO_PACKAGE_VARIANT;
if (packageVariant !== 'e2e' && packageVariant !== 'release') {
  throw new Error('NTO_PACKAGE_VARIANT must be explicitly set to e2e or release');
}
const e2eFuseVariant = packageVariant === 'e2e';

/**
 * Code signing is configured from the environment so that an unsigned local
 * build and a signed release build run the same packaging path. When
 * `NOTO_APPLE_SIGNING_IDENTITY` is set, `@electron/osx-sign` signs with that
 * identity. When it is absent, the `postPackage` hook below adhoc-resigns the
 * `.app` so Gatekeeper does not report the zip as "damaged" (Info.plist /
 * fuses invalidate Electron's stock signature otherwise). True Developer ID
 * notarization still needs the Apple identity and notarize env vars.
 */
const appleIdentity = process.env.NOTO_APPLE_SIGNING_IDENTITY;
/*
 * Notarization prefers an App Store Connect API key: it is scoped to the team,
 * revocable, and never prompts for a person's two-factor code. `APPLE_API_KEY`
 * is the path to the `.p8` file; the release workflow writes it from a secret.
 * An Apple ID with an app-specific password still works as a fallback.
 */
const appleNotarize = process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER
  ? {
      appleApiKey: process.env.APPLE_API_KEY,
      appleApiKeyId: process.env.APPLE_API_KEY_ID,
      appleApiIssuer: process.env.APPLE_API_ISSUER,
    }
  : process.env.APPLE_ID && process.env.APPLE_PASSWORD && process.env.APPLE_TEAM_ID
    ? {
        appleId: process.env.APPLE_ID,
        appleIdPassword: process.env.APPLE_PASSWORD,
        teamId: process.env.APPLE_TEAM_ID,
      }
    : undefined;

const config: ForgeConfig = {
  packagerConfig: {
    asar: { unpack: '**/.vite/build/{fs-service,vault-worker,noto-vault}.js' },
    extraResource: [
      path.resolve(__dirname, 'resources'),
      path.resolve(__dirname, 'node_modules/electron/dist/LICENSE'),
      path.resolve(__dirname, 'node_modules/electron/dist/LICENSES.chromium.html'),
    ],
    // The ribbon, the n turning over (`src/shared/brand/mark.ts` draws `resources/icon/noto.svg`; `pnpm icons` the rest).
    // No extension: the packager takes `.icns` on macOS and `.ico` on Windows.
    icon: path.resolve(__dirname, 'resources/icon/noto'),
    executableName: process.platform === 'linux' ? 'noto' : 'Noto',
    appBundleId: 'dev.lr00rl.noto',
    appCategoryType: 'public.app-category.productivity',
    /*
     * Markdown documents, so Finder lists Noto under Open With. `Alternate`
     * offers Noto without claiming the files: whichever app a reader already
     * opens Markdown with stays the one a double-click uses. The type is
     * imported rather than exported because Noto does not own the format.
     */
    extendInfo: {
      CFBundleDocumentTypes: [{
        CFBundleTypeName: 'Markdown document',
        CFBundleTypeRole: 'Editor',
        LSHandlerRank: 'Alternate',
        LSItemContentTypes: ['net.daringfireball.markdown'],
      }],
      UTImportedTypeDeclarations: [{
        UTTypeIdentifier: 'net.daringfireball.markdown',
        UTTypeDescription: 'Markdown document',
        UTTypeConformsTo: ['public.plain-text'],
        UTTypeTagSpecification: {
          'public.filename-extension': ['md', 'markdown', 'mdown', 'mkd'],
          'public.mime-type': ['text/markdown'],
        },
      }],
    },
    name: 'Noto',
    // Windows file properties, so the binary is not anonymous in Task Manager
    // or in the installer's publisher field.
    win32metadata: {
      CompanyName: 'Noto',
      FileDescription: 'Noto Markdown editor',
      ProductName: 'Noto',
      'requested-execution-level': 'asInvoker',
    },
    ...(appleIdentity
      ? {
          osxSign: {
            identity: appleIdentity,
            optionsForFile: () => ({ entitlements: path.resolve(__dirname, 'resources/entitlements.plist') }),
          },
        }
      : {}),
    ...(appleNotarize ? { osxNotarize: appleNotarize } : {}),
  },
  rebuildConfig: {},
  makers: [
    /*
     * What Forge makes itself: the macOS zip (the update feed's file) and the
     * Linux deb and rpm. The disk image, the Windows setup wizard and portable
     * zip, and the AppImage are made from the same packaged app by
     * electron-builder (`electron-builder.yml`, `scripts/make-installers.mjs`).
     * Forge's own DMG maker is not used: it pulls in `appdmg`, whose native
     * `macos-alias` module does not build on Node 22 arm64.
     */
    new MakerZIP({}, ['darwin']),
    // Linux: both major package formats rather than picking a side. One main
    // menu category: with two (it had Office and Utility), some menus list
    // Noto twice.
    new MakerDeb({
      options: {
        name: 'noto',
        productName: 'Noto',
        genericName: 'Markdown Editor',
        icon: path.resolve(__dirname, 'resources/icon/noto.png'),
        categories: ['Office'],
        mimeType: ['text/markdown'],
      },
    }, ['linux']),
    new MakerRpm({
      options: {
        name: 'noto',
        productName: 'Noto',
        genericName: 'Markdown Editor',
        icon: path.resolve(__dirname, 'resources/icon/noto.png'),
        categories: ['Office'],
        mimeType: ['text/markdown'],
      },
    }, ['linux']),
  ],
  hooks: {
    /**
     * The trackpad swipe bridge, built before `extraResource` copies
     * `resources/` into the app. macOS only, and only on a Mac: one universal
     * file serves both architectures (`scripts/build-native.mjs`).
     */
    prePackage: async (_forgeConfig, platform) => {
      if (platform !== 'darwin' || process.platform !== 'darwin') return;
      execFileSync(process.execPath, [path.resolve(__dirname, 'scripts/build-native.mjs')], { stdio: 'inherit' });
    },
    /**
     * Adhoc-resign after pack when no Developer ID is configured.
     *
     * Packager rewrites Info.plist (bundle id) and the fuses plugin flips bits
     * in the Electron binary. Both invalidate the stock Electron signature, so
     * `codesign -vv --deep --strict` fails with "invalid Info.plist" and macOS
     * calls the downloaded zip "damaged". Re-signing with `-` binds the current
     * plist and binary under `dev.lr00rl.noto`. Gatekeeper still wants
     * right-click Open / `xattr -cr` without notarization; "damaged" goes away.
     */
    postPackage: async (_forgeConfig, packageResult) => {
      if (packageResult.platform !== 'darwin') return;
      if (process.env.NOTO_APPLE_SIGNING_IDENTITY) return;
      for (const outputPath of packageResult.outputPaths) {
        const appPath = path.join(outputPath, 'Noto.app');
        execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
          stdio: 'inherit',
        });
      }
    },
  },
  plugins: [
    new VitePlugin({
      concurrent: 2,
      build: [
        { entry: 'src/main/main.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'src/preload/preload.ts', config: 'vite.preload.config.mts', target: 'preload' },
        { entry: 'src/preload/plugin-preload.ts', config: 'vite.plugin-preload.config.mts', target: 'preload' },
        { entry: 'src/service/fs-service.ts', config: 'vite.service.config.mts', target: 'main' },
        { entry: 'src/vault-worker/vault-worker.ts', config: 'vite.vault.config.mts', target: 'main' },
        { entry: 'src/vault-worker/vault-cli.ts', config: 'vite.vault-cli.config.mts', target: 'main' },
      ],
      renderer: [
        { name: 'main_window', config: 'vite.renderer.config.mts' },
        { name: 'plugin_runtime', config: 'vite.plugin-runtime.config.mts' },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      // The e2e variant needs the inspect arguments Playwright attaches with.
      // Release must never allow them.
      [FuseV1Options.EnableNodeCliInspectArguments]: e2eFuseVariant,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
