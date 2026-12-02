import { httpClient } from '@/services/http/client';
import { HttpError } from '@/services/http/errors';
import type { ApiResponse } from '@/types/api';

export interface AuthUser {
  userId: string;
  organizationId: string;
  organizationName: string;
  username: string;
  displayName: string;
  email?: string;
  departmentName?: string;
  roleId?: string;
  roleCode?: string;
  roleName?: string;
  status: 'ACTIVE' | 'DISABLED';
  authVersion: number;
  permissions: string[];
  menuKeys?: string[];
}

export interface LoginRequest {
  username: string;
  password: string;
  rememberMe: boolean;
}

function waitToRetry(delay: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const cancel = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Login cancelled', 'AbortError'));
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, delay);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

async function submitLogin(request: LoginRequest, signal?: AbortSignal) {
  const csrf = await authApi.csrf(signal);
  const response = await httpClient.post<ApiResponse<AuthUser & { firstLogin: boolean }>>('/api/v1/auth/login', request, {
    headers: { 'X-XSRF-TOKEN': csrf.token }, signal,
  });
  return response.data.data;
}

export const authApi = {
  sessionPolicy: async () => {
    const response = await httpClient.get<ApiResponse<{ idleTimeoutMillis: number }>>('/api/v1/auth/session-policy');
    return response.data.data;
  },
  activity: async () => {
    await httpClient.post('/api/v1/auth/activity');
  },
  csrf: async (signal?: AbortSignal) => {
    const response = await httpClient.get<ApiResponse<{ token: string }>>('/api/v1/auth/csrf', { signal });
    return response.data.data;
  },
  login: async (request: LoginRequest, signal?: AbortSignal) => {
    try {
      return await submitLogin(request, signal);
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 503 || error.code !== 'SERVER_BUSY'
        || error.retryAfterMs === undefined || error.retryAfterMs > 5000) throw error;
      await waitToRetry(error.retryAfterMs + Math.random() * 300, signal);
      return submitLogin(request, signal);
    }
  },
  me: async () => {
    const response = await httpClient.get<ApiResponse<AuthUser>>('/api/v1/auth/me');
    return response.data.data;
  },
  logout: async () => {
    await httpClient.post('/api/v1/auth/logout');
  },
  changePassword: async (request: { currentPassword: string; newPassword: string }) => {
    await httpClient.post('/api/v1/auth/password/change', request);
  },
};
