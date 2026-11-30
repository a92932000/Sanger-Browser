import React, { useEffect, useState } from 'react';
import { ActiveTab } from '../store/displayStore';
import { RecentBookmarkEntry } from '../utils/bookmarkStorage';

export interface CreateBookmarkModalProps {
  open: boolean;
  editingBookmark?: RecentBookmarkEntry | null;
  projectName: string;
  chrom: string | null;
  pos: number;
  span: number;
  activeTab: ActiveTab;
  variantSummary: string | null;
  onClose: () => void;
  onSaveBookmark: (params: {
    title: string;
    note: string;
    exportToFile: boolean;
    updateLocusToCurrent?: boolean;
    editingBookmarkId?: string;
  }) => Promise<void>;
}

export const CreateBookmarkModal: React.FC<CreateBookmarkModalProps> = ({
  open,
  editingBookmark = null,
  projectName,
  chrom,
  pos,
  span,
  activeTab,
  variantSummary,
  onClose,
  onSaveBookmark,
}) => {
  const isEditing = Boolean(editingBookmark);
  const locusTag = `${chrom || 'Consensus'}:${pos}`;
  const defaultTitle = variantSummary ? `${locusTag} (${variantSummary})` : locusTag;

  const [title, setTitle] = useState(defaultTitle);
  const [note, setNote] = useState('');
  const [exportToFile, setExportToFile] = useState(false);
  const [updateLocusToCurrent, setUpdateLocusToCurrent] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingBookmark) {
      setTitle(editingBookmark.title);
      setNote(editingBookmark.note || '');
      setExportToFile(false);
      setUpdateLocusToCurrent(false);
      setSaving(false);
    } else {
      setTitle(defaultTitle);
      setNote('');
      setExportToFile(false);
      setUpdateLocusToCurrent(false);
      setSaving(false);
    }
  }, [open, editingBookmark, defaultTitle]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const savedLocusTag = editingBookmark
    ? `${editingBookmark.chrom || 'Consensus'}:${editingBookmark.pos}`
    : locusTag;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await onSaveBookmark({
        title: title.trim(),
        note: note.trim(),
        exportToFile,
        updateLocusToCurrent,
        editingBookmarkId: editingBookmark?.bookmarkId,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ws-modal-backdrop" onClick={onClose}>
      <div
        className="ws-modal-card"
        style={{ maxWidth: 460 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bm-modal-title"
      >
        <div className="ws-modal-header">
          <span id="bm-modal-title" className="ws-modal-title">
            {isEditing ? 'Edit Bookmark' : 'Bookmark Current Locus'}
          </span>
          <button type="button" className="btn-xs" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="ws-modal-body">
          <div className="ws-modal-info-box">
            <div>
              <strong>Project:</strong> {editingBookmark ? editingBookmark.projectName : projectName}
            </div>
            <div>
              <strong>{isEditing ? 'Saved Locus:' : 'Locus:'}</strong> {savedLocusTag} (window ±
              {Math.floor((editingBookmark ? editingBookmark.span : span) / 2)} bp) ·{' '}
              <strong>View:</strong> {editingBookmark ? editingBookmark.activeTab : activeTab}
              {!isEditing && variantSummary ? ` · ${variantSummary}` : ''}
            </div>
          </div>

          <div>
            <label className="ws-field-label" htmlFor="bm-title-input">
              Bookmark Title
            </label>
            <input
              id="bm-title-input"
              type="text"
              autoFocus
              required
              className="ws-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label className="ws-field-label" htmlFor="bm-note-input">
              Observation Note (Optional)
            </label>
            <textarea
              id="bm-note-input"
              rows={3}
              className="ws-textarea"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g., Heterozygous G/A peak confirmed across forward and reverse reads..."
            />
          </div>

          {isEditing && (
            <label className="chk-inline ws-modal-chk">
              <input
                type="checkbox"
                checked={updateLocusToCurrent}
                onChange={(e) => setUpdateLocusToCurrent(e.target.checked)}
              />
              <span>
                Update saved locus to current view (<strong>{locusTag}</strong> · {activeTab})
              </span>
            </label>
          )}

          <label className="chk-inline ws-modal-chk">
            <input
              type="checkbox"
              checked={exportToFile}
              onChange={(e) => setExportToFile(e.target.checked)}
            />
            <span>
              Also download standalone <code>.sanger-bookmark.json</code> file for sharing
            </span>
          </label>

          <div className="ws-modal-footer">
            <button type="button" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={saving || !title.trim()}
              title={!title.trim() ? 'Enter a bookmark title to save' : undefined}
            >
              {saving ? 'Saving...' : isEditing ? 'Update Bookmark' : 'Save Bookmark'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
