import { Controller, Get } from '@nestjs/common';
import { Public } from '../http/public.decorator.js';

@Controller('health')
@Public()
export class HealthController {
  @Get()
  getHealth(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
