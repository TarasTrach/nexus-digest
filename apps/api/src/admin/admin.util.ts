import type { Channel } from '@prisma/client';
import type { AdminChannelDto } from '@nexus/shared';

export function toAdminChannelDto(c: Channel): AdminChannelDto {
  return {
    id: c.id,
    tgId: c.tgId.toString(),
    username: c.username,
    title: c.title,
    isActive: c.isActive,
    subscribers: c.subscribers,
    avatar: c.avatar,
  };
}
