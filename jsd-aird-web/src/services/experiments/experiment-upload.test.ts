import { EXCEL_UPLOAD_LIMIT, EXPERIMENT_UPLOAD_LIMIT, stageExperimentFile } from './experiment-api';

const api = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn() }));
vi.mock('@/services/http/client', () => ({ httpClient: api, LARGE_PAYLOAD_TIMEOUT: 60_000 }));
vi.mock('@/services/http/inflight-reads', () => ({ sharedRead: vi.fn() }));

const staged = { fileId: 'original-id', sha256: 'original-sha' };
const response = (data: unknown) => ({ data: { data } });
const fixture = (size: number, name = 'original.XLSX') => ({
  size,
  name,
  slice: () => Object.assign(new Blob([new Uint8Array([1, 2, 3])]), {
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  }),
}) as unknown as File;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('crypto', {
    subtle: { digest: vi.fn(async () => new Uint8Array(32).buffer) },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('resumes from confirmed parts and waits for each batch of at most four', async () => {
  api.post.mockResolvedValueOnce(response({ id: 'session', received: [1, 3] }))
    .mockResolvedValueOnce(response(staged));
  let active = 0;
  let busiest = 0;
  api.put.mockImplementation(async () => {
    busiest = Math.max(busiest, ++active);
    await Promise.resolve();
    active--;
  });
  const progress = vi.fn();
  const result = await stageExperimentFile(fixture(EXPERIMENT_UPLOAD_LIMIT + 1), progress);

  expect(result).toEqual(staged);
  expect(api.post.mock.calls[0]?.[1].partHashes).toHaveLength(26);
  expect(api.put).toHaveBeenCalledTimes(24);
  const uploaded = api.put.mock.calls.map(([url]) => Number(String(url).split('/').at(-1)));
  expect(uploaded).not.toContain(1);
  expect(uploaded).not.toContain(3);
  expect(busiest).toBe(4);
  expect(progress).toHaveBeenLastCalledWith(100);
});

it('reuses a completed 512 MiB upload and rejects larger files before sending requests', async () => {
  api.post.mockResolvedValueOnce(response({ id: 'session', received: [], completed: staged }));
  await expect(stageExperimentFile(fixture(EXCEL_UPLOAD_LIMIT))).resolves.toEqual(staged);
  expect(api.post.mock.calls[0]?.[1].partHashes).toHaveLength(64);
  expect(api.put).not.toHaveBeenCalled();
  await expect(stageExperimentFile(fixture(EXCEL_UPLOAD_LIMIT + 1))).rejects.toThrow('512 MiB');
  expect(api.post).toHaveBeenCalledTimes(1);
});

it('uses the same SHA-256 manifest on LAN HTTP and uploads only the missing part', async () => {
  vi.stubGlobal('crypto', {});
  const received = Array.from({ length: 25 }, (_, index) => index + 1);
  api.post.mockResolvedValueOnce(response({ id: 'session', received }))
    .mockResolvedValueOnce(response(staged));
  api.put.mockResolvedValue(undefined);

  await expect(stageExperimentFile(fixture(EXPERIMENT_UPLOAD_LIMIT + 1))).resolves.toEqual(staged);

  const digest = '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';
  expect(api.post.mock.calls[0]?.[1].partHashes).toEqual(Array(26).fill(digest));
  expect(api.put).toHaveBeenCalledTimes(1);
  expect(api.put.mock.calls[0]?.[0]).toBe('/api/v1/files/staged/experiment-uploads/session/parts/26');
  expect(api.post.mock.calls[1]?.[0]).toBe('/api/v1/files/staged/experiment-uploads/session/complete');
});
