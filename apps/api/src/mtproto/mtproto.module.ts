import { Global, Module } from '@nestjs/common';
import { MtprotoClientService } from './mtproto.client.service';

@Global()
@Module({
  providers: [MtprotoClientService],
  exports: [MtprotoClientService],
})
export class MtprotoModule {}
