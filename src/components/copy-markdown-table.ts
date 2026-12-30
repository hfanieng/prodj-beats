function markdownRow(values: string[]) {
  const cells = values.map(value => value.trim().replace(/\s+/gu, ' ').replace(/[\\|*`_[\]<>&]/gu, '\\$&'));
  return `| ${cells.join(' | ')} |`;
}

export async function copyMarkdownTable(headers: string[], rows: string[][]) {
  const text = [
    markdownRow(headers),
    markdownRow(headers.map(() => '---')),
    ...rows.map(markdownRow),
  ].join('\n');

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  // The LAN preview uses HTTP, where the Clipboard API may be unavailable.
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none';
  const focused = document.activeElement;
  document.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
