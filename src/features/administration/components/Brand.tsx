import { useBrand, Seal } from "../../../shared/ui/License";
export function Brand() {
  const brand = useBrand();
  if (brand?.logo_url)
    return (
      <div className="brand">
        <Seal />
        {brand.organization}
      </div>
    );
  return (
    <div className="brand">
      <svg width="40" height="44" viewBox="0 0 40 44" aria-hidden>
        <path fill="#e66458" d="M20 1Q38 20 38 27a18 17 0 1 1-36 0Q2 20 20 1" />
        <path
          d="M11 27h5l3-7 4 13 3-6h4"
          fill="none"
          stroke="white"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div>
        Thalas<small>NGO Operations</small>
      </div>
    </div>
  );
}
