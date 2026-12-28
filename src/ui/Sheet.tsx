import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { UiIcon } from './icons';

/** A native modal dialog: bottom sheet on a phone, centred card on a tablet, or the whole screen. */
export function Sheet(props: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  isPage?: boolean;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // iOS lays its keyboard over the page: lift the sheet, or it covers the button that saves.
    const view = window.visualViewport;
    const lift = () => {
      const covered = view ? innerHeight - view.height - view.offsetTop : 0;
      dialog?.style.setProperty('--keyboard', `${Math.max(0, Math.round(covered))}px`);
    };
    view?.addEventListener('resize', lift);
    view?.addEventListener('scroll', lift);
    return () => {
      view?.removeEventListener('resize', lift);
      view?.removeEventListener('scroll', lift);
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      class={props.isPage ? 'sheet page' : 'sheet'}
      aria-label={props.title}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onClick={(event) => {
        if (!props.isPage && event.target === ref.current) props.onClose();
      }}
    >
      <div class="sheet-body">
        <header class="sheet-head">
          <h2>{props.title}</h2>
          <button type="button" class="icon-button" aria-label={props.closeLabel} onClick={props.onClose}>
            <UiIcon name={props.isPage ? 'back' : 'close'} />
          </button>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}
