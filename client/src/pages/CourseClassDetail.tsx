import { useEffect, useRef, useState } from 'react'
import { CodeEditor, type CodeProblem, type EditorLanguage } from '../components/CodeEditor'
import { asArray, valueText, type ApiObject } from './portal-utils'

interface Props {
  courseTitle: string
  lesson: ApiObject
  classNumber: number
  onBack: () => void
}

function escapeScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script')
}

function javascriptDocument(code: string): string {
  const safeCode = escapeScript(code)
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'"></head><body><script>
const send = (output, error) => parent.postMessage({ type: 'course-class-output', output, error }, '*');
const lines = [];
const format = value => {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
};
console.log = (...values) => lines.push(values.map(format).join(' '));
console.error = (...values) => lines.push(values.map(format).join(' '));
try {
${safeCode}
  send(lines.join('\\n'), false);
} catch (error) {
  send(lines.join('\\n') + (lines.length ? '\\n' : '') + String(error), true);
}
</script></body></html>`
}

function htmlDocument(code: string): string {
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'">`
  const safeCode = escapeScript(code)
  if (/<head\b[^>]*>/i.test(safeCode)) {
    return safeCode.replace(/<head\b[^>]*>/i, (head) => `${head}${policy}`)
  }
  if (/<html\b[^>]*>/i.test(safeCode)) {
    return safeCode.replace(/<html\b[^>]*>/i, (html) => `${html}<head>${policy}</head>`)
  }
  return `<!doctype html><html><head>${policy}</head><body>${safeCode}</body></html>`
}

