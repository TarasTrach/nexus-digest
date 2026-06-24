const dateFmt = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' });
const countFmt = new Intl.NumberFormat('uk-UA', { notation: 'compact', maximumFractionDigits: 1 });

/** 3129116 -> "3,1 млн" */
export function formatCount(n: number | null | undefined): string {
  return typeof n === 'number' ? countFmt.format(n) : '—';
}

/** "2026-06-22" -> "22 червня" */
export function formatDate(iso: string): string {
  try {
    return dateFmt.format(new Date(`${iso}T00:00:00`));
  } catch {
    return iso;
  }
}
