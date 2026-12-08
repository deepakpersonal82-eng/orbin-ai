'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowRight, CheckCircle2, MailCheck } from 'lucide-react';
import { api, errorMessage, type TokenPair } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk } from '@/lib/queries';
import type { BusinessCategory } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/display';

/** Backend password rule (auth.service.ts assertStrongPassword). */
export const strongPassword = z
  .string()
  .min(12, 'At least 12 characters')
  .max(256, 'At most 256 characters')
  .regex(/[A-Z]/, 'Include an upper-case letter')
  .regex(/[a-z]/, 'Include a lower-case letter')
  .regex(/[0-9]/, 'Include a digit');

function AuthHeading({ title, subtitle }: { title: string; subtitle?: React.ReactNode }) {
  return (
    <div className="mb-7">
      <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}
    </div>
  );
}

/* ---------------- Login ---------------- */

const loginSchema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password') });

export function LoginForm() {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      signIn(await api<TokenPair>('/auth/login', { method: 'POST', body: values, auth: false }));
    } catch (e) {
      setError(errorMessage(e, 'Unable to sign in'));
    }
  });

  return (
    <>
      <AuthHeading title="Welcome back" subtitle="Sign in to your ORBIN workspace." />
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Email" error={formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" placeholder="you@company.com" {...register('email')} />}
        </Field>
        <Field label="Password" error={formState.errors.password?.message}>
          {(p) => <Input {...p} type="password" autoComplete="current-password" {...register('password')} />}
        </Field>
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-[13px] font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Sign in <ArrowRight className="size-4" />
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        New to ORBIN?{' '}
        <Link href="/register" className="font-medium text-primary hover:underline">
          Create a business account
        </Link>
      </p>
    </>
  );
}

/* ---------------- Register ---------------- */

const registerSchema = z.object({
  businessName: z.string().trim().min(1, 'Business name is required').max(200),
  businessCategory: z.string().min(1, 'Choose a category'),
  email: z.string().trim().email('Enter a valid email'),
  phone: z.string().trim().min(5, 'Phone is required').max(40),
  address: z.string().trim().min(1, 'Address is required').max(500),
  password: strongPassword,
});

export function RegisterForm() {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const categories = useQuery({ queryKey: qk.categories, queryFn: () => api<BusinessCategory[]>('/public/business-categories', { auth: false }), staleTime: 3600_000 });
  const { register, handleSubmit, formState } = useForm<z.infer<typeof registerSchema>>({ resolver: zodResolver(registerSchema), defaultValues: { businessCategory: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      signIn(await api<TokenPair>('/auth/register', { method: 'POST', body: values, auth: false }));
    } catch (e) {
      setError(errorMessage(e, 'Registration failed'));
    }
  });

  return (
    <>
      <AuthHeading title="Create your workspace" subtitle="Set up your business and your first AI receptionist." />
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Business name" error={formState.errors.businessName?.message} required>
          {(p) => <Input {...p} autoComplete="organization" {...register('businessName')} />}
        </Field>
        <Field label="Category" error={formState.errors.businessCategory?.message ?? (categories.isError ? 'Could not load categories' : undefined)} required>
          {(p) => (
            <Select {...p} disabled={categories.isLoading} {...register('businessCategory')}>
              <option value="">{categories.isLoading ? 'Loading…' : 'Select a category'}</option>
              {categories.data?.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Work email" error={formState.errors.email?.message} required>
            {(p) => <Input {...p} type="email" autoComplete="email" {...register('email')} />}
          </Field>
          <Field label="Phone" error={formState.errors.phone?.message} required>
            {(p) => <Input {...p} type="tel" autoComplete="tel" placeholder="+91…" {...register('phone')} />}
          </Field>
        </div>
        <Field label="Business address" error={formState.errors.address?.message} required>
          {(p) => <Textarea {...p} rows={2} autoComplete="street-address" {...register('address')} />}
        </Field>
        <Field label="Password" error={formState.errors.password?.message} hint="12+ characters with upper-case, lower-case and a digit." required>
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('password')} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Create account <ArrowRight className="size-4" />
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}

/* ---------------- Forgot password ---------------- */

export function ForgotPasswordForm() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email: z.string().trim().email('Enter a valid email') })) });
  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: values, auth: false });
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  if (done)
    return (
      <div className="text-center">
        <MailCheck className="mx-auto size-10 text-primary" />
        <AuthHeading title="Check your inbox" subtitle="If an account exists for that email, we sent a link to reset your password. It expires in 30 minutes." />
        <Link href="/login" className="text-sm font-medium text-primary hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  return (
    <>
      <AuthHeading title="Reset your password" subtitle="Enter your account email and we'll send you a reset link." />
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Email" error={formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" {...register('email')} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Send reset link
        </Button>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="font-medium text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}

/* ---------------- Reset password (token from email link) ---------------- */

const resetSchema = z
  .object({ token: z.string().trim().min(1, 'Reset token is required'), password: strongPassword, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });

export function ResetPasswordForm() {
  const params = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema), defaultValues: { token: params.get('token') ?? '' } });
  const onSubmit = handleSubmit(async ({ token, password }) => {
    setError(null);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password }, auth: false });
      setDone(true);
      setTimeout(() => router.push('/login'), 1800);
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  if (done)
    return (
      <div className="text-center">
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <AuthHeading title="Password updated" subtitle="All other sessions were signed out. Redirecting to sign in…" />
      </div>
    );
  return (
    <>
      <AuthHeading title="Choose a new password" />
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        {!params.get('token') && (
          <Field label="Reset token" error={formState.errors.token?.message} hint="Paste the token from your reset email.">
            {(p) => <Input {...p} {...register('token')} />}
          </Field>
        )}
        <Field label="New password" error={formState.errors.password?.message} hint="12+ characters with upper-case, lower-case and a digit.">
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('password')} />}
        </Field>
        <Field label="Confirm password" error={formState.errors.confirm?.message}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('confirm')} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Update password
        </Button>
      </form>
    </>
  );
}

