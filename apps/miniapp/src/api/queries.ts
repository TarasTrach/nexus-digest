import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ChannelDto,
  ChannelSearchResultDto,
  CountryDto,
  DigestDto,
  InterestsInput,
  Language,
  MeDto,
  OnboardingInput,
  TopicDto,
  UserInterestDto,
} from '@nexus/shared';
import { ApiError, apiGet, apiSend } from './client';

const ME_KEY = ['me'];

export function useMe() {
  return useQuery<MeDto, ApiError>({
    queryKey: ME_KEY,
    queryFn: () => apiGet<MeDto>('/me'),
  });
}

export function useCountries() {
  return useQuery<CountryDto[], ApiError>({
    queryKey: ['countries'],
    queryFn: () => apiGet<CountryDto[]>('/countries'),
    staleTime: 5 * 60_000,
  });
}

export function useCompleteOnboarding() {
  const qc = useQueryClient();
  return useMutation<MeDto, ApiError, OnboardingInput>({
    mutationFn: (input) => apiSend<MeDto>('POST', '/me/onboarding', input),
    onSuccess: (me) => {
      qc.setQueryData(ME_KEY, me);
      qc.invalidateQueries({ queryKey: INTERESTS_KEY });
    },
  });
}

export function useTopics() {
  return useQuery<TopicDto[], ApiError>({
    queryKey: ['topics'],
    queryFn: () => apiGet<TopicDto[]>('/topics'),
    staleTime: 5 * 60_000,
  });
}

const INTERESTS_KEY = ['interests'];

export function useInterests() {
  return useQuery<UserInterestDto[], ApiError>({
    queryKey: INTERESTS_KEY,
    queryFn: () => apiGet<UserInterestDto[]>('/me/interests'),
  });
}

export function useSetInterests() {
  const qc = useQueryClient();
  return useMutation<UserInterestDto[], ApiError, InterestsInput>({
    mutationFn: (input) => apiSend<UserInterestDto[]>('PUT', '/me/interests', input),
    onSuccess: (data) => qc.setQueryData(INTERESTS_KEY, data),
  });
}

export function useSetLanguage() {
  const qc = useQueryClient();
  return useMutation<MeDto, ApiError, Language>({
    mutationFn: (language) => apiSend<MeDto>('PATCH', '/me/language', { language }),
    onSuccess: (me) => qc.setQueryData(ME_KEY, me),
  });
}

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
