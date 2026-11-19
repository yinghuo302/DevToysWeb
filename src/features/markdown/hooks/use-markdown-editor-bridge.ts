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

/** Messages sent to the iframe are tagged so the sub-site can reject strays. */
const TO_CHILD = 'devtoys-markdown'
const FROM_CHILD = 'markdown-live'

type ChildMessage = {
  source?: string
  type?: string
  value?: string
  message?: string
  requestId?: string
}

/**
 * Bridges the MarkdownWorkspace to the MarkdownLive iframe.
 *
 * The editor itself lives in an independent static sub-site (ADR 0008) because
 * frame.js mutates window.$ / window.editor / document.body globally. All text
 * and theme sync goes through postMessage; the React side only caches the last
 * Markdown text for the copy button and the shell's clear action.
 */
export const useMarkdownEditorBridge = (initialMarkdown: string) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const { resolvedTheme } = useTheme()
  const [ready, setReady] = useState(false)
  const [markdown, setMarkdown] = useState(initialMarkdown)
  const [error, setError] = useState('')
  const seededRef = useRef(false)
  const pingRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    win.postMessage({ source: TO_CHILD, type, ...payload }, window.location.origin)
  }, [])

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
          if (typeof data.value === 'string') setMarkdown(data.value)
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
    if (ready) return
    send('ping')
    pingRef.current = setInterval(() => send('ping'), 400)
    return () => {
      if (pingRef.current) clearInterval(pingRef.current)
      pingRef.current = null
    }
  }, [ready, send])

  // Seed the editor once, after the iframe reports ready. We deliberately do
  // NOT push later `markdown` changes back into the child: that would overwrite
  // what the user is typing inside the live editor.
  useEffect(() => {
    if (!ready || seededRef.current) return
    seededRef.current = true
    send('setMarkdown', { value: initialMarkdown })
  }, [ready, initialMarkdown, send])

  // Keep the embedded editor in sync with the site theme.
  useEffect(() => {
    if (!ready) return
    send('setTheme', { value: resolvedTheme === 'dark' ? 'dark' : 'light' })
  }, [ready, resolvedTheme, send])

  const clear = useCallback(() => {
    setMarkdown('')
    send('clear')
  }, [send])

  const setSourceMode = useCallback((on: boolean) => send('setSourceMode', { value: on }), [send])
  const requestMarkdown = useCallback(() => send('getMarkdown'), [send])

  return {
    iframeRef,
    ready,
    markdown,
    error,
    clear,
    setSourceMode,
    requestMarkdown,
  }
}
