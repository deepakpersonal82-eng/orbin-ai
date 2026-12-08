'use client';

import { useAuth } from '@/lib/auth';
import { useLookups } from '@/lib/queries';
import { Select } from '@/components/ui/form';

/**
 * Picker for assigning a record to a team member. The backend expects a user id, so only staff profiles linked
 * to a user account are offered, plus the signed-in user (who may have no staff profile). An empty value unassigns.
 */
export function AssignSelect({
  value,
  onChange,
  disabled,
  label = 'Assign to',
  className,
}: {
  value: string | null;
  onChange: (userId: string | null) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  const { assignable, staff, userName } = useLookups();
  const { user } = useAuth();
  const meListed = !user || assignable.some((s) => s.user_id === user.id);
  const known = !value || value === user?.id || assignable.some((s) => s.user_id === value);
  return (
    <Select
      aria-label={label}
      className={className}
      value={value ?? ''}
      disabled={disabled || staff.isLoading}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">Unassigned</option>
      {!meListed && user && <option value={user.id}>Me ({user.display_name || user.email})</option>}
      {!known && value && <option value={value}>{userName(value)}</option>}
      {assignable.map((s) => (
        <option key={s.id} value={s.user_id!}>
          {s.display_name || s.email}
        </option>
      ))}
    </Select>
  );
}
