import { useEffect, useRef, type ReactNode } from "react";

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** A conflict or decision that must be answered cannot be dismissed. */
  dismissible?: boolean;
}

/**
 * Native <dialog> with showModal(): focus trapping, Escape and inertness come
 * from the browser rather than a hand-rolled overlay. Clicking the backdrop
 * closes it; clicks inside the panel do not.
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  wide = false,
  dismissible = true,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "modal-wide" : ""}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (dismissible) onClose();
      }}
      onClose={() => {
        if (open && dismissible) onClose();
      }}
      onClick={(event) => {
        if (dismissible && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <header className="modal-head">
          <h2>{title}</h2>
          {dismissible && (
            <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
              <span aria-hidden="true">×</span>
            </button>
          )}
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </dialog>
  );
}
