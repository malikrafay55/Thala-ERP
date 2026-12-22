import { decimalPkr } from "../api/money";

/**
 * An amount for a table column whose header already says PKR: grouped digits, and the
 * paisa only when there are some ("50,000", "7,700.55", "-26,300").
 */
export function figure(paisa: number): string {
  return decimalPkr(paisa, true).replace(/\.00$/, "");
}

/** An amount in running text: "PKR 50,000", "PKR 7,700.55". */
export function rupees(paisa: number): string {
  return "PKR " + figure(paisa);
}
