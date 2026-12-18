/** Server state shared by the shell and the pages (TanStack Query keys and fetchers). */
import { QueryClient } from '@tanstack/vue-query';
import { ApiProblem, api } from './client';
import type { AuditPage, DeletePreviewResponse, KeysResponse, Me, Project, ProjectsResponse, User } from './types';

export const keys = {
  me: ['me'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  keys: (id: string) => ['keys', id] as const,
  deletePreview: (id: string) => ['delete-preview', id] as const,
  users: ['users'] as const,
  audit: (before: string | null) => ['audit', before] as const,
};

export const fetchMe = (): Promise<Me> => api<Me>('/api/auth/me', { sessionExpected: false });
export const fetchProjects = (): Promise<ProjectsResponse> => api<ProjectsResponse>('/api/projects');
export const fetchProject = (id: string): Promise<{ project: Project }> => api(`/api/projects/${encodeURIComponent(id)}`);
export const fetchKeys = (id: string): Promise<KeysResponse> => api<KeysResponse>(`/api/projects/${encodeURIComponent(id)}/keys`);
export const fetchDeletePreview = (id: string): Promise<DeletePreviewResponse> => api<DeletePreviewResponse>(`/api/projects/${encodeURIComponent(id)}/delete-preview`);
export const fetchUsers = (): Promise<{ users: User[] }> => api('/api/users');
export const fetchAudit = (before: string | null): Promise<AuditPage> => api<AuditPage>(`/api/audit?limit=50${before ? `&before=${encodeURIComponent(before)}` : ''}`);

/** 4xx never retries; 503 (`DB_BUSY`, `DB_UNAVAILABLE`) retries twice after `Retry-After` (plan §10.3) */
export function shouldRetry(failureCount: number, err: unknown): boolean {
  return err instanceof ApiProblem && err.status === 503 && failureCount < 2;
}
export function retryDelay(_attempt: number, err: unknown): number {
  return err instanceof ApiProblem && err.retryAfter !== null ? err.retryAfter * 1000 : 2000;
}

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, retryDelay, refetchOnWindowFocus: true, staleTime: 5_000 },
      mutations: { retry: false },
    },
  });
}
