import React, { useEffect, useMemo, useRef, useState } from 'react';
import { exportProjectToDisk, RecentProjectEntry } from '../utils/projectStorage';
import { exportBookmarkToDisk, RecentBookmarkEntry } from '../utils/bookmarkStorage';
import { showToast } from '../utils/toast';

interface ViewAllWorkspaceItemsModalProps {
  mode: 'projects' | 'bookmarks' | null;
  projects: RecentProjectEntry[];
  bookmarks: RecentBookmarkEntry[];
  onClose: () => void;
  onSelectProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onSelectBookmark: (bookmarkId: string) => void;
  onEditBookmark?: (bm: RecentBookmarkEntry) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
}

export const ViewAllWorkspaceItemsModal: React.FC<ViewAllWorkspaceItemsModalProps> = ({
  mode,
  projects,
  bookmarks,
  onClose,
  onSelectProject,
  onDeleteProject,
  onSelectBookmark,
  onEditBookmark,
  onDeleteBookmark,
}) => {
  const [query, setQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // M-02: Reset search query and delete confirmation state whenever modal opens or switches mode
  useEffect(() => {
    if (!mode) return;
    setQuery('');
    setConfirmDeleteId(null);
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [mode]);

  // M-04: Support Escape key to dismiss modal
  useEffect(() => {
    if (!mode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, onClose]);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.projectName.toLowerCase().includes(q) ||
        (p.fastaFileName || '').toLowerCase().includes(q)
    );
  }, [projects, query]);

  const filteredBookmarks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bookmarks;
    return bookmarks.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.projectName.toLowerCase().includes(q) ||
        (b.note || '').toLowerCase().includes(q) ||
        `${b.chrom || 'Consensus'}:${b.pos}`.toLowerCase().includes(q)
    );
  }, [bookmarks, query]);

  if (!mode) return null;

  const isProjects = mode === 'projects';

  return (
    <div className="ws-modal-backdrop" onClick={onClose}>
      <div
        className="ws-modal-card"
        style={{ maxWidth: 660, maxHeight: '82vh' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="view-all-modal-title"
      >
        <div className="ws-modal-header">
          <span id="view-all-modal-title" className="ws-modal-title">
            {isProjects
              ? `All Saved Projects (${projects.length})`
              : `All Saved Bookmarks (${bookmarks.length})`}
          </span>
          <button type="button" className="btn-xs" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>

        <div className="ws-modal-search-bar">
          <input
            ref={searchInputRef}
            type="text"
            className="ws-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isProjects
                ? 'Search projects by name or reference FASTA...'
                : 'Search bookmarks by title, locus, project, or note...'
            }
          />
        </div>

        <div className="ws-modal-list-scroll">
          {isProjects ? (
            filteredProjects.length === 0 ? (
              <div className="ws-modal-empty">No matching projects found.</div>
            ) : (
              filteredProjects.map((p) => (
                <div
                  key={p.projectId}
                  className="ws-modal-item-row"
                  onClick={() => {
                    onClose();
                    onSelectProject(p.projectId);
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="ws-modal-item-title">{p.projectName}</div>
                    <div className="ws-modal-item-sub">
                      {p.sampleCount} sample(s) · {p.fastaFileName || 'Auto Consensus'} · Updated{' '}
                      {new Date(p.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn-xs"
                      title="Download .sanger-project.json"
                      onClick={(e) => {
                        e.stopPropagation();
                        void exportProjectToDisk(p.snapshot)
                          .then(() => showToast(`Exported "${p.projectName}".`, 'success'))
                          .catch((err) => {
                            if (err?.name !== 'AbortError') {
                              showToast(err?.message || 'Failed to export project.', 'error');
                            }
                          });
                      }}
                    >
                      .json
                    </button>
                    <button
                      type="button"
                      className={`btn-xs ${confirmDeleteId === p.projectId ? 'ws-btn-danger-confirm' : ''}`}
                      title={
                        confirmDeleteId === p.projectId
                          ? 'Click again to permanently remove'
                          : 'Remove from saved projects'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirmDeleteId === p.projectId) {
                          setConfirmDeleteId(null);
                          onDeleteProject(p.projectId);
                          showToast(`Removed project "${p.projectName}".`, 'info');
                        } else {
                          setConfirmDeleteId(p.projectId);
                        }
                      }}
                    >
                      {confirmDeleteId === p.projectId ? 'Remove?' : '✕'}
                    </button>
                  </div>
                </div>
              ))
            )
          ) : filteredBookmarks.length === 0 ? (
            <div className="ws-modal-empty">No matching bookmarks found.</div>
          ) : (
            filteredBookmarks.map((b) => (
              <div
                key={b.bookmarkId}
                className="ws-modal-item-row"
                onClick={() => {
                  onClose();
                  onSelectBookmark(b.bookmarkId);
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="ws-modal-item-title">⚑ {b.title}</div>
                  <div className="ws-modal-item-sub">
                    {b.projectName} · {b.chrom || 'Consensus'}:{b.pos} ({b.activeTab})
                    {b.variantSummary ? ` · ${b.variantSummary}` : ''}
                  </div>
                  {b.note && <div className="ws-modal-item-note">{b.note}</div>}
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  {onEditBookmark && (
                    <button
                      type="button"
                      className="btn-xs"
                      title="Edit bookmark title, note, or locus"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClose();
                        onEditBookmark(b);
                      }}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-xs"
                    title="Download .sanger-bookmark.json"
                    onClick={(e) => {
                      e.stopPropagation();
                      void exportBookmarkToDisk(b.snapshot)
                        .then(() => showToast(`Exported bookmark "${b.title}".`, 'success'))
                        .catch((err) => {
                          if (err?.name !== 'AbortError') {
                            showToast(err?.message || 'Failed to export bookmark.', 'error');
                          }
                        });
                    }}
                  >
                    .json
                  </button>
                  <button
                    type="button"
                    className={`btn-xs ${confirmDeleteId === b.bookmarkId ? 'ws-btn-danger-confirm' : ''}`}
                    title={
                      confirmDeleteId === b.bookmarkId
                        ? 'Click again to permanently remove'
                        : 'Remove bookmark'
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirmDeleteId === b.bookmarkId) {
                        setConfirmDeleteId(null);
                        onDeleteBookmark(b.bookmarkId);
                        showToast(`Removed bookmark "${b.title}".`, 'info');
                      } else {
                        setConfirmDeleteId(b.bookmarkId);
                      }
                    }}
                  >
                    {confirmDeleteId === b.bookmarkId ? 'Remove?' : '✕'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
