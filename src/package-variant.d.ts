declare const __NTO_PACKAGE_VARIANT__: 'development' | 'e2e' | 'release';

/** The build's commit, its tag when it is a release, uncommitted changes, and the day (`scripts/build-info.mjs`). */
declare const __NTO_BUILD__: { readonly version: string; readonly commit: string; readonly tag: string | null; readonly dirty: boolean; readonly date: string };
