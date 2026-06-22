import { useQuery } from '@tanstack/react-query';
import type { DigestDto } from '@nexus/shared';
import { ApiError, apiGet } from './client';

export function useLatestDigest() {
  return useQuery<DigestDto, ApiError>({
    queryKey: ['digest', 'latest'],
    queryFn: () => apiGet<DigestDto>('/digests/latest'),
    retry: (count, err) => err.status !== 404 && count < 2,
  });
}
