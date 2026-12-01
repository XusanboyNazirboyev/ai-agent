'use client';

import { useState, type ReactNode } from 'react';
import { Icon } from './icons';

/**
 * A file chooser people recognise: a large drop area with a button in the
 * UI language, instead of the browser's own "Choose File" text (owner
 * 2026-12-01). The real input stays in the page for keyboards, screen
 * readers and tests.
 */
export function FilePicker(props: {
  id: string;
  accept: string;
  disabled?: boolean;
  /** The chosen file's name, shown in place of the empty text. */
  fileName?: string;
  buttonLabel: string;
  emptyLabel: string;
  dropLabel: string;
  hint?: string;
  testId?: string;
  onFile: (file: File | undefined) => void;
}): ReactNode {
  const [over, setOver] = useState(false);
  return (
    <div
      data-testid={props.testId ? `${props.testId}-zone` : undefined}
      onDragOver={(event) => {
        if (props.disabled) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!props.disabled) props.onFile(event.dataTransfer.files?.[0]);
      }}
      className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
        over ? 'border-primary bg-primary-soft' : 'border-line bg-surface-2'
      }`}
    >
      <input
        id={props.id}
        type="file"
        accept={props.accept}
        disabled={props.disabled}
        data-testid={props.testId}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          props.onFile(file);
        }}
        className="peer sr-only"
      />
      <label
        htmlFor={props.id}
        className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-primary px-5 text-sm font-medium text-white transition-colors hover:bg-primary-hover peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 ${
          props.disabled ? 'pointer-events-none opacity-60' : ''
        }`}
      >
        <Icon name="upload" />
        {props.buttonLabel}
      </label>
      <p
        className="text-sm text-muted"
        data-testid={props.testId ? `${props.testId}-name` : undefined}
      >
        {props.fileName ?? props.emptyLabel}
      </p>
      <p className="text-xs text-muted">{props.dropLabel}</p>
      {props.hint ? <p className="text-xs text-muted">{props.hint}</p> : null}
    </div>
  );
}
