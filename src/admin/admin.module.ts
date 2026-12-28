import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller.js';
import { InvitesService } from './invites.service.js';

@Module({ controllers: [AdminController], providers: [InvitesService], exports: [InvitesService] })
export class AdminModule {}
