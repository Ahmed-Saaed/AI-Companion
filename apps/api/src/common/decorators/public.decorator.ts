import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_ROUTE_KEY = 'ai-companion:isPublicRoute';

/**
 * Marks liveness, readiness, and public auth endpoints so the global session guard
 * introduced in Slice 1 (Feature 5) can allow unauthenticated probe requests cleanly.
 */
export const Public = () => SetMetadata(IS_PUBLIC_ROUTE_KEY, true);
