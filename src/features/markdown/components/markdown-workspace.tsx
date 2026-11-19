// biome-ignore-all lint/security/noSecrets: These are user-facing translations, not secrets.
'use client'

import { CopyButton } from '@/components/copy-button'
import { Card, CardContent } from '@/components/ui/card'
import { PaneHeader } from '@/components/workspace-panes'
import { WorkspaceShell } from '@/components/workspace-shell'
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
  const initial = '# 未命名文档'
  const editor = useMarkdownEditorBridge(initial)

  return (
    <WorkspaceShell tool={tool} onClear={editor.clear} hideGuide={true}>
      <Card className="overflow-hidden border-border/70">
        <CardContent className="flex h-[calc(100dvh-13rem)] min-h-[560px] flex-col p-0">
          <PaneHeader
            title={t('ライブエディタ', 'Live editor', '实时编辑器')}
            actions={<CopyButton value={editor.markdown} />}
          />
          <div className="relative min-h-0 flex-1">
            <iframe
              ref={editor.iframeRef}
              src={MARKDOWN_EDITOR_URL}
              onLoad={editor.handleIframeLoad}
              title={t('Markdown ライブエディタ', 'Markdown live editor', 'Markdown 实时编辑器')}
              className="h-full w-full border-0"
              // The sub-site is same-origin static content we ship ourselves.
              sandbox="allow-scripts allow-same-origin"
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
