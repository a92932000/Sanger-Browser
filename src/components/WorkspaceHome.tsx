import React, { useEffect, useState } from 'react';
import { PersistedSessionRecord } from '../utils/sessionPersistence';

export interface RecentItemSummary {
  id: string;
  title: string;
  subtitle: string;
  updatedAt: number;
}

interface WorkspaceHomeProps {
  recoveredSession: PersistedSessionRecord | null;
  recentBookmarks?: RecentItemSummary[];
  recentProjects?: RecentItemSummary[];
  onNewProject: () => void;
  onOpenProjectFiles: (files: File[]) => void;
  onOpenProjectPicker: () => void;
  onOpenTraceFolder: () => void;
  onOpenBookmarkPicker: () => void;
  onSelectRecentBookmark?: (bookmarkId: string) => void;
  onDeleteRecentBookmark?: (bookmarkId: string) => void;
  onSelectRecentProject?: (projectId: string) => void;
  onDeleteRecentProject?: (projectId: string) => void;
  onViewAllBookmarks?: () => void;
  onViewAllProjects?: () => void;
  onRestoreLastSession: () => void;
  onDismissRecoveryPrompt: () => void;
}

export const WorkspaceHome: React.FC<WorkspaceHomeProps> = ({
  recoveredSession,
  recentBookmarks = [],
  recentProjects = [],
  onNewProject,
  onOpenProjectFiles,
  onOpenProjectPicker,
  onOpenTraceFolder,
  onOpenBookmarkPicker,
  onSelectRecentBookmark,
  onDeleteRecentBookmark,
  onSelectRecentProject,
  onDeleteRecentProject,
  onViewAllBookmarks,
  onViewAllProjects,
  onRestoreLastSession,
  onDismissRecoveryPrompt,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [recoveryDismissed, setRecoveryDismissed] = useState(false);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteKey) return;
    const timer = window.setTimeout(() => setConfirmDeleteKey(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteKey]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setIsDragging(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const droppedFiles: File[] = [];
    const items = e.dataTransfer.items;

    const traverseEntry = async (entry: any): Promise<void> => {
      if (!entry) return;
      if (entry.isFile) {
        const file: File = await new Promise((resolve) => entry.file(resolve));
        droppedFiles.push(file);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const entries: any[] = await new Promise((resolve) => {
          const all: any[] = [];
          const readBatch = () => {
            reader.readEntries((batch: any[]) => {
              if (!batch || batch.length === 0) {
                resolve(all);
              } else {
                all.push(...batch);
                readBatch();
              }
            });
          };
          readBatch();
        });
        for (const child of entries) {
          await traverseEntry(child);
        }
      }
    };

    if (items && items.length > 0) {
      for (let i = 0; i < items.length; i++) {
        const entry = (items[i] as any).webkitGetAsEntry?.();
        if (entry) {
          await traverseEntry(entry);
        } else {
          const f = items[i].getAsFile();
          if (f) droppedFiles.push(f);
        }
      }
    } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      droppedFiles.push(...Array.from(e.dataTransfer.files));
    }

    if (droppedFiles.length > 0) {
      onOpenProjectFiles(droppedFiles);
    }
  };

  const showRecoveryBanner = Boolean(recoveredSession && !recoveryDismissed);

  return (
    <div
      className={`ws-home-shell ${isDragging ? 'ws-home-dragging' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="ws-home-container">
        {/* Non-intrusive previous session recovery banner */}
        {showRecoveryBanner && recoveredSession && (
          <div className="ws-recovery-bar">
            <div className="ws-recovery-info">
              <span className="ws-recovery-badge">Previous Session Available</span>
              <span>
                {recoveredSession.sourceMode === 'database'
                  ? `Database: ${recoveredSession.activeDatasetLabel || 'Saved dataset'}`
                  : `Local workspace (${recoveredSession.samples.length} sample${
                      recoveredSession.samples.length === 1 ? '' : 's'
                    })`}
                {' · '}
                {new Date(recoveredSession.savedAt).toLocaleString()}
              </span>
            </div>
            <div className="ws-recovery-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={onRestoreLastSession}
              >
                Restore
              </button>
              <button
                type="button"
                title="Hide this notice without deleting your saved session"
                onClick={() => {
                  setRecoveryDismissed(true);
                  onDismissRecoveryPrompt();
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* App Identity Header */}
        <header className="ws-home-header">
          <div className="ws-home-brand-row">
            <h1 className="ws-home-title">Sanger Browser</h1>
            <span className="ws-home-pill">Client-Side Trace &amp; Variant Workspace</span>
          </div>
          <p className="ws-home-subtitle">
            Inspect .ab1 / .scf chromatograms, align amplicons, detect polyploid variants &amp; frameshifts, and manage reproducible sequence projects locally in your browser.
          </p>
        </header>

        {/* Primary Action Cards (4 distinct, accurate actions) */}
        <section className="ws-home-actions-grid">
          <button
            type="button"
            className="ws-action-card ws-action-primary"
            onClick={onNewProject}
          >
            <div className="ws-action-title">+ New Project</div>
            <div className="ws-action-desc">
              Guided setup for trace files (.ab1 / .scf), FASTA references, or a local sequence database.
            </div>
          </button>

          <button
            type="button"
            className="ws-action-card"
            onClick={onOpenProjectPicker}
          >
            <div className="ws-action-title">Open Project (.json)</div>
            <div className="ws-action-desc">
              Open a saved <code>.sanger-project.json</code> file or select individual trace files.
            </div>
          </button>

          <button
            type="button"
            className="ws-action-card"
            onClick={onOpenTraceFolder}
          >
            <div className="ws-action-title">Open Trace Folder</div>
            <div className="ws-action-desc">
              Select a directory of .ab1 / .scf sequencing runs (and optional FASTA reference).
            </div>
          </button>

          <button
            type="button"
            className="ws-action-card"
            onClick={onOpenBookmarkPicker}
          >
            <div className="ws-action-title">Open Bookmark</div>
            <div className="ws-action-desc">
              Open a <code>.sanger-bookmark.json</code> file to jump directly to a saved genomic locus.
            </div>
          </button>
        </section>

        {/* Drag & Drop Zone */}
        <div className={`ws-dropzone ${isDragging ? 'active' : ''}`}>
          <div className="ws-dropzone-title">
            {isDragging
              ? 'Release to load project files or trace folder'
              : 'Drop a Project file, Bookmark file, or trace folder here'}
          </div>
          <div className="ws-dropzone-sub">
            Supports .sanger-project.json, .sanger-bookmark.json, .ab1/.abi/.scf trace files, .fa/.fasta references, or a project folder
          </div>
        </div>

        {/* Two-Column Recent Lists: Recent Bookmarks (Visual Priority) + Recent Projects */}
        <section className="ws-recent-grid">
          <div className="ws-recent-card ws-recent-bookmarks">
            <div className="ws-recent-head">
              <span className="ws-recent-title">Recent Bookmarks</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="ws-recent-meta">{recentBookmarks.length} saved</span>
                {recentBookmarks.length > 0 && onViewAllBookmarks && (
                  <button type="button" className="btn-xs" onClick={onViewAllBookmarks}>
                    View All
                  </button>
                )}
              </div>
            </div>
            {recentBookmarks.length === 0 ? (
              <div className="ws-recent-empty">
                No bookmarks yet. Save locus snapshots from any analysis workspace to revisit specific variants quickly.
              </div>
            ) : (
              <ul className="ws-recent-list">
                {recentBookmarks.slice(0, 5).map((bm) => {
                  const isConfirming = confirmDeleteKey === `bm:${bm.id}`;
                  return (
                    <li
                      key={bm.id}
                      className="ws-recent-item ws-recent-clickable"
                      onClick={() => onSelectRecentBookmark?.(bm.id)}
                      title="Click to jump directly to this bookmarked locus"
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="ws-recent-item-title">{bm.title}</div>
                        <div className="ws-recent-item-sub">{bm.subtitle}</div>
                      </div>
                      {onDeleteRecentBookmark && (
                        <button
                          type="button"
                          className={`btn-xs ${isConfirming ? 'btn-xs-danger' : ''}`}
                          title={isConfirming ? 'Click again to confirm removal' : 'Remove bookmark'}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isConfirming) {
                              setConfirmDeleteKey(null);
                              onDeleteRecentBookmark(bm.id);
                            } else {
                              setConfirmDeleteKey(`bm:${bm.id}`);
                            }
                          }}
                        >
                          {isConfirming ? 'Remove?' : '✕'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="ws-recent-card">
            <div className="ws-recent-head">
              <span className="ws-recent-title">Recent Projects</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="ws-recent-meta">{recentProjects.length} recent</span>
                {recentProjects.length > 0 && onViewAllProjects && (
                  <button type="button" className="btn-xs" onClick={onViewAllProjects}>
                    View All
                  </button>
                )}
              </div>
            </div>
            {recentProjects.length === 0 ? (
              <div className="ws-recent-empty">
                No recent projects recorded yet. Create a new project or drop a trace folder above to get started.
              </div>
            ) : (
              <ul className="ws-recent-list">
                {recentProjects.slice(0, 5).map((proj) => {
                  const isConfirming = confirmDeleteKey === `proj:${proj.id}`;
                  return (
                    <li
                      key={proj.id}
                      className="ws-recent-item ws-recent-clickable"
                      onClick={() => onSelectRecentProject?.(proj.id)}
                      title="Click to open project"
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="ws-recent-item-title">{proj.title}</div>
                        <div className="ws-recent-item-sub">{proj.subtitle}</div>
                      </div>
                      {onDeleteRecentProject && (
                        <button
                          type="button"
                          className={`btn-xs ${isConfirming ? 'btn-xs-danger' : ''}`}
                          title={isConfirming ? 'Click again to confirm removal' : 'Remove project from list'}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isConfirming) {
                              setConfirmDeleteKey(null);
                              onDeleteRecentProject(proj.id);
                            } else {
                              setConfirmDeleteKey(`proj:${proj.id}`);
                            }
                          }}
                        >
                          {isConfirming ? 'Remove?' : '✕'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
