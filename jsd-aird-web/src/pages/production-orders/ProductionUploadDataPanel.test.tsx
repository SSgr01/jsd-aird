import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { AppProviders } from '@/app/providers/AppProviders';
import type { ProductionUpload } from '@/services/production-orders/production-upload-api';
import { ProductionUploadDataPanel } from './ProductionUploadDataPanel';

const { fields, confirmFields } = vi.hoisted(() => ({
  fields: vi.fn().mockResolvedValue([{
    id: 'field-1', itemKey: 'binding-1', itemKind: 'SCALAR', bindingId: 'binding-1',
    fieldCode: 'PRODUCTION.ORDER_NO', dataPath: '/orderNo', rawValue: '260523001',
    normalizedValue: '260523001', sourceLocator: { sheetName: '生产单', address: 'J4' },
    confidence: 1, reviewStatus: 'PENDING',
  }]),
  confirmFields: vi.fn().mockResolvedValue({ id: 'upload-1', lockVersion: 2 }),
}));

vi.mock('@/services/production-orders/production-upload-api', () => ({
  productionUploadApi: { fields, confirmFields },
}));

it('shows extracted production values and confirms the data', async () => {
  const record = {
    id: 'upload-1', lockVersion: 1, selectedTemplateVersionId: 'template-1',
    recognitionResult: { mapping: [{ bindingId: 'binding-1', fieldName: '订单号', dataPath: '/orderNo' }] },
  } as unknown as ProductionUpload;
  render(<AppProviders><ProductionUploadDataPanel record={record} editable
    onChooseTemplate={vi.fn()} onRestart={vi.fn()} onChanged={vi.fn()} onFocus={vi.fn()} /></AppProviders>);

  expect(await screen.findByText('260523001')).toBeInTheDocument();
  expect(screen.getByText('订单号')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /全部确认为无误/ }));
  await waitFor(() => expect(confirmFields).toHaveBeenCalledWith('upload-1', [{
    fieldCode: 'PRODUCTION.ORDER_NO', dataPath: '/orderNo', recordIndex: undefined,
    reviewStatus: 'CONFIRMED',
  }], 1));
});
