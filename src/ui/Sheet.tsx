import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { UiIcon } from './icons';

/** A native modal dialog: bottom sheet on a phone, centred card on a tablet. */
export function Sheet(props: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      class="sheet"
      aria-label={props.title}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) props.onClose();
      }}
    >
      <div class="sheet-body">
        <header class="sheet-head">
          <h2>{props.title}</h2>
          <button type="button" class="icon-button" aria-label={props.closeLabel} onClick={props.onClose}>
            <UiIcon name="close" />
          </button>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}
