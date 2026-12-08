import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { argon2, createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { AuthUser } from './auth.types';
import { DatabaseService, Queryable } from '../database/client';
import { parseTtlSeconds, signAccessToken } from './jwt';
import { MailService } from '../infrastructure/mail/mail.service';

const scrypt = promisify(scryptCallback) as (password: string, salt: string, keylen: number) => Promise<Buffer>;
const argon2id = promisify(argon2) as (
  algorithm: 'argon2id',
  parameters: { message: string; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number },
) => Promise<Buffer>;
const REGISTRATION_FIELDS = ['businessName', 'businessCategory', 'email', 'phone', 'address', 'password'];
// A fixed hash compared against when the account does not exist, so login timing does not reveal accounts.
const DUMMY_HASH = '$argon2id$v=19$m=19456,t=2,p=1$' + Buffer.alloc(16).toString('base64url') + '$' + '0'.repeat(64);

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}
function assertStrongPassword(password: unknown) {
  const value = typeof password === 'string' ? password : '';
  if (value.length < 12 || value.length > 256 || !/[A-Z]/.test(value) || !/[a-z]/.test(value) || !/[0-9]/.test(value)) {
    throw new BadRequestException({
      code: 'WEAK_PASSWORD',
      message: 'Password must be 12-256 characters and include upper-case, lower-case and a digit',
    });
  }
  return value;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
  ) {}

  async register(input: Record<string, unknown>) {
    const unknown = Object.keys(input ?? {}).filter((k) => !REGISTRATION_FIELDS.includes(k));
    if (unknown.length)
      throw new BadRequestException({
        code: 'UNKNOWN_FIELDS',
        message: 'Registration accepts only the six documented fields',
        details: { unknown },
      });
    const businessName = text(input.businessName),
      businessCategory = text(input.businessCategory),
      phone = text(input.phone),
      address = text(input.address);
    const email = text(input.email).toLowerCase();
    if (!businessName || !businessCategory || !isEmail(email) || !phone || !address)
      throw new BadRequestException('All registration fields are required and email must be valid');
    const password = assertStrongPassword(input.password);
    const passwordHash = await this.hashPassword(password);
    try {
      return await this.db.system(() =>
        this.db.transaction(async (client) => {
          const result = await client.query('select * from register_business($1,$2,$3,$4,$5,$6)', [
            businessName,
            businessCategory,
            email,
            phone,
            address,
            passwordHash,
          ]);
          const row = result.rows[0];
          if (!row) throw new ConflictException('Registration failed');
          const verificationToken = randomBytes(32).toString('base64url');
          await client.query(
            "insert into email_verification_tokens(user_id,token_hash,expires_at) values($1,$2,now()+interval '24 hours')",
            [row.user_id, hashToken(verificationToken)],
          );
          await this.mail.enqueue(client, row.tenant_id, row.email, { kind: 'verify_email', token: verificationToken });
          const tokens = await this.issue(client, row.user_id, row.email, row.tenant_id, 'admin');
          return {
            userId: row.user_id,
            tenantId: row.tenant_id,
            businessName: row.business_name,
            businessCategory: row.business_category,
            role: 'admin',
            onboardingStatus: row.onboarding_status,
            emailVerificationRequired: true,
            verificationToken: this.devToken(verificationToken),
            ...tokens,
          };
        }),
      );
    } catch (error: any) {
      if (error?.code === '23505') throw new ConflictException('Account already exists');
      if (error?.code === '22023') throw new BadRequestException('Invalid business category');
      throw error;
    }
  }

  async login(emailInput: unknown, password: unknown) {
    const email = text(emailInput).toLowerCase();
    return this.db.system(async () => {
      const result = await this.db.query(
        `select u.id,u.email,u.password_hash,m.tenant_id,r.code role
           from users u
           join memberships m on m.user_id=u.id
           join roles r on r.id=m.role_id
           join tenants t on t.id=m.tenant_id
          where u.email=$1 and u.status='active' and t.status='active'
          order by m.created_at
          limit 1`,
        [email],
      );
      const row = result.rows[0];
      const valid = await this.verifyPassword(typeof password === 'string' ? password : '', row?.password_hash ?? DUMMY_HASH);
      if (!row || !valid) throw new UnauthorizedException('Invalid credentials');
      return this.db.transaction(async (client) => {
        // Transparently upgrade legacy scrypt hashes after a successful login.
        if (String(row.password_hash).startsWith('scrypt$')) {
          await client.query('update users set password_hash=$1 where id=$2', [await this.hashPassword(String(password)), row.id]);
        }
        return this.issue(client, row.id, row.email, row.tenant_id, row.role);
      });
    });
  }

  async acceptInvitation(tokenInput: unknown, passwordInput: unknown) {
    const token = text(tokenInput);
    if (!token) throw new BadRequestException('Invitation token is required');
    const password = typeof passwordInput === 'string' ? passwordInput : '';
    return this.db.system(() =>
      this.db.transaction(async (client) => {
        // Claim the invitation atomically so it can be used only once.
        const claimed = await client.query(
          `update invitations set accepted_at=now() where token_hash=$1 and accepted_at is null and expires_at>now()
           returning id,tenant_id,email,role_code`,
          [hashToken(token)],
        );
        const invitation = claimed.rows[0];
        if (!invitation) throw new UnauthorizedException('Invalid or expired invitation');
        const role = await client.query("select id from roles where code=$1 and tier='tenant'", [invitation.role_code]);
        if (!role.rowCount) throw new ConflictException('Invitation role is not configured');

        const existing = await client.query('select id,email,password_hash,status from users where email=$1', [invitation.email]);
        let user = existing.rows[0];
        if (user) {
          // Never overwrite an existing account's password from an invitation: prove ownership instead.
          if (user.status !== 'active' || !(await this.verifyPassword(password, user.password_hash))) {
            throw new UnauthorizedException('An account with this email exists; sign in with its current password to accept');
          }
        } else {
          assertStrongPassword(password);
          user = (
            await client.query('insert into users(email,password_hash,email_verified_at) values($1,$2,now()) returning id,email', [
              invitation.email,
              await this.hashPassword(password),
            ])
          ).rows[0];
        }
        await client.query(
          'insert into memberships(tenant_id,user_id,role_id) values($1,$2,$3) on conflict(tenant_id,user_id) do update set role_id=excluded.role_id',
          [invitation.tenant_id, user.id, role.rows[0].id],
        );
        await client.query(
          `insert into staff_profiles(tenant_id,user_id,designation,display_name)
           select $1,$2,$3,$4 where not exists (select 1 from staff_profiles where tenant_id=$1 and user_id=$2)`,
          [invitation.tenant_id, user.id, invitation.role_code, String(user.email).split('@')[0]],
        );
        await client.query(
          "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id) values($1,$2,'auth.invitation.accept','invitation',$3)",
          [invitation.tenant_id, user.id, invitation.id],
        );
        const tokens = await this.issue(client, user.id, user.email, invitation.tenant_id, invitation.role_code);
        return { tenantId: invitation.tenant_id, email: user.email, role: invitation.role_code, ...tokens };
      }),
    );
  }

  async refresh(refreshTokenInput: unknown) {
    const refreshToken = text(refreshTokenInput);
    if (!refreshToken) throw new UnauthorizedException('Invalid refresh token');
    return this.db
      .system(() =>
        this.db.transaction(async (client) => {
          const found = await client.query(
            'select id,user_id,family_id,tenant_id,expires_at,revoked_at from refresh_tokens where token_hash=$1 for update',
            [hashToken(refreshToken)],
          );
          const token = found.rows[0];
          if (!token) throw new UnauthorizedException('Invalid refresh token');
          if (token.revoked_at) {
            // A rotated token was presented again: assume theft and revoke the whole family.
            await client.query('update refresh_tokens set revoked_at=coalesce(revoked_at,now()) where family_id=$1', [token.family_id]);
            return { reuse: true as const };
          }
          if (new Date(token.expires_at).getTime() <= Date.now()) throw new UnauthorizedException('Refresh token expired');
          await client.query('update refresh_tokens set revoked_at=now() where id=$1', [token.id]);
          const member = await client.query(
            `select u.email,m.tenant_id,r.code role
             from users u join memberships m on m.user_id=u.id join roles r on r.id=m.role_id join tenants t on t.id=m.tenant_id
            where u.id=$1 and u.status='active' and t.status='active' and ($2::uuid is null or m.tenant_id=$2)
            order by m.created_at limit 1`,
            [token.user_id, token.tenant_id],
          );
          if (!member.rowCount) throw new UnauthorizedException('Account or tenant is no longer active');
          const row = member.rows[0];
          return this.issue(client, token.user_id, row.email, row.tenant_id, row.role, token.family_id);
        }),
      )
      .then((result) => {
        // Thrown outside the transaction so the family revocation above is committed.
        if ('reuse' in result) throw new UnauthorizedException('Refresh token reuse detected');
        return result;
      });
  }

  async logout(refreshToken: unknown) {
    const token = text(refreshToken);
    if (token)
      await this.db.system(() =>
        this.db.query('update refresh_tokens set revoked_at=coalesce(revoked_at,now()) where token_hash=$1', [hashToken(token)]),
      );
    return { success: true };
  }

  async logoutAll(userId: string) {
    await this.db.system(() =>
      this.db.query('update refresh_tokens set revoked_at=now() where user_id=$1 and revoked_at is null', [userId]),
    );
    return { success: true };
  }

  async sessions(userId: string) {
    return (
      await this.db.system(() =>
        this.db.query(
          'select id,family_id,tenant_id,created_at,expires_at,revoked_at from refresh_tokens where user_id=$1 order by created_at desc limit 100',
          [userId],
        ),
      )
    ).rows;
  }

  async revokeSession(userId: string, sessionId: string) {
    const r = await this.db.system(() =>
      this.db.query('update refresh_tokens set revoked_at=coalesce(revoked_at,now()) where id=$1 and user_id=$2 returning id', [
        sessionId,
        userId,
      ]),
    );
    if (!r.rowCount) throw new NotFoundException('Session not found');
    return { success: true };
  }

  async me(user: AuthUser) {
    const r = await this.db.system(() =>
      this.db.query('select id,email,display_name,phone,email_verified_at,status from users where id=$1', [user.sub]),
    );
    if (!r.rowCount) throw new UnauthorizedException('User not found');
    return { ...r.rows[0], tenantId: user.tenantId, role: user.role, permissions: user.permissions };
  }

  async updateProfile(userId: string, body: Record<string, unknown>) {
    const displayName = body?.displayName === undefined ? null : text(body.displayName);
    const phone = body?.phone === undefined ? null : text(body.phone);
    if ((displayName !== null && (displayName.length < 1 || displayName.length > 120)) || (phone !== null && phone.length > 40))
      throw new BadRequestException('Invalid profile values');
    const r = await this.db.system(() =>
      this.db.query(
        'update users set display_name=coalesce($2,display_name),phone=coalesce($3,phone) where id=$1 returning id,email,display_name,phone,email_verified_at,status',
        [userId, displayName, phone],
      ),
    );
    if (!r.rowCount) throw new UnauthorizedException('User not found');
    return r.rows[0];
  }

  async changePassword(userId: string, currentPassword: unknown, newPassword: unknown) {
    const next = assertStrongPassword(newPassword);
    return this.db.system(async () => {
      const r = await this.db.query('select password_hash from users where id=$1', [userId]);
      if (!r.rowCount || !(await this.verifyPassword(typeof currentPassword === 'string' ? currentPassword : '', r.rows[0].password_hash)))
        throw new UnauthorizedException('Current password is invalid');
      const hash = await this.hashPassword(next);
      await this.db.transaction(async (client) => {
        await client.query('update users set password_hash=$1 where id=$2', [hash, userId]);
        await client.query('update refresh_tokens set revoked_at=now() where user_id=$1 and revoked_at is null', [userId]);
      });
      return { success: true };
    });
  }

  async switchTenant(userId: string, tenantId: unknown) {
    const target = text(tenantId);
    if (!/^[0-9a-f-]{36}$/i.test(target)) throw new BadRequestException('tenantId must be a UUID');
    return this.db.system(async () => {
      const r = await this.db.query(
        "select u.email,m.tenant_id,r.code role from users u join memberships m on m.user_id=u.id join roles r on r.id=m.role_id join tenants t on t.id=m.tenant_id where u.id=$1 and m.tenant_id=$2 and t.status='active' and u.status='active'",
        [userId, target],
      );
      if (!r.rowCount) throw new UnauthorizedException('Tenant membership is not active');
      return this.db.transaction((client) => this.issue(client, userId, r.rows[0].email, target, r.rows[0].role));
    });
  }

  async forgotPassword(emailInput: unknown) {
    const email = text(emailInput).toLowerCase();
    // Same response whether or not the account exists (account-enumeration resistance).
    if (!isEmail(email)) return { success: true };
    return this.db.system(async () => {
      const r = await this.db.query("select id from users where email=$1 and status='active' limit 1", [email]);
      if (!r.rowCount) return { success: true };
      const token = randomBytes(32).toString('base64url');
      await this.db.transaction(async (client) => {
        await client.query("insert into password_reset_tokens(user_id,token_hash,expires_at) values($1,$2,now()+interval '30 minutes')", [
          r.rows[0].id,
          hashToken(token),
        ]);
        await this.mail.enqueue(client, null, email, { kind: 'reset_password', token });
      });
      return { success: true, token: this.devToken(token) };
    });
  }

  async resetPassword(tokenInput: unknown, passwordInput: unknown) {
    const password = assertStrongPassword(passwordInput);
    const passwordHash = await this.hashPassword(password);
    return this.db.system(() =>
      this.db.transaction(async (client) => {
        const r = await client.query(
          'update password_reset_tokens set used_at=now() where token_hash=$1 and used_at is null and expires_at>now() returning user_id',
          [hashToken(text(tokenInput))],
        );
        if (!r.rowCount) throw new UnauthorizedException('Invalid reset token');
        await client.query('update users set password_hash=$1 where id=$2', [passwordHash, r.rows[0].user_id]);
        await client.query('update refresh_tokens set revoked_at=coalesce(revoked_at,now()) where user_id=$1', [r.rows[0].user_id]);
        return { success: true };
      }),
    );
  }

  async verifyEmail(tokenInput: unknown) {
    return this.db.system(() =>
      this.db.transaction(async (client) => {
        const r = await client.query(
          'update email_verification_tokens set used_at=now() where token_hash=$1 and used_at is null and expires_at>now() returning user_id',
          [hashToken(text(tokenInput))],
        );
        if (!r.rowCount) throw new UnauthorizedException('Invalid verification token');
        await client.query('update users set email_verified_at=coalesce(email_verified_at,now()) where id=$1', [r.rows[0].user_id]);
        return { success: true };
      }),
    );
  }

  async resendVerification(emailInput: unknown) {
    const email = text(emailInput).toLowerCase();
    return this.db.system(async () => {
      const r = await this.db.query('select id,email_verified_at from users where email=$1', [email]);
      if (!r.rowCount || r.rows[0].email_verified_at) return { success: true };
      const token = randomBytes(32).toString('base64url');
      await this.db.transaction(async (client) => {
        await client.query("insert into email_verification_tokens(user_id,token_hash,expires_at) values($1,$2,now()+interval '24 hours')", [
          r.rows[0].id,
          hashToken(token),
        ]);
        await this.mail.enqueue(client, null, email, { kind: 'verify_email', token });
      });
      return { success: true, verificationToken: this.devToken(token) };
    });
  }

  /** One-time tokens are echoed in responses only when EXPOSE_DEV_TOKENS is on (never in production; see config/env.ts). */
  devToken(token: string): string | undefined {
    return this.config.get<boolean>('EXPOSE_DEV_TOKENS') === true && this.config.get('NODE_ENV') !== 'production' ? token : undefined;
  }

  /** Issue an access token without a new refresh token. */
  signAccess(claims: { sub: string; email: string; tenantId: string; role: string; permissions: string[] }) {
    return signAccessToken(claims, this.config.getOrThrow<string>('JWT_ACCESS_SECRET'), this.ttl());
  }

  private ttl() {
    return parseTtlSeconds(this.config.get<string>('JWT_ACCESS_TTL'));
  }

  private async permissions(client: Queryable, userId: string, tenantId: string): Promise<string[]> {
    const r = await client.query(
      'select distinct p.key from memberships m join role_permissions rp on rp.role_id=m.role_id join permissions p on p.id=rp.permission_id where m.user_id=$1 and m.tenant_id=$2 order by p.key',
      [userId, tenantId],
    );
    return r.rows.map((x) => x.key);
  }

  private async issue(client: Queryable, userId: string, email: string, tenantId: string, role: string, familyId: string = randomUUID()) {
    const permissions = await this.permissions(client, userId, tenantId);
    const accessToken = this.signAccess({ sub: userId, email, tenantId, role, permissions });
    const refreshToken = randomBytes(48).toString('base64url');
    await client.query(
      'insert into refresh_tokens(user_id,family_id,tenant_id,token_hash,expires_at) values($1,$2,$3,$4,now()+make_interval(days=>$5))',
      [userId, familyId, tenantId, hashToken(refreshToken), this.config.getOrThrow<number>('REFRESH_TOKEN_TTL_DAYS')],
    );
    return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: this.ttl() };
  }

  private async hashPassword(password: string) {
    const nonce = randomBytes(16);
    const derived = await argon2id('argon2id', {
      message: password,
      nonce,
      parallelism: 1,
      tagLength: 32,
      memory: 19456,
      passes: 2,
    });
    return `$argon2id$v=19$m=19456,t=2,p=1$${nonce.toString('base64url')}$${derived.toString('base64url')}`;
  }

  private async verifyPassword(password: string, stored: string) {
    const value = String(stored ?? '');
    if (value.startsWith('$argon2id$')) {
      const parts = value.split('$');
      if (parts.length !== 6 || parts[1] !== 'argon2id' || parts[2] !== 'v=19' || !parts[3] || !parts[4] || !parts[5]) return false;
      const params = Object.fromEntries(parts[3].split(',').map((item) => item.split('='))) as Record<string, string>;
      const nonce = Buffer.from(parts[4], 'base64url');
      const expected = Buffer.from(parts[5], 'base64url');
      if (!nonce.length || !expected.length || params.m !== '19456' || params.t !== '2' || params.p !== '1') return false;
      const derived = await argon2id('argon2id', {
        message: password,
        nonce,
        parallelism: 1,
        tagLength: expected.length,
        memory: 19456,
        passes: 2,
      });
      return expected.length === derived.length && timingSafeEqual(expected, derived);
    }
    const [scheme, salt, hex] = value.split('$');
    if (scheme !== 'scrypt' || !salt || !hex) return false;
    const derived = await scrypt(password, salt, 64);
    const expected = Buffer.from(hex, 'hex');
    return expected.length === derived.length && timingSafeEqual(expected, derived);
  }
}
