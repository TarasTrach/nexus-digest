const dateFmt = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' });

/** "2026-06-22" -> "22 червня" */
export function formatDate(iso: string): string {
  try {
    return dateFmt.format(new Date(`${iso}T00:00:00`));
  } catch {
    return iso;
  }
}
