import type { Profile } from "../api/generated";

export function FundWarning({
  profile,
  fund,
}: {
  profile: Profile;
  fund: string;
}) {
  if (fund !== "zakat" || profile.family?.tier === "zakat_eligible")
    return null;
  return (
    <p className="badge warning" role="status">
      {profile.family
        ? "This household is not marked Zakat eligible."
        : "Zakat eligibility is unavailable in this view."}{" "}
      Check eligibility before saving.
    </p>
  );
}
