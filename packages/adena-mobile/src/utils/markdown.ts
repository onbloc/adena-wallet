// Drops markdown table lines (a line starting with `|`, a half-streamed one included) and the blank lines they leave.
export const stripMarkdownTables = (text: string): string =>
  text
    .split('\n')
    .filter(line => !line.trimStart().startsWith('|'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
