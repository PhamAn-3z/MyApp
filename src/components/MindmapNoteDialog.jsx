import { useEffect, useId, useRef } from 'react';
import { getProgressMeta, normalizeProgress } from '../mindmapGraph.js';
import RichTextEditor from './RichTextEditor.jsx';

// Hộp thoại soạn thảo Ghi chú mở rộng kiểu Tài liệu ngay trên Mindmap (<dialog closedby="any">)
export default function MindmapNoteDialog({
  open,
  node,
  mediaUrls = {},
  mediaBusy = false,
  maxNoteImages = 12,
  onChangeNote,
  onAddImages,
  onRemoveImage,
  onOpenLightbox,
  onClose,
}) {
  const dialogRef = useRef(null);
  const fileInputRef = useRef(null);
  const headingId = useId();

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && node) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, node]);

  if (!open || !node) {
    return <dialog ref={dialogRef} className="mm-note-dialog" closedby="any" aria-labelledby={headingId} />;
  }

  const progressMeta = getProgressMeta(normalizeProgress(node.progress));
  const noteImages = Array.isArray(node.noteImages) ? node.noteImages : [];

  return (
    <dialog
      ref={dialogRef}
      className="mm-note-dialog"
      closedby="any"
      aria-labelledby={headingId}
      onClose={() => onClose?.()}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose?.();
      }}
    >
      <div className="mm-note-dialog-head">
        <div className="mm-note-dialog-title-wrap">
          <span
            className="mm-note-dialog-dot"
            style={{ background: node.color }}
            aria-hidden="true"
          />
          <h2 id={headingId} className="mm-note-dialog-title">
            {node.title || 'Chưa đặt tên'}
          </h2>
          {node.label && (
            <span className="mm-note-dialog-label" style={{ '--chip-color': node.color }}>
              :{node.label}
            </span>
          )}
          <span
            className="mm-note-dialog-progress"
            style={{
              background: progressMeta.fill,
              borderColor: progressMeta.dot,
              color: progressMeta.level >= 2 ? '#ffffff' : '#0f172a',
            }}
          >
            {progressMeta.label}
          </span>
        </div>

        <button
          type="button"
          className="mm-note-dialog-close"
          onClick={() => onClose?.()}
          aria-label="Đóng khung ghi chú mở rộng"
          title="Đóng (Esc)"
        >
          ×
        </button>
      </div>

      <div className="mm-note-dialog-body">
        <RichTextEditor
          value={node.note || ''}
          syncKey={`modal:${node.id}`}
          onChange={(html) => onChangeNote?.(node.id, html)}
          onPasteImages={(files) => onAddImages?.(files)}
          showToolbar
          autoFocus
          placeholder="Viết chi tiết, công thức, ví dụ, checklist ([] ) hoặc dán ảnh (Ctrl+V)..."
          ariaLabel={`Ghi chú chi tiết cho ${node.title || 'nút'}`}
          toolbarLabel="Định dạng ghi chú nút"
          className="mm-note-modal-rte"
          editorClassName="mm-note-modal-editor"
        />

        {/* Dải ảnh đính kèm của nút ngay trong khung mở rộng */}
        <div className="mm-note-dialog-media">
          <div className="mm-media-head">
            <span>Ảnh đính kèm ({noteImages.length})</span>
            {noteImages.length < maxNoteImages && (
              <button
                type="button"
                className="btn-link-reset mm-sync-color-btn"
                disabled={mediaBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                {mediaBusy ? 'Đang nén ảnh...' : '+ Thêm ảnh'}
              </button>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="visually-hidden"
            onChange={(e) => {
              const files = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = '';
              if (files.length > 0) onAddImages?.(files);
            }}
          />

          {noteImages.length > 0 && (
            <ul className="mm-note-gallery mm-note-dialog-gallery" role="list">
              {noteImages.map((mediaId, idx) => {
                const imgUrl = mediaUrls[mediaId];
                return (
                  <li key={mediaId} className="mm-gallery-item">
                    <button
                      type="button"
                      className="mm-gallery-thumb-btn"
                      onClick={() => {
                        if (imgUrl) {
                          onOpenLightbox?.({
                            url: imgUrl,
                            title: `${node.title || 'Nút'} · Ảnh ${idx + 1}`,
                            kind: 'note',
                            nodeId: node.id,
                            mediaId,
                          });
                        }
                      }}
                      aria-label={`Phóng to ảnh ${idx + 1}`}
                    >
                      {imgUrl ? (
                        <img
                          src={imgUrl}
                          alt={`${node.title || 'Nút'} - ảnh ${idx + 1}`}
                          className="mm-gallery-thumb"
                          loading="lazy"
                        />
                      ) : (
                        <span className="mm-img-loading">...</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="mm-gallery-del-btn"
                      aria-label={`Xóa ảnh ${idx + 1}`}
                      title="Xóa ảnh"
                      onClick={() => onRemoveImage?.(node, mediaId)}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  );
}
