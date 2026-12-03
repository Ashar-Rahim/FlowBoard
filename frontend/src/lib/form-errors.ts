import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { errorMessage, isApiError } from '@/api/errors';

/**
 * Put a server error on the form: field messages go inline under their fields
 * (`map` renames server fields, e.g. new_password → password), anything else
 * goes to `root.server` for a banner. Returns true if any field got an error.
 */
export function applyServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
  map: Record<string, Path<T>> = {},
): boolean {
  let placed = false;
  if (isApiError(error)) {
    for (const [serverField, messages] of Object.entries(error.fields)) {
      const name = map[serverField] ?? (serverField as Path<T>);
      if (fields.includes(name) && messages[0]) {
        setError(name, { type: 'server', message: messages[0] }, { shouldFocus: !placed });
        placed = true;
      }
    }
  }
  if (!placed) {
    const nonField = isApiError(error) ? error.fields.non_field_errors?.[0] : undefined;
    setError('root.server' as Path<T>, { type: 'server', message: nonField ?? errorMessage(error) });
  }
  return placed;
}
