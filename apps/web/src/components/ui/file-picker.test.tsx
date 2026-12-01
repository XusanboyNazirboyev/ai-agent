import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilePicker } from './file-picker';

const props = {
  id: 'f',
  accept: '.csv',
  buttonLabel: 'Fayl tanlash',
  emptyLabel: 'Fayl tanlanmagan',
  dropLabel: 'yoki shu yerga tashlang',
  testId: 'picker',
};

afterEach(cleanup);

describe('FilePicker (owner 2026-12-01)', () => {
  it('names the input with a button in the UI language and takes a dropped file', () => {
    const onFile = vi.fn();
    render(<FilePicker {...props} onFile={onFile} />);
    expect(screen.getByLabelText('Fayl tanlash')).toBe(
      screen.getByTestId('picker'),
    );
    expect(screen.getByTestId('picker-name')).toHaveTextContent(
      'Fayl tanlanmagan',
    );
    const file = new File(['a,b'], 'narxlar.csv', { type: 'text/csv' });
    fireEvent.drop(screen.getByTestId('picker-zone'), {
      dataTransfer: { files: [file] },
    });
    expect(onFile).toHaveBeenCalledWith(file);
  });

  it('ignores a drop while disabled', () => {
    const onFile = vi.fn();
    render(<FilePicker {...props} disabled onFile={onFile} />);
    fireEvent.drop(screen.getByTestId('picker-zone'), {
      dataTransfer: { files: [new File(['x'], 'x.csv')] },
    });
    expect(onFile).not.toHaveBeenCalled();
  });
});
