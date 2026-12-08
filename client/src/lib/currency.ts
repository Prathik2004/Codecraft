export const CURRENCIES = [
  { code: 'INR', label: 'Indian Rupee (INR)' },
  { code: 'USD', label: 'US Dollar (USD)' },
  { code: 'EUR', label: 'Euro (EUR)' },
  { code: 'GBP', label: 'British Pound (GBP)' },
  { code: 'AED', label: 'UAE Dirham (AED)' },
  { code: 'AUD', label: 'Australian Dollar (AUD)' },
  { code: 'CAD', label: 'Canadian Dollar (CAD)' },
  { code: 'SGD', label: 'Singapore Dollar (SGD)' },
] as const

const FALLBACK_ZONES = [
  'UTC', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Paris',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Australia/Sydney',
]

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function timeZoneOptions(current?: string): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
  let zones: string[]
  try {
    zones = supported ? supported('timeZone') : FALLBACK_ZONES
  } catch {
    zones = FALLBACK_ZONES
  }
  const set = new Set(['UTC', ...zones])
  if (current) set.add(current)
  return [...set].sort((a, b) => a.localeCompare(b))
}

/** A sensible starting currency for a given time zone. */
export function guessCurrency(timeZone: string): string {
  if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta') return 'INR'
  if (timeZone === 'Asia/Dubai') return 'AED'
  if (timeZone === 'Asia/Singapore') return 'SGD'
  if (timeZone.startsWith('Europe/London')) return 'GBP'
  if (timeZone.startsWith('Australia/')) return 'AUD'
  if (timeZone.startsWith('Europe/')) return 'EUR'
  if (timeZone === 'America/Toronto' || timeZone === 'America/Vancouver') return 'CAD'
  return 'USD'
}
