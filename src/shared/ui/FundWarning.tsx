import { Textarea } from "@/shared/ui/textarea";
import type { Profile } from "../api/generated";

/**
 * Zakat for a family that is not marked Zakat eligible: allowed only with a reason, which
 * the server keeps in the audit log (409 ZAKAT_NOT_ELIGIBLE without it). The reason box is
 * sent as `name` (zakat_reason by default).
 */
export function FundWarning({
  profile,
  fund,
  name = "zakat_reason",
}: {
  profile: Profile;
  fund: string;
  name?: string;
}) {
  if (fund !== "zakat" || profile.family?.tier === "zakat_eligible")
    return null;
  // Without household access the eligibility is not known here: the reason is asked for,
  // and the server decides whether it is needed.
  const known = !!profile.family;
  return (
    <label>
      Reason for giving Zakat{known ? "" : " (if the family is not eligible)"}
      <Textarea
        name={name}
        required={known}
        maxLength={500}
        rows={2}
        dir="auto"
      />
      <small className="mt-1 block text-caption text-muted-foreground text-warn">
        {known
          ? "This family is not marked Zakat eligible. Write why Zakat is given; the reason is kept in the audit log."
          : "Zakat eligibility is not shown to your account. If the family is not eligible, write why Zakat is given."}
      </small>
    </label>
  );
}
