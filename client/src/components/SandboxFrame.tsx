import { useCallback, useEffect, useRef, type Ref } from 'react'

interface Props {
  /** The full HTML document to run, for example a student's page or a JavaScript harness. */
  document: string
  title: string
  className?: string
  ref?: Ref<HTMLIFrameElement>
}

/**
 * Runs untrusted HTML and JavaScript (student code) away from the portal.
 *
 * The frame loads /code-runner.html with sandbox="allow-scripts" and no allow-same-origin, so the
 * code runs in an opaque origin: it cannot read the portal's tokens, cookies, storage or DOM, and
 * that page's own policy blocks all network access. The document is handed over by postMessage
 * once the runner says it is ready. Use this instead of an srcdoc iframe, because srcdoc frames
 * inherit the portal's strict Content-Security-Policy, which blocks inline scripts.
 */
export function SandboxFrame({ document: html, title, className, ref }: Props) {
  const frame = useRef<HTMLIFrameElement | null>(null)

  const setFrame = useCallback(
    (element: HTMLIFrameElement | null) => {
      frame.current = element
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    },
    [ref],
  )

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      const target = frame.current?.contentWindow
      if (!target || event.source !== target) return
      const data = event.data as { type?: unknown } | null
      if (data?.type !== 'course-class-runner-ready') return
      // The runner has an opaque origin, so '*' is the only target origin that reaches it. The
      // document is the student's own code, not a secret.
      target.postMessage({ type: 'course-class-run', document: html }, '*')
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [html])

  return (
    <iframe
      key={html}
      ref={setFrame}
      src="/code-runner.html"
      sandbox="allow-scripts"
      title={title}
      className={className}
    />
  )
}
