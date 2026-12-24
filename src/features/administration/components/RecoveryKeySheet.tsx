import { PrintFrame } from "../../../shared/print/PrintFrame";
import { Facts, Letterhead, Notes } from "../../../shared/print/parts";
import { formatDate, isoToday } from "../../../shared/format";

/** The 64-character key in sixteen groups of four, easier to copy by hand and to read aloud. */
export function groupKey(key: string) {
  return (key.match(/.{1,4}/g) ?? []).join(" ");
}

/**
 * The backup recovery key on A4, in the same print preview as every other document: white
 * paper in both themes, the page footer, and nothing of the screen behind it on the printout.
 */
export function RecoveryKeySheet({
  recoveryKey,
  organisation,
  close,
}: {
  recoveryKey: string;
  organisation: string;
  close: () => void;
}) {
  const today = isoToday();
  return (
    <PrintFrame
      label="Recovery key sheet"
      fileName={"Backup recovery key " + formatDate(today)}
      reference="Backup recovery key"
      close={close}
      backLabel="Close sheet"
    >
      <article className="paper doc" data-recovery-sheet>
        <Letterhead
          organisation={organisation || "Thalas"}
          title="Backup recovery key"
          detail={formatDate(today)}
        />
        <Facts
          items={[
            {
              label: "Recovery key",
              value: groupKey(recoveryKey),
              wide: true,
              className: "doc-key",
            },
          ]}
        />
        <Notes
          lines={[
            "Keep this sheet locked away, apart from your backups. Anyone with this key and a backup archive can read its contents.",
            "To restore on another computer, open Settings, then Backups and licence, choose Restore from a backup and type this key. Spaces between the groups do not matter.",
            "A Super Admin who forgets their password can set a new one with this key from Forgot password? on the sign-in screen.",
          ]}
        />
      </article>
    </PrintFrame>
  );
}
