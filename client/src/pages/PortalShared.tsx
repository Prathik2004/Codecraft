import { useEffect, useRef, type ReactNode } from 'react'
import { getErrorMessage } from '../lib/api-error'
import { AccordionSkeleton, CalendarSkeleton, FormSkeleton, ListSkeleton } from '../components/Skeleton'

export function ActionFeedback({
  error,
  notice,
}: {
  error: string | null
  notice: string | null
}) {
  return (
    <>
      {error && <p className="reference-request-error" role="alert">{error}</p>}
      {notice && <p className="portal-success" role="status">{notice}</p>}
    </>
  )
}

export function QueryFeedback({
  loading,
  error,
  shape = 'list',
}: {
  loading: boolean
  error: unknown
  /** The skeleton mirrors the layout that will replace it. */
  shape?: 'list' | 'accordion' | 'calendar' | 'form' | 'none'
}) {
  if (loading) {
    if (shape === 'none') return null
    if (shape === 'accordion') return <AccordionSkeleton />
    if (shape === 'calendar') return <CalendarSkeleton />
    if (shape === 'form') return <FormSkeleton />
    return <ListSkeleton rows={3} label="Loading this section" />
  }
  if (error) {
    return (
      <p className="reference-request-error" role="alert">
        {getErrorMessage(error, "This section couldn't be loaded. Try again.")}
      </p>
    )
  }
  return null
}

export function Panel({
  title,
  children,
  description,
}: {
  title: string
  children: ReactNode
  description?: string
}) {
  return (
    <section className="portal-panel">
      <header className="portal-panel-header">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="portal-muted portal-empty">{children}</p>
}

export function PortalDialog({
  children,
  onClose,
  labelId,
  variant = 'standard',
}: {
  children: ReactNode
  onClose: () => void
  labelId: string
  variant?: 'standard' | 'wide' | 'secret'
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)

  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useEffect(() => {
    dialogRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <div
      className={`portal-modal-backdrop portal-modal-backdrop--${variant}`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className={`portal-modal portal-modal--${variant}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}
