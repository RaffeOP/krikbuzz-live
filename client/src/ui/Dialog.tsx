// The frame of every dialog: login and "Behind the score".
// It uses the browser's <dialog> element, which keeps the keyboard focus inside, closes on
// Escape and gives the focus back to the button that opened it.
// Critical rule: always close it with close(). Just removing it from the page would skip the last
// step, and keyboard users would have to start again at the top.
import { X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect } from 'react';

interface DialogProps {
  title: string;
  // The owner keeps the ref, so it can close the dialog after a successful login.
  dialogRef: RefObject<HTMLDialogElement | null>;
  onClose: () => void;
  children: ReactNode;
}

/** Opens when it appears on the page. `onClose` runs however it was closed. */
export function Dialog({ title, dialogRef, onClose, children }: DialogProps) {
  // Only showModal() gives us the focus handling. Rendering <dialog open> would not.
  useEffect(() => {
    dialogRef.current?.showModal();
  }, [dialogRef]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      // The dark area around the dialog belongs to the element itself, so a click there (and not
      // on something inside) has the dialog as its target.
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      aria-labelledby="dialog-title"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100%-2rem))] overflow-y-auto rounded-2xl bg-chalk text-ink backdrop:bg-ink/60"
    >
      <div className="p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id="dialog-title" className="text-3xl leading-tight font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close"
            className="-mt-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-lg hover:bg-wash"
          >
            <X size={22} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
