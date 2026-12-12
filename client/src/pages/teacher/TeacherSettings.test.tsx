import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GmailStatus } from '../../store/api'

const status = vi.fn<() => { data?: GmailStatus; isLoading: boolean; error?: unknown }>()
const connect = vi.fn()
const disconnect = vi.fn()

vi.mock('../../store/api', () => ({
  useGetGmailStatusQuery: () => status(),
  useConnectGmailMutation: () => [connect, { isLoading: false }],
  useDisconnectGmailMutation: () => [disconnect, { isLoading: false }],
}))

const { TeacherSettings, GmailReconnectBanner } = await import('./TeacherSettings')

const notConnected: GmailStatus = { available: true, status: 'NOT_CONNECTED', bounceTracking: false }

describe('TeacherSettings', () => {
  beforeEach(() => {
    status.mockReset()
    connect.mockReset()
    disconnect.mockReset()
  })

  it('offers to connect the Gmail account matching the login email', async () => {
    status.mockReturnValue({ data: notConnected, isLoading: false })
    connect.mockReturnValue({ unwrap: () => Promise.resolve({ url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' }) })
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })

    render(<TeacherSettings accessToken="t" email="rao@gmail.com" />)
    expect(screen.getByText('rao@gmail.com')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Connect Gmail' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?x=1'))
    vi.unstubAllGlobals()
  })

  it('shows the connected address and lets the teacher disconnect', async () => {
    status.mockReturnValue({
      data: { available: true, status: 'ACTIVE', address: 'rao@gmail.com', bounceTracking: false },
      isLoading: false,
    })
    disconnect.mockReturnValue({ unwrap: () => Promise.resolve({ success: true }) })
    render(<TeacherSettings accessToken="t" email="rao@gmail.com" />)
    expect(screen.getByText('Parent emails are sent from rao@gmail.com.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect Gmail' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Gmail' }))
    expect(await screen.findByText(/Gmail disconnected/)).toBeInTheDocument()
  })

  it('explains an account mismatch after Google sends the teacher back', () => {
    status.mockReturnValue({ data: notConnected, isLoading: false })
    render(<TeacherSettings accessToken="t" email="rao@gmail.com" gmailResult="mismatch" />)
    expect(screen.getByRole('alert')).toHaveTextContent("isn't the one you sign in to Codecraft with")
  })

  it('hides the button when the server has no Google OAuth client', () => {
    status.mockReturnValue({ data: { ...notConnected, available: false }, isLoading: false })
    render(<TeacherSettings accessToken="t" email="rao@gmail.com" />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('GmailReconnectBanner', () => {
  it('appears only when the stored Gmail access stopped working', () => {
    status.mockReturnValue({ data: notConnected, isLoading: false })
    const { rerender } = render(<GmailReconnectBanner accessToken="t" onOpenSettings={() => undefined} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    status.mockReturnValue({
      data: { available: true, status: 'NEEDS_RECONNECT', address: 'rao@gmail.com', bounceTracking: false },
      isLoading: false,
    })
    const open = vi.fn()
    rerender(<GmailReconnectBanner accessToken="t" onOpenSettings={open} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Reconnect your Gmail')
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))
    expect(open).toHaveBeenCalled()
  })
})
