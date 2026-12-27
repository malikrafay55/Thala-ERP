import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

/** Every keyboard shortcut Thalas has, in the words the account menu shows. */
export const SHORTCUTS: [keys: string, what: string][] = [
  ["Ctrl+K", "Search patients or go to a screen"],
  ["/", "Search the list on this screen"],
  ["Ctrl+Enter", "Save the open form"],
  ["Ctrl+B", "Show or hide the menu"],
  ["Escape", "Close the open form or window"],
  ["Alt+letter", "On Home, press the button that shows that letter"],
];

/**
 * True when "/" should go to the list search: no modifier, and the key was not
 * typed into a field or pressed while a form or window is open.
 */
export function wantsListSearch(e: KeyboardEvent) {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target as HTMLElement | null;
  if (
    t &&
    (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))
  )
    return false;
  return !document.querySelector('[role="dialog"], [role="alertdialog"]');
}

/** The first visible search box of the screen's list, if it has one. */
export function listSearch() {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>("main input[type=search]"),
  ).find((x) => x.offsetParent !== null && !x.disabled);
}

/** Help from the account menu: keyboard shortcuts and how the two editions differ. */
export function Help({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts and help</DialogTitle>
          <DialogDescription>
            Shortcuts in Thalas, and how the two editions differ.
          </DialogDescription>
        </DialogHeader>
        <table className="w-full text-body">
          <caption className="sr-only">Keyboard shortcuts</caption>
          <tbody>
            {SHORTCUTS.map(([keys, what]) => (
              <tr key={keys} className="border-b last:border-b-0">
                <th
                  scope="row"
                  className="w-32 py-2 pr-4 text-left font-normal whitespace-nowrap"
                >
                  <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans text-sm">
                    {keys}
                  </kbd>
                </th>
                <td className="py-2">{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <section aria-labelledby="help-accounts" className="grid gap-1">
          <h3 id="help-accounts" className="font-semibold">
            Accounts
          </h3>
          <p className="text-body text-muted-foreground">
            Thalas and Thalas Review each keep their own accounts, so an account
            made in one does not sign in to the other. Thalas Review is for
            synthetic test data only.
          </p>
        </section>
      </DialogContent>
    </Dialog>
  );
}
