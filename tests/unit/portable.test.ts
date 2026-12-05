/**
 * A portable Noto on Windows keeps its settings in the `data` folder beside
 * Noto.exe that the portable zip carries; an installed one, and every Noto
 * elsewhere, keeps them in the usual place. An AppImage counts as portable
 * only for what its update is.
 */

import { describe, expect, it } from 'vitest';
import { portableDataDirectory, runsPortable, type PortableInput } from '../../src/main/portable';

const windows = (folders: string[], overrides: Partial<PortableInput> = {}): PortableInput => ({
  execPath: 'D:\\Tools\\Noto\\Noto.exe',
  platform: 'win32',
  packaged: true,
  isDirectory: (candidate) => folders.includes(candidate),
  ...overrides,
});

describe('a portable Noto', () => {
  it('keeps its settings in the data folder beside Noto.exe', () => {
    const input = windows(['D:\\Tools\\Noto\\data']);
    expect(portableDataDirectory(input)).toBe('D:\\Tools\\Noto\\data');
    expect(runsPortable(input)).toBe(true);
  });

  it('is an installed Noto when there is no data folder', () => {
    const input = windows([]);
    expect(portableDataDirectory(input)).toBeNull();
    expect(runsPortable(input)).toBe(false);
  });

  it('is never portable unpackaged, or on another system with a data folder', () => {
    expect(portableDataDirectory(windows(['D:\\Tools\\Noto\\data'], { packaged: false }))).toBeNull();
    expect(portableDataDirectory({ execPath: '/opt/Noto/noto', platform: 'linux', packaged: true, isDirectory: () => true })).toBeNull();
  });

  it('counts an AppImage as portable for its updates, without moving its settings', () => {
    const appImage: PortableInput = { execPath: '/tmp/.mount_Noto/noto', platform: 'linux', packaged: true, isDirectory: () => true, appImage: '/home/me/Noto.AppImage' };
    expect(runsPortable(appImage)).toBe(true);
    expect(portableDataDirectory(appImage)).toBeNull();
    expect(runsPortable({ ...appImage, appImage: undefined })).toBe(false);
  });
});
