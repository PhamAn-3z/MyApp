import { useEffect, useId, useRef, useState } from 'react';
import {
  combineDateTimeToTimestamp,
  getCurrentTimeHHMM,
  getTimeHHMM,
  getTodayISO,
} from '../utils.js';

export default function EditTransactionDialog({ open, transaction, onSave, onClose }) {
  const dialogRef = useRef(null);
  const amountInputRef = useRef(null);
  const titleId = useId();
  const amountId = useId();
  const amountErrorId = useId();
  const dateId = useId();
  const timeId = useId();
  const noteId = useId();

  const [amountText, setAmountText] = useState('');
  const [date, setDate] = useState(getTodayISO);
  const [time, setTime] = useState(getCurrentTimeHHMM);
  const [note, setNote] = useState('');
  const [amountError, setAmountError] = useState('');

  const isEdit = Boolean(transaction);

  // Đồng bộ dữ liệu (tạo mới hoặc sửa) và mở/đóng native <dialog>
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (transaction) {
        setAmountText(String(transaction.amount));
        setDate(transaction.date);
        setTime(getTimeHHMM(transaction.createdAt) || getCurrentTimeHHMM());
        setNote(transaction.note || '');
      } else {
        setAmountText('');
        setDate(getTodayISO());
        setTime(getCurrentTimeHHMM());
        setNote('');
      }
      setAmountError('');

      if (!dialog.open) {
        dialog.showModal();
      }
      amountInputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, transaction]);

  // Fallback chạm/bấm ra ngoài để đóng trên trình duyệt chưa hỗ trợ thuộc tính closedby (như Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  function handleAmountChange(e) {
    const digitsOnly = e.target.value.replace(/\D/g, '');
    setAmountText(digitsOnly);
    if (amountError) setAmountError('');
  }

  function handleNativeClose() {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    onClose();
  }

  function handleSubmit(e) {
    e.preventDefault();

    const numericAmount = Number(amountText);
    if (!numericAmount || numericAmount <= 0) {
      setAmountError('Nhập số tiền lớn hơn 0.');
      amountInputRef.current?.focus();
      return;
    }

    if (transaction) {
      const nextDate = date || transaction.date;
      const origTime = getTimeHHMM(transaction.createdAt);
      const dateOrTimeChanged = nextDate !== transaction.date || (time && time !== origTime);
      const nextCreatedAt = dateOrTimeChanged
        ? combineDateTimeToTimestamp(nextDate, time)
        : transaction.createdAt;

      onSave(
        {
          ...transaction,
          type: 'expense',
          amount: numericAmount,
          category: transaction.category || 'Khác',
          date: nextDate,
          note: note.trim(),
          createdAt: nextCreatedAt,
        },
        { isNew: false },
      );
      return;
    }

    const nextDate = date || getTodayISO();
    onSave(
      {
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        type: 'expense',
        amount: numericAmount,
        category: 'Khác',
        date: nextDate,
        note: note.trim(),
        createdAt: combineDateTimeToTimestamp(nextDate, time),
      },
      { isNew: true },
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="tx-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onClose={handleNativeClose}
    >
      <div className="dialog-head">
        <h1 id={titleId} className="dialog-title">
          {isEdit ? 'Sửa khoản chi' : 'Ghi chi tiêu'}
        </h1>
        <button
          type="button"
          className="dialog-close-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng"
        >
          ✕
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label htmlFor={amountId}>
            Số tiền (VNĐ) <span aria-hidden="true">*</span>
          </label>
          <input
            ref={amountInputRef}
            id={amountId}
            name="amount"
            type="text"
            inputMode="numeric"
            enterKeyHint="next"
            autoComplete="off"
            placeholder="VD: 50000"
            value={amountText ? Number(amountText).toLocaleString('vi-VN') : ''}
            onChange={handleAmountChange}
            aria-invalid={amountError ? 'true' : undefined}
            aria-describedby={amountError ? amountErrorId : undefined}
            required
          />
          {amountError && (
            <span id={amountErrorId} className="field-error" role="alert" aria-live="polite">
              {amountError}
            </span>
          )}
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor={dateId}>Ngày</label>
            <input
              id={dateId}
              name="date"
              type="date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor={timeId}>Giờ</label>
            <input
              id={timeId}
              name="time"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor={noteId}>Ghi chú (tùy chọn)</label>
          <input
            id={noteId}
            name="note"
            type="text"
            enterKeyHint="done"
            placeholder="VD: Ăn sáng, đổ xăng..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="dialog-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => dialogRef.current?.close()}
          >
            Hủy
          </button>
          <button type="submit" className="btn-primary">
            {isEdit ? 'Lưu thay đổi' : 'Lưu khoản chi'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
