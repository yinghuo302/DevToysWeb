// biome-ignore-all lint/security/noSecrets: These are user-facing translations, not secrets.
'use client'

import { Code2, RotateCcw } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { PaneHeader } from '@/components/workspace-panes'
import { WorkspaceShell } from '@/components/workspace-shell'
import { useCopy } from '@/hooks/use-copy'
import { useTranslate } from '@/hooks/use-translate'
import type { WorkspaceProps } from '@/workspaces/types'
import { MARKDOWN_EDITOR_URL, useMarkdownEditorBridge } from '../hooks/use-markdown-editor-bridge'

/**
 * Markdown tool: hosts the MarkdownLive live-preview editor as an isolated static
 * sub-site inside an iframe (ADR 0008). frame.js owns all parsing/rendering and
 * mutates globals, so keeping it in a separate document is intentional.
 */
export const MarkdownWorkspace = ({ tool }: WorkspaceProps) => {
  const t = useTranslate()
  const { copied, copy } = useCopy()
  const initial = '# 未命名文档'
  const editor = useMarkdownEditorBridge(initial)

  // The editor fills the viewport; the global site footer would push it into a
  // scrollbar, so mark the document and let globals.css hide the footer here.
  useEffect(() => {
    document.documentElement.dataset.markdownEditorPage = 'true'
    return () => {
      delete document.documentElement.dataset.markdownEditorPage
    }
  }, [])

  return (
    <WorkspaceShell tool={tool} onClear={editor.clear} hideGuide={true}>
      <Card className="overflow-hidden border-border/70">
        <CardContent className="flex h-[calc(100dvh-13rem)] min-h-[560px] flex-col p-0">
          <PaneHeader
            title={t('ライブエディタ', 'Live editor', '实时编辑器')}
            actions={
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!editor.markdown}
                  onClick={() => void copy(editor.markdown)}
                >
                  {copied ? t('コピー済み', 'Copied', '已复制') : t('コピー', 'Copy', '复制')}
                </Button>
                <Button variant="ghost" size="sm" onClick={editor.clear}>
                  <RotateCcw className="size-4" />
                  {t('クリア', 'Clear', '清空')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-pressed={editor.sourceMode}
                  onClick={editor.toggleSourceMode}
                >
                  <Code2 className="size-4" />
                  {editor.sourceMode
                    ? t('プレビューに戻る', 'Back to preview', '返回预览')
                    : t('ソース', 'Source', '源码模式')}
                </Button>
              </div>
            }
          />
          <div className="relative min-h-0 flex-1">
            <iframe
              ref={editor.iframeRef}
              src={MARKDOWN_EDITOR_URL}
              onLoad={editor.handleIframeLoad}
              title={t('Markdown ライブエディタ', 'Markdown live editor', 'Markdown 实时编辑器')}
              className="h-full w-full border-0"
              // The sub-site is same-origin static content we ship ourselves.
              sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            />
            {!(editor.ready || editor.error) && (
              <div className="absolute inset-0 flex items-center justify-center bg-background/80 text-sm text-muted-foreground">
                {t('エディタを読み込み中…', 'Loading editor…', '正在加载编辑器…')}
              </div>
            )}
            {editor.error && (
              <div className="absolute inset-0 flex items-center justify-center bg-background/90 p-6 text-center text-sm text-destructive">
                {editor.error}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </WorkspaceShell>
  )
}
