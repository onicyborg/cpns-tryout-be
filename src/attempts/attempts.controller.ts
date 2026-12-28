import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/auth.guard.js';
import { IdPipe, page, ZodPipe } from '../common/zod.pipe.js';
import { PracticesService } from './practices.service.js';
import { ProgressService } from './progress.service.js';
import { TryoutsService } from './tryouts.service.js';

const mode = z.enum(['FULL', 'TWK', 'TIU', 'TKP']);
const startSchema = z.object({ mode });
const practiceSchema = z.object({ category: z.string().max(60) });
const answerSchema = z.object({ answer: z.enum(['A', 'B', 'C', 'D', 'E']) });
const historySchema = z.object({ kind: z.enum(['TRYOUT', 'PRACTICE']).default('TRYOUT'), mode: mode.optional(), page });
const position = new ZodPipe(z.coerce.number().int().min(1).max(500));
const answer = new ZodPipe(answerSchema);

@Controller('tryouts')
export class TryoutsController {
  constructor(@Inject(TryoutsService) private readonly tryouts: TryoutsService) {}

  @Get('options')
  options(@CurrentUser() user: AuthUser) {
    return this.tryouts.options(user.id);
  }

  @Post()
  start(@CurrentUser() user: AuthUser, @Body(new ZodPipe(startSchema)) body: z.output<typeof startSchema>) {
    return this.tryouts.start(user.id, body.mode);
  }

  @Get(':id')
  exam(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string) {
    return this.tryouts.exam(user.id, id);
  }

  @Put(':id/questions/:position/answer')
  answer(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string, @Param('position', position) at: number, @Body(answer) body: z.output<typeof answerSchema>) {
    return this.tryouts.answer(user.id, id, at, body.answer);
  }

  @Post(':id/finish')
  @HttpCode(204)
  finish(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string) {
    return this.tryouts.finish(user.id, id);
  }

  @Get(':id/result')
  result(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string) {
    return this.tryouts.result(user.id, id);
  }

  @Get(':id/questions/:position/review')
  review(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string, @Param('position', position) at: number) {
    return this.tryouts.review(user.id, id, at);
  }
}

@Controller('practices')
export class PracticesController {
  constructor(@Inject(PracticesService) private readonly practices: PracticesService) {}

  @Post()
  start(@CurrentUser() user: AuthUser, @Body(new ZodPipe(practiceSchema)) body: z.output<typeof practiceSchema>) {
    return this.practices.start(user.id, body.category);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string) {
    return this.practices.get(user.id, id);
  }

  @Post(':id/questions/:position/answer')
  @HttpCode(200)
  answer(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string, @Param('position', position) at: number, @Body(answer) body: z.output<typeof answerSchema>) {
    return this.practices.answer(user.id, id, at, body.answer);
  }
}

@Controller()
export class ProgressController {
  constructor(@Inject(ProgressService) private readonly progress: ProgressService) {}

  @Get('home')
  home(@CurrentUser() user: AuthUser) {
    return this.progress.home(user.id);
  }

  @Get('history')
  history(@CurrentUser() user: AuthUser, @Query(new ZodPipe(historySchema)) query: z.output<typeof historySchema>) {
    return this.progress.history(user.id, query);
  }
}
