import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChannelDto, ChannelSearchResultDto, DigestDto } from '@nexus/shared';
import { ApiError, apiGet, apiSend } from './client';

export function useLatestDigest() {
  return useQuery<DigestDto, ApiError>({
    queryKey: ['digest', 'latest'],
    queryFn: () => apiGet<DigestDto>('/digests/latest'),
    retry: (count, err) => err.status !== 404 && count < 2,
  });
}

const CHANNELS_KEY = ['channels'];

export function useChannels() {
  return useQuery<ChannelDto[], ApiError>({
    queryKey: CHANNELS_KEY,
    queryFn: () => apiGet<ChannelDto[]>('/channels'),
  });
}

export function useSearchChannels(q: string) {
  return useQuery<ChannelSearchResultDto[], ApiError>({
    queryKey: [...CHANNELS_KEY, 'search', q],
    queryFn: () => apiGet<ChannelSearchResultDto[]>(`/channels/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  });
}

export function useAddChannel() {
  const qc = useQueryClient();
  return useMutation<ChannelDto, ApiError, string>({
    mutationFn: (username) => apiSend<ChannelDto>('POST', '/channels', { username }),
    onSuccess: () => qc.invalidateQueries({ queryKey: CHANNELS_KEY }),
  });
}

export function useSetChannelActive() {
  const qc = useQueryClient();
  return useMutation<ChannelDto, ApiError, { id: string; isActive: boolean }>({
    mutationFn: ({ id, isActive }) => apiSend<ChannelDto>('PATCH', `/channels/${id}`, { isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: CHANNELS_KEY }),
  });
}

export function useDeleteChannel() {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, string>({
    mutationFn: (id) => apiSend<{ ok: true }>('DELETE', `/channels/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: CHANNELS_KEY }),
  });
}
