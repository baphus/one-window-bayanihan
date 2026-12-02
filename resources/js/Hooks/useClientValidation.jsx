import { useCallback, useState } from 'react';

/**
 * Runs a Zod schema against the current form data and reports every issue
 * through `setError`, which is expected to write into the same Inertia `errors`
 * bag the server writes to — so a client failure renders exactly like a
 * server failure, under the field, with the field's aria attributes set.
 *
 * `touched` tracks which fields the user has interacted with, so an error is
 * not shown for a field the user has not reached yet.
 */
export default function useClientValidation(schema, data, setError) {
  const [isValid, setIsValid] = useState(true);
  const [touched, setTouched] = useState({});

  const markTouched = useCallback((field) => {
    setTouched((current) => (current[field] ? current : { ...current, [field]: true }));
  }, []);

  /**
   * Validate the fields of the current form that are actually in use.
   *
   * `visibleFields` narrows the schema to the inputs rendered for this role,
   * so an invite payload (email only) is not asked for a date of birth.
   *
   * @param  string[]|null  $visibleFields
   */
  const validateFields = (visibleFields = null) => {
    // Only fields present in the submitted data can be judged. A key the form
    // never set (with a `null` default) is treated as "not on screen".
    const presentFields = visibleFields
      ? visibleFields.filter((field) => data[field] !== undefined)
      : Object.keys(data);

    const result = schema.safeParse(data);
    if (result.success) {
      setIsValid(true);
      return true;
    }

    const allowed = new Set(presentFields);
    const issues = result.error.issues.filter((issue) => allowed.has(issue.path.join('.')));
    if (issues.length === 0) {
      setIsValid(true);
      return true;
    }

    setIsValid(false);
    const reported = new Set();
    for (const issue of issues) {
      const field = issue.path.join('.');
      if (reported.has(field)) continue;
      reported.add(field);
      setError(field, issue.message);
    }

    // Everything just reported counts as touched, so a later partial
    // revalidate cannot hide an error the user has already seen.
    setTouched(Object.fromEntries([...reported].map((field) => [field, true])));

    return false;
  };

  /** Validate every field the schema covers. */
  const validate = () => validateFields(null);

  /**
   * Validate one field as the user leaves it. Silent when the value is
   * acceptable, so a blur on an untouched optional field cannot add noise.
   */
  const validateField = useCallback((field) => {
    markTouched(field);
    // Nothing to check for a field this form does not carry (e.g. invite mode
    // posting only an email).
    if (data[field] === undefined) return true;

    const result = schema.safeParse(data);
    if (result.success) {
      setIsValid(true);
      return true;
    }

    const issue = result.error.issues.find((entry) => entry.path.join('.') === field);
    if (issue) {
      setIsValid(false);
      setError(field, issue.message);
      return false;
    }

    return true;
  }, [schema, data, setError, markTouched]);

  return { validate, validateFields, validateField, markTouched, touched, isValid };
}
