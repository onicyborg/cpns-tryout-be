import { Module } from '@nestjs/common';
import { AttemptsService } from './attempts.service.js';
import { PracticesController, ProgressController, TryoutsController } from './attempts.controller.js';
import { PracticesService } from './practices.service.js';
import { ProgressService } from './progress.service.js';
import { TryoutsService } from './tryouts.service.js';

@Module({
  controllers: [TryoutsController, PracticesController, ProgressController],
  providers: [AttemptsService, TryoutsService, PracticesService, ProgressService],
  exports: [TryoutsService],
})
export class AttemptsModule {}
