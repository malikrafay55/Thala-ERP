import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { useState } from "react";
import type { Choice } from "./vocab";
import { countries, diagnoses } from "./vocab";

/** Text, date, number or tel input with a visible label. */
export function Field({
  name,
  label,
  type = "text",
  required = false,
  value,
  hint,
  className,
  ...rest
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  value?: string | number | null;
  hint?: string;
} & Omit<
  React.ComponentProps<"input">,
  "value" | "name" | "type" | "required"
>) {
  return (
    <label className={className}>
      {label}
      <Input
        dir={type === "text" ? "auto" : undefined}
        name={name}
        type={type}
        required={required}
        defaultValue={value ?? ""}
        {...rest}
      />
      {hint && (
        <small className="mt-1 block text-caption text-muted-foreground">
          {hint}
        </small>
      )}
    </label>
  );
}

/** Prefilled dropdown. Without a value, a disabled placeholder asks for a choice. */
export function ChoiceField({
  name,
  label,
  items,
  value,
  required = true,
  placeholder,
  onChange,
  className,
}: {
  name: string;
  label: string;
  items: Choice[];
  value?: string | null;
  required?: boolean;
  placeholder?: string;
  onChange?: (v: string) => void;
  className?: string;
}) {
  return (
    <label className={className}>
      {label}
      <NativeSelect
        name={name}
        required={required}
        defaultValue={value ?? ""}
        onChange={(e) => onChange?.(e.target.value)}
      >
        <option value="" disabled={required}>
          {placeholder ?? (required ? "Select" : "Not recorded")}
        </option>
        {items.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}

/** Diagnosis preset list with a free-text entry when "Other" is chosen. */
export function DiagnosisField({ value }: { value?: string | null }) {
  const known = !value || diagnoses.includes(value),
    [preset, setPreset] = useState(value ? (known ? value : "Other") : "");
  return (
    <>
      <ChoiceField
        name="diagnosis_preset"
        label="Diagnosis"
        items={diagnoses.map((d) => [d, d])}
        value={preset}
        onChange={setPreset}
        placeholder="Select diagnosis"
      />
      {preset === "Other" && (
        <Field
          name="diagnosis_other"
          label="Specify diagnosis"
          required
          maxLength={200}
          value={known || value === "Other" ? "" : value}
        />
      )}
    </>
  );
}
export function diagnosis(data: FormData) {
  const preset = String(data.get("diagnosis_preset") ?? "").trim();
  return preset === "Other"
    ? String(data.get("diagnosis_other") ?? "").trim() || "Other"
    : preset;
}

/** Country dropdown defaulting to Pakistan, with the common diaspora countries and "Other". */
export function CountryField({ value }: { value?: string | null }) {
  const listed = (v: string) => countries.includes(v) && v !== "Other",
    start =
      value == null
        ? "Pakistan"
        : value === ""
          ? ""
          : listed(value)
            ? value
            : "Other",
    [choice, setChoice] = useState(start);
  return (
    <>
      <label>
        Country
        <NativeSelect
          name="country_choice"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">Not recorded</option>
          {countries.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </NativeSelect>
      </label>
      {choice === "Other" && (
        <Field
          name="country_other"
          label="Specify Country"
          required
          maxLength={80}
          value={value && !listed(value) && value !== "Other" ? value : ""}
        />
      )}
    </>
  );
}
export function country(data: FormData) {
  const choice = String(data.get("country_choice") ?? "").trim();
  return choice === "Other"
    ? String(data.get("country_other") ?? "").trim() || null
    : choice || null;
}
