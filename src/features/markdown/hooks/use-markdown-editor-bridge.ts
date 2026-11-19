'use client'

import { useTheme } from 'next-themes'
import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Static sub-site entry, served verbatim from public/ by the static export.
 * Use the explicit index.html so it works in BOTH `next dev` (where directory
 * index resolution for public/ sub-sites returns 404/500) and the static export
 * served by Nginx (where /markdown-editor/index.html is served normally).
 */
export const MARKDOWN_EDITOR_URL = '/markdown-editor/index.html'
const STORAGE_KEY = 'devtoys:markdown-live:content'

/** Messages sent to the iframe are tagged so the sub-site can reject strays. */
const TO_CHILD = 'devtoys-markdown'
const FROM_CHILD = 'markdown-live'

type ChildMessage = {
  source?: string
  type?: string
  value?: string
  message?: string
}

/** Read the persisted document, falling back to the supplied default. */
const loadStoredMarkdown = (fallback: string) => {
  if (typeof window === 'undefined') return fallback
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return stored === null ? fallback : stored
  } catch {
    return fallback
  }
}

/**
 * Bridges the MarkdownWorkspace to the MarkdownLive iframe.
 *
 * The editor itself lives in an independent static sub-site (ADR 0008) because
 * frame.js mutates window.$ / window.editor / document.body globally. All text
 * and theme sync goes through postMessage; the React side caches the last
 * Markdown text for the copy button, persists it to localStorage, and forwards
 * the shell's clear/source-mode actions.
 */
export const useMarkdownEditorBridge = (initialMarkdown: string) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const { resolvedTheme } = useTheme()
  const [ready, setReady] = useState(false)
  const [markdown, setMarkdown] = useState(initialMarkdown)
  const [error, setError] = useState('')
  const [sourceMode, setSourceModeState] = useState(false)
  const seededRef = useRef(false)
  const pingRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pingAttemptsRef = useRef(0)
  const seedValueRef = useRef(initialMarkdown)

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    win.postMessage({ source: TO_CHILD, type, ...payload }, window.location.origin)
  }, [])

  /** Re-handshake when the iframe document (re)loads, e.g. dev HMR or a remount. */
  const handleIframeLoad = useCallback(() => {
    pingAttemptsRef.current = 0
    seededRef.current = false
    seedValueRef.current = loadStoredMarkdown(initialMarkdown)
    setError('')
    setReady(false)
  }, [initialMarkdown])

  useEffect(() => {
    const onMessage = (event: MessageEvent<ChildMessage>) => {
      const data = event.data
      if (!data || data.source !== FROM_CHILD) return
      // Only accept messages from our own iframe, never from another frame.
      if (event.source !== iframeRef.current?.contentWindow) return
      switch (data.type) {
        case 'ready':
          setReady(true)
          break
        case 'markdown-change':
        case 'markdown':
          if (typeof data.value === 'string') {
            setMarkdown(data.value)
            try {
              window.localStorage.setItem(STORAGE_KEY, data.value)
            } catch {
              // Storage can be unavailable (private mode / quota); editing still works.
            }
          }
          break
        case 'source-mode':
          setSourceModeState(!!data.value)
          break
        case 'error':
          setError(data.message ?? 'Markdown editor failed to start')
          break
        default:
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  // The child posts `ready` once when it mounts. In `next dev` the iframe can
  // finish mounting before React attaches this listener (StrictMode remounts),
  // so a one-shot handshake leaves the UI stuck on "Loading editor…" after a
  // refresh. Ask the child for its state repeatedly until it answers, then stop.
  useEffect(() => {
    if (ready || error) return
    const ping = () => {
      // Bound the handshake: a broken iframe must not be pinged forever.
      if (pingAttemptsRef.current >= 25 || document.visibilityState !== 'visible') return
      pingAttemptsRef.current += 1
      send('ping')
    }
    ping()
    pingRef.current = setInterval(ping, 400)
    return () => {
      if (pingRef.current) clearInterval(pingRef.current)
      pingRef.current = null
    }
  }, [ready, error, send])

  // Seed the editor once, after the iframe reports ready. We deliberately do
  // NOT push later `markdown` changes back into the child: that would overwrite
  // what the user is typing inside the live editor.
  useEffect(() => {
    if (!ready || seededRef.current) return
    seededRef.current = true
    const seed = loadStoredMarkdown(initialMarkdown)
    seedValueRef.current = seed
    setMarkdown(seed)
    send('setMarkdown', { value: seed })
  }, [ready, initialMarkdown, send])

  // Keep the embedded editor in sync with the site theme.
  useEffect(() => {
    if (!ready) return
    send('setTheme', { value: resolvedTheme === 'dark' ? 'dark' : 'light' })
  }, [ready, resolvedTheme, send])

  const clear = useCallback(() => {
    setMarkdown('')
    try {
      window.localStorage.setItem(STORAGE_KEY, '')
    } catch {
      // ignore storage failures
    }
    send('clear')
  }, [send])

  const toggleSourceMode = useCallback(() => send('toggleSourceMode'), [send])

  return {
    iframeRef,
    handleIframeLoad,
    ready,
    markdown,
    error,
    sourceMode,
    clear,
    toggleSourceMode,
  }
}
