/**
 * Writes the website's pages that describe what Noto does, from Noto's own
 * sources, so the site cannot fall behind the app:
 *
 * - `guide/features.md`, one section per chapter of the guide in `?`;
 * - `guide/shortcuts.md`, every keyed command on macOS and on Windows and Linux;
 * - `whats-new.md`, each release's new entries and its changelog headlines;
 * - `licenses.md`, the license, what leaves the machine, and the components;
 * - `public/noto-mark.svg`, the icon.
 *
 * Usage: node scripts/make-site.mjs <Noto.docs/docs>
 * It fails when a guide chapter would have no section, or an entry no release.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.resolve(process.argv[2] ?? path.join(root, '..', 'Noto.docs', 'docs'));

/** Text from the app, made safe for VitePress: no raw tags, no Vue braces, no table pipes. */
function text(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\/g, '&#92;')
    .replace(/\{\{/g, '&#123;&#123;').replace(/\*/g, '&#42;').replace(/_/g, '&#95;').replace(/`/g, '&#96;');
}
const cell = (value) => text(value).replace(/\|/g, '\\|');
const kbd = (value) => (value ? `<kbd>${text(value)}</kbd>` : '');

const HEAD = '<!-- Written by scripts/make-site.mjs in the Noto repository, from the app\'s own sources. Edit those, not this. -->\n\n';

const out = mkdtempSync(path.join(tmpdir(), 'noto-site-'));
try {
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    build: {
      ssr: path.join(root, 'scripts', 'site', 'site-data.ts'),
      outDir: out,
      emptyOutDir: true,
      minify: false,
      rollupOptions: { external: ['electron', /^node:/], output: { format: 'es', entryFileNames: 'site-data.mjs' } },
    },
  });
  const { siteData } = await import(pathToFileURL(path.join(out, 'site-data.mjs')).href);
  const data = siteData(readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'));
  const inventory = JSON.parse(readFileSync(path.join(root, 'resources', 'provenance', 'THIRD_PARTY_INVENTORY.json'), 'utf8'));
  write(data, inventory.packages ?? []);
} finally {
  rmSync(out, { recursive: true, force: true });
}

function write(data, packages) {
  const last = data.releases.at(-1).version;
  const problems = [];
  for (const chapter of data.chapters) if (chapter.entries.length === 0) problems.push(`chapter ${chapter.id} has no entries`);
  if (problems.length) throw new Error(problems.join('\n'));

  // Features.
  let features = `${HEAD}# What Noto can do\n\nThe same list as the guide behind \`?\` in Noto's title bar, chapter by chapter. Keys are macOS's, with Windows and Linux after the slash where they differ; any of them can be moved in Settings, Shortcuts.\n\n`;
  for (const chapter of data.chapters) {
    features += `## ${text(chapter.title)}\n\n${text(chapter.lead)}\n\n`;
    for (const entry of chapter.entries) {
      const fresh = entry.since === null ? ` <Badge type="tip" text="after ${text(last)}" />` : '';
      features += `### ${text(entry.title)}${fresh}\n\n${text(entry.what)}\n\n`;
      const keys = [
        ...entry.commands.filter((command) => command.mac || command.pc)
          .map((command) => `${kbd(command.mac || command.pc)}${command.pc && command.pc !== command.mac ? ` / ${kbd(command.pc)}` : ''} ${text(command.label)}`),
        ...entry.keysMac.map((key, index) => `${kbd(key)}${entry.keysPc[index] && entry.keysPc[index] !== key ? ` / ${kbd(entry.keysPc[index])}` : ''}`),
      ];
      if (keys.length) features += `${keys.join(' · ')}\n\n`;
      if (entry.needs) features += `*${text(entry.needs)}*\n\n`;
    }
  }

  // Shortcuts.
  let shortcuts = `${HEAD}# Keyboard shortcuts\n\nEvery menu command with a key, as Noto ships. Settings, Shortcuts moves any of them, swaps two, or switches one off, and the guide shows the keys you have.\n\n`;
  for (const chapter of data.chapters) {
    const rows = chapter.entries.flatMap((entry) => entry.commands.filter((command) => command.mac || command.pc));
    if (rows.length === 0) continue;
    shortcuts += `## ${text(chapter.title)}\n\n| Command | macOS | Windows and Linux |\n| --- | --- | --- |\n`;
    const seen = new Set();
    for (const command of rows) {
      if (seen.has(command.id)) continue;
      seen.add(command.id);
      shortcuts += `| ${cell(command.label)} | ${command.mac ? kbd(command.mac) : ''} | ${command.pc ? kbd(command.pc) : ''} |\n`;
    }
    shortcuts += '\n';
  }

  // What's New.
  const byVersion = new Map(data.changelog.map((section) => [section.version, section]));
  const entries = data.chapters.flatMap((chapter) => chapter.entries);
  const versions = [null, ...data.releases.map((release) => release.version).reverse()];
  let news = `${HEAD}# What's new\n\nEach release's new features, as the guide in Noto lists them, and the rest of what changed. The [changelog](https://github.com/roobli/Noto/blob/main/CHANGELOG.md) has every line in full.\n\n`;
  for (const version of versions) {
    const fresh = entries.filter((entry) => entry.since === version);
    const log = byVersion.get(version ?? 'Unreleased');
    if (version === null && fresh.length === 0 && !log?.added.length) continue;
    news += `## ${version === null ? `After ${text(last)}` : `Noto ${text(version)}`}\n\n`;
    if (version === null) news += 'In the code now, and in the next release.\n\n';
    if (version === data.releases[0].version) {
      news += 'The first release. Everything it could do is on [What Noto can do](/guide/features).\n\n';
    } else {
      for (const entry of fresh) news += `- **${text(entry.title)}.** ${text(entry.what)}\n`;
      if (fresh.length) news += '\n';
    }
    for (const [name, lines] of [['Changed', log?.changed ?? []], ['Fixed', log?.fixed ?? []]]) {
      if (lines.length === 0) continue;
      news += `### ${name}\n\n${lines.map((line) => `- ${text(line)}`).join('\n')}\n\n`;
    }
  }

  // Licenses.
  const groups = new Map();
  const licenseName = (value) => {
    if (typeof value === 'string' && value.trim()) return value.trim();
    const names = (Array.isArray(value) ? value : [value]).map((item) => (typeof item === 'string' ? item : item?.type ?? '')).filter(Boolean);
    return names.length ? names.join(' OR ') : 'Unknown';
  };
  for (const item of packages) {
    const name = licenseName(item.license);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  let licenses = `${HEAD}# License and privacy\n\n© 2026 lr00rl. Noto is free software under the [GNU Affero General Public License, version 3 only](https://github.com/roobli/Noto/blob/main/LICENSE), and comes with no warranty. About Noto, in the app, links to the source of the exact build you run.\n\n## What leaves your machine\n\nOnce a day Noto asks GitHub whether a newer build is out; Settings, Updates turns that off. Otherwise only what you ask for: a picture from the web in a note you open, a plugin you install, and Remote Control or picture upload once you turn them on. Noto has no account, no telemetry and no analytics.\n\n## Open-source components\n\nNoto is built on ${packages.length} open-source packages. Their notices ship inside Noto and are in [THIRD_PARTY_NOTICES.md](https://github.com/roobli/Noto/blob/main/resources/provenance/THIRD_PARTY_NOTICES.md).\n\n`;
  for (const [name, items] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    licenses += `### ${cell(name)} (${items.length})\n\n${items.map((item) => `${text(item.name)} ${text(item.version)}`).join(', ')}\n\n`;
  }

  mkdirSync(path.join(target, 'guide'), { recursive: true });
  mkdirSync(path.join(target, 'public'), { recursive: true });
  writeFileSync(path.join(target, 'guide', 'features.md'), features);
  writeFileSync(path.join(target, 'guide', 'shortcuts.md'), shortcuts);
  writeFileSync(path.join(target, 'whats-new.md'), news);
  writeFileSync(path.join(target, 'licenses.md'), licenses);
  writeFileSync(path.join(target, 'public', 'noto-mark.svg'), data.icon);
  console.log(`site pages written to ${target}: ${data.chapters.length} chapters, ${entries.length} entries, ${packages.length} packages`);
}