export function CourseClassDetail({ courseTitle, lesson, classNumber, onBack }: Props) {
  const lessonId = valueText(lesson.id, valueText(lesson._id, 'class'))
  const starterCode = valueText(lesson.starterCode, '')
  const language = valueText(lesson.codingLanguage, '')
  const isJavaScript = language.toLowerCase() === 'javascript'
  const isHtml = ['html-css', 'html', 'css'].includes(language.toLowerCase())
  const resources = asArray(lesson.resources)
  const slides = resources.filter((resource) => ['PDF', 'PPT', 'DOCUMENT'].includes(valueText(resource.type).toUpperCase()))
  const expectedImageUrl = valueText(lesson.expectedImageUrl, '')
  const expectedResult = valueText(lesson.expectedResult, '')
  const editorLanguage: EditorLanguage = isJavaScript ? 'javascript' : isHtml ? (language.toLowerCase() === 'css' ? 'css' : 'html') : language.toLowerCase() === 'python' ? 'python' : 'text'
  const [code, setCode] = useState(starterCode)
  const [problems, setProblems] = useState<CodeProblem[]>([])
  const [outputDocument, setOutputDocument] = useState('')
  const [consoleOutput, setConsoleOutput] = useState('Console output appears here after you press Run.')
  const [outputError, setOutputError] = useState(false)
  const [verdict, setVerdict] = useState('Press Run to see your output.')
  const frameRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== frameRef.current?.contentWindow) return
      if (typeof event.data !== 'object' || event.data === null) return
      const data = event.data as { type?: unknown; output?: unknown; error?: unknown }
      if (data.type !== 'course-class-output') return
      const output = typeof data.output === 'string' ? data.output : ''
      setConsoleOutput(output || '(No console output)')
      setOutputError(data.error === true)
      if (data.error === true) {
        setVerdict('There is an error in the code. Review it and run again.')
      } else if (expectedResult && output.trim() === expectedResult.trim()) {
        setVerdict('Output matches the expected result.')
      } else if (expectedResult) {
        setVerdict('Compare your output with the expected result.')
      } else {
        setVerdict('Compare your output with the desired result.')
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [expectedResult])

  const runCode = () => {
    if (!code.trim()) {
      setVerdict('Write some code first, then press Run.')
      return
    }
    if (problems.length) {
      setOutputError(true)
      setVerdict(`Fix ${problems.length} error${problems.length === 1 ? '' : 's'} first (line ${problems[0].line}: ${problems[0].message})`)
      return
    }
    if (isJavaScript) {
      setConsoleOutput('Running…')
      setOutputError(false)
      setVerdict('Running your code…')
      setOutputDocument(javascriptDocument(code))
    } else if (isHtml) {
      setOutputDocument(htmlDocument(code))
      setVerdict('Preview updated. Compare it with the desired result.')
    } else {
      setConsoleOutput('Python code cannot be run in this browser preview.')
      setVerdict('Python execution is not available in the browser preview.')
    }
  }

  return (
    <section className="portal-class-detail">
      <button type="button" className="portal-button-secondary portal-class-back" onClick={onBack}>← Back to classes</button>
      <p className="portal-class-meta">{courseTitle} · Class {classNumber}</p>
      <article className="portal-class-instruction">
        <span className="portal-class-step">// 1 · homework instruction</span>
        <h3>{valueText(lesson.title, `Class ${classNumber}`)}</h3>
        <p>{valueText(lesson.homeworkInstruction, 'No homework instruction yet.')}</p>
        {slides.map((slide, index) => (
          <a
            className="portal-class-download"
            href={valueText(slide.url, '#')}
            download={valueText(slide.originalName, valueText(slide.title, 'slides'))}
            target="_blank"
            rel="noreferrer"
            key={valueText(slide.id, valueText(slide._id, String(index)))}
          >
            ↓ Download slides · {valueText(slide.title, valueText(slide.originalName, 'Class slides'))}
          </a>
        ))}
      </article>

      <section className="portal-class-editor" aria-label="Coding space">
        <header>
          <span className="portal-class-step">// 2 · coding space · {isJavaScript ? 'JavaScript' : isHtml ? 'HTML + CSS' : language || 'Code'}</span>
          <div>
            <button type="button" className="portal-button-secondary" onClick={() => {
              setCode(starterCode)
              setOutputDocument('')
              setConsoleOutput('Console output appears here after you press Run.')
              setVerdict('Press Run to see your output.')
              setOutputError(false)
            }}>Reset</button>
            <button type="button" className="portal-class-run" onClick={runCode}>▶ Run</button>
          </div>
        </header>
        <CodeEditor value={code} language={editorLanguage} onChange={setCode} onProblems={setProblems} onRun={runCode} />
        <footer className={problems.length ? 'portal-code-status portal-code-status--error' : 'portal-code-status'} aria-live="polite">
          {problems.length ? (
            <ul>
              {problems.slice(0, 5).map((problem, index) => (
                <li key={`${problem.line}-${index}`}>Line {problem.line}: {problem.message}</li>
              ))}
              {problems.length > 5 && <li>…and {problems.length - 5} more</li>}
            </ul>
          ) : (
            <span>✓ No errors found · Ctrl/⌘ + Enter to run</span>
          )}
        </footer>
      </section>

      <div className="portal-class-results">
        <section className="portal-class-result-card">
          <span className="portal-class-step">// 3 · output</span>
          {outputDocument ? (
            <iframe
              ref={frameRef}
              title="Code output preview"
              sandbox="allow-scripts"
              srcDoc={outputDocument}
            />
          ) : isJavaScript ? (
            <>
              <span className="portal-class-console-label">Console</span>
              <pre className={outputError ? 'portal-class-console portal-class-console--error' : 'portal-class-console'}>{consoleOutput}</pre>
            </>
          ) : (
            <p className="portal-muted">Run your code to see the output here.</p>
          )}
          <p className="portal-class-verdict">{verdict}</p>
        </section>
        <section className="portal-class-result-card">
          <span className="portal-class-step">// 4 · desired result</span>
          {expectedImageUrl && <img src={expectedImageUrl} alt={`Expected result for ${valueText(lesson.title, 'class')}`} />}
          <pre>{expectedImageUrl && !expectedResult ? 'Match your result to the photo above.' : expectedResult || 'No written description.'}</pre>
        </section>
      </div>

      {resources.filter((resource) => !slides.includes(resource)).map((resource, index) => (
        <a className="portal-class-resource" href={valueText(resource.url, '#')} target="_blank" rel="noreferrer" key={`${lessonId}-${index}`}>
          {valueText(resource.title, 'Course resource')} · {valueText(resource.type)}
        </a>
      ))}
    </section>
  )
}
