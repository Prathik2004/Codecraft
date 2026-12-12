import { useState } from 'react'
import { getErrorMessage } from '../lib/api-error'

export type ApiObject = Record<string, unknown>

export function getCalendarWeek(offset: number) {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + offset * 7)
  const end = new Date(start)
  end.setDate(end.getDate() + 7)
  return {
    start,
    end,
    from: start.toISOString(),
    to: end.toISOString(),
  }
}

export function asObject(value: unknown): ApiObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as ApiObject
    : {}
}

export function asArray(value: unknown): ApiObject[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is ApiObject =>
          typeof item === 'object' && item !== null && !Array.isArray(item),
      )
    : []
}

/**
 * Returns the value only if it is an absolute http(s) URL, so links built from saved data can never
 * run `javascript:` or `data:` code when clicked. Anything else becomes the fallback.
 */
export function safeHref(value: unknown, fallback = '#'): string {
  if (typeof value !== 'string') return fallback
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : fallback
  } catch {
    return fallback
  }
}

export function valueText(value: unknown, fallback = '—'): string {
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value)
  }
  return fallback
}

export function idOf(value: unknown): string {
  if (typeof value === 'string') return value
  const record = asObject(value)
  const id = record.id ?? record._id
  return typeof id === 'string' ? id : ''
}

export function displayDate(value: unknown, timeZone?: string): string {
  const timestamp = typeof value === 'string' || value instanceof Date
    ? new Date(value)
    : null
  if (!timestamp || !Number.isFinite(timestamp.getTime())) return 'Time not set'
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(timestamp)
  } catch {
    return timestamp.toLocaleString()
  }
}

export function displayMoney(value: unknown, currency = 'USD'): string {
  const amount = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(amount)) return '—'
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
  }).format(amount / 100)
}

export function usePortalActions() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const execute = async <T,>(
    action: () => Promise<T>,
    successMessage?: string,
  ): Promise<T | undefined> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await action()
      if (successMessage) setNotice(successMessage)
      return result
    } catch (cause) {
      setError(
        getErrorMessage(
          cause,
          "This action couldn't be completed. Please try again.",
        ),
      )
      return undefined
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, notice, execute }
}
