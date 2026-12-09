import { Module } from '@nestjs/common';
import { DriversController, VehicleTripsController } from './drivers.controller';
import { ClientsController } from '../clients/clients.controller';
import { BookingsModule } from '../bookings/bookings.module';

@Module({
  imports: [BookingsModule],
  controllers: [DriversController, ClientsController, VehicleTripsController],
})
export class DriversModule {}
