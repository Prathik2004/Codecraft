import { ApiError, createApiError } from './api-error'

const apiBaseUrl = import.meta.env.DEV
  ? '/api/v1'
  : import.meta.env.VITE_API_URL ?? '/api/v1'

async function responseJson(response: Response): Promise<unknown> {
  if (response.status === 204) return null
  try {
    return await response.json() as unknown
  } catch {
    if (!response.ok) return null
    throw new ApiError(
      'The server returned an unexpected response. Please try again.',
      response.status,
      'INVALID_RESPONSE',
    )
  }
}

async function requestJson<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
  accessToken?: string,
): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`

  const response = await fetch(`${apiBaseUrl}${path}`, {
    method,
    credentials: 'include',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

  const result = await responseJson(response)
  if (!response.ok) {
    throw createApiError(response.status, result)
  }
  return result as T
}

export function getJson<T>(path: string, accessToken?: string): Promise<T> {
  return requestJson(path, 'GET', undefined, accessToken)
}

export function postJson<T>(
  path: string,
  body?: unknown,
  accessToken?: string,
): Promise<T> {
  return requestJson(path, 'POST', body, accessToken)
}

export async function postFile<T>(
  path: string,
  file: File,
  fields: Record<string, string>,
  accessToken?: string,
): Promise<T> {
  const body = new FormData()
  body.append('file', file)
  for (const [name, value] of Object.entries(fields)) {
    body.append(name, value)
  }
  const headers: Record<string, string> = {}
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body,
  })
  const result = await responseJson(response)
  if (!response.ok) {
    throw createApiError(response.status, result)
  }
  return result as T
}

export function patchJson<T>(
  path: string,
  body: unknown,
  accessToken?: string,
): Promise<T> {
  return requestJson(path, 'PATCH', body, accessToken)
}

export function deleteJson<T>(
  path: string,
  accessToken?: string,
): Promise<T> {
  return requestJson(path, 'DELETE', undefined, accessToken)
}
