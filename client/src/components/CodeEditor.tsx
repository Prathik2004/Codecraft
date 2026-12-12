import { useEffect, useRef } from 'react'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle, foldGutter, foldKeymap, syntaxTree } from '@codemirror/language'
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { lintGutter, linter, type Diagnostic } from '@codemirror/lint'
import { javascript } from '@codemirror/lang-javascript'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { python } from '@codemirror/lang-python'
import { oneDark } from '@codemirror/theme-one-dark'



export type EditorLanguage = 'javascript' | 'html' | 'css' | 'python' | 'text'

export interface CodeProblem {
  line: number
  message: string
}

export function languageExtension(language: EditorLanguage): Extension {
  switch (language) {
    case 'javascript': return javascript()
    case 'html': return html()
    case 'css': return css()
    case 'python': return python()
    default: return []
  }
}

/** Plain-language message for the browser's own JavaScript syntax error, if one can be produced. */
function javascriptMessage(code: string): string | null {
  try {
    // Compiled but never called: this only asks the engine to parse the code.
    new Function(code)
    return null
  } catch (error) {
    return error instanceof SyntaxError ? error.message : null
  }
}

/** Find syntax problems using the language parser (and the JS engine for JavaScript). */
export function diagnose(state: EditorState, language: EditorLanguage): Diagnostic[] {
  const doc = state.doc
  if (!doc.length || language === 'text') return []
  const code = doc.toString()
  const diagnostics: Diagnostic[] = []
  const engineMessage = language === 'javascript' ? javascriptMessage(code) : null

  syntaxTree(state).iterate({
    enter(node) {
      if (!node.type.isError) return
      const from = Math.min(node.from, doc.length)
      const to = Math.max(Math.min(node.to, doc.length), Math.min(from + 1, doc.length))
      const near = doc.sliceString(from, Math.min(to, from + 20)).trim()
      diagnostics.push({
        from,
        to: to > from ? to : from,
        severity: 'error',
        message: near && from < doc.length
          ? `Syntax error near "${near.split('\n')[0]}". Check brackets, quotes and punctuation.`
          : 'The code ends too early. A bracket, quote or block is not closed.',
      })
    },
  })

  // The engine found an error the parser tolerated (e.g. invalid regex or duplicate declaration). The wrapper can distort messages for unclosed blocks, so it is only a fallback.
  if (engineMessage && !diagnostics.length) {
    const last = doc.line(doc.lines)
    diagnostics.push({ from: last.from, to: Math.max(last.to, last.from), severity: 'error', message: engineMessage })
  }

  if (language === 'html') diagnostics.push(...htmlProblems(code, state))
  const seen = new Set<string>()
  return diagnostics.filter((d) => {
    const key = `${doc.lineAt(d.from).number}|${d.message}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 50)
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])

/** Catch the mistakes beginners make most: unclosed / mismatched HTML tags. */
function htmlProblems(code: string, state: EditorState): Diagnostic[] {
  const problems: Diagnostic[] = []
  const stack: { name: string; from: number; to: number }[] = []
  const stripped = code.replace(/<!--[\s\S]*?-->/g, (match) => ' '.repeat(match.length))
  const tag = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g
  const rawBlocks = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
  const masked = stripped.replace(rawBlocks, (match, name: string) => {
    const open = match.indexOf('>') + 1
    const close = match.toLowerCase().lastIndexOf(`</${name.toLowerCase()}`)
    return match.slice(0, open) + ' '.repeat(Math.max(close - open, 0)) + match.slice(close)
  })
  let found: RegExpExecArray | null
  while ((found = tag.exec(masked)) !== null) {
    const name = found[1].toLowerCase()
    const from = found.index
    const to = from + found[0].length
    if (found[0].startsWith('</')) {
      const index = stack.map((entry) => entry.name).lastIndexOf(name)
      if (index === -1) {
        problems.push({ from, to, severity: 'error', message: `Closing tag </${name}> has no matching opening tag.` })
      } else {
        for (const unclosed of stack.splice(index + 1)) {
          problems.push({ from: unclosed.from, to: unclosed.to, severity: 'error', message: `<${unclosed.name}> is never closed.` })
        }
        stack.pop()
      }
    } else if (!VOID_TAGS.has(name) && found[2] !== '/') {
      stack.push({ name, from, to })
    }
  }
  for (const unclosed of stack) {
    if (['p', 'li', 'td', 'th', 'tr', 'html', 'body', 'head'].includes(unclosed.name)) continue
    problems.push({ from: unclosed.from, to: unclosed.to, severity: 'error', message: `<${unclosed.name}> is never closed.` })
  }
  const length = state.doc.length
  return problems.map((p) => ({ ...p, from: Math.min(p.from, length), to: Math.min(p.to, length) }))
}

export function problemsFrom(state: EditorState, language: EditorLanguage): CodeProblem[] {
  return diagnose(state, language).map((d) => ({ line: state.doc.lineAt(d.from).number, message: d.message }))
}

interface Props {
  value: string
  language: EditorLanguage
  onChange: (value: string) => void
  onProblems?: (problems: CodeProblem[]) => void
  onRun?: () => void
  minHeight?: number
}

export function CodeEditor({ value, language, onChange, onProblems, onRun, minHeight = 260 }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const callbacks = useRef({ onChange, onProblems, onRun })

  useEffect(() => {
    callbacks.current = { onChange, onProblems, onRun }
  })

  useEffect(() => {
    if (!host.current) return
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        lintGutter(),
        foldGutter(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        EditorState.tabSize.of(2),
        EditorView.contentAttributes.of({ 'aria-label': 'Code editor', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
        keymap.of([
          { key: 'Mod-Enter', preventDefault: true, run: () => { callbacks.current.onRun?.(); return true } },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        languageExtension(language),
        linter((v) => diagnose(v.state, language), { delay: 250 }),
        oneDark,
        EditorView.theme({
          '&': { minHeight: `${minHeight}px`, maxHeight: '560px', fontSize: '14px', backgroundColor: 'transparent' },
          '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: '1.7', overflow: 'auto' },
          '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
          '&.cm-focused': { outline: '2px solid rgba(45, 212, 191, 0.6)', outlineOffset: '-2px' },
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          callbacks.current.onChange(update.state.doc.toString())
          callbacks.current.onProblems?.(problemsFrom(update.state, language))
        }),
      ],
    })
    const editor = new EditorView({ state, parent: host.current })
    view.current = editor
    callbacks.current.onProblems?.(problemsFrom(editor.state, language))
    return () => {
      editor.destroy()
      view.current = null
    }
    // The editor is rebuilt only when the language or height changes; text flows in via the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, minHeight])

  // Apply external value changes (e.g. the Reset button) without losing the cursor on normal typing.
  useEffect(() => {
    const editor = view.current
    if (!editor) return
    const current = editor.state.doc.toString()
    if (current !== value) {
      editor.dispatch({ changes: { from: 0, to: current.length, insert: value } })
    }
  }, [value])

  return <div ref={host} className="portal-code-editor" />
}
