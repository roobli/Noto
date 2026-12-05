import { describe, expect, it, vi } from 'vitest';
import { latestReleaseForChannel, preferredAssetUrl } from '../../src/main/updates/github-releases';

function release(partial: {
  tag_name: string;
  prerelease?: boolean;
  draft?: boolean;
  html_url?: string;
  assets?: { name: string; browser_download_url: string; size?: number }[];
}) {
  return {
    draft: false,
    prerelease: false,
    html_url: `https://github.com/roobli/Noto/releases/tag/${partial.tag_name}`,
    published_at: '2026-09-14T00:00:00Z',
    assets: [],
    ...partial,
  };
}

describe('update channels against GitHub Releases', () => {
  it('Stable ignores prereleases even when they are newer', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => [
        release({ tag_name: 'v0.0.2-alpha.18', prerelease: true }),
        release({ tag_name: 'v0.0.1', prerelease: false }),
      ],
    })) as unknown as typeof fetch;

    const found = await latestReleaseForChannel('stable', '0.0.1', fetchImpl);
    expect(found).toBeNull();
  });

  it('Stable ignores an alpha that GitHub flags as a full release', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => [
        release({ tag_name: 'v0.0.2-alpha.109', prerelease: false }),
        release({ tag_name: 'v0.0.1', prerelease: false }),
      ],
    })) as unknown as typeof fetch;

    expect(await latestReleaseForChannel('stable', '0.0.1', fetchImpl)).toBeNull();
  });

  it('reports a version with a prerelease component as a prerelease', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => [release({ tag_name: 'v0.0.2-alpha.109', prerelease: false })],
    })) as unknown as typeof fetch;

    const found = await latestReleaseForChannel('testing', '0.0.1', fetchImpl);
    expect(found?.version).toBe('0.0.2-alpha.109');
    expect(found?.prerelease).toBe(true);
  });

  it('Stable offers a newer formal release', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => [
        release({ tag_name: 'v0.0.2-alpha.18', prerelease: true }),
        release({ tag_name: 'v0.1.0', prerelease: false }),
      ],
    })) as unknown as typeof fetch;

    const found = await latestReleaseForChannel('stable', '0.0.1', fetchImpl);
    expect(found?.version).toBe('0.1.0');
  });

  it('Testing includes alphas and picks the newest semver', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => [
        release({ tag_name: 'v0.0.2-alpha.17', prerelease: true }),
        release({ tag_name: 'v0.0.2-alpha.18', prerelease: true }),
        release({ tag_name: 'v0.0.1', prerelease: false }),
      ],
    })) as unknown as typeof fetch;

    const found = await latestReleaseForChannel('testing', '0.0.2-alpha.17', fetchImpl);
    expect(found?.version).toBe('0.0.2-alpha.18');
  });

  it('returns null when already on the newest matching build', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => [
        release({ tag_name: 'v0.0.2-alpha.18', prerelease: true }),
      ],
    })) as unknown as typeof fetch;

    expect(await latestReleaseForChannel('testing', '0.0.2-alpha.18', fetchImpl)).toBeNull();
  });

  it('prefers the matching macOS zip for the host arch', () => {
    const summary = {
      tag: 'v0.0.2-alpha.18',
      version: '0.0.2-alpha.18',
      prerelease: true,
      htmlUrl: 'https://example.test',
      publishedAt: '',
      assets: [
        {
          name: 'Noto-0.0.2-alpha.18-macos-x64.zip',
          browser_download_url: 'https://example.test/x64',
          size: 1,
        },
        {
          name: 'Noto-0.0.2-alpha.18-macos-arm64.zip',
          browser_download_url: 'https://example.test/arm64',
          size: 1,
        },
      ],
    } as const;
    expect(preferredAssetUrl(summary, 'darwin', 'arm64')).toBe('https://example.test/arm64');
    expect(preferredAssetUrl(summary, 'darwin', 'x64')).toBe('https://example.test/x64');
  });

  it('never hands an Intel Mac the Apple silicon zip', () => {
    const armOnly = {
      tag: 'v0.0.2-alpha.113',
      version: '0.0.2-alpha.113',
      prerelease: true,
      htmlUrl: 'https://example.test/release',
      publishedAt: '',
      assets: [
        {
          name: 'Noto-0.0.2-alpha.113-macos-arm64.zip',
          browser_download_url: 'https://example.test/arm64',
          size: 1,
        },
      ],
    } as const;
    expect(preferredAssetUrl(armOnly, 'darwin', 'x64')).toBeNull();
    expect(preferredAssetUrl(armOnly, 'darwin', 'arm64')).toBe('https://example.test/arm64');
  });

  describe('the download each system and form is handed', () => {
    const asset = (name: string) => ({ name, browser_download_url: `https://example.test/${name}`, size: 1 });
    const release = {
      tag: 'v0.1.2',
      version: '0.1.2',
      prerelease: false,
      htmlUrl: 'https://example.test/release',
      publishedAt: '',
      assets: [
        'Noto-0.1.2-linux-x86_64.AppImage',
        'Noto-0.1.2-macos-arm64.zip',
        'Noto-0.1.2-macos-arm64.dmg',
        'Noto-0.1.2-macos-x64.zip',
        'Noto-0.1.2-macos-x64.dmg',
        'Noto-0.1.2-windows-x64-portable.zip',
        'Noto-0.1.2-windows-x64-setup.exe',
        'noto-0.1.2-1.x86_64.rpm',
        'noto_0.1.2_amd64.deb',
      ].map(asset),
    } as const;
    const url = (name: string) => `https://example.test/${name}`;

    it('gives a Mac the disk image for its architecture', () => {
      expect(preferredAssetUrl(release, 'darwin', 'arm64')).toBe(url('Noto-0.1.2-macos-arm64.dmg'));
      expect(preferredAssetUrl(release, 'darwin', 'x64')).toBe(url('Noto-0.1.2-macos-x64.dmg'));
    });

    it('gives an installed Windows Noto the setup wizard, and a portable one the portable zip', () => {
      expect(preferredAssetUrl(release, 'win32', 'x64')).toBe(url('Noto-0.1.2-windows-x64-setup.exe'));
      expect(preferredAssetUrl(release, 'win32', 'x64', { portable: true })).toBe(url('Noto-0.1.2-windows-x64-portable.zip'));
    });

    it('still finds the Squirrel installer on a release that has only that', () => {
      const old = { ...release, assets: [asset('Noto-0.1.1-full.nupkg'), asset('NotoSetup-0.1.1.exe')] };
      expect(preferredAssetUrl(old, 'win32', 'x64')).toBe(url('NotoSetup-0.1.1.exe'));
      expect(preferredAssetUrl(old, 'win32', 'x64', { portable: true })).toBeNull();
    });

    it('gives an installed Linux Noto the deb, and an AppImage the next AppImage', () => {
      expect(preferredAssetUrl(release, 'linux', 'x64')).toBe(url('noto_0.1.2_amd64.deb'));
      expect(preferredAssetUrl(release, 'linux', 'x64', { portable: true })).toBe(url('Noto-0.1.2-linux-x86_64.AppImage'));
    });
  });
});

