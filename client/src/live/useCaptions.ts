import { useEffect, useRef } from 'react'

interface SpeechRecognitionResultLike {
  isFinal: boolean
  0: { transcript: string }
}

interface SpeechRecognitionLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> }) => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
  start: () => void
  stop: () => void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

function recognitionConstructor(): SpeechRecognitionConstructor | null {
  const scope = window as unknown as { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

export function captionsSupported() {
  return recognitionConstructor() !== null
}

/**
 * Live captions from the browser's built-in speech recognition (free; in Chrome the audio is
 * processed by the browser vendor's speech service). Each person transcribes their own microphone
 * and shares the text, so captions work even when the other person's browser can't transcribe.
 */
export function useCaptions(active: boolean, micOn: boolean, onText: (text: string, final: boolean) => void) {
  const onTextRef = useRef(onText)
  useEffect(() => {
    onTextRef.current = onText
  })

  useEffect(() => {
    const Recognition = recognitionConstructor()
    if (!active || !micOn || !Recognition) return
    let stopped = false
    const recognition = new Recognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = navigator.language || 'en-US'
    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const text = result[0].transcript.trim()
        if (text) onTextRef.current(text, result.isFinal)
      }
    }
    // Recognition stops by itself after silence; keep it running while captions are on.
    recognition.onend = () => {
      if (!stopped) {
        try {
          recognition.start()
        } catch {
          // Already starting.
        }
      }
    }
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') stopped = true
    }
    try {
      recognition.start()
    } catch {
      // Ignore: another recognition session is still closing.
    }
    return () => {
      stopped = true
      recognition.onend = null
      recognition.stop()
    }
  }, [active, micOn])
}
