import { cn } from "@/lib/cn";

interface FormFieldProps {
  label:     string;
  hint?:     string;
  error?:    string;
  required?: boolean;
  htmlFor?:  string;
  children:  React.ReactNode;
  className?: string;
}

/** Label + input slot + hint/error text. Compose with Input, Select, Textarea. */
export function FormField({
  label,
  hint,
  error,
  required,
  htmlFor,
  children,
  className,
}: FormFieldProps) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label
        htmlFor={htmlFor}
        className="text-sm font-semibold text-ink"
      >
        {label}
        {required && <span className="ml-0.5 text-red-500" aria-hidden>*</span>}
      </label>

      {children}

      {error ? (
        <p className="text-xs text-red-600" role="alert">{error}</p>
      ) : hint ? (
        <p className="text-xs text-gray-400">{hint}</p>
      ) : null}
    </div>
  );
}
