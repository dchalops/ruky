import { Module } from '@nestjs/common';
import { GatewayController } from './gateway.controller';

/** Must be imported LAST in AppModule so its wildcard never shadows real routes. */
@Module({
  controllers: [GatewayController],
})
export class GatewayModule {}
