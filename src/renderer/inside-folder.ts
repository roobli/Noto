/** Whether `child` is a folder below `root`, by whole names: `/vault-archive` is not inside `/vault`. */
export function insideFolder(child: string, root: string): boolean {
  const base = root.replace(/[\\/]+$/, '');
  return child.length > base.length + 1 && child.startsWith(base) && /[\\/]/.test(child.charAt(base.length));
}
