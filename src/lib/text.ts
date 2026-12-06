export function slugify(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export const slugSchemaRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function readingTimeMinutes(markdown: string): number {
  const words = markdown.replace(/[#>*_`~\[\]()!-]/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}
