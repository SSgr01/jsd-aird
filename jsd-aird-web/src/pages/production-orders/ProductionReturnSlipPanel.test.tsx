import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { AppProviders } from '@/app/providers/AppProviders';
import type { ProductionReturnSlip } from '@/services/production-orders/production-upload-api';
import { ProductionReturnSlipPanel } from './ProductionReturnSlipPanel';

const { get, saveDraft, submit, action, productOptions } = vi.hoisted(() => ({
  get: vi.fn(), saveDraft: vi.fn(), submit: vi.fn(), action: vi.fn(), productOptions: vi.fn(),
}));

vi.mock('@/components/auth/usePermission', () => ({ usePermission: () => true }));
vi.mock('@/services/files/file-api', () => ({
  fetchFilePreviewBlob: vi.fn().mockResolvedValue(new Blob(['photo'], { type: 'image/jpeg' })),
  stageFile: vi.fn(),
}));
vi.mock('@/services/inventory/inventory-api', () => ({ inventoryApi: { productOptions } }));
vi.mock('@/services/production-orders/production-upload-api', () => ({
  productionReturnSlipApi: { get, saveDraft, submit, action },
}));

const slip: ProductionReturnSlip = {
  uploadId: 'upload-1', fileId: 'photo-1', status: 'REVIEW', revision: 1,
  rows: [{ key: 'line-1', name: 'USP-385', batch: '', recognizedBatch: 'B1',
    planned: 1, posted: 1, actual: 1, issue: '' }],
  outputs: [{ quantity: 1 }], recognition: { documentIssue: '' }, audit: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(slip);
  productOptions.mockResolvedValue([]);
  saveDraft.mockResolvedValue(slip);
  submit.mockResolvedValue({ ...slip, status: 'SUBMITTED' });
  action.mockResolvedValue({ ...slip, status: 'REJECTED' });
});

it('saves an edited amount automatically', async () => {
  render(<AppProviders><ProductionReturnSlipPanel uploadId="upload-1" published canEdit /></AppProviders>);
  fireEvent.change(await screen.findByRole('spinbutton', { name: 'USP-385实际量' }), { target: { value: '2' } });
  await waitFor(() => expect(saveDraft).toHaveBeenCalledWith('upload-1',
    [expect.objectContaining({ key: 'line-1', actual: 2 })], []));
  expect(screen.getByText('2 KG')).toBeInTheDocument();
});

it('flushes pending edits before submitting', async () => {
  render(<AppProviders><ProductionReturnSlipPanel uploadId="upload-1" published canEdit /></AppProviders>);
  fireEvent.change(await screen.findByRole('spinbutton', { name: 'USP-385实际量' }), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: /提交审核/ }));
  await waitFor(() => expect(submit).toHaveBeenCalled());
  expect(saveDraft).toHaveBeenCalledWith('upload-1',
    [expect.objectContaining({ key: 'line-1', actual: 2 })], []);
  expect(saveDraft.mock.invocationCallOrder[0]!).toBeLessThan(submit.mock.invocationCallOrder[0]!);
});

it('saves and submits a custom material code', async () => {
  render(<AppProviders><ProductionReturnSlipPanel uploadId="upload-1" published canEdit /></AppProviders>);
  fireEvent.click(await screen.findByRole('button', { name: /添加原料/ }));
  fireEvent.change(screen.getByRole('combobox', { name: '原料编号' }), { target: { value: 'NEW-RAW-01' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'NEW-RAW-01实际量' }), { target: { value: '3' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'NEW-RAW-01批号' }), { target: { value: 'LOT-1' } });
  fireEvent.click(screen.getByRole('button', { name: /提交审核/ }));
  await waitFor(() => expect(submit).toHaveBeenCalled());
  expect(submit.mock.calls[0]?.[1]).toContainEqual(expect.objectContaining({
    name: 'NEW-RAW-01', actual: 3, recognizedBatch: 'LOT-1', productId: undefined,
  }));
});

it('asks for a reason only after clicking return', async () => {
  get.mockResolvedValue({ ...slip, status: 'SUBMITTED' });
  render(<AppProviders><ProductionReturnSlipPanel uploadId="upload-1" published canEdit /></AppProviders>);
  await screen.findByText('待审核');
  const returnButton = await screen.findByRole('button', { name: /回\s*退/ });
  expect(screen.queryByRole('textbox', { name: '回退原因' })).not.toBeInTheDocument();
  fireEvent.click(returnButton);
  fireEvent.change(screen.getByRole('textbox', { name: '回退原因' }), { target: { value: '批号需要核实' } });
  fireEvent.click(screen.getByRole('button', { name: '确认回退' }));
  await waitFor(() => expect(action).toHaveBeenCalledWith('upload-1', 'reject', '批号需要核实'));
});
