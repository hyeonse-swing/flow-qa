export const MAX_E2E_TITLE_BYTES = 512;
export const CASE_TITLE_LENGTH_MESSAGE = `The generated test title must fit within ${MAX_E2E_TITLE_BYTES} UTF-8 bytes after NFC normalization, including the [ID] prefix. Shorten the case title or ID.`;

export function formatCaseTitle(id: string, title: string): string {
  // e2e normalizes collected titles before recording them in its report.
  return `[${id}] ${title}`.normalize('NFC');
}
