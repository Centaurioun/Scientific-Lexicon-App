import { useId, type CSSProperties, type ReactNode } from 'react';

export interface FormFieldControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

export interface FormFieldProps {
  /** Visible or screen-reader-only label text bound via htmlFor. */
  label: ReactNode;
  /** Optional explicit control id; defaults to React 19 useId(). */
  id?: string;
  /** Optional helper/hint text linked to the control via aria-describedby. */
  hint?: ReactNode;
  /** Optional field-level error text; sets aria-invalid="true" and links via aria-describedby. */
  error?: ReactNode;
  /** Visually hides the label using .sr-only while keeping it programmatically associated. */
  hideLabel?: boolean;
  /** Optional extra className on the outer .field container. */
  className?: string;
  /** Optional inline style on the outer .field container. */
  style?: CSSProperties;
  /** Optional extra className on the <label> element. */
  labelClassName?: string;
  /** Render prop receiving bound id, aria-invalid, and aria-describedby attributes. */
  children: (controlProps: FormFieldControlProps) => ReactNode;
}

function hasContent(value: ReactNode): boolean {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  return true;
}

export function FormField({
  label,
  id: explicitId,
  hint,
  error,
  hideLabel = false,
  className,
  style,
  labelClassName,
  children,
}: FormFieldProps) {
  const generatedId = useId();
  const controlId = explicitId ?? generatedId;
  const hintId = `${generatedId}-hint`;
  const errorId = `${generatedId}-error`;

  const showHint = hasContent(hint);
  const showError = hasContent(error);

  const describedByIds: string[] = [];
  if (showHint) describedByIds.push(hintId);
  if (showError) describedByIds.push(errorId);

  const controlProps: FormFieldControlProps = {
    id: controlId,
    ...(showError ? { 'aria-invalid': true } : {}),
    ...(describedByIds.length > 0 ? { 'aria-describedby': describedByIds.join(' ') } : {}),
  };

  const containerClass = className ? `field ${className}` : 'field';
  const computedLabelClass = hideLabel
    ? labelClassName
      ? `sr-only ${labelClassName}`
      : 'sr-only'
    : labelClassName;

  return (
    <div className={containerClass} style={style}>
      <label htmlFor={controlId} className={computedLabelClass}>
        {label}
      </label>
      {children(controlProps)}
      {showHint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      {showError && (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
