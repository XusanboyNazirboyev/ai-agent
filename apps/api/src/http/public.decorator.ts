import { SetMetadata } from '@nestjs/common';

/**
 * Marks a controller or handler as public by design (webhooks, sign-in,
 * health, ...). No behaviour: `architecture.spec.ts` requires every
 * controller handler to carry either `@UseGuards(...)` or `@Public()`.
 */
export const IS_PUBLIC_KEY = 'agentcore:public';
export const Public = (): ClassDecorator & MethodDecorator =>
  SetMetadata(IS_PUBLIC_KEY, true);
