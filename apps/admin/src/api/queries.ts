import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminBulkImportStartedDto,
  AdminChannelDto,
  AdminImportJobDto,
  AdminSegmentChannelDto,
  AdminSegmentChannelInput,
  AdminSegmentDto,
  AdminSegmentInput,
  AdminUserDto,
  ChannelSearchResultDto,
} from '@nexus/shared';
import { ApiError, apiGet, apiSend } from './client';

const SEGMENTS_KEY = ['segments'];
const CHANNELS_KEY = ['channels'];
const segmentChannelsKey = (id: string) => ['segment-channels', id];

export function useUsers() {
  return useQuery<AdminUserDto[], ApiError>({ queryKey: ['users'], queryFn: () => apiGet('/users') });
}

export function useChannels() {
  return useQuery<AdminChannelDto[], ApiError>({
    queryKey: CHANNELS_KEY,
    queryFn: () => apiGet('/channels'),
    staleTime: 30_000,
  });
}

export function useSegments() {
  return useQuery<AdminSegmentDto[], ApiError>({
    queryKey: SEGMENTS_KEY,
    queryFn: () => apiGet('/segments'),
  });
}

export function useCreateSegment() {
  const qc = useQueryClient();
  return useMutation<AdminSegmentDto, ApiError, AdminSegmentInput>({
    mutationFn: (input) => apiSend('POST', '/segments', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: SEGMENTS_KEY }),
  });
}

export function useRenameSegment() {
  const qc = useQueryClient();
  return useMutation<AdminSegmentDto, ApiError, { id: string; title: string }>({
    mutationFn: ({ id, title }) => apiSend('PATCH', `/segments/${id}`, { title }),
    onSuccess: () => qc.invalidateQueries({ queryKey: SEGMENTS_KEY }),
  });
}

export function useDeleteSegment() {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, string>({
    mutationFn: (id) => apiSend('DELETE', `/segments/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: SEGMENTS_KEY }),
  });
}

export function useSegmentChannels(segmentId: string) {
  return useQuery<AdminSegmentChannelDto[], ApiError>({
    queryKey: segmentChannelsKey(segmentId),
    queryFn: () => apiGet(`/segments/${segmentId}/channels`),
  });
}

export function useSetSegmentChannelActive(segmentId: string) {
  const qc = useQueryClient();
  return useMutation<AdminSegmentChannelDto, ApiError, { channelId: string; active: boolean }>({
    mutationFn: ({ channelId, active }) =>
      apiSend('PATCH', `/segments/${segmentId}/channels/${channelId}`, { active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: segmentChannelsKey(segmentId) }),
  });
}

export function useSegmentChannelSearch(segmentId: string, q: string) {
  return useQuery<ChannelSearchResultDto[], ApiError>({
    queryKey: ['segment-channel-search', segmentId, q],
    queryFn: () => apiGet(`/segments/${segmentId}/channels/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  });
}

export function useBulkImport(segmentId: string) {
  return useMutation<AdminBulkImportStartedDto, ApiError, string>({
    mutationFn: (text) => apiSend('POST', `/segments/${segmentId}/channels/bulk`, { text }),
  });
}

/** Polls an import job while it is running; stops once completed/failed. */
export function useImportJob(segmentId: string, jobId: string | null) {
  return useQuery<AdminImportJobDto, ApiError>({
    queryKey: ['import-job', segmentId, jobId],
    queryFn: () => apiGet(`/segments/${segmentId}/channels/import/${jobId}`),
    enabled: !!jobId,
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      return state === 'completed' || state === 'failed' || state === 'unknown' ? false : 1000;
    },
  });
}

export function useAddSegmentChannel(segmentId: string) {
  const qc = useQueryClient();
  return useMutation<AdminChannelDto, ApiError, AdminSegmentChannelInput>({
    mutationFn: (input) => apiSend('POST', `/segments/${segmentId}/channels`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: segmentChannelsKey(segmentId) });
      qc.invalidateQueries({ queryKey: SEGMENTS_KEY });
      qc.invalidateQueries({ queryKey: CHANNELS_KEY });
    },
  });
}

export function useRemoveSegmentChannel(segmentId: string) {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, string>({
    mutationFn: (channelId) => apiSend('DELETE', `/segments/${segmentId}/channels/${channelId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: segmentChannelsKey(segmentId) });
      qc.invalidateQueries({ queryKey: SEGMENTS_KEY });
    },
  });
}
