/**
 * The cells of one source line of a table.
 *
 * A pipe ends a cell unless something says it is the cell's text: a
 * backslash in front of it, a code span around it, or a wiki link around it.
 * The last is not GFM's rule, which wants `[[target\|label]]` in a table, but
 * a vault writes `[[target|label]]` there all the same, and splitting the
 * link in two leaves the row with a column too many and a cell that starts
 * with `label]]`. Read whole, it is the link the writer meant; written back,
 * it gets the backslash every other reader needs.
 *
 * Outer pipes are optional. Cells come back trimmed, escapes and all, for the
 * inline reader to take from there.
 */

const WIKI_LINK_AT = /\[\[[^[\]\n]+\]\]/y;

export function splitTableRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  let inCode = false;
  for (let index = 0; index < body.length; index += 1) {
    const character = body[index]!;
    if (character === '\\' && index + 1 < body.length) {
      current += character + body[index + 1];
      index += 1;
      continue;
    }
    if (character === '`') { inCode = !inCode; current += character; continue; }
    if (character === '[' && !inCode) {
      WIKI_LINK_AT.lastIndex = index;
      const link = WIKI_LINK_AT.exec(body);
      if (link) { current += link[0]; index += link[0].length - 1; continue; }
    }
    if (character === '|' && !inCode) { cells.push(current); current = ''; continue; }
    current += character;
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}