/* ---------------- Verify email ---------------- */

export function VerifyEmailForm() {
  const params = useSearchParams();
  const [status, setStatus] = useState<'idle' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const verify = useForm<{ token: string }>({ defaultValues: { token: params.get('token') ?? '' } });
  const resend = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email: z.string().trim().email('Enter a valid email') })) });

  if (status === 'done')
    return (
      <div className="text-center">
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <AuthHeading title="Email verified" subtitle="Thanks — your email address is confirmed." />
        <Link href="/" className="text-sm font-medium text-primary hover:underline">
          Continue to your workspace
        </Link>
      </div>
    );

  return (
    <>
      <AuthHeading title="Verify your email" subtitle="Confirm your email address using the token from your verification email." />
      <form
        className="space-y-4"
        onSubmit={verify.handleSubmit(async ({ token }) => {
          setError(null);
          try {
            await api('/auth/verify-email', { method: 'POST', body: { token }, auth: false });
            setStatus('done');
          } catch (e) {
            setError(errorMessage(e));
          }
        })}
      >
        <FormError message={error} />
        <Field label="Verification token">{(p) => <Input {...p} required {...verify.register('token', { required: true })} />}</Field>
        <Button type="submit" size="lg" className="w-full" loading={verify.formState.isSubmitting}>
          Verify email
        </Button>
      </form>
      <div className="mt-8 border-t border-border pt-6">
        <p className="mb-3 text-sm font-medium text-fg">Didn&apos;t get the email?</p>
        {resent ? (
          <Notice tone="success">If the address is registered and unverified, a new verification email is on its way.</Notice>
        ) : (
          <form
            className="flex gap-2"
            noValidate
            onSubmit={resend.handleSubmit(async (values) => {
              try {
                await api('/auth/resend-verification', { method: 'POST', body: values, auth: false });
                setResent(true);
              } catch (e) {
                setError(errorMessage(e));
              }
            })}
          >
            <div className="flex-1">
              <Input type="email" aria-label="Email" placeholder="you@company.com" aria-invalid={resend.formState.errors.email ? true : undefined} {...resend.register('email')} />
              {resend.formState.errors.email && <p className="mt-1 text-xs text-danger">{resend.formState.errors.email.message}</p>}
            </div>
            <Button type="submit" variant="secondary" loading={resend.formState.isSubmitting}>
              Resend
            </Button>
          </form>
        )}
      </div>
    </>
  );
}

/* ---------------- Accept invitation ---------------- */

export function AcceptInvitationForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ token: z.string().trim().min(1, 'Invitation token is required'), password: z.string().min(1, 'Enter a password') });
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { token: params.get('token') ?? '' } });
  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      signIn(await api<TokenPair>('/auth/invitations/accept', { method: 'POST', body: values, auth: false }));
      router.replace('/');
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <>
      <AuthHeading title="Join your team" subtitle="Accept your invitation to an ORBIN workspace." />
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        {!params.get('token') && (
          <Field label="Invitation token" error={formState.errors.token?.message}>
            {(p) => <Input {...p} {...register('token')} />}
          </Field>
        )}
        <Field
          label="Password"
          error={formState.errors.password?.message}
          hint="New to ORBIN? Choose a password (12+ chars, upper, lower, digit). Already have an account? Enter its current password."
        >
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('password')} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Accept invitation
        </Button>
      </form>
    </>
  );
}
