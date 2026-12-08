import type { AccessTokenPayload } from './jwt';

/** The verified access-token payload attached to `req.user` by AuthGuard (`id` mirrors `sub`). */
export type AuthUser = AccessTokenPayload & { id: string };
