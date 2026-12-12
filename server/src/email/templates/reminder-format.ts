/** Formatting helpers shared by the reminder emails. Both fall back gracefully on bad input. */

/** e.g. "Saturday, 14 December 2026 at 4:30 PM (Asia/Kolkata)". */
export function formatDateTimeInZone(value: Date, timeZone: string): string {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const formatted = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: zone,
  }).format(value);
  return `${formatted.replace(/ am$/, ' AM').replace(/ pm$/, ' PM')} (${zone})`;
}

/** e.g. "14 December 2026". */
export function formatDateInZone(value: Date, timeZone: string): string {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: zone,
  }).format(value);
}

/** e.g. "₹1,500.00" or "USD 12.00" when the currency code is unknown. */
export function formatMoney(amountCents: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
    }).format(amountCents / 100);
  } catch {
    return `${code} ${(amountCents / 100).toFixed(2)}`;
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}
