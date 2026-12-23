import { useState } from "react";
import { PasswordInput } from "../../../shared/ui/PasswordInput";
import { changePassword } from "../api";
import { FieldRow } from "./bits";
import { FormDialog } from "./FormDialog";

/** Change one's own password from the account menu; signs out on success. */
export function ChangePassword({
  close,
  done,
  returnFocus,
}: {
  close: () => void;
  done: () => void;
  returnFocus?: () => HTMLElement | null;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <FormDialog
      title="Change password"
      description="You are signed out after saving. Sign in again with the new password."
      submitLabel="Save and sign out"
      busy={busy}
      error={error}
      close={close}
      returnFocus={returnFocus}
      onSubmit={(form) => {
        const f = new FormData(form);
        const next = String(f.get("new"));
        if (next !== String(f.get("again"))) {
          setError("The two new passwords are different. Type them again.");
          return;
        }
        setBusy(true);
        setError("");
        changePassword(String(f.get("old")), next)
          .then(done)
          .catch(() => {
            setError(
              "The password was not changed. Check your current password and try again.",
            );
            setBusy(false);
          });
      }}
    >
      <FieldRow id="password-old" label="Current password">
        <PasswordInput
          id="password-old"
          required
          name="old"
          autoComplete="current-password"
          className="max-w-xs"
        />
      </FieldRow>
      <FieldRow
        id="password-new"
        label="New password"
        hint="At least 12 characters."
      >
        <PasswordInput
          id="password-new"
          required
          minLength={12}
          name="new"
          autoComplete="new-password"
          className="max-w-xs"
        />
      </FieldRow>
      <FieldRow id="password-again" label="New password again">
        <PasswordInput
          id="password-again"
          required
          minLength={12}
          name="again"
          autoComplete="new-password"
          className="max-w-xs"
        />
      </FieldRow>
    </FormDialog>
  );
}
