import { describe, expect, it } from 'vitest'
import { ApiError, createApiError, getErrorMessage, isApiErrorBody, toApiErrorBody } from './api-error'

describe('api-error', () => {
  it('uses the server message when there is one', () => {
    const error = createApiError(400, { message: 'Email is taken', code: 'EMAIL_TAKEN', field: 'email' })
    expect(error).toBeInstanceOf(ApiError)
    expect(error.message).toBe('Email is taken')
    expect(error.code).toBe('EMAIL_TAKEN')
    expect(error.field).toBe('email')
  })

  it('joins validation message arrays', () => {
    expect(createApiError(400, { message: ['name is required', 7, 'email is invalid'] }).message)
      .toBe('name is required; email is invalid')
  })

  it('falls back to a friendly message for the status code', () => {
    expect(createApiError(401, null).message).toBe('Your session has expired. Sign in again.')
    expect(createApiError(418, {}).message).toBe('The request could not be completed.')
  })

  it('round-trips through the serializable body RTK Query stores', () => {
    const body = toApiErrorBody(createApiError(409, { message: 'Clash' }))
    expect(body).toEqual({ status: 409, message: 'Clash' })
    expect(isApiErrorBody(body)).toBe(true)
    expect(getErrorMessage(body, 'fallback')).toBe('Clash')
  })

  it('explains network failures and otherwise uses the fallback', () => {
    expect(getErrorMessage(new TypeError('Failed to fetch'), 'fallback')).toMatch(/couldn't connect/)
    expect(getErrorMessage(new Error('boom'), 'fallback')).toBe('fallback')
  })
})
