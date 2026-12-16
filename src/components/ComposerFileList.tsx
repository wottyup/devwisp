import { ChevronRight } from './common/Icons'
import { groupFileChanges } from '../lib/fileChangeGroups'
import type { FileChangeSummary } from './ChatStatusBar'
import { WorkspaceFileTypeIcon } from './WorkspaceFileTypeIcon'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'

type ChangedFile = FileChangeSummary['files'][number]

function FileRows({ files, onOpenFile }: { files: ChangedFile[]; onOpenFile?: (file: ChangedFile) => void }) {
  return <ul className="composer-file-change-summary__rows">
    {files.map((file) => {
      const path = file.path.replace(/\\/g, '/')
      const slash = path.lastIndexOf('/')
      const name = path.slice(slash + 1)
      return <li key={`${file.cwd ?? ''}:${file.path}`}>
        <button className="composer-file-change-summary__file" type="button" data-tooltip={file.path}
          aria-label={uiFormat('预览文件 {0}', file.path)} disabled={!onOpenFile} onClick={() => onOpenFile?.(file)}>
          <WorkspaceFileTypeIcon path={file.path} size={16} />
          <span className="composer-file-change-summary__file-name">{name}</span>
          <span className="composer-file-change-summary__file-stats">
            {file.additions > 0 ? <i>+{file.additions}</i> : null}
            {file.deletions > 0 ? <em>-{file.deletions}</em> : null}
          </span>
        </button>
      </li>
    })}
  </ul>
}

export function ComposerFileList({ files, onOpenFile }: { files: ChangedFile[]; onOpenFile?: (file: ChangedFile) => void }) {
  useUiLanguage()
  const { project, generated } = groupFileChanges(files)
  return <>
    {generated.length > 0 ? <p className="composer-file-change-summary__note">{uiFormat('总数含 {0} 个构建产物，已单独分组', generated.length)}</p> : null}
    {project.length > 0 ? <FileRows files={project} onOpenFile={onOpenFile} /> : null}
    {generated.length > 0 ? <details className="composer-file-change-summary__generated">
      <summary><ChevronRight size={13} aria-hidden="true" /><span>{ui('构建产物与缓存')}</span><span>{generated.length}</span></summary>
      <FileRows files={generated} onOpenFile={onOpenFile} />
    </details> : null}
  </>
}
