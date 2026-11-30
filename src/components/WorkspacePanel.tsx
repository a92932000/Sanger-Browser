import React from 'react';
import { useAnalysisStore } from '../store/analysisStore';
import { useDisplayStore } from '../store/displayStore';
import { RecentProjectEntry } from '../utils/projectStorage';
import { RecentBookmarkEntry } from '../utils/bookmarkStorage';

interface WorkspacePanelProps {
  projectName: string;
  recentProjects: RecentProjectEntry[];
  recentBookmarks: RecentBookmarkEntry[];
  onRenameProject: (nextName: string) => void;
  onGoHome: () => void;
  onNewProject: () => void;
  onSaveProject: () => void;
  onOpenProject: () => void;
  onOpenTraceFolder: () => void;
  onSelectRecentProject: (projectId: string) => void;
  onCreateBookmark: () => void;
  onEditBookmark?: (bm: RecentBookmarkEntry) => void;
  onOpenBookmark: () => void;
  onSelectBookmark: (bookmarkId: string) => void;
  onViewAllBookmarks: () => void;
  onViewAllProjects: () => void;
}

export const WorkspacePanel: React.FC<WorkspacePanelProps> = ({
  projectName,
  recentProjects,
  recentBookmarks,
  onRenameProject,
  onGoHome,
  onNewProject,
  onSaveProject,
  onOpenProject,
  onOpenTraceFolder,
  onSelectRecentProject,
  onCreateBookmark,
  onEditBookmark,
  onOpenBookmark,
  onSelectBookmark,
  onViewAllBookmarks,
  onViewAllProjects,
}) => {
  const { workspacePanelOpen, toggleWorkspacePanel, setActiveTab } = useDisplayStore();
  const {
    sourceMode,
    activeDatasetLabel,
    fastaName,
    samples,
    alignment,
    variantResult,
  } = useAnalysisStore();

  // L-03: Drawer toggle lives in AppHeader; return null when collapsed for 100% canvas width
  if (!workspacePanelOpen) {
    return null;
  }

  const missingCount = samples.filter((s) => s.missingFile).length;

  return (
    <aside className="ws-panel" aria-label="Workspace Panel">
      <div className="ws-panel-header">
        <span className="ws-panel-title">Workspace</span>
        <button
          type="button"
          className="btn-xs"
          title="Collapse Workspace Panel"
          onClick={toggleWorkspacePanel}
        >
          ◀ Hide
        </button>
      </div>

      {/* M-01: Compact 2-column action grid */}
      <div className="ws-panel-section">
        <div className="ws-panel-action-grid">
          <button type="button" className="ws-panel-nav-btn" onClick={onGoHome}>
            ← Home
          </button>
          <button type="button" className="ws-panel-nav-btn" onClick={onNewProject}>
            + New Project
          </button>
          <button
            type="button"
            className="ws-panel-nav-btn ws-panel-save-btn"
            onClick={onSaveProject}
            disabled={samples.length === 0}
            title={
              samples.length === 0
                ? 'Load at least one trace file to export a project'
                : 'Export current workspace to .sanger-project.json'
            }
          >
            Export .json
          </button>
          <button type="button" className="ws-panel-nav-btn" onClick={onOpenProject}>
            Open .json
          </button>
          <button type="button" className="ws-panel-nav-btn" onClick={onOpenTraceFolder}>
            Open Folder
          </button>
          <button type="button" className="ws-panel-nav-btn" onClick={onOpenBookmark}>
            Open Bookmark
          </button>
        </div>
        <button
          type="button"
          className="ws-panel-nav-btn ws-panel-bookmark-cta"
          onClick={onCreateBookmark}
          disabled={samples.length === 0}
          title={
            samples.length === 0
              ? 'Load at least one trace file to bookmark a locus'
              : 'Save a bookmark at the current coordinate'
          }
        >
          ⚑ Bookmark Current Locus
        </button>
      </div>

      {/* Current Project Summary (replaces redundant read-only Loaded Traces list) */}
      <div className="ws-panel-section">
        <div className="ws-panel-section-title">Current Project</div>
        <div style={{ marginBottom: 8 }}>
          <input
            type="text"
            value={projectName}
            onChange={(e) => onRenameProject(e.target.value)}
            placeholder="Project Name..."
            style={{
              width: '100%',
              padding: '4px 7px',
              fontSize: 12,
              fontWeight: 600,
              border: '1px solid var(--border-strong)',
              borderRadius: 5,
            }}
          />
        </div>
        <div className="ws-panel-kv">
          <span className="ws-panel-k">Source</span>
          <span className="ws-panel-v">
            {sourceMode === 'database'
              ? `Database${activeDatasetLabel ? ` (${activeDatasetLabel})` : ''}`
              : sourceMode === 'local'
              ? 'Local Traces'
              : 'Uninitialized'}
          </span>
        </div>
        <div className="ws-panel-kv">
          <span className="ws-panel-k">Reference</span>
          <span className="ws-panel-v" title={fastaName || 'Auto Consensus'}>
            {fastaName || (alignment?.hasRef ? 'Reference FASTA' : 'Auto Consensus')}
          </span>
        </div>
        <div className="ws-panel-kv">
          <span className="ws-panel-k">Samples</span>
          <span className="ws-panel-v">
            {samples.filter((s) => s.use).length} / {samples.length} active
            {missingCount > 0 ? ` (${missingCount} missing)` : ''}
          </span>
        </div>
        {variantResult && (
          <div className="ws-panel-kv">
            <span className="ws-panel-k">Variants</span>
            <span className="ws-panel-v">{variantResult.sites.length} site(s)</span>
          </div>
        )}
        <button
          type="button"
          className="ws-panel-nav-btn"
          style={{ width: '100%', marginTop: 8, textAlign: 'center', fontWeight: 600 }}
          onClick={() => setActiveTab('samples')}
        >
          Manage Samples ({samples.length}) →
        </button>
      </div>

      {/* Bookmarks Quick Jump + Edit */}
      <div className="ws-panel-section ws-panel-scroll">
        <div
          className="ws-panel-section-title"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>Bookmarks ({recentBookmarks.length})</span>
          {recentBookmarks.length > 0 && (
            <button type="button" className="btn-xs" onClick={onViewAllBookmarks}>
              View All
            </button>
          )}
        </div>
        {recentBookmarks.length === 0 ? (
          <div className="ws-panel-empty-hint">No bookmarks saved yet.</div>
        ) : (
          <ul className="ws-panel-file-list">
            {recentBookmarks.slice(0, 6).map((bm) => (
              <li
                key={bm.bookmarkId}
                className="ws-panel-file-item ws-recent-clickable"
                onClick={() => onSelectBookmark(bm.bookmarkId)}
                title={`${bm.title} (${bm.projectName})`}
              >
                <span className="ws-panel-file-dot">⚑</span>
                <span className="ws-panel-file-name" style={{ flex: 1 }}>
                  {bm.title}
                </span>
                {onEditBookmark && (
                  <button
                    type="button"
                    className="btn-xs"
                    style={{ padding: '1px 4px', fontSize: 10 }}
                    title="Edit bookmark title, note, or locus"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditBookmark(bm);
                    }}
                  >
                    ✎
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Recent Projects Quick Switch */}
      <div className="ws-panel-section">
        <div
          className="ws-panel-section-title"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>Recent Projects</span>
          {recentProjects.length > 0 && (
            <button type="button" className="btn-xs" onClick={onViewAllProjects}>
              View All
            </button>
          )}
        </div>
        {recentProjects.length === 0 ? (
          <div className="ws-panel-empty-hint">No saved projects yet.</div>
        ) : (
          <ul className="ws-panel-file-list">
            {recentProjects.slice(0, 5).map((rp) => (
              <li
                key={rp.projectId}
                className="ws-panel-file-item ws-recent-clickable"
                onClick={() => onSelectRecentProject(rp.projectId)}
                title={`Open ${rp.projectName}`}
              >
                <span className="ws-panel-file-dot">▸</span>
                <span className="ws-panel-file-name">{rp.projectName}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
};
