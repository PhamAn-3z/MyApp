import { useEffect, useId, useRef } from 'react';
import { getProgressMeta, normalizeProgress } from '../mindmapGraph.js';
import RichTextEditor from './RichTextEditor.jsx';

// Hộp thoại soạn thảo Ghi chú mở rộng kiểu Tài liệu cho Nút hoặc Node Question (<dialog closedby="any">)
export default function MindmapNoteDialog({
  open,
  node,
  question,
  trailBar = null,
  backToQuestion = null,
  nodeRefs = null,
  mediaUrls = {},
  mediaBusy = false,
  maxNoteImages = 12,
  onChangeNote,
  onNavigateNodeRef,
  onSelectQuestion,
  onAddImages,
  onRemoveImage,
  onOpenLightbox,
  onClose,
}) {
  const dialogRef = useRef(null);
  const fileInputRef = useRef(null);
  const headingId = useId();

  const isQuestion = Boolean(!node && question);
  const target = node || question;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && target) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, target]);

  if (!open || !target) {
    return <dialog ref={dialogRef} className="mm-note-dialog" closedby="any" aria-labelledby={headingId} />;
  }

  const progressMeta = !isQuestion ? getProgressMeta(normalizeProgress(node.progress)) : null;
  const noteImages = Array.isArray(target.noteImages) ? target.noteImages : [];
  const targetTitle = isQuestion ? question.text || 'Question' : node.title || 'Chưa đặt tên';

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
      <div className={`mm-note-dialog-head ${isQuestion ? 'is-question' : ''}`}>
        <div className="mm-note-dialog-title-wrap">
          {isQuestion ? (
            <>
              <span className="mm-q-inspector-badge" aria-hidden="true">?</span>
              <span className="mm-note-dialog-qtag">Question</span>
              <h2 id={headingId} className="mm-note-dialog-title">
                {question.text || 'Question'}
              </h2>
            </>
          ) : (
            <>
              {!trailBar && backToQuestion && onSelectQuestion && (
                <button
                  type="button"
                  className="mm-note-dialog-back-q"
                  onClick={() => onSelectQuestion(backToQuestion.id)}
                  title={`Quay lại giải thích câu hỏi: ${backToQuestion.text}`}
                >
                  ← Question
                </button>
              )}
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
            </>
          )}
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

      {trailBar}

      <div className="mm-note-dialog-body">
        <RichTextEditor
          value={target.note || ''}
          syncKey={isQuestion ? `modal-q:${question.id}` : `modal:${node.id}`}
          onChange={(html) => onChangeNote?.(target.id, html)}
          onPasteImages={(files) => onAddImages?.(files)}
          nodeRefs={nodeRefs}
          onNavigateNodeRef={onNavigateNodeRef}
          showToolbar
          autoFocus
          placeholder={
            isQuestion
              ? 'Viết lời giải tổng hợp nối các thuật ngữ theo trình tự (gõ ## / - / [] ) hoặc dán ảnh (Ctrl+V)...'
              : 'Viết chi tiết, công thức, ví dụ, checklist ([] ) hoặc dán ảnh (Ctrl+V)...'
          }
          ariaLabel={
            isQuestion
              ? `Giải thích cho câu hỏi ${question.text || ''}`
              : `Ghi chú chi tiết cho ${node.title || 'nút'}`
          }
          toolbarLabel={isQuestion ? 'Định dạng giải thích câu hỏi' : 'Định dạng ghi chú nút'}
          className="mm-note-modal-rte"
          editorClassName="mm-note-modal-editor"
        />

        {/* Dải ảnh minh họa / ảnh đính kèm (dùng chung cho cả Nút thuật ngữ lẫn Node Question) */}
        <div className="mm-note-dialog-media">
          <div className="mm-media-head">
            <span>Ảnh nội dung ({noteImages.length})</span>
            {noteImages.length < maxNoteImages && (
              <button
                type="button"
                className="btn-link-reset mm-sync-color-btn"
                disabled={mediaBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                {mediaBusy ? 'Đang xử lý ảnh...' : '+ Thêm ảnh'}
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
                            title: `${targetTitle} · Ảnh ${idx + 1}`,
                            kind: isQuestion ? 'question-note' : 'note',
                            nodeId: isQuestion ? '' : node.id,
                            questionId: isQuestion ? question.id : '',
                            mediaId,
                          });
                        }
                      }}
                      aria-label={`Phóng to ảnh ${idx + 1}`}
                    >
                      {imgUrl ? (
                        <img
                          src={imgUrl}
                          alt={`${targetTitle} - ảnh ${idx + 1}`}
                          className="mm-gallery-thumb"
                          loading="lazy"
                        />
                      ) : (
                        <span className="mm-img-loading">...</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="mm-gallery-del"
                      aria-label={`Xóa ảnh ${idx + 1}`}
                      title="Xóa ảnh"
                      onClick={() => onRemoveImage?.(target, mediaId, isQuestion ? 'question' : 'node')}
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
