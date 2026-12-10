import { FileText, ImageIcon, UploadCloud, X } from 'lucide-react'
import { useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react'

const DEFAULT_MAX_BYTES = 25 * 1024 * 1024

interface Props {
  /** Form field name, so the surrounding <form> still reads the file with FormData. */
  name: string
  label: string
  /** Same syntax as <input accept>: extensions (".pdf") and MIME types ("image/png", "image/*"). */
  accept: string
  /** Plain-language name of what is allowed, used in the hint and in error messages. */
  typeLabel: string
  maxBytes?: number
  icon?: 'file' | 'image'
}

function matchesAccept(file: File, accept: string): boolean {
  const name = file.name.toLowerCase()
  const type = file.type.toLowerCase()
  return accept
    .split(',')
    .map((rule) => rule.trim().toLowerCase())
    .filter(Boolean)
    .some((rule) =>
      rule.startsWith('.')
        ? name.endsWith(rule)
        : rule.endsWith('/*')
          ? type.startsWith(rule.slice(0, -1))
          : type === rule,
    )
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}

/**
 * A drop area that also opens the device's file picker on click. The real file input sits
 * invisibly over the whole area, so it keeps native keyboard and screen-reader behaviour and
 * works inside an ordinary <form>.
 */
export function FileDropzone({
  name,
  label,
  accept,
  typeLabel,
  maxBytes = DEFAULT_MAX_BYTES,
  icon = 'file',
}: Props) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const Icon = icon === 'image' ? ImageIcon : FileText

  const problemWith = (candidate: File): string | null => {
    if (!matchesAccept(candidate, accept)) return `That file type isn't supported. Choose a ${typeLabel}.`
    if (candidate.size > maxBytes) return `That file is too large. The limit is ${formatSize(maxBytes)}.`
    return null
  }

  const clear = () => {
    if (inputRef.current) inputRef.current.value = ''
    setFile(null)
    setError(null)
  }

  // Covers both the picker and a programmatic reset (the form clears the input after saving
  // and dispatches a change event so this display follows).
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null
    if (!picked) {
      setFile(null)
      return
    }
    const problem = problemWith(picked)
    if (problem) {
      event.target.value = ''
      setFile(null)
      setError(problem)
      return
    }
    setFile(picked)
    setError(null)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    const dropped = [...event.dataTransfer.files]
    if (dropped.length === 0) return
    if (dropped.length > 1) {
      setError('Drop one file at a time.')
      return
    }
    const problem = problemWith(dropped[0])
    if (problem) {
      setError(problem)
      return
    }
    // Hand the dropped file to the real input so the form submits it like any picked file.
    const transfer = new DataTransfer()
    transfer.items.add(dropped[0])
    if (inputRef.current) inputRef.current.files = transfer.files
    setFile(dropped[0])
    setError(null)
  }

  return (
    <div className="portal-dropzone-field">
      <span className="portal-dropzone-label" id={`${id}-label`}>{label}</span>
      <div
        className={`portal-dropzone${dragging ? ' is-dragging' : ''}${file ? ' has-file' : ''}`}
        onDragEnter={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(event) => {
          // Moving between the area's own children also fires dragleave; ignore those.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={onDrop}
      >
        <input
          ref={inputRef}
          className="portal-dropzone-input"
          type="file"
          name={name}
          accept={accept}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          onChange={onChange}
        />
        {file ? (
          <div className="portal-dropzone-body">
            <span className="portal-dropzone-icon" aria-hidden="true"><Icon size={20} /></span>
            <span className="portal-dropzone-copy">
              <strong>{file.name}</strong>
              <span id={`${id}-hint`}>{formatSize(file.size)} · uploaded when you save this class</span>
            </span>
            <button
              type="button"
              className="portal-dropzone-remove"
              aria-label={`Remove ${file.name}`}
              onClick={clear}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="portal-dropzone-body">
            <span className="portal-dropzone-icon" aria-hidden="true"><UploadCloud size={22} /></span>
            <span className="portal-dropzone-copy">
              <strong>
                <span className="portal-dropzone-drag">Drag and drop, or click to browse</span>
                <span className="portal-dropzone-tap">Tap to choose a file</span>
              </strong>
              <span id={`${id}-hint`}>{typeLabel} · up to {formatSize(maxBytes)}</span>
            </span>
          </div>
        )}
      </div>
      <p className="portal-dropzone-error" role="alert" hidden={!error}>{error}</p>
    </div>
  )
}
