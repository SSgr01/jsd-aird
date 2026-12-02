import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@/services/http/errors';
import { authApi } from './auth-api';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/services/http/client', () => ({ httpClient: { get, post } }));

const login = { username: 'local-user', password: 'fixture-password', rememberMe: false };
const busy = new HttpError('Busy', 'SERVER_BUSY', 503, undefined, 2000);
const success = { data: { data: { userId: 'user', firstLogin: false } } };

describe('login retry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    get.mockResolvedValue({ data: { data: { token: 'csrf' } } });
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('retries once after Retry-After with the submitted form values', async () => {
    post.mockRejectedValueOnce(busy).mockResolvedValueOnce(success);
    const result = authApi.login(login);
    await vi.advanceTimersByTimeAsync(1999);
    expect(post).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual(success.data.data);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenNthCalledWith(2, '/api/v1/auth/login', login, expect.any(Object));
  });

  it('stops on an authentication failure or a second busy response', async () => {
    const invalid = new HttpError('Invalid', 'AUTH_INVALID', 401);
    post.mockRejectedValueOnce(invalid);
    await expect(authApi.login(login)).rejects.toBe(invalid);
    expect(post).toHaveBeenCalledTimes(1);

    post.mockRejectedValue(busy);
    const rejection = expect(authApi.login(login)).rejects.toBe(busy);
    await vi.advanceTimersByTimeAsync(5000);
    await rejection;
    expect(post).toHaveBeenCalledTimes(3);
  });
});
