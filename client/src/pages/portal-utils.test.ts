import { afterEach, describe, expect, it, vi } from 'vitest'
import { asArray, asObject, displayDate, displayMoney, getCalendarWeek, idOf, valueText } from './portal-utils'

describe('portal-utils', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('asObject only accepts plain objects', () => {
    expect(asObject({ a: 1 })).toEqual({ a: 1 })
    expect(asObject(null)).toEqual({})
    expect(asObject([1, 2])).toEqual({})
    expect(asObject('text')).toEqual({})
  })

  it('asArray keeps only object entries', () => {
    expect(asArray([{ id: 'a' }, null, 'x', [1], { id: 'b' }])).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(asArray({ id: 'a' })).toEqual([])
  })

  it('idOf reads string ids, id fields and Mongo-style _id fields', () => {
    expect(idOf('abc')).toBe('abc')
    expect(idOf({ id: 'one' })).toBe('one')
    expect(idOf({ _id: 'two' })).toBe('two')
    expect(idOf({ id: 3 })).toBe('')
    expect(idOf(undefined)).toBe('')
  })

  it('valueText falls back for non-text values', () => {
    expect(valueText('hi')).toBe('hi')
    expect(valueText(42)).toBe('42')
    expect(valueText(null)).toBe('—')
    expect(valueText({}, 'n/a')).toBe('n/a')
  })

  it('displayMoney formats minor units in the given currency', () => {
    expect(displayMoney(12345, 'USD')).toBe(new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(123.45))
    expect(displayMoney('500', 'INR')).toBe(new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR' }).format(5))
    expect(displayMoney('not a number')).toBe('—')
  })

  it('displayDate handles missing and invalid dates', () => {
    expect(displayDate(undefined)).toBe('Time not set')
    expect(displayDate('nonsense')).toBe('Time not set')
    expect(displayDate('2026-03-01T10:00:00.000Z', 'UTC')).toContain('2026')
  })

  it('getCalendarWeek starts on Monday and spans seven days', () => {
    vi.useFakeTimers()
    // A Thursday.
    vi.setSystemTime(new Date(2026, 11, 10, 15, 30))

    const week = getCalendarWeek(0)
    expect(week.start.getDay()).toBe(1)
    expect(week.start.getDate()).toBe(7)
    expect(week.start.getHours()).toBe(0)
    expect(week.end.getTime() - week.start.getTime()).toBe(7 * 24 * 60 * 60 * 1000)

    const next = getCalendarWeek(1)
    expect(next.start.getDate()).toBe(14)
    expect(next.from).toBe(next.start.toISOString())
  })
})
