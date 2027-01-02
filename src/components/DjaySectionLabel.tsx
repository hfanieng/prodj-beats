// djay Pro section colors from the supplied screenshots and the manual's swatches.
const colors: Readonly<Record<string, string>> = {
  intro: '#3887ff', verse: '#24e789', prechorus: '#f25100', chorus: '#ff3377',
  postchorus: '#d12ab5', bridge: '#9956ff', buildup: '#e27d0e', drop: '#6a4dff',
  break: '#718294', breakdown: '#8a805f', groove: '#01a7a6', instrumental: '#18a0be',
  outro: '#3887ff', trim: '#7d8086',
};

export function DjaySectionLabel({ kind, emptyLabel = '–', className, appearance = 'text' }: {
  kind: string | null;
  emptyLabel?: string;
  className?: string;
  appearance?: 'text' | 'bar';
}) {
  const token = kind?.toLowerCase().replace(/[-_\s]+/g, '')
    .replace(/^(intro|outro|verse|chorus|bridge)\d+[a-z]?$/, '$1') ?? '';
  const color = Object.hasOwn(colors, token) ? colors[token] : undefined;
  const style = appearance === 'bar'
    ? { backgroundColor: color ? `color-mix(in srgb, ${color} 25%, var(--color-bg))` : undefined }
    : { color };
  return <span class={className} style={style}>
    {kind || emptyLabel}
  </span>;
}
