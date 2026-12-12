import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, defaultHighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { lintGutter, linter } from '@codemirror/lint'
import { Compartment, EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view'
import { Hand, Lock, LockOpen, Play, RotateCcw, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import * as Y from 'yjs'
import { diagnose, languageExtension, problemsFrom, type CodeProblem, type EditorLanguage } from '../components/CodeEditor'
import { htmlDocument, javascriptDocument } from '../lib/code-runner'
import { SandboxFrame } from '../components/SandboxFrame'
import type { LiveRole } from '../store/api'
import { canEdit } from './code-mode'
import type { CodeMode } from './live-types'
import type { SharedCode } from './useLiveRoom'

const OUTPUT_MESSAGE = 'live-code-output'
const LANGUAGES: { value: EditorLanguage; label: string }[] = [
  { value: 'javascript', label: 'JavaScript' },
  { value: 'html', label: 'HTML + CSS' },
  { value: 'python', label: 'Python' },
]

interface Props {
  shared: SharedCode
  role: LiveRole
  mode: CodeMode
  starterCode?: string
  lessonLanguage?: 'javascript' | 'html-css' | 'python'
  runSignal: { by: string; at: number } | null
  onRun: () => void
  onSetMode: (mode: CodeMode) => void
  onRequestControl: () => void
}

function toEditorLanguage(value: unknown): EditorLanguage {
  if (value === 'html-css' || value === 'html' || value === 'css') return 'html'
  if (value === 'python') return 'python'
  return 'javascript'
}

/**
 * The shared code editor. The text lives in a Yjs document, a CRDT: both people can type at the same
 * time and every edit merges without either one overwriting the other. Cursors of the other person
 * are shown live. Pressing Run runs the same code in everyone's own sandboxed frame.
 */
export function SharedCodeEditor({ shared, role, mode, starterCode, lessonLanguage, runSignal, onRun, onSetMode, onRequestControl }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const compartments = useRef({ language: new Compartment(), editable: new Compartment(), lint: new Compartment() })
  const frameRef = useRef<HTMLIFrameElement>(null)
  const meta = shared.doc.getMap('meta')
  const [language, setLanguage] = useState<EditorLanguage>(() => toEditorLanguage(meta.get('language') ?? lessonLanguage))
  const [problems, setProblems] = useState<CodeProblem[]>([])
  const [outputDocument, setOutputDocument] = useState('')
  const [consoleOutput, setConsoleOutput] = useState('Press Run to see what the code does.')
  const [outputError, setOutputError] = useState(false)
  const [lastRunBy, setLastRunBy] = useState<string | null>(null)
  const editable = canEdit(role, mode)
  const isTeacher = role === 'TEACHER'

  // Follow language changes made by the other person.
  useEffect(() => {
    const onChange = () => setLanguage(toEditorLanguage(meta.get('language') ?? lessonLanguage))
    meta.observe(onChange)
    onChange()
    return () => meta.unobserve(onChange)
  }, [lessonLanguage, meta])

  const onRunRef = useRef(onRun)
  const languageRef = useRef(language)
  useEffect(() => {
    onRunRef.current = onRun
    languageRef.current = language
  })

  useEffect(() => {
    if (!host.current) return
    const text = shared.doc.getText('code')
    const undoManager = new Y.UndoManager(text)
    const { language: languageSlot, editable: editableSlot, lint: lintSlot } = compartments.current
    const initialLanguage = toEditorLanguage(meta.get('language') ?? lessonLanguage)
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text.toJSON(),
        extensions: [
          lineNumbers(),
          lintGutter(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorState.tabSize.of(2),
          EditorView.contentAttributes.of({ 'aria-label': 'Shared code editor', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
          keymap.of([
            { key: 'Mod-Enter', preventDefault: true, run: () => { onRunRef.current(); return true } },
            ...yUndoManagerKeymap,
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...completionKeymap,
            indentWithTab,
          ]),
          languageSlot.of(languageExtension(initialLanguage)),
          lintSlot.of(linter((v) => diagnose(v.state, initialLanguage), { delay: 300 })),
          editableSlot.of([EditorState.readOnly.of(!editable), EditorView.editable.of(editable)]),
          yCollab(text, shared.awareness, { undoManager }),
          oneDark,
          EditorView.theme({
            '&': { height: '100%', fontSize: '14px', backgroundColor: 'transparent' },
            '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: '1.7', overflow: 'auto' },
            '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
            '&.cm-focused': { outline: 'none' },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) setProblems(problemsFrom(update.state, languageRef.current))
          }),
        ],
      }),
    })
    view.current = editor
    setProblems(problemsFrom(editor.state, initialLanguage))
    return () => {
      editor.destroy()
      undoManager.destroy()
      view.current = null
    }
    // The editor is rebuilt only for a new shared document; mode and language use compartments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared])

  useEffect(() => {
    const editor = view.current
    if (!editor) return
    editor.dispatch({
      effects: [
        compartments.current.language.reconfigure(languageExtension(language)),
        compartments.current.lint.reconfigure(linter((v) => diagnose(v.state, language), { delay: 300 })),
      ],
    })
  }, [language])

  useEffect(() => {
    view.current?.dispatch({
      effects: compartments.current.editable.reconfigure([EditorState.readOnly.of(!editable), EditorView.editable.of(editable)]),
    })
  }, [editable])

  // Console output from the sandboxed frame.
  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data as { type?: unknown; output?: unknown; error?: unknown } | null
      if (!data || data.type !== OUTPUT_MESSAGE) return
      setConsoleOutput(typeof data.output === 'string' && data.output ? data.output : '(No console output)')
      setOutputError(data.error === true)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  // Someone pressed Run: run the current shared code here too.
  useEffect(() => {
    if (!runSignal) return
    const code = shared.doc.getText('code').toJSON()
    setLastRunBy(runSignal.by)
    if (!code.trim()) {
      setOutputDocument('')
      setConsoleOutput('There is no code to run yet.')
      setOutputError(false)
    } else if (language === 'javascript') {
      setConsoleOutput('Running…')
      setOutputError(false)
      // A fresh document each run, even for the same code, so the frame reloads.
      setOutputDocument(`${javascriptDocument(code, OUTPUT_MESSAGE)}<!-- ${runSignal.at} -->`)
    } else if (language === 'html') {
      setOutputDocument(`${htmlDocument(code)}<!-- ${runSignal.at} -->`)
    } else {
      setOutputDocument('')
      setConsoleOutput('Python can’t run in the browser preview yet. Talk through the output together.')
      setOutputError(false)
    }
  }, [runSignal]) // eslint-disable-line react-hooks/exhaustive-deps

  const changeLanguage = (value: EditorLanguage) => {
    if (!editable) return
    meta.set('language', value)
  }

  const loadStarter = () => {
    if (!starterCode || !editable) return
    const text = shared.doc.getText('code')
    shared.doc.transact(() => {
      text.delete(0, text.length)
      text.insert(0, starterCode)
      meta.set('language', toEditorLanguage(lessonLanguage))
    })
  }

  const modeLabel = mode === 'everyone' ? 'Everyone can type' : mode === 'student' ? 'Only the student types' : 'Only the teacher types'

  return (
    <div className="live-code">
      <div className="live-code-toolbar" role="toolbar" aria-label="Code editor tools">
        <label className="live-visually-hidden" htmlFor="live-code-language">Language</label>
        <select id="live-code-language" value={language} disabled={!editable} onChange={(event) => changeLanguage(event.target.value as EditorLanguage)}>
          {LANGUAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <span className={`live-code-mode${editable ? '' : ' is-locked'}`}>
          {mode === 'everyone' ? <Users size={14} /> : <Lock size={14} />} {modeLabel}
        </span>
        <span className="live-controls-gap" />
        {role === 'STUDENT' && mode !== 'student' && (
          <button type="button" className="live-tool-button" onClick={() => onSetMode('student')} title="Only you can type until you unlock it">
            <Lock size={14} /> My turn to type
          </button>
        )}
        {role === 'STUDENT' && mode !== 'everyone' && (
          <button type="button" className="live-tool-button" onClick={() => onSetMode('everyone')}>
            <LockOpen size={14} /> Let everyone type
          </button>
        )}
        {isTeacher && mode === 'student' && (
          <button type="button" className="live-tool-button" onClick={onRequestControl} title="Ask the student to let you type in their code">
            <Hand size={14} /> Request control
          </button>
        )}
        {isTeacher && mode !== 'everyone' && (
          <button type="button" className="live-tool-button" onClick={() => onSetMode('everyone')}>
            <LockOpen size={14} /> Let everyone type
          </button>
        )}
        {isTeacher && mode === 'everyone' && (
          <button type="button" className="live-tool-button" onClick={() => onSetMode('student')} title="The student types; you watch">
            <Lock size={14} /> Student’s turn
          </button>
        )}
        {starterCode && editable && (
          <button type="button" className="live-tool-button" onClick={loadStarter} title="Replace the code with the lesson’s starter code">
            <RotateCcw size={14} /> Starter code
          </button>
        )}
        {role !== 'OBSERVER' && (
          <button type="button" className="live-button live-button-small" onClick={onRun} title="Run for everyone (Ctrl/⌘ + Enter)">
            <Play size={14} /> Run
          </button>
        )}
      </div>
      <div className="live-code-body">
        <div ref={host} className="live-code-editor" />
        <section className="live-code-output" aria-label="Output" aria-live="polite">
          <header>
            <span>Output{lastRunBy ? ` · run by ${lastRunBy}` : ''}</span>
          </header>
          {outputDocument && language === 'html' ? (
            <SandboxFrame ref={frameRef} title="Code preview" document={outputDocument} />
          ) : (
            <>
              {outputDocument && <SandboxFrame ref={frameRef} title="Code runner" document={outputDocument} className="live-visually-hidden" />}
              <pre className={outputError ? 'is-error' : ''}>{consoleOutput}</pre>
            </>
          )}
        </section>
      </div>
      <footer className={`live-code-status${problems.length ? ' has-errors' : ''}`}>
        {problems.length ? `Line ${problems[0].line}: ${problems[0].message}${problems.length > 1 ? ` (+${problems.length - 1} more)` : ''}` : '✓ No errors found · Ctrl/⌘ + Enter runs for everyone'}
      </footer>
    </div>
  )
}
