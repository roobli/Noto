/**
 * Put text on the clipboard; true only when it is there. The async clipboard
 * refuses a window that is not in front, so the older copy command is tried
 * before saying it could not be done.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = globalThis.document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    globalThis.document.body.append(field);
    field.select();
    const done = globalThis.document.execCommand('copy');
    field.remove();
    return done;
  }
}
