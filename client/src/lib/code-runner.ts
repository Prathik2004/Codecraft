/**
 * Builds the page a student's code runs in. It is loaded into an iframe with `sandbox="allow-scripts"`
 * and a strict Content-Security-Policy, so the code cannot reach the network, the parent page or
 * the user's session. JavaScript console output is posted back to the parent page.
 */
function escapeScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script')
}

export function javascriptDocument(code: string, messageType = 'course-class-output'): string {
  const safeCode = escapeScript(code)
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'"></head><body><script>
const send = (output, error) => parent.postMessage({ type: '${messageType}', output, error }, '*');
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

export function htmlDocument(code: string): string {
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

