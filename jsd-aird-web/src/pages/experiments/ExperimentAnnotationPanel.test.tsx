import { fireEvent, render, screen } from '@testing-library/react';
import { ExperimentAnnotationPanel } from './ExperimentAnnotationPanel';
import type { ExperimentReviewAnnotation } from '@/services/experiments/experiment-api';

const annotation: ExperimentReviewAnnotation = {
  id: 'a1', submissionReviewId: 'review', submitterId: 'submitter',
  submittedAt: '2026-12-14T10:00:00Z', versionId: 'current',
  anchor: { type: 'SHEET', sheetId: 'sheet', sheetName: '实验', address: 'B17:B21' },
  note: '补上编号', handled: false, revision: 0, authorName: '审核人',
  createdAt: '2026-12-14T10:01:00Z', updatedAt: '2026-12-14T10:01:00Z',
};

it('locates from the annotation card without intercepting its actions', () => {
  const onFocus = vi.fn(() => true);
  render(<ExperimentAnnotationPanel open onClose={vi.fn()} annotations={[annotation]}
    currentVersionId="current" canAdd viewerId="reviewer" returned={false} canReopen={false}
    busy={false} loadError={false} onRetry={vi.fn()} onAdd={vi.fn()} onUpdate={vi.fn()}
    onDelete={vi.fn()} onHandled={vi.fn()} onFocus={onFocus} onCaptureAnchor={vi.fn()} />);

  const card = screen.getByRole('button', { name: '定位标注：补上编号' });
  fireEvent.click(screen.getByText('补上编号'));
  expect(onFocus).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(card, { key: 'Enter' });
  expect(onFocus).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '编辑标注' }));
  expect(onFocus).toHaveBeenCalledTimes(2);
});
